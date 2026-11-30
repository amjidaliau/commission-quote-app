import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { QuoteResponse } from '@cq/contract';
import { QuoteApiError, type RequestQuote } from '../src/api/quoteApi.ts';
import { QuotePage } from '../src/features/quote/QuotePage.tsx';

const quote: QuoteResponse = { quoteId: 'CQ-123', commissionRate: 0.0065, totalCommission: 3250 };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(requestQuote: RequestQuote) {
  const user = userEvent.setup();
  render(<QuotePage requestQuote={requestQuote} />);
  const fill = async (amount = '500,000', term = '360', band: RegExp | null = /low/i) => {
    if (amount) await user.type(screen.getByLabelText('Loan amount'), amount);
    if (term) await user.type(screen.getByLabelText('Loan term'), term);
    if (band) await user.click(screen.getByRole('radio', { name: band }));
  };
  const submit = () => user.click(screen.getByRole('button', { name: /generate quote/i }));
  return { user, fill, submit };
}

describe('QuotePage', () => {
  it('shows field errors, focuses the first invalid field and does not call the API', async () => {
    const requestQuote = vi.fn<RequestQuote>();
    const { fill, submit } = setup(requestQuote);
    await fill('abc', '12.5', null);
    await submit();

    expect(
      screen.getByText('Enter the loan amount as a number, for example 450000'),
    ).toBeInTheDocument();
    expect(screen.getByText('Loan term must be a whole number of months')).toBeInTheDocument();
    expect(screen.getByText('Select a risk band: LOW, MEDIUM or HIGH')).toBeInTheDocument();
    expect(screen.getByLabelText('Loan amount')).toHaveFocus();
    expect(screen.getByLabelText('Loan amount')).toHaveAttribute('aria-invalid', 'true');
    expect(requestQuote).not.toHaveBeenCalled();
  });

  it('clears an error as soon as the field is fixed', async () => {
    const { user, submit } = setup(vi.fn<RequestQuote>());
    await submit();
    expect(screen.getByText('Enter the loan amount')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Loan amount'), '250000');
    expect(screen.queryByText('Enter the loan amount')).not.toBeInTheDocument();
  });

  it('shows a loading state, blocks double submits, then shows the formatted quote', async () => {
    const pending = deferred<QuoteResponse>();
    const requestQuote = vi.fn<RequestQuote>().mockReturnValue(pending.promise);
    const { fill, submit, user } = setup(requestQuote);
    await fill();
    await submit();

    const button = screen.getByRole('button', { name: /generating quote/i });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(requestQuote).toHaveBeenCalledTimes(1);
    expect(requestQuote).toHaveBeenCalledWith(
      { loanAmount: 500_000, loanTermInMonths: 360, riskBand: 'LOW' },
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );

    pending.resolve(quote);
    expect(await screen.findByTestId('total-commission')).toHaveTextContent('$3,250.00');
    expect(screen.getByTestId('commission-rate')).toHaveTextContent('0.65%');
    expect(screen.getByText('CQ-123')).toBeInTheDocument();
    expect(screen.getByText(/\$500,000 over 30 years, low risk/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /generate quote/i })).toBeEnabled();
  });

  it('shows a retryable error and retries with the same idempotency key', async () => {
    const requestQuote = vi
      .fn<RequestQuote>()
      .mockRejectedValueOnce(
        new QuoteApiError('UPSTREAM_UNAVAILABLE', 'x', {
          retryable: true,
          requestId: 'req-abc-123',
        }),
      )
      .mockResolvedValueOnce(quote);
    const { fill, submit, user } = setup(requestQuote);
    await fill();
    await submit();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The quote service is unavailable');
    expect(alert).toHaveTextContent('req-abc-123');

    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByTestId('total-commission')).toHaveTextContent('$3,250.00');
    const [first, second] = requestQuote.mock.calls;
    expect(second![1].idempotencyKey).toBe(first![1].idempotencyKey);
  });

  it('uses a fresh idempotency key for a new Generate Quote click', async () => {
    const requestQuote = vi.fn<RequestQuote>().mockResolvedValue(quote);
    const { fill, submit } = setup(requestQuote);
    await fill();
    await submit();
    await screen.findByTestId('total-commission');
    await submit();
    await waitFor(() => expect(requestQuote).toHaveBeenCalledTimes(2));
    const [first, second] = requestQuote.mock.calls;
    expect(second![1].idempotencyKey).not.toBe(first![1].idempotencyKey);
  });

  it('offers no retry for a non-retryable failure', async () => {
    const requestQuote = vi
      .fn<RequestQuote>()
      .mockRejectedValue(
        new QuoteApiError('UPSTREAM_ERROR', 'x', { retryable: false, requestId: 'req-1' }),
      );
    const { fill, submit } = setup(requestQuote);
    await fill();
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t generate the quote');
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });

  it('shows server-side field errors next to the fields', async () => {
    const requestQuote = vi.fn<RequestQuote>().mockRejectedValue(
      new QuoteApiError('VALIDATION_ERROR', 'x', {
        retryable: false,
        fieldErrors: { loanAmount: ['Loan amount must be no more than $10,000,000'] },
      }),
    );
    const { fill, submit } = setup(requestQuote);
    await fill();
    await submit();
    expect(
      await screen.findByText('Loan amount must be no more than $10,000,000'),
    ).toBeInTheDocument();
  });

  it('marks a quote as out of date when the details change afterwards', async () => {
    const { fill, submit, user } = setup(vi.fn<RequestQuote>().mockResolvedValue(quote));
    await fill();
    await submit();
    await screen.findByTestId('total-commission');
    await user.click(screen.getByRole('radio', { name: /high/i }));
    expect(screen.getByRole('status')).toHaveTextContent(
      'The loan details have changed since this quote',
    );
  });

  it('keeps the quote current when a field is changed and changed back', async () => {
    const { fill, submit, user } = setup(vi.fn<RequestQuote>().mockResolvedValue(quote));
    await fill();
    await submit();
    await screen.findByTestId('total-commission');
    await user.click(screen.getByRole('radio', { name: /high/i }));
    expect(screen.getByRole('status')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /low/i }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
