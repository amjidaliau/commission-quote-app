/**
 * Runtime-neutral core of the vendor mock: no Fastify, no Node server. The Fastify app (app.ts)
 * and the Cloudflare Worker adapter (services/edge) both build on these.
 */
export { createApiKeyVerifier } from './auth.ts';
export { decideChaos, NO_CHAOS, type ChaosConfig, type ChaosOutcome } from './chaos.ts';
export { calculateCommission, commissionRateBps } from './commission.ts';
export { createIdempotencyStore } from './idempotency.ts';
