import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import Fastify, { type FastifyError, type FastifyServerOptions } from 'fastify';
import {
  IDEMPOTENCY_KEY_HEADER,
  quoteRequestSchema,
  SAFE_TOKEN_PATTERN,
  toFieldErrors,
  type QuoteResponse,
} from '@cq/contract';
import { createApiKeyVerifier } from './auth.ts';
import { decideChaos, type ChaosConfig } from './chaos.ts';
import { calculateCommission } from './commission.ts';
import { createIdempotencyStore } from './idempotency.ts';

export const QUOTE_PATH = '/v1/commission-quotes';

export interface VendorAppOptions {
  apiKeys: readonly string[];
  chaos: ChaosConfig;
  /** Injected for tests; defaults to Math.random. */
  random?: () => number;
  /** Injected for tests so simulated latency does not slow the suite down. */
  sleep?: (ms: number) => Promise<unknown>;
  newQuoteId?: () => string;
  logger?: FastifyServerOptions['logger'];
}

function vendorError(code: string, message: string) {
  return { error: { code, message } };
}

/**
 * Mock of the third-party vendor Commission Quote API.
 *
 * Request pipeline: authenticate -> validate -> idempotent replay -> simulate network -> quote.
 * Authentication runs first so an unauthenticated caller learns nothing about the payload rules.
 */
export function buildVendorApp(options: VendorAppOptions) {
  const isValidApiKey = createApiKeyVerifier(options.apiKeys);
  const random = options.random ?? Math.random;
  const sleep = options.sleep ?? delay;
  const newQuoteId = options.newQuoteId ?? (() => `CQ-${randomUUID()}`);
  const idempotency = createIdempotencyStore();

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 1024,
    requestIdHeader: 'x-request-id',
  });

  app.get('/healthz', async () => ({ status: 'ok' }));

  app.post(
    QUOTE_PATH,
    {
      onRequest: async (request, reply) => {
        if (!isValidApiKey(request.headers['api-key'])) {
          request.log.warn('rejected request with a missing or invalid api-key');
          return reply
            .code(401)
            .send(vendorError('UNAUTHORIZED', 'A valid api-key header is required.'));
        }
      },
    },
    async (request, reply) => {
      const parsed = quoteRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          ...vendorError('INVALID_REQUEST', 'The request does not match the contract.'),
          fieldErrors: toFieldErrors(parsed.error),
        });
      }

      const rawKey = request.headers[IDEMPOTENCY_KEY_HEADER];
      const idempotencyKey =
        typeof rawKey === 'string' && SAFE_TOKEN_PATTERN.test(rawKey) ? rawKey : undefined;
      if (idempotencyKey) {
        const previous = idempotency.lookup(idempotencyKey, parsed.data);
        if (previous.kind === 'replay')
          return reply.header('idempotent-replay', 'true').send(previous.body);
        if (previous.kind === 'conflict') {
          return reply
            .code(422)
            .send(
              vendorError(
                'IDEMPOTENCY_KEY_REUSED',
                'This idempotency-key was used with a different request.',
              ),
            );
        }
      }

      const outcome = decideChaos(options.chaos, random);
      await sleep(outcome.latencyMs);
      if (outcome.kind === 'hang') {
        return reply.code(504).send(vendorError('GATEWAY_TIMEOUT', 'Simulated upstream timeout.'));
      }
      if (outcome.kind === 'error') {
        request.log.info({ status: outcome.status }, 'simulated vendor failure');
        if (outcome.status === 503) reply.header('retry-after', '1');
        return reply
          .code(outcome.status)
          .send(vendorError('SIMULATED_FAILURE', 'Simulated vendor failure. Please retry.'));
      }

      const quote: QuoteResponse = { quoteId: newQuoteId(), ...calculateCommission(parsed.data) };
      if (idempotencyKey) idempotency.save(idempotencyKey, parsed.data, quote);
      return reply.code(200).send(quote);
    },
  );

  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send(vendorError('NOT_FOUND', 'No such endpoint.'));
  });

  // Normalise framework errors (malformed JSON, wrong content type, oversized body) into the same
  // shape, and never leak stack traces or internal messages for 5xx errors.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) {
      request.log.error({ err: error }, 'unhandled vendor mock error');
      return reply.code(500).send(vendorError('INTERNAL_ERROR', 'Internal error.'));
    }
    return reply.code(status).send(vendorError(error.code ?? 'BAD_REQUEST', error.message));
  });

  return app;
}
