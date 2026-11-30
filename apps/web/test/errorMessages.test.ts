import { describe, expect, it } from 'vitest';
import { QuoteApiError } from '../src/api/quoteApi.ts';
import { errorCopy } from '../src/features/quote/errorMessages.ts';

describe('errorCopy', () => {
  it('points to the reference when the server gave one', () => {
    const error = new QuoteApiError('UPSTREAM_ERROR', 'x', { retryable: true, requestId: 'req-1' });
    expect(errorCopy(error).description).toBe(
      'Please try again. If it keeps failing, contact support with the reference below.',
    );
  });

  it('does not mention a reference that is not shown (server unreachable)', () => {
    const error = new QuoteApiError('HTTP_ERROR', 'x', { retryable: true });
    expect(errorCopy(error).description).toBe(
      'Please try again. If it keeps failing, contact support.',
    );
  });

  it('never uses HTTP codes or technical words in user-facing copy', () => {
    const codes = [
      'VALIDATION_ERROR',
      'UPSTREAM_TIMEOUT',
      'CLIENT_TIMEOUT',
      'UPSTREAM_UNAVAILABLE',
      'RATE_LIMITED',
      'NETWORK_ERROR',
      'UPSTREAM_ERROR',
      'HTTP_ERROR',
      'BAD_RESPONSE',
    ];
    for (const code of codes) {
      const { title, description } = errorCopy(new QuoteApiError(code, 'x', { retryable: false }));
      expect(`${title} ${description}`).not.toMatch(/\d{3}|error|http|api|endpoint|—|–/i);
    }
  });
});
