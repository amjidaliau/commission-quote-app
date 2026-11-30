import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiErrorBodySchema } from '@cq/contract';
import { buildApiApp } from '../src/app.ts';
import { VendorError, type CommissionQuoteClient } from '../src/vendor/commissionQuoteClient.ts';

const valid = { loanAmount: 500_000, loanTermInMonths: 360, riskBand: 'LOW' };
const quote = { quoteId: 'CQ-1', commissionRate: 0.0065, totalCommission: 3250 };

let apps: Awaited<ReturnType<typeof buildApiApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.map((a) => a.close()));
  apps = [];
});

async function build(createQuote: CommissionQuoteClient['createQuote'], rateLimitPerMinute = 100) {
  const app = await buildApiApp({ quoteClient: { createQuote }, rateLimitPerMinute });
  apps.push(app);
  return app;
}

const post = (app: Awaited<ReturnType<typeof buildApiApp>>, payload: unknown, headers = {}) =>
  app.inject({ method: 'POST', url: '/api/quotes', payload: payload as object, headers });

describe('POST /api/quotes', () => {
  it('returns the quote and a request ID', async () => {
    const createQuote = vi.fn<CommissionQuoteClient['createQuote']>().mockResolvedValue(quote);
    const res = await post(await build(createQuote), valid);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(quote);
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('passes the browser idempotency key and request ID through to the vendor client', async () => {
    const createQuote = vi.fn<CommissionQuoteClient['createQuote']>().mockResolvedValue(quote);
    await post(await build(createQuote), valid, {
      'idempotency-key': 'browser-key-1234',
      'x-request-id': 'trace-abcdef12',
    });
    expect(createQuote).toHaveBeenCalledWith(
      valid,
      expect.objectContaining({ idempotencyKey: 'browser-key-1234', requestId: 'trace-abcdef12' }),
    );
  });

  it('replaces an unsafe request ID instead of echoing it into logs and headers', async () => {
    const createQuote = vi.fn<CommissionQuoteClient['createQuote']>().mockResolvedValue(quote);
    const res = await post(await build(createQuote), valid, {
      'x-request-id': 'bad id\nInjected: yes',
    });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects invalid input with field errors and never calls the vendor', async () => {
    const createQuote = vi.fn<CommissionQuoteClient['createQuote']>();
    const res = await post(await build(createQuote), {
      loanAmount: -5,
      loanTermInMonths: 1.5,
      riskBand: 'low',
    });
    expect(res.statusCode).toBe(400);
    const body = apiErrorBodySchema.parse(res.json());
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(body.error.fieldErrors ?? {}).sort()).toEqual([
      'loanAmount',
      'loanTermInMonths',
      'riskBand',
    ]);
    expect(createQuote).not.toHaveBeenCalled();
  });

  it.each([
    ['malformed JSON', '{"loanAmount":', 'application/json', 400, 'VALIDATION_ERROR'],
    [
      'a non-JSON content type',
      'loanAmount=5',
      'application/x-www-form-urlencoded',
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    ],
    [
      'an oversized body',
      JSON.stringify({ ...valid, pad: 'x'.repeat(4000) }),
      'application/json',
      413,
      'PAYLOAD_TOO_LARGE',
    ],
  ])(
    'rejects %s in the standard error envelope',
    async (_label, payload, contentType, status, code) => {
      const app = await build(vi.fn());
      const res = await app.inject({
        method: 'POST',
        url: '/api/quotes',
        payload,
        headers: { 'content-type': contentType },
      });
      expect(res.statusCode).toBe(status);
      expect(apiErrorBodySchema.parse(res.json()).error.code).toBe(code);
    },
  );

  it.each([
    ['timeout', 504, 'UPSTREAM_TIMEOUT', true],
    ['unavailable', 503, 'UPSTREAM_UNAVAILABLE', true],
    ['auth', 502, 'UPSTREAM_ERROR', false],
    ['rejected', 502, 'UPSTREAM_ERROR', false],
    ['bad_response', 502, 'UPSTREAM_ERROR', false],
  ] as const)('maps a vendor %s failure to %i %s', async (kind, status, code, retryable) => {
    const createQuote = vi
      .fn<CommissionQuoteClient['createQuote']>()
      .mockRejectedValue(new VendorError(kind, 'x'));
    const res = await post(await build(createQuote), valid);
    expect(res.statusCode).toBe(status);
    expect(res.json().error).toMatchObject({ code, retryable });
    expect(res.json().error.requestId).toBe(res.headers['x-request-id']);
  });

  it('never reveals credentials or internals when the vendor rejects our api-key', async () => {
    const createQuote = vi
      .fn<CommissionQuoteClient['createQuote']>()
      .mockRejectedValue(new VendorError('auth', 'Vendor rejected our credentials (HTTP 401).'));
    const res = await post(await build(createQuote), valid);
    expect(res.body).not.toMatch(/credential|api-key|401/i);
  });

  it('hides unexpected errors behind a generic 500', async () => {
    const createQuote = vi
      .fn<CommissionQuoteClient['createQuote']>()
      .mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.12:5432'));
    const res = await post(await build(createQuote), valid);
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('ECONNREFUSED');
    expect(res.json().error.code).toBe('INTERNAL_ERROR');
  });

  it('rate limits a single client', async () => {
    const app = await build(
      vi.fn<CommissionQuoteClient['createQuote']>().mockResolvedValue(quote),
      2,
    );
    expect((await post(app, valid)).statusCode).toBe(200);
    expect((await post(app, valid)).statusCode).toBe(200);
    const limited = await post(app, valid);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
    expect(limited.headers['retry-after']).toBeDefined();
  });

  it('sets security headers', async () => {
    const res = await post(
      await build(vi.fn<CommissionQuoteClient['createQuote']>().mockResolvedValue(quote)),
      valid,
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('returns 404 in the error envelope for unknown routes', async () => {
    const app = await build(vi.fn());
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});
