import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  ssr: { external: ['@electric-sql/pglite', '@electric-sql/pg-protocol'] },
  optimizeDeps: { exclude: ['@electric-sql/pglite', '@electric-sql/pg-protocol'] },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    pool: 'forks',
    testTimeout: 40000,
    hookTimeout: 40000,
    server: {
      deps: { external: [/@electric-sql\/pglite/, /@electric-sql\/pg-protocol/] },
    },
    // Force embedded in-memory DB + deterministic secrets for e2e.
    env: {
      NODE_ENV: 'test',
      DB_DRIVER: 'pglite',
      PGLITE_PATH: 'memory://',
      JWT_SECRET: 'test_access_secret_please_change_0123456789',
      JWT_REFRESH_SECRET: 'test_refresh_secret_please_change_0123456789',
      GEMINI_API_KEY: '',
      STRIPE_SECRET: '',
      RESEND_API_KEY: '',
      EMBEDDINGS: 'off',
    },
  },
});
