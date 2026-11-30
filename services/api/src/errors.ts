import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiErrorBody, ApiErrorCode, FieldErrors } from '@cq/contract';
import { VendorError } from './vendor/commissionQuoteClient.ts';

/** An error we raise deliberately, with a status and a message that is safe to show the user. */
export class AppError extends Error {
  override readonly name = 'AppError';
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly options: { retryable?: boolean; fieldErrors?: FieldErrors } = {},
  ) {
    super(message);
  }
}

export interface MappedError {
  status: number;
  code: ApiErrorCode;
  message: string;
  retryable: boolean;
  fieldErrors?: FieldErrors;
}

/**
 * Maps a vendor failure to what the browser should see. The user gets a plain message and whether
 * trying again could help; operators get the detail in the logs. In particular an `auth` failure
 * means OUR api-key is wrong or expired: we log it loudly but tell the user nothing about keys.
 */
export function mapVendorError(error: VendorError): MappedError {
  switch (error.kind) {
    case 'timeout':
      return {
        status: 504,
        code: 'UPSTREAM_TIMEOUT',
        message: 'The commission quote service took too long to respond.',
        retryable: true,
      };
    case 'unavailable':
      return {
        status: 503,
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'The commission quote service is temporarily unavailable.',
        retryable: true,
      };
    case 'aborted':
      // The client is gone; this status is only for the logs.
      return {
        status: 499 as number,
        code: 'UPSTREAM_ERROR',
        message: 'Request cancelled.',
        retryable: false,
      };
    case 'auth':
    case 'rejected':
    case 'bad_response':
      return {
        status: 502,
        code: 'UPSTREAM_ERROR',
        message: 'The commission quote service could not process this request.',
        retryable: false,
      };
  }
}

/** Framework errors (bad JSON, wrong content type, oversized body, rate limit) in our envelope. */
function mapFrameworkError(error: FastifyError): MappedError | undefined {
  const status = error.statusCode ?? 500;
  if (status === 429) {
    return { status, code: 'RATE_LIMITED', message: 'Too many quote requests.', retryable: true };
  }
  if (status === 413) {
    return {
      status,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'The request is too large.',
      retryable: false,
    };
  }
  if (status === 415) {
    return {
      status,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Send the request as JSON.',
      retryable: false,
    };
  }
  if (status >= 400 && status < 500) {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'The request body is not valid JSON.',
      retryable: false,
    };
  }
  return undefined;
}

export function toErrorBody(mapped: MappedError, requestId: string): ApiErrorBody {
  return {
    error: {
      code: mapped.code,
      message: mapped.message,
      retryable: mapped.retryable,
      requestId,
      ...(mapped.fieldErrors
        ? { fieldErrors: mapped.fieldErrors as Record<string, string[]> }
        : {}),
    },
  };
}

/** Maps errors we raise on purpose. Runtime-neutral, so the Cloudflare adapter shares it. */
export function mapKnownError(error: unknown): MappedError | undefined {
  if (error instanceof AppError) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      retryable: error.options.retryable ?? false,
      fieldErrors: error.options.fieldErrors,
    };
  }
  if (error instanceof VendorError) return mapVendorError(error);
  return undefined;
}

export const INTERNAL_ERROR: MappedError = {
  status: 500,
  code: 'INTERNAL_ERROR',
  message: 'Something went wrong on our side.',
  retryable: true,
};

export function errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  let mapped: MappedError;

  if (error instanceof AppError) {
    mapped = mapKnownError(error)!;
  } else if (error instanceof VendorError) {
    mapped = mapVendorError(error);
    const logPayload = { err: { kind: error.kind, message: error.message, ...error.details } };
    if (error.kind === 'auth') {
      request.log.error(logPayload, 'vendor rejected our api-key: check VENDOR_API_KEY');
    } else if (error.kind === 'aborted') {
      request.log.info(logPayload, 'client disconnected before the vendor answered');
    } else {
      request.log.warn(logPayload, 'vendor call failed');
    }
  } else {
    mapped = mapFrameworkError(error) ?? INTERNAL_ERROR;
    if (mapped.status >= 500) request.log.error({ err: error }, 'unhandled error');
  }

  return reply.code(mapped.status).send(toErrorBody(mapped, request.id));
}
