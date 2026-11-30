import { describe, expect, it, vi } from 'vitest';
import { QuoteApiError, requestQuote } from '../src/api/quoteApi.ts';

const request = { loanAmount: 500_000, loanTermInMonths: 360, riskBand: 'LOW' } as const;
const quote = { quoteId: 'CQ-1', commissionRate: 0.0065, totalCommission: 3250 };

const respond = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers }),
    );

async function errorFrom(promise: Promise<unknown>): Promise<QuoteApiError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(QuoteApiError);
  return error as QuoteApiError;
}

describe('requestQuote', () => {
  it('posts JSON with an idempotency key to the BFF, never to the vendor', async () => {
    const fetchImpl = respond(200, quote);
    await expect(
      requestQuote(request, { idempotencyKey: 'key-12345678', fetchImpl }),
    ).resolves.toEqual(quote);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('/api/quotes');
    expect(init?.headers).toMatchObject({ 'idempotency-key': 'key-12345678' });
    expect(init?.headers).not.toHaveProperty('api-key');
  });

  it('turns the BFF error envelope into a typed error', async () => {
    const fetchImpl = respond(503, {
      error: { code: 'UPSTREAM_UNAVAILABLE', message: 'x', retryable: true, requestId: 'req-1' },
    });
    const error = await errorFrom(
      requestQuote(request, { idempotencyKey: 'k-12345678', fetchImpl }),
    );
    expect(error).toMatchObject({
      code: 'UPSTREAM_UNAVAILABLE',
      retryable: true,
      requestId: 'req-1',
      status: 503,
    });
  });

  it('carries server field errors', async () => {
    const fetchImpl = respond(400, {
      error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { loanAmount: ['Too small'] } },
    });
    const error = await errorFrom(
      requestQuote(request, { idempotencyKey: 'k-12345678', fetchImpl }),
    );
    expect(error.fieldErrors).toEqual({ loanAmount: ['Too small'] });
    expect(error.retryable).toBe(false);
  });

  it('handles a gateway page that is not our envelope (BFF down behind a proxy)', async () => {
    const fetchImpl = respond(502, '<html>Bad Gateway</html>', { 'x-request-id': 'edge-1' });
    const error = await errorFrom(
      requestQuote(request, { idempotencyKey: 'k-12345678', fetchImpl }),
    );
    expect(error).toMatchObject({
      code: 'HTTP_ERROR',
      retryable: true,
      status: 502,
      requestId: 'edge-1',
    });
  });

  it('reports a network failure as retryable', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const error = await errorFrom(
      requestQuote(request, { idempotencyKey: 'k-12345678', fetchImpl }),
    );
    expect(error).toMatchObject({ code: 'NETWORK_ERROR', retryable: true });
  });

  it('rejects a 200 whose body breaks the contract', async () => {
    const fetchImpl = respond(200, { quoteId: 'CQ-1' });
    const error = await errorFrom(
      requestQuote(request, { idempotencyKey: 'k-12345678', fetchImpl }),
    );
    expect(error.code).toBe('BAD_RESPONSE');
  });

  it('times out on the client as a last resort', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    );
    const error = await errorFrom(
      requestQuote(request, { idempotencyKey: 'k-12345678', fetchImpl, timeoutMs: 10 }),
    );
    expect(error).toMatchObject({ code: 'CLIENT_TIMEOUT', retryable: true });
  });
});
