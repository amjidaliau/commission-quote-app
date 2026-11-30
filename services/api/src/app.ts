import { randomUUID } from 'node:crypto';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { REQUEST_ID_HEADER, SAFE_TOKEN_PATTERN } from '@cq/contract';
import { errorHandler, toErrorBody } from './errors.ts';
import { quoteRoutes } from './routes/quotes.ts';
import type { CommissionQuoteClient } from './vendor/commissionQuoteClient.ts';

export interface ApiAppOptions {
  quoteClient: CommissionQuoteClient;
  rateLimitPerMinute: number;
  /** Trust X-Forwarded-For from a reverse proxy (needed for per-client rate limits behind nginx). */
  trustProxy?: boolean;
  logger?: FastifyServerOptions['logger'];
}

/**
 * Backend-for-frontend. The browser only ever talks to this service, which:
 *   - keeps the vendor api-key on the server (it is never shipped to the browser),
 *   - validates untrusted input before it costs a vendor call,
 *   - owns timeouts, retries and idempotency towards the vendor,
 *   - turns every failure into a stable, user-safe error envelope with a request ID.
 */
export async function buildApiApp(options: ApiAppOptions) {
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 1024,
    trustProxy: options.trustProxy ?? false,
    // Reuse a caller's request ID only if it is a safe token; otherwise mint one. Untrusted IDs
    // are never echoed raw into logs or headers.
    genReqId: (req) => {
      const incoming = req.headers[REQUEST_ID_HEADER];
      return typeof incoming === 'string' && SAFE_TOKEN_PATTERN.test(incoming)
        ? incoming
        : randomUUID();
    },
  });

  app.addHook('onSend', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
    reply.header('cache-control', 'no-store');
  });

  await app.register(helmet, { global: true });
  await app.register(rateLimit, {
    global: false,
    max: options.rateLimitPerMinute,
    timeWindow: '1 minute',
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      message: `Rate limit exceeded, retry in ${context.after}`,
    }),
  });

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler((request, reply) => {
    reply
      .code(404)
      .send(
        toErrorBody(
          { status: 404, code: 'NOT_FOUND', message: 'No such endpoint.', retryable: false },
          request.id,
        ),
      );
  });

  app.get('/healthz', async () => ({ status: 'ok' }));
  await app.register(quoteRoutes, { prefix: '/api', quoteClient: options.quoteClient });

  return app;
}
