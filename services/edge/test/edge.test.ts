import { describe, expect, it } from 'vitest';
import { apiErrorBodySchema, quoteResponseSchema } from '@cq/contract';
import { handleVendorRequest, type VendorDeps, type VendorEnv } from '../src/vendor.ts';
import { handleWebRequest, type WebEnv } from '../src/web.ts';

/**
 * Both Workers wired together in-process: the web Worker's VENDOR binding calls the vendor
 * Worker's handler directly, exactly as a service binding would.
 */
const KEY = 'edge-test-key-0123456789';
const valid = { loanAmount: 500_000, loanTermInMonths: 360, riskBand: 'LOW' };

function stack({
  apiKey = KEY,
  vendor = {},
  deps = {},
  rateLimitOk = true,
}: {
  apiKey?: string;
  vendor?: Partial<VendorEnv>;
  deps?: Partial<VendorDeps>;
  rateLimitOk?: boolean;
} = {}) {
  const vendorEnv: VendorEnv = {
    VENDOR_API_KEYS: KEY,
    VENDOR_FAILURE_RATE: '0',
    VENDOR_TIMEOUT_RATE: '0',
    ...vendor,
  };
  const vendorDeps: VendorDeps = {
    random: () => 0.9,
    sleep: async () => {},
    newQuoteId: () => 'CQ-edge',
    ...deps,
  };
  const env = {
    ASSETS: { fetch: async () => new Response('<html>app</html>') },
    // Like a real service binding, the call rejects as soon as the caller aborts it.
    VENDOR: {
      fetch: (req: Request) =>
        Promise.race([
          handleVendorRequest(req, vendorEnv, vendorDeps),
          new Promise<never>((_resolve, reject) =>
            req.signal.addEventListener('abort', () => reject(req.signal.reason)),
          ),
        ]),
    },
    VENDOR_API_KEY: apiKey,
    RATE_LIMITER: { limit: async () => ({ success: rateLimitOk }) },
    VENDOR_TIMEOUT_MS: '200',
    VENDOR_TOTAL_BUDGET_MS: '1500',
  } as unknown as WebEnv;
  return (body: unknown, headers: Record<string, string> = {}) =>
    handleWebRequest(
      new Request('https://lender.example/api/quotes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      env,
    );
}

describe('edge Workers', () => {
  it('returns a contract-valid quote with API headers', async () => {
    const res = await stack()(valid);
    expect(res.status).toBe(200);
    expect(quoteResponseSchema.parse(await res.json())).toEqual({
      quoteId: 'CQ-edge',
      commissionRate: 0.0065,
      totalCommission: 3250,
    });
    expect(res.headers.get('x-request-id')).toBeTruthy();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('turns a wrong api-key into a non-retryable upstream error without leaking details', async () => {
    const res = await stack({ apiKey: 'wrong-key-0123456789abcd' })(valid);
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(apiErrorBodySchema.parse(JSON.parse(text)).error).toMatchObject({
      code: 'UPSTREAM_ERROR',
      retryable: false,
    });
    expect(text).not.toMatch(/api-key|401|credential/i);
  });

  it('rejects invalid loan details with field errors', async () => {
    const res = await stack()({ loanAmount: -1, loanTermInMonths: 1.5, riskBand: 'x' });
    expect(res.status).toBe(400);
    const body = apiErrorBodySchema.parse(await res.json());
    expect(Object.keys(body.error.fieldErrors ?? {}).sort()).toEqual([
      'loanAmount',
      'loanTermInMonths',
      'riskBand',
    ]);
  });

  it.each([
    ['a non-JSON content type', 'a=1', { 'content-type': 'text/plain' }, 415],
    ['malformed JSON', '{"loanAmount":', {}, 400],
    ['an oversized body', JSON.stringify({ ...valid, pad: 'x'.repeat(2000) }), {}, 413],
  ])('rejects %s', async (_label, body, headers, status) => {
    expect((await stack()(body, headers)).status).toBe(status);
  });

  it('rate limits through the Cloudflare binding', async () => {
    const res = await stack({ rateLimitOk: false })(valid);
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(apiErrorBodySchema.parse(await res.json()).error.code).toBe('RATE_LIMITED');
  });

  it('recovers from a transient vendor failure by retrying', async () => {
    const rolls = [0, 0.1, 0.2, 0, 0.9];
    let i = 0;
    const res = await stack({
      vendor: { VENDOR_FAILURE_RATE: '0.5' },
      deps: { random: () => rolls[i++] ?? 0.9 },
    })(valid);
    expect(res.status).toBe(200);
  });

  it('times out a hanging vendor within the budget', async () => {
    const res = await stack({
      vendor: { VENDOR_TIMEOUT_RATE: '1', VENDOR_HANG_MS: '5000' },
      deps: { sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 1000))) },
    })(valid);
    expect(res.status).toBe(504);
    expect(apiErrorBodySchema.parse(await res.json()).error).toMatchObject({
      code: 'UPSTREAM_TIMEOUT',
      retryable: true,
    });
  });

  it('serves the app for non-API paths', async () => {
    const env = {
      ASSETS: { fetch: async () => new Response('<html>app</html>') },
    } as unknown as WebEnv;
    const res = await handleWebRequest(new Request('https://lender.example/'), env);
    expect(await res.text()).toBe('<html>app</html>');
  });
});
