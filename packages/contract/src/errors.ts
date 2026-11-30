import { z } from 'zod';

/**
 * Error envelope returned by our backend-for-frontend to the web app.
 *
 * This is OUR contract with the browser, not the vendor's. The vendor contract does not define an
 * error body, so the BFF never relies on what a vendor error looks like: it decides from the HTTP
 * status and its own timeout handling only.
 */
export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'NOT_FOUND',
  'UPSTREAM_TIMEOUT',
  'UPSTREAM_UNAVAILABLE',
  'UPSTREAM_ERROR',
  'INTERNAL_ERROR',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean().default(false),
    requestId: z.string().optional(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;

/** Header used to correlate one user action across browser, BFF and vendor logs. */
export const REQUEST_ID_HEADER = 'x-request-id';

/** Header carrying a client-generated key so retries of the same action never create two quotes. */
export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/** Accepts the IDs we generate (UUIDs) and similar opaque tokens, nothing that could inject into logs. */
export const SAFE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
