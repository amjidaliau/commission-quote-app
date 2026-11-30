import {
  apiErrorBodySchema,
  IDEMPOTENCY_KEY_HEADER,
  quoteResponseSchema,
  REQUEST_ID_HEADER,
  type FieldErrors,
  type QuoteRequest,
  type QuoteResponse,
} from '@cq/contract';

/** Codes the browser can see: the BFF's codes plus failures that happen before we get an answer. */
export type QuoteErrorCode = string;

export class QuoteApiError extends Error {
  override readonly name = 'QuoteApiError';
  readonly code: QuoteErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly requestId?: string;
  readonly fieldErrors?: FieldErrors;

  constructor(
    code: QuoteErrorCode,
    message: string,
    details: { retryable: boolean; status?: number; requestId?: string; fieldErrors?: FieldErrors },
  ) {
    super(message);
    this.code = code;
    this.retryable = details.retryable;
    this.status = details.status;
    this.requestId = details.requestId;
    this.fieldErrors = details.fieldErrors;
  }
}

export interface RequestQuoteOptions {
  idempotencyKey: string;
  signal?: AbortSignal;
  /** Last-resort ceiling. The BFF has its own, shorter budget for the vendor call. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export type RequestQuote = (
  request: QuoteRequest,
  options: RequestQuoteOptions,
) => Promise<QuoteResponse>;

export const QUOTES_ENDPOINT = '/api/quotes';

export const requestQuote: RequestQuote = async (request, options) => {
  const { idempotencyKey, signal, timeoutMs = 15_000, fetchImpl = fetch } = options;
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetchImpl(QUOTES_ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        [IDEMPOTENCY_KEY_HEADER]: idempotencyKey,
      },
      body: JSON.stringify(request),
      signal: combined,
    });
  } catch (error) {
    if (signal?.aborted) throw error; // the caller cancelled: not an error to show
    if (timeout.aborted) {
      throw new QuoteApiError('CLIENT_TIMEOUT', 'No response from the server in time.', {
        retryable: true,
      });
    }
    throw new QuoteApiError('NETWORK_ERROR', 'Could not reach the server.', { retryable: true });
  }

  const headerRequestId = response.headers.get(REQUEST_ID_HEADER) ?? undefined;
  const body: unknown = await response.json().catch(() => undefined);

  if (response.ok) {
    const parsed = quoteResponseSchema.safeParse(body);
    if (parsed.success) return parsed.data;
    throw new QuoteApiError('BAD_RESPONSE', 'The server sent an unexpected response.', {
      retryable: false,
      status: response.status,
      requestId: headerRequestId,
    });
  }

  const envelope = apiErrorBodySchema.safeParse(body);
  if (envelope.success) {
    const { code, message, retryable, requestId, fieldErrors } = envelope.data.error;
    throw new QuoteApiError(code, message, {
      retryable,
      status: response.status,
      requestId: requestId ?? headerRequestId,
      fieldErrors,
    });
  }

  // Not our envelope: typically a proxy or gateway page when the BFF itself is down.
  throw new QuoteApiError('HTTP_ERROR', `Unexpected response (HTTP ${response.status}).`, {
    retryable: response.status >= 500,
    status: response.status,
    requestId: headerRequestId,
  });
};
