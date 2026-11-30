import { createHash } from 'node:crypto';

/**
 * In-memory idempotency store: replaying a request with the same `idempotency-key` returns the
 * original quote instead of creating a second one. This is what makes it safe for the BFF to retry
 * after a timeout, when it cannot know whether the first attempt reached the vendor.
 *
 * In-memory is fine for a single-process mock. A real service would use a shared store (Redis,
 * DynamoDB) with a TTL.
 */
export interface StoredResponse {
  fingerprint: string;
  body: unknown;
}

export type IdempotencyLookup =
  | { kind: 'miss' }
  | { kind: 'replay'; body: unknown }
  | { kind: 'conflict' };

export function fingerprint(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function createIdempotencyStore({
  ttlMs = 10 * 60_000,
  maxEntries = 10_000,
  now = Date.now,
}: { ttlMs?: number; maxEntries?: number; now?: () => number } = {}) {
  const entries = new Map<string, StoredResponse & { expiresAt: number }>();

  return {
    lookup(key: string, payload: unknown): IdempotencyLookup {
      const entry = entries.get(key);
      if (!entry) return { kind: 'miss' };
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return { kind: 'miss' };
      }
      // Same key with a different body is a client bug; never return someone else's quote.
      return entry.fingerprint === fingerprint(payload)
        ? { kind: 'replay', body: entry.body }
        : { kind: 'conflict' };
    },
    save(key: string, payload: unknown, body: unknown): void {
      if (entries.size >= maxEntries) {
        // Map preserves insertion order, so the first key is the oldest.
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, { fingerprint: fingerprint(payload), body, expiresAt: now() + ttlMs });
    },
    get size() {
      return entries.size;
    },
  };
}
