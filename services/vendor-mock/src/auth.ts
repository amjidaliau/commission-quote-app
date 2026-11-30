import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/**
 * Builds a verifier for the `api-key` header.
 *
 * - Several keys may be valid at once, so a key can be rotated without downtime.
 * - Keys are compared as SHA-256 digests with `timingSafeEqual`: digests have a fixed length, so
 *   neither the comparison time nor an early length check leaks how much of a guess was right.
 * - Every configured key is checked (no early exit), so timing does not reveal which key matched.
 */
export function createApiKeyVerifier(validKeys: readonly string[]) {
  const digests = validKeys.filter((key) => key.length > 0).map(digest);
  if (digests.length === 0) {
    throw new Error('The vendor mock needs at least one API key (VENDOR_API_KEYS).');
  }

  return function isValidApiKey(candidate: string | string[] | undefined): boolean {
    // A repeated header arrives as an array; that is ambiguous, so it is rejected.
    if (typeof candidate !== 'string' || candidate.length === 0) return false;
    const candidateDigest = digest(candidate);
    let matched = false;
    for (const keyDigest of digests) {
      matched = timingSafeEqual(keyDigest, candidateDigest) || matched;
    }
    return matched;
  };
}
