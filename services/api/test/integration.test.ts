import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { quoteResponseSchema } from '@cq/contract';
import { buildVendorApp } from '../../vendor-mock/src/app.ts';
import { NO_CHAOS, type ChaosConfig } from '../../vendor-mock/src/chaos.ts';
import { buildApiApp } from '../src/app.ts';
import { createCommissionQuoteClient } from '../src/vendor/commissionQuoteClient.ts';

/**
 * End to end over real HTTP: BFF -> mock vendor. Proves the two halves agree on the contract,
 * the api-key header and the retry behaviour, not just that each side passes its own unit tests.
 */
const VENDOR_KEY = 'integration-vendor-key-0123';
const valid = { loanAmount: 750_000, loanTermInMonths: 300, riskBand: 'HIGH' };

async function startStack(
  { vendorChaos = NO_CHAOS, apiKey = VENDOR_KEY, random = Math.random } = {} as {
    vendorChaos?: ChaosConfig;
    apiKey?: string;
    random?: () => number;
  },
) {
  const vendor = buildVendorApp({ apiKeys: [VENDOR_KEY], chaos: vendorChaos, random });
  const vendorUrl = await vendor.listen({ host: '127.0.0.1', port: 0 });
  const api = await buildApiApp({
    rateLimitPerMinute: 1000,
    quoteClient: createCommissionQuoteClient({
      baseUrl: vendorUrl,
      apiKey,
      timeoutMs: 300,
      maxRetries: 2,
      totalBudgetMs: 3_000,
      backoffBaseMs: 10,
    }),
  });
  return {
    api,
    close: () => Promise.all([api.close(), vendor.close()]),
  };
}

describe('BFF and mock vendor together', () => {
  let stack: Awaited<ReturnType<typeof startStack>>;
  beforeAll(async () => {
    stack = await startStack();
  });
  afterAll(() => stack.close());

  it('produces a contract-valid quote', async () => {
    const res = await stack.api.inject({ method: 'POST', url: '/api/quotes', payload: valid });
    expect(res.statusCode).toBe(200);
    expect(quoteResponseSchema.parse(res.json())).toMatchObject({
      commissionRate: 0.004,
      totalCommission: 3000,
    });
  });

  it('returns the same quote when the browser repeats an idempotency key', async () => {
    const headers = { 'idempotency-key': 'same-click-1234' };
    const a = await stack.api.inject({
      method: 'POST',
      url: '/api/quotes',
      payload: valid,
      headers,
    });
    const b = await stack.api.inject({
      method: 'POST',
      url: '/api/quotes',
      payload: valid,
      headers,
    });
    expect(b.json().quoteId).toBe(a.json().quoteId);
  });
});

describe('failure paths over real HTTP', () => {
  it('surfaces a wrong api-key as a non-retryable upstream error', async () => {
    const stack = await startStack({ apiKey: 'wrong-key-0123456789abc' });
    try {
      const res = await stack.api.inject({ method: 'POST', url: '/api/quotes', payload: valid });
      expect(res.statusCode).toBe(502);
      expect(res.json().error).toMatchObject({ code: 'UPSTREAM_ERROR', retryable: false });
    } finally {
      await stack.close();
    }
  });

  it('recovers from a transient vendor failure by retrying', async () => {
    // Rolls: [latency, chaos] per attempt. Attempt 1 fails (0.1 < 0.5), attempt 2 succeeds.
    const rolls = [0, 0.1, 0.2, 0, 0.9];
    let i = 0;
    const stack = await startStack({
      vendorChaos: { ...NO_CHAOS, failureRate: 0.5 },
      random: () => rolls[i++] ?? 0.9,
    });
    try {
      const res = await stack.api.inject({ method: 'POST', url: '/api/quotes', payload: valid });
      expect(res.statusCode).toBe(200);
    } finally {
      await stack.close();
    }
  });

  it('turns a vendor that always hangs into a 504 within the time budget', async () => {
    const stack = await startStack({ vendorChaos: { ...NO_CHAOS, timeoutRate: 1, hangMs: 5_000 } });
    try {
      const started = Date.now();
      const res = await stack.api.inject({ method: 'POST', url: '/api/quotes', payload: valid });
      expect(res.statusCode).toBe(504);
      expect(res.json().error).toMatchObject({ code: 'UPSTREAM_TIMEOUT', retryable: true });
      expect(Date.now() - started).toBeLessThan(3_000);
    } finally {
      await stack.close();
    }
  });
});
