import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { ChaosConfig } from './chaos.ts';

const rate = z.coerce.number().min(0).max(1);
const ms = z.coerce.number().int().min(0).max(120_000);

const envSchema = z
  .object({
    VENDOR_HOST: z.string().default('127.0.0.1'),
    VENDOR_PORT: z.coerce.number().int().min(1).max(65_535).default(4010),
    /** Comma-separated list of accepted keys, so keys can be rotated with an overlap. */
    VENDOR_API_KEYS: z
      .string({ error: 'VENDOR_API_KEYS is required. Run `npm run setup` to create .env.' })
      .transform((value) =>
        value
          .split(',')
          .map((key) => key.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(z.string().min(16, 'Each vendor API key must be at least 16 characters')).min(1),
      ),
    VENDOR_FAILURE_RATE: rate.default(0.2),
    VENDOR_TIMEOUT_RATE: rate.default(0.05),
    VENDOR_HANG_MS: ms.default(10_000),
    VENDOR_MIN_LATENCY_MS: ms.default(150),
    VENDOR_MAX_LATENCY_MS: ms.default(900),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .refine((env) => env.VENDOR_FAILURE_RATE + env.VENDOR_TIMEOUT_RATE <= 1, {
    error: 'VENDOR_FAILURE_RATE + VENDOR_TIMEOUT_RATE must not exceed 1',
  });

export interface VendorConfig {
  host: string;
  port: number;
  apiKeys: string[];
  chaos: ChaosConfig;
  logLevel: string;
}

export function loadVendorConfig(env: NodeJS.ProcessEnv = process.env): VendorConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues.map(
      (i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`,
    );
    throw new Error(`Invalid vendor mock configuration:\n${details.join('\n')}`);
  }
  const e = result.data;
  return {
    host: e.VENDOR_HOST,
    port: e.VENDOR_PORT,
    apiKeys: e.VENDOR_API_KEYS,
    logLevel: e.LOG_LEVEL,
    chaos: {
      failureRate: e.VENDOR_FAILURE_RATE,
      timeoutRate: e.VENDOR_TIMEOUT_RATE,
      hangMs: e.VENDOR_HANG_MS,
      minLatencyMs: Math.min(e.VENDOR_MIN_LATENCY_MS, e.VENDOR_MAX_LATENCY_MS),
      maxLatencyMs: Math.max(e.VENDOR_MIN_LATENCY_MS, e.VENDOR_MAX_LATENCY_MS),
    },
  };
}

/** Loads the repository's root .env for local runs. Real environments inject variables directly. */
export function loadLocalEnvFile(): void {
  try {
    process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)));
  } catch {
    // No .env file: rely on the process environment.
  }
}
