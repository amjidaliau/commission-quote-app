import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const envSchema = z.object({
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  VENDOR_BASE_URL: z.url().default('http://127.0.0.1:4010'),
  VENDOR_API_KEY: z
    .string({ error: 'VENDOR_API_KEY is required. Run `npm run setup` to create .env.' })
    .min(16, 'VENDOR_API_KEY must be at least 16 characters'),
  VENDOR_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(2_500),
  VENDOR_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  VENDOR_TOTAL_BUDGET_MS: z.coerce.number().int().min(100).max(60_000).default(8_000),
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(30),
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type ApiConfig = z.infer<typeof envSchema>;

/** Fails fast at startup with every problem listed, rather than at the first quote request. */
export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues.map(
      (i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`,
    );
    throw new Error(`Invalid API configuration:\n${details.join('\n')}`);
  }
  return result.data;
}

/** Loads the repository's root .env for local runs. Real environments inject variables directly. */
export function loadLocalEnvFile(): void {
  try {
    process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)));
  } catch {
    // No .env file: rely on the process environment.
  }
}
