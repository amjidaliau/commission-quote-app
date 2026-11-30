import { buildVendorApp } from './app.ts';
import { loadLocalEnvFile, loadVendorConfig } from './config.ts';

loadLocalEnvFile();
const config = loadVendorConfig();

const app = buildVendorApp({
  apiKeys: config.apiKeys,
  chaos: config.chaos,
  logger: {
    level: config.logLevel,
    redact: ['req.headers["api-key"]', 'req.headers.authorization'],
  },
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    void app.close().then(() => process.exit(0));
  });
}

await app.listen({ host: config.host, port: config.port });
app.log.info(
  {
    failureRate: config.chaos.failureRate,
    timeoutRate: config.chaos.timeoutRate,
    keys: config.apiKeys.length,
  },
  'mock vendor Commission Quote API ready',
);
