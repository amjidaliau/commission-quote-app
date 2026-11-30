import { afterEach, describe, expect, it } from 'vitest';
import { quoteResponseSchema } from '@cq/contract';
import { buildVendorApp, QUOTE_PATH, type VendorAppOptions } from '../src/app.ts';
import { decideChaos, NO_CHAOS } from '../src/chaos.ts';

const API_KEY = 'test-vendor-key-0123456789';
const body = { loanAmount: 250_000, loanTermInMonths: 300, riskBand: 'MEDIUM' };

let apps: ReturnType<typeof buildVendorApp>[] = [];
afterEach(async () => {
  await Promise.all(apps.map((app) => app.close()));
  apps = [];
});

function build(overrides: Partial<VendorAppOptions> = {}) {
  const app = buildVendorApp({
    apiKeys: [API_KEY],
    chaos: NO_CHAOS,
    sleep: async () => {},
    ...overrides,
  });
  apps.push(app);
  return app;
}

function postQuote(
  app: ReturnType<typeof buildVendorApp>,
  payload: unknown,
  headers: Record<string, string> = { 'api-key': API_KEY },
) {
  return app.inject({ method: 'POST', url: QUOTE_PATH, payload: payload as object, headers });
}

describe('authentication', () => {
  it('rejects a request with no api-key header', async () => {
    const res = await postQuote(build(), body, {});
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({
      error: { code: 'UNAUTHORIZED', message: 'A valid api-key header is required.' },
    });
  });

  it('rejects a wrong api-key', async () => {
    const res = await postQuote(build(), body, { 'api-key': 'not-the-right-key-at-all' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects an api-key sent in a different header', async () => {
    const res = await postQuote(build(), body, { authorization: `Bearer ${API_KEY}` });
    expect(res.statusCode).toBe(401);
  });

  it('authenticates before validating, so unauthenticated callers learn nothing about the payload', async () => {
    const res = await postQuote(build(), { nonsense: true }, {});
    expect(res.statusCode).toBe(401);
  });

  it('accepts any configured key, to allow rotation', async () => {
    const app = build({ apiKeys: ['old-key-0123456789abc', API_KEY] });
    expect((await postQuote(app, body, { 'api-key': 'old-key-0123456789abc' })).statusCode).toBe(
      200,
    );
    expect((await postQuote(app, body)).statusCode).toBe(200);
  });

  it('refuses to start without any key', () => {
    expect(() => build({ apiKeys: [] })).toThrow(/at least one API key/);
  });
});

describe('quote contract', () => {
  it('returns a contract-valid quote', async () => {
    const res = await postQuote(build({ newQuoteId: () => 'CQ-fixed' }), body);
    expect(res.statusCode).toBe(200);
    expect(quoteResponseSchema.parse(res.json())).toEqual({
      quoteId: 'CQ-fixed',
      commissionRate: 0.0055,
      totalCommission: 1375,
    });
  });

  it('rejects a payload that breaks the contract with field-level detail', async () => {
    const res = await postQuote(build(), { ...body, riskBand: 'EXTREME', loanAmount: -1 });
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().fieldErrors).sort()).toEqual(['loanAmount', 'riskBand']);
  });

  it('rejects malformed JSON in the standard error shape', async () => {
    const res = await build().inject({
      method: 'POST',
      url: QUOTE_PATH,
      payload: '{"loanAmount": ',
      headers: { 'api-key': API_KEY, 'content-type': 'application/json' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBeTypeOf('string');
  });

  it('rejects an oversized body', async () => {
    const res = await postQuote(build(), { ...body, padding: 'x'.repeat(5000) });
    expect(res.statusCode).toBe(413);
  });
});

describe('idempotency', () => {
  it('replays the original quote for a repeated idempotency-key', async () => {
    let n = 0;
    const app = build({ newQuoteId: () => `CQ-${++n}` });
    const headers = { 'api-key': API_KEY, 'idempotency-key': 'idem-key-123456' };
    const first = await postQuote(app, body, headers);
    const second = await postQuote(app, body, headers);
    expect(second.json()).toEqual(first.json());
    expect(second.headers['idempotent-replay']).toBe('true');
  });

  it('refuses to reuse a key for a different request', async () => {
    const app = build();
    const headers = { 'api-key': API_KEY, 'idempotency-key': 'idem-key-123456' };
    await postQuote(app, body, headers);
    const res = await postQuote(app, { ...body, loanAmount: 999_999 }, headers);
    expect(res.statusCode).toBe(422);
  });
});

describe('simulated network conditions', () => {
  const sequence = (...values: number[]) => {
    let i = 0;
    return () => values[i++ % values.length] ?? 0;
  };

  it('returns 500 or 503 when the failure roll lands', async () => {
    const chaos = { ...NO_CHAOS, failureRate: 0.5 };
    // latency roll, failure roll (0.1 < 0.5), status roll (< 0.5 -> 500)
    const res500 = await postQuote(build({ chaos, random: sequence(0, 0.1, 0.2) }), body);
    expect(res500.statusCode).toBe(500);
    const res503 = await postQuote(build({ chaos, random: sequence(0, 0.1, 0.9) }), body);
    expect(res503.statusCode).toBe(503);
    expect(res503.headers['retry-after']).toBe('1');
  });

  it('hangs for the configured time when the timeout roll lands', async () => {
    const waits: number[] = [];
    const app = build({
      chaos: { ...NO_CHAOS, timeoutRate: 0.5, hangMs: 10_000 },
      random: sequence(0, 0.1),
      sleep: async (ms) => void waits.push(ms),
    });
    const res = await postQuote(app, body);
    expect(waits).toEqual([10_000]);
    expect(res.statusCode).toBe(504);
  });

  it('fails at roughly the configured rate', () => {
    const chaos = { ...NO_CHAOS, failureRate: 0.2, timeoutRate: 0.05 };
    let seed = 42;
    const lcg = () => (seed = (seed * 1_664_525 + 1_013_904_223) % 2 ** 32) / 2 ** 32;
    const outcomes = Array.from({ length: 10_000 }, () => decideChaos(chaos, lcg).kind);
    const failed = outcomes.filter((k) => k !== 'ok').length / outcomes.length;
    expect(failed).toBeGreaterThan(0.22);
    expect(failed).toBeLessThan(0.28);
  });

  it('does not save a failed attempt, so a retry with the same key can succeed', async () => {
    const app = build({
      chaos: { ...NO_CHAOS, failureRate: 0.5 },
      random: sequence(0, 0.1, 0.2, 0, 0.9),
      newQuoteId: () => 'CQ-after-retry',
    });
    const headers = { 'api-key': API_KEY, 'idempotency-key': 'idem-key-retry-1' };
    expect((await postQuote(app, body, headers)).statusCode).toBe(500);
    const retry = await postQuote(app, body, headers);
    expect(retry.statusCode).toBe(200);
    expect(retry.json().quoteId).toBe('CQ-after-retry');
  });
});
