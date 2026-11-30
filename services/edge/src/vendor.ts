import {
  IDEMPOTENCY_KEY_HEADER,
  quoteRequestSchema,
  SAFE_TOKEN_PATTERN,
  toFieldErrors,
  type QuoteResponse,
} from '@cq/contract';
import {
  calculateCommission,
  createApiKeyVerifier,
  createIdempotencyStore,
  decideChaos,
  type ChaosConfig,
} from '@cq/vendor-mock/core';
import { json, MAX_BODY_BYTES, readJsonBody } from './http.ts';

/**
 * The mock vendor as a Cloudflare Worker. It has no public route: only the web Worker can reach it,
 * through a service binding, just as only the BFF can reach the vendor on the Docker network.
 *
 * Same pipeline as the Fastify mock: authenticate -> validate -> idempotent replay -> simulate
 * network -> quote. The pricing, key check, idempotency and failure simulation are the shared core.
 */
export interface VendorEnv {
  /** Comma-separated accepted keys (a Worker secret). */
  VENDOR_API_KEYS: string;
  VENDOR_FAILURE_RATE?: string;
  VENDOR_TIMEOUT_RATE?: string;
  VENDOR_HANG_MS?: string;
}

export interface VendorDeps {
  random: () => number;
  sleep: (ms: number) => Promise<unknown>;
  newQuoteId: () => string;
}

const defaultDeps: VendorDeps = {
  random: Math.random,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  newQuoteId: () => `CQ-${crypto.randomUUID()}`,
};

// Module state lives as long as the Worker isolate. That is enough for a mock; a real service
// would keep idempotency records in Durable Objects or KV (see README, known limitations).
const idempotency = createIdempotencyStore();
let cachedVerifier: { source: string; verify: ReturnType<typeof createApiKeyVerifier> } | undefined;

function verifierFor(keys: string) {
  if (cachedVerifier?.source !== keys) {
    cachedVerifier = {
      source: keys,
      verify: createApiKeyVerifier(keys.split(',').map((k) => k.trim())),
    };
  }
  return cachedVerifier.verify;
}

function rate(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
}

function chaosFrom(env: VendorEnv): ChaosConfig {
  return {
    failureRate: rate(env.VENDOR_FAILURE_RATE, 0.2),
    timeoutRate: rate(env.VENDOR_TIMEOUT_RATE, 0.05),
    hangMs: Number(env.VENDOR_HANG_MS) || 10_000,
    minLatencyMs: 150,
    maxLatencyMs: 900,
  };
}

const vendorError = (code: string, message: string) => ({ error: { code, message } });

export async function handleVendorRequest(
  request: Request,
  env: VendorEnv,
  deps: VendorDeps = defaultDeps,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === '/healthz') return json(200, { status: 'ok' });
  if (pathname !== '/v1/commission-quotes' || request.method !== 'POST') {
    return json(404, vendorError('NOT_FOUND', 'No such endpoint.'));
  }

  if (!verifierFor(env.VENDOR_API_KEYS)(request.headers.get('api-key') ?? undefined)) {
    return json(401, vendorError('UNAUTHORIZED', 'A valid api-key header is required.'));
  }

  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (!body.ok) return json(body.status, vendorError('BAD_REQUEST', body.message));

  const parsed = quoteRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    return json(400, {
      ...vendorError('INVALID_REQUEST', 'The request does not match the contract.'),
      fieldErrors: toFieldErrors(parsed.error),
    });
  }

  const rawKey = request.headers.get(IDEMPOTENCY_KEY_HEADER);
  const key = rawKey && SAFE_TOKEN_PATTERN.test(rawKey) ? rawKey : undefined;
  if (key) {
    const previous = idempotency.lookup(key, parsed.data);
    if (previous.kind === 'replay') {
      return json(200, previous.body, { 'idempotent-replay': 'true' });
    }
    if (previous.kind === 'conflict') {
      return json(
        422,
        vendorError(
          'IDEMPOTENCY_KEY_REUSED',
          'This idempotency-key was used with a different request.',
        ),
      );
    }
  }

  const outcome = decideChaos(chaosFrom(env), deps.random);
  await deps.sleep(outcome.latencyMs);
  if (outcome.kind === 'hang') {
    return json(504, vendorError('GATEWAY_TIMEOUT', 'Simulated upstream timeout.'));
  }
  if (outcome.kind === 'error') {
    return json(
      outcome.status,
      vendorError('SIMULATED_FAILURE', 'Simulated vendor failure. Please retry.'),
      outcome.status === 503 ? { 'retry-after': '1' } : {},
    );
  }

  const quote: QuoteResponse = { quoteId: deps.newQuoteId(), ...calculateCommission(parsed.data) };
  if (key) idempotency.save(key, parsed.data, quote);
  return json(200, quote);
}

export default {
  fetch: (request, env) => handleVendorRequest(request, env),
} satisfies ExportedHandler<VendorEnv>;
