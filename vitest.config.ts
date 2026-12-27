import { defineConfig } from 'vitest/config';

const PGLITE = [/@electric-sql\/pglite/, /@electric-sql\/pg-protocol/];

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Keep PGlite as a native Node external so Vite never rewrites its
  // `new URL('../vector.tar.gz', import.meta.url)` asset path.
  ssr: { external: ['@electric-sql/pglite', '@electric-sql/pg-protocol'] },
  optimizeDeps: { exclude: ['@electric-sql/pglite', '@electric-sql/pg-protocol'] },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    pool: 'forks',
    testTimeout: 30000,
    hookTimeout: 30000,
    server: {
      deps: {
        external: PGLITE,
      },
    },
  },
});
