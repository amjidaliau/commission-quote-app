import type { QuoteApiError } from '../../api/quoteApi.ts';

export interface ErrorCopy {
  title: string;
  description: string;
}

/**
 * Every error tells staff what happened and what to do next, in plain words: no HTTP codes,
 * endpoint names or stack traces. Technical detail stays in the logs, findable by the reference.
 */
export function errorCopy(error: QuoteApiError): ErrorCopy {
  switch (error.code) {
    case 'VALIDATION_ERROR':
      return {
        title: 'Check the loan details',
        description: 'Some details were not accepted. Fix the highlighted fields and try again.',
      };
    case 'UPSTREAM_TIMEOUT':
    case 'CLIENT_TIMEOUT':
      return {
        title: 'The quote took too long',
        description: 'The commission service did not respond in time. Please try again.',
      };
    case 'UPSTREAM_UNAVAILABLE':
      return {
        title: 'The quote service is unavailable',
        description: 'This is usually temporary. Please try again in a moment.',
      };
    case 'RATE_LIMITED':
      return {
        title: 'Too many quote requests',
        description: 'Wait a minute, then try again.',
      };
    case 'NETWORK_ERROR':
      return {
        title: 'Couldn’t reach the quote service',
        description: 'Check your connection and try again.',
      };
    default:
      return {
        title: 'Couldn’t generate the quote',
        description: error.retryable
          ? `Please try again. If it keeps failing, contact support${withReference(error)}.`
          : `Contact support${withReference(error)} so we can look into it.`,
      };
  }
}

/** Only point at a reference when there is one: if our server never answered, there is no ID. */
function withReference(error: QuoteApiError): string {
  return error.requestId ? ' with the reference below' : '';
}
