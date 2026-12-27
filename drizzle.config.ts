import { defineConfig } from 'drizzle-kit';

/**
 * drizzle-kit config — used to GENERATE SQL migrations from src/db/schema.ts.
 * `npm run db:generate` produces ./drizzle/*.sql, which the app applies on boot
 * (PGlite locally, Supabase/Postgres in deployment).
 */
export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DIRECT_URL || process.env.DATABASE_URL || 'postgres://localhost:5432/placeholder',
  },
  strict: true,
  verbose: true,
});
