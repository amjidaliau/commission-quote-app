import { buildApiApp } from './app.ts';
import { loadApiConfig, loadLocalEnvFile } from './config.ts';
import { createCommissionQuoteClient } from './vendor/commissionQuoteClient.ts';

loadLocalEnvFile();
const config = loadApiConfig();

const app = await buildApiApp({
  rateLimitPerMinute: config.RATE_LIMIT_PER_MINUTE,
  trustProxy: config.TRUST_PROXY,
  logger: {
    level: config.LOG_LEVEL,
    redact: ['req.headers["api-key"]', 'req.headers.authorization', 'req.headers.cookie'],
  },
  quoteClient: createCommissionQuoteClient({
    baseUrl: config.VENDOR_BASE_URL,
    apiKey: config.VENDOR_API_KEY,
    timeoutMs: config.VENDOR_TIMEOUT_MS,
    maxRetries: config.VENDOR_MAX_RETRIES,
    totalBudgetMs: config.VENDOR_TOTAL_BUDGET_MS,
    onAttempt: (attempt) => {
      const level = attempt.outcome === 'success' ? 'info' : 'warn';
      // Only status and timing are logged; never the api-key or the loan details.
      app.log[level]({ vendor: attempt }, 'vendor attempt');
    },
  }),
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    void app.close().then(() => process.exit(0));
  });
}

await app.listen({ host: config.API_HOST, port: config.API_PORT });
app.log.info({ vendor: config.VENDOR_BASE_URL }, 'commission quote API ready');
