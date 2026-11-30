import { describe, expect, it, vi } from 'vitest';
import {
  createCommissionQuoteClient,
  VendorError,
  type CommissionQuoteClientOptions,
} from '../src/vendor/commissionQuoteClient.ts';

const request = { loanAmount: 500_000, loanTermInMonths: 360, riskBand: 'LOW' } as const;
const context = { requestId: 'req-12345678', idempotencyKey: 'idem-12345678' };
const quote = { quoteId: 'CQ-1', commissionRate: 0.0065, totalCommission: 3250 };

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

function client(fetchImpl: typeof fetch, overrides: Partial<CommissionQuoteClientOptions> = {}) {
  return createCommissionQuoteClient({
    baseUrl: 'http://vendor.test',
    apiKey: 'secret-key-0123456789',
    timeoutMs: 1_000,
    maxRetries: 2,
    totalBudgetMs: 10_000,
    fetch: fetchImpl,
    sleep: async () => {},
    random: () => 0.5,
    ...overrides,
  });
}

async function failureOf(promise: Promise<unknown>): Promise<VendorError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VendorError);
    return error as VendorError;
  }
  throw new Error('expected the call to fail');
}

describe('createQuote', () => {
  it('sends the api-key, request ID and idempotency key, and returns the parsed quote', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(200, quote));
    await expect(client(fetchMock).createQuote(request, context)).resolves.toEqual(quote);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('http://vendor.test/v1/commission-quotes');
    expect(init?.headers).toMatchObject({
      'api-key': 'secret-key-0123456789',
      'x-request-id': 'req-12345678',
      'idempotency-key': 'idem-12345678',
    });
    expect(JSON.parse(String(init?.body))).toEqual(request);
  });

  it('retries a 503 and a 500, then succeeds, reusing the same idempotency key', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(503, {}))
      .mockResolvedValueOnce(json(500, {}))
      .mockResolvedValueOnce(json(200, quote));
    await expect(client(fetchMock).createQuote(request, context)).resolves.toEqual(quote);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const keys = fetchMock.mock.calls.map(
      ([, init]) => (init?.headers as Record<string, string>)['idempotency-key'],
    );
    expect(new Set(keys)).toEqual(new Set(['idem-12345678']));
  });

  it('gives up after maxRetries and reports the vendor as unavailable', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(500, {}));
    const error = await failureOf(client(fetchMock).createQuote(request, context));
    expect(error.kind).toBe('unavailable');
    expect(error.retryable).toBe(true);
    expect(error.details).toEqual({ status: 500, attempts: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [400, 'rejected'],
    [422, 'rejected'],
  ] as const)('does not retry HTTP %i (%s)', async (status, kind) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(status, {}));
    const error = await failureOf(client(fetchMock).createQuote(request, context));
    expect(error.kind).toBe(kind);
    expect(error.retryable).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a network failure', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(json(200, quote));
    await expect(client(fetchMock).createQuote(request, context)).resolves.toEqual(quote);
  });

  it('times out a hanging vendor and retries', async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const fetchMock = vi
      .fn<typeof fetch>(hang)
      .mockImplementationOnce(hang)
      .mockResolvedValueOnce(json(200, quote));
    await expect(
      client(fetchMock, { timeoutMs: 20 }).createQuote(request, context),
    ).resolves.toEqual(quote);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports a timeout when every attempt hangs', async () => {
    const hang = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    const error = await failureOf(
      client(hang, { timeoutMs: 10, maxRetries: 1 }).createQuote(request, context),
    );
    expect(error.kind).toBe('timeout');
    expect(hang).toHaveBeenCalledTimes(2);
  });

  it('stops retrying when the total time budget is spent', async () => {
    let clock = 0;
    const fetchMock = vi.fn<typeof fetch>(async () => {
      clock += 900; // each attempt "takes" 900 ms
      return json(503, {});
    });
    const error = await failureOf(
      client(fetchMock, { totalBudgetMs: 1_500, maxRetries: 5, now: () => clock }).createQuote(
        request,
        context,
      ),
    );
    expect(error.kind).toBe('unavailable');
    // Attempt 1 ends at 900 ms, leaving time for one more; attempt 2 ends past the budget.
    // maxRetries would have allowed 6 attempts.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('honours a short Retry-After and caps a long one', async () => {
    const waits: number[] = [];
    const sleep = async (ms: number) => void waits.push(ms);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(503, {}, { 'retry-after': '1' }))
      .mockResolvedValueOnce(json(429, {}, { 'retry-after': '120' }))
      .mockResolvedValueOnce(json(200, quote));
    await client(fetchMock, { sleep }).createQuote(request, context);
    expect(waits).toEqual([1_000, 2_000]);
  });

  it('uses exponential backoff with jitter when there is no Retry-After', async () => {
    const waits: number[] = [];
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(json(500, {}));
    await failureOf(
      client(fetchMock, {
        sleep: async (ms) => void waits.push(ms),
        random: () => 1,
        backoffBaseMs: 100,
      }).createQuote(request, context),
    );
    expect(waits).toEqual([100, 200]);
  });

  it.each([
    ['a body that breaks the contract', json(200, { quoteId: 'CQ-1', commissionRate: 'lots' })],
    ['a body that is not JSON', new Response('<html>oops</html>', { status: 200 })],
  ])('rejects %s without retrying', async (_label, response) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
    const error = await failureOf(client(fetchMock).createQuote(request, context));
    expect(error.kind).toBe('bad_response');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops immediately when the caller aborts', async () => {
    const caller = new AbortController();
    const fetchMock = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          caller.abort();
        }),
    );
    const error = await failureOf(
      client(fetchMock).createQuote(request, { ...context, signal: caller.signal }),
    );
    expect(error.kind).toBe('aborted');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports each attempt for observability', async () => {
    const attempts: unknown[] = [];
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(503, {}))
      .mockResolvedValueOnce(json(200, quote));
    await client(fetchMock, { onAttempt: (a) => attempts.push(a), now: () => 0 }).createQuote(
      request,
      context,
    );
    expect(attempts).toEqual([
      { requestId: 'req-12345678', attempt: 1, outcome: 'unavailable', status: 503, durationMs: 0 },
      { requestId: 'req-12345678', attempt: 2, outcome: 'success', status: 200, durationMs: 0 },
    ]);
  });
});
