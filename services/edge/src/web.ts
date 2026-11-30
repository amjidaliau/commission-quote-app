import {
  IDEMPOTENCY_KEY_HEADER,
  quoteRequestSchema,
  REQUEST_ID_HEADER,
  SAFE_TOKEN_PATTERN,
  toFieldErrors,
} from '@cq/contract';
import {
  AppError,
  INTERNAL_ERROR,
  mapKnownError,
  toErrorBody,
  type MappedError,
} from '@cq/api/errors';
import { createCommissionQuoteClient, VendorError } from '@cq/api/vendor-client';
import { json, MAX_BODY_BYTES, readJsonBody } from './http.ts';

/**
 * The BFF as a Cloudflare Worker. Static assets (the built React app) are served by Workers
 * static assets; only /api/* reaches this code. It reuses the Fastify BFF's vendor client (timeouts,
 * retries, idempotency, response validation) and its error mapping, so behaviour is identical.
 */
export interface WebEnv {
  ASSETS: Fetcher;
  /** Service binding to the vendor mock Worker, which has no public URL. */
  VENDOR: Fetcher;
  /** Worker secret, sent as the api-key header. Never reaches the browser. */
  VENDOR_API_KEY: string;
  /** Cloudflare rate limiting binding (30 requests per minute per client IP). */
  RATE_LIMITER?: RateLimit;
  VENDOR_TIMEOUT_MS?: string;
  VENDOR_MAX_RETRIES?: string;
  VENDOR_TOTAL_BUDGET_MS?: string;
}

const RATE_LIMITED: MappedError = {
  status: 429,
  code: 'RATE_LIMITED',
  message: 'Too many quote requests.',
  retryable: true,
};

const intOr = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
};

function withApiHeaders(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  headers.set('cache-control', 'no-store');
  headers.set('x-content-type-options', 'nosniff');
  return new Response(response.body, { status: response.status, headers });
}

function log(level: 'info' | 'warn' | 'error', msg: string, fields: Record<string, unknown>) {
  // Workers Logs indexes JSON lines. Only status, timing and IDs: never the key or loan details.
  console[level](JSON.stringify({ level, msg, ...fields }));
}

async function createQuote(request: Request, env: WebEnv, requestId: string): Promise<Response> {
  if (env.RATE_LIMITER) {
    const client = request.headers.get('cf-connecting-ip') ?? 'unknown';
    const { success } = await env.RATE_LIMITER.limit({ key: client });
    if (!success) {
      return json(429, toErrorBody(RATE_LIMITED, requestId), { 'retry-after': '60' });
    }
  }

  const body = await readJsonBody(request, MAX_BODY_BYTES);
  if (!body.ok) {
    const code =
      body.status === 415
        ? 'UNSUPPORTED_MEDIA_TYPE'
        : body.status === 413
          ? 'PAYLOAD_TOO_LARGE'
          : 'VALIDATION_ERROR';
    return json(
      body.status,
      toErrorBody(
        { status: body.status, code, message: body.message, retryable: false },
        requestId,
      ),
    );
  }

  const parsed = quoteRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Some loan details are not valid.', {
      fieldErrors: toFieldErrors(parsed.error),
    });
  }

  const rawKey = request.headers.get(IDEMPOTENCY_KEY_HEADER);
  const idempotencyKey = rawKey && SAFE_TOKEN_PATTERN.test(rawKey) ? rawKey : crypto.randomUUID();

  const client = createCommissionQuoteClient({
    // The host is never resolved: the service binding routes the request to the vendor Worker.
    baseUrl: 'https://vendor.internal',
    apiKey: env.VENDOR_API_KEY,
    timeoutMs: intOr(env.VENDOR_TIMEOUT_MS, 2_500),
    maxRetries: intOr(env.VENDOR_MAX_RETRIES, 2),
    totalBudgetMs: intOr(env.VENDOR_TOTAL_BUDGET_MS, 8_000),
    fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
      env.VENDOR.fetch(new Request(input, init))) as typeof fetch,
    onAttempt: (attempt) =>
      log(attempt.outcome === 'success' ? 'info' : 'warn', 'vendor attempt', { vendor: attempt }),
  });

  const quote = await client.createQuote(parsed.data, { requestId, idempotencyKey });
  return json(200, quote);
}

export async function handleWebRequest(request: Request, env: WebEnv): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

  const incoming = request.headers.get(REQUEST_ID_HEADER);
  const requestId = incoming && SAFE_TOKEN_PATTERN.test(incoming) ? incoming : crypto.randomUUID();

  let response: Response;
  try {
    if (pathname === '/api/quotes' && request.method === 'POST') {
      response = await createQuote(request, env, requestId);
    } else if (pathname === '/api/healthz') {
      response = json(200, { status: 'ok' });
    } else {
      response = json(
        404,
        toErrorBody(
          { status: 404, code: 'NOT_FOUND', message: 'No such endpoint.', retryable: false },
          requestId,
        ),
      );
    }
  } catch (error) {
    const mapped = mapKnownError(error) ?? INTERNAL_ERROR;
    if (error instanceof VendorError) {
      const level = error.kind === 'auth' ? 'error' : 'warn';
      log(level, error.kind === 'auth' ? 'vendor rejected our api-key' : 'vendor call failed', {
        requestId,
        kind: error.kind,
        ...error.details,
      });
    } else if (!(error instanceof AppError)) {
      log('error', 'unhandled error', { requestId, error: String(error) });
    }
    response = json(mapped.status, toErrorBody(mapped, requestId));
  }
  return withApiHeaders(response, requestId);
}

export default {
  fetch: (request, env) => handleWebRequest(request, env),
} satisfies ExportedHandler<WebEnv>;
