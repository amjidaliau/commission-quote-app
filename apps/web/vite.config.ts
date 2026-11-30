import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The browser only calls same-origin /api/*. In development Vite proxies it to the BFF; in the
// Docker image nginx does the same. The vendor and its api-key are never reachable from here.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:4000',
        changeOrigin: false,
      },
    },
  },
  build: { sourcemap: true },
  test: {
    name: 'web',
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/setup.ts'],
  },
});
