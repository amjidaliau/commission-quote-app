import { randomUUID } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import {
  IDEMPOTENCY_KEY_HEADER,
  quoteRequestSchema,
  SAFE_TOKEN_PATTERN,
  toFieldErrors,
  type QuoteResponse,
} from '@cq/contract';
import { AppError } from '../errors.ts';
import type { CommissionQuoteClient } from '../vendor/commissionQuoteClient.ts';

export const quoteRoutes: FastifyPluginAsync<{ quoteClient: CommissionQuoteClient }> = async (
  app,
  { quoteClient },
) => {
  app.post<{ Reply: QuoteResponse }>(
    '/quotes',
    { config: { rateLimit: {} } },
    async (request, reply) => {
      const parsed = quoteRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Some loan details are not valid.', {
          fieldErrors: toFieldErrors(parsed.error),
        });
      }

      // The browser sends one key per "Generate Quote" click, so a double submit or a client retry
      // maps to a single vendor quote. Fall back to a fresh key if none (or an unsafe one) is sent.
      const rawKey = request.headers[IDEMPOTENCY_KEY_HEADER];
      const idempotencyKey =
        typeof rawKey === 'string' && SAFE_TOKEN_PATTERN.test(rawKey) ? rawKey : randomUUID();

      // Cancel the vendor call if the browser goes away, instead of finishing work nobody will see.
      const disconnected = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableFinished) disconnected.abort();
      };
      reply.raw.once('close', onClose);
      try {
        return await quoteClient.createQuote(parsed.data, {
          requestId: request.id,
          idempotencyKey,
          signal: disconnected.signal,
        });
      } finally {
        reply.raw.off('close', onClose);
      }
    },
  );
};
