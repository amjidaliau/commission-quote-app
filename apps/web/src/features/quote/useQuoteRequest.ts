import { useCallback, useEffect, useRef, useState } from 'react';
import type { QuoteRequest, QuoteResponse } from '@cq/contract';
import { QuoteApiError, type RequestQuote } from '../../api/quoteApi.ts';

export type QuoteState =
  | { status: 'idle' }
  | { status: 'loading'; request: QuoteRequest }
  | { status: 'success'; request: QuoteRequest; quote: QuoteResponse; receivedAt: Date }
  | { status: 'error'; request: QuoteRequest; error: QuoteApiError; idempotencyKey: string };

function newIdempotencyKey(): string {
  return (
    globalThis.crypto?.randomUUID?.() ?? `k-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
}

function asQuoteApiError(error: unknown): QuoteApiError {
  return error instanceof QuoteApiError
    ? error
    : new QuoteApiError('UNEXPECTED', 'Something went wrong.', { retryable: true });
}

/**
 * One quote request at a time, as a small state machine (idle -> loading -> success | error).
 *
 * - A new submit cancels any request still in flight, so a slow old answer can never overwrite a
 *   newer one.
 * - Each new submit gets a fresh idempotency key. "Try again" after a failure REUSES the failed
 *   attempt's key: if the first call actually reached the vendor (a timeout, say), the retry gets
 *   that same quote back instead of creating a duplicate.
 * - Unmounting cancels the request.
 */
export function useQuoteRequest(requestQuote: RequestQuote) {
  const [state, setState] = useState<QuoteState>({ status: 'idle' });
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => () => inFlight.current?.abort(), []);

  const run = useCallback(
    async (request: QuoteRequest, idempotencyKey: string) => {
      inFlight.current?.abort();
      const controller = new AbortController();
      inFlight.current = controller;
      setState({ status: 'loading', request });

      try {
        const quote = await requestQuote(request, { idempotencyKey, signal: controller.signal });
        if (controller.signal.aborted) return;
        setState({ status: 'success', request, quote, receivedAt: new Date() });
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({ status: 'error', request, error: asQuoteApiError(error), idempotencyKey });
      } finally {
        if (inFlight.current === controller) inFlight.current = null;
      }
    },
    [requestQuote],
  );

  const submit = useCallback((request: QuoteRequest) => run(request, newIdempotencyKey()), [run]);

  const retry = useCallback(() => {
    if (state.status === 'error') return run(state.request, state.idempotencyKey);
  }, [run, state]);

  return { state, submit, retry };
}
