import { setTimeout as delay } from 'node:timers/promises';
import {
  IDEMPOTENCY_KEY_HEADER,
  quoteResponseSchema,
  REQUEST_ID_HEADER,
  type QuoteRequest,
  type QuoteResponse,
} from '@cq/contract';

/**
 * Why a vendor call failed, in terms the rest of the BFF can act on. We never depend on the shape
 * of a vendor error body (the contract does not define one); only on status codes and our own
 * timeout handling.
 */
export type VendorFailureKind =
  | 'timeout' // no answer within our deadline (retryable)
  | 'unavailable' // 5xx, 429 or network failure (retryable)
  | 'auth' // vendor rejected our api-key: a configuration problem, not the user's
  | 'rejected' // vendor refused the request (4xx): a contract mismatch
  | 'bad_response' // 2xx but the body breaks the contract
  | 'aborted'; // the caller went away (browser closed the request)

export class VendorError extends Error {
  override readonly name = 'VendorError';
  constructor(
    readonly kind: VendorFailureKind,
    message: string,
    readonly details: { status?: number; attempts: number } = { attempts: 0 },
  ) {
    super(message);
  }

  get retryable(): boolean {
    return this.kind === 'timeout' || this.kind === 'unavailable';
  }
}

export interface CreateQuoteContext {
  requestId: string;
  /** Same key on every attempt, so the vendor can de-duplicate a retried request. */
  idempotencyKey: string;
  /** Aborts the call when the browser disconnects. */
  signal?: AbortSignal;
}

export interface CommissionQuoteClient {
  createQuote(request: QuoteRequest, context: CreateQuoteContext): Promise<QuoteResponse>;
}

export interface VendorAttemptLog {
  /** Same ID the user sees as the error reference, so support can find every attempt. */
  requestId: string;
  attempt: number;
  outcome: 'success' | VendorFailureKind;
  status?: number;
  durationMs: number;
}

export interface CommissionQuoteClientOptions {
  baseUrl: string;
  apiKey: string;
  /** Per-attempt timeout. */
  timeoutMs: number;
  /** Retries after the first attempt, for retryable failures only. */
  maxRetries: number;
  /** Hard ceiling for the whole call including retries and backoff, so the user is not left waiting. */
  totalBudgetMs: number;
  /** Base for exponential backoff with full jitter. */
  backoffBaseMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
  random?: () => number;
  now?: () => number;
  onAttempt?: (log: VendorAttemptLog) => void;
}

const MAX_RETRY_AFTER_MS = 2_000;

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined;
}

export function createCommissionQuoteClient(
  options: CommissionQuoteClientOptions,
): CommissionQuoteClient {
  const {
    apiKey,
    timeoutMs,
    maxRetries,
    totalBudgetMs,
    backoffBaseMs = 200,
    fetch: fetchImpl = fetch,
    sleep = delay,
    random = Math.random,
    now = Date.now,
    onAttempt,
  } = options;
  const url = new URL('/v1/commission-quotes', options.baseUrl);

  async function attemptOnce(
    request: QuoteRequest,
    context: CreateQuoteContext,
    attempt: number,
    attemptTimeoutMs: number,
  ): Promise<{ quote: QuoteResponse } | { error: VendorError; retryAfterMs?: number }> {
    const started = now();
    const timeoutSignal = AbortSignal.timeout(attemptTimeoutMs);
    const signal = context.signal
      ? AbortSignal.any([timeoutSignal, context.signal])
      : timeoutSignal;
    const log = (outcome: VendorAttemptLog['outcome'], status?: number) =>
      onAttempt?.({
        requestId: context.requestId,
        attempt,
        outcome,
        status,
        durationMs: now() - started,
      });
    const fail = (
      kind: VendorFailureKind,
      message: string,
      status?: number,
      retryAfterMs?: number,
    ) => {
      log(kind, status);
      return { error: new VendorError(kind, message, { status, attempts: attempt }), retryAfterMs };
    };

    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'api-key': apiKey,
          [REQUEST_ID_HEADER]: context.requestId,
          [IDEMPOTENCY_KEY_HEADER]: context.idempotencyKey,
        },
        body: JSON.stringify(request),
        signal,
      });
    } catch (cause) {
      if (context.signal?.aborted) return fail('aborted', 'The caller cancelled the request.');
      if (timeoutSignal.aborted)
        return fail('timeout', `No vendor response within ${attemptTimeoutMs} ms.`);
      return fail('unavailable', `Could not reach the vendor: ${(cause as Error).message}`);
    }

    const { status } = response;
    if (status === 401 || status === 403) {
      return fail('auth', `Vendor rejected our credentials (HTTP ${status}).`, status);
    }
    if (status === 429 || status >= 500) {
      return fail(
        'unavailable',
        `Vendor unavailable (HTTP ${status}).`,
        status,
        parseRetryAfterMs(response.headers.get('retry-after')),
      );
    }
    if (status < 200 || status >= 300) {
      return fail('rejected', `Vendor refused the request (HTTP ${status}).`, status);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (timeoutSignal.aborted)
        return fail('timeout', 'The vendor response did not finish in time.', status);
      return fail('bad_response', 'Vendor response is not valid JSON.', status);
    }
    const parsed = quoteResponseSchema.safeParse(body);
    if (!parsed.success) {
      return fail('bad_response', 'Vendor response does not match the contract.', status);
    }
    log('success', status);
    return { quote: parsed.data };
  }

  return {
    async createQuote(request, context) {
      const deadline = now() + totalBudgetMs;
      let lastError: VendorError | undefined;

      for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        const remaining = deadline - now();
        if (remaining <= 0) break;

        const result = await attemptOnce(request, context, attempt, Math.min(timeoutMs, remaining));
        if ('quote' in result) return result.quote;

        lastError = result.error;
        if (!lastError.retryable || attempt > maxRetries) break;

        // Exponential backoff with full jitter spreads retries out so many clients recovering from
        // the same outage do not hit the vendor in lockstep. A vendor Retry-After wins, capped.
        const backoffMs =
          result.retryAfterMs !== undefined
            ? Math.min(result.retryAfterMs, MAX_RETRY_AFTER_MS)
            : Math.round(random() * backoffBaseMs * 2 ** (attempt - 1));
        // Only retry if there is time left for the wait plus a meaningful attempt.
        if (deadline - now() < backoffMs + 250) break;
        await sleep(backoffMs);
      }

      throw lastError ?? new VendorError('timeout', 'The quote request ran out of time.');
    },
  };
}
