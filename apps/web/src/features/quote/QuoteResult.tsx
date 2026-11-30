import { useState } from 'react';
import { formatCurrency, formatLoanAmount, formatRate, formatTimestamp } from '../../lib/format.ts';
import { errorCopy } from './errorMessages.ts';
import { describeTerm } from './parseLoanForm.ts';
import type { QuoteState } from './useQuoteRequest.ts';

interface QuoteResultProps {
  state: QuoteState;
  /** The form changed after this quote was produced. */
  stale: boolean;
  onRetry: () => void;
}

/**
 * The result panel is a polite live region: screen readers hear "Generating quote", then the
 * result. Errors use role="alert" so they are announced straight away.
 */
export function QuoteResult({ state, stale, onRetry }: QuoteResultProps) {
  return (
    <section
      className="card quote-result"
      aria-labelledby="result-title"
      aria-busy={state.status === 'loading'}
    >
      <h2 id="result-title">Commission quote</h2>
      <div aria-live="polite">
        {state.status === 'idle' && (
          <p className="empty">
            Enter the loan details and select Generate Quote to see the commission.
          </p>
        )}
        {state.status === 'loading' && <LoadingView />}
        {state.status === 'success' && <SuccessView state={state} stale={stale} />}
      </div>
      {state.status === 'error' && <ErrorView state={state} onRetry={onRetry} />}
    </section>
  );
}

function LoadingView() {
  return (
    <div className="loading">
      <p className="visually-hidden">Generating quote…</p>
      <div className="skeleton skeleton-lg" />
      <div className="skeleton" />
      <div className="skeleton skeleton-sm" />
    </div>
  );
}

function SuccessView({
  state,
  stale,
}: {
  state: Extract<QuoteState, { status: 'success' }>;
  stale: boolean;
}) {
  const { quote, request, receivedAt } = state;
  const [copied, setCopied] = useState(false);

  async function copyId() {
    try {
      await navigator.clipboard.writeText(quote.quoteId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be blocked by the browser; the ID is still selectable on screen.
    }
  }

  return (
    <div className={`success ${stale ? 'is-stale' : ''}`}>
      {stale && (
        <p className="notice" role="status">
          The loan details have changed since this quote. Generate a new quote to update it.
        </p>
      )}
      <p className="metric-label">Total commission</p>
      <p className="metric" data-testid="total-commission">
        {formatCurrency(quote.totalCommission)}
      </p>
      <dl className="details">
        <div>
          <dt>Commission rate</dt>
          <dd data-testid="commission-rate">{formatRate(quote.commissionRate)}</dd>
        </div>
        <div>
          <dt>Quote ID</dt>
          <dd className="quote-id">
            <code>{quote.quoteId}</code>
            <button type="button" className="link-button" onClick={copyId}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </dd>
        </div>
        <div>
          <dt>Loan</dt>
          <dd>
            {`${formatLoanAmount(request.loanAmount)} over ${describeTerm(String(request.loanTermInMonths))}, ${request.riskBand.toLowerCase()} risk`}
          </dd>
        </div>
        <div>
          <dt>Generated</dt>
          <dd>{formatTimestamp(receivedAt)}</dd>
        </div>
      </dl>
    </div>
  );
}

function ErrorView({
  state,
  onRetry,
}: {
  state: Extract<QuoteState, { status: 'error' }>;
  onRetry: () => void;
}) {
  const { title, description } = errorCopy(state.error);
  return (
    <div className="error-panel" role="alert">
      <p className="error-title">{title}</p>
      <p>{description}</p>
      {state.error.requestId && (
        <p className="reference">
          Reference: <code>{state.error.requestId}</code>
        </p>
      )}
      {state.error.retryable && (
        <button type="button" className="secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
