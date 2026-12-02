import { defineConfig } from 'vitest/config';

/** Node/unit tests — Durable Object suite lives in vitest.workers.config.js */
export default defineConfig({
  test: {
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dev-dist/**',
      '**/e2e/**',
      '**/worker/do/**',
    ],
  },
});
