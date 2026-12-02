import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/**
 * Runs inside workerd with real Durable Object bindings (GameRoom, etc.).
 * Package: @cloudflare/vitest-plugin (renamed from @cloudflare/vitest-pool-workers).
 */
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.test.toml' },
    }),
  ],
  test: {
    include: ['worker/do/**/*.test.js'],
    // DO suite is heavier than unit tests
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
