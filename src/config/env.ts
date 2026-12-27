import { z } from 'zod';

/**
 * Single source of truth for configuration. Validated at boot — the app
 * refuses to start with missing/invalid env, so we never run half-configured.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  FRONTEND_ORIGIN: z.string().default('http://localhost:3000'),

  // Database
  DB_DRIVER: z.enum(['pglite', 'postgres']).default('pglite'),
  PGLITE_PATH: z.string().default('./.pglite'),
  DATABASE_URL: z.string().optional(),
  DIRECT_URL: z.string().optional(),

  // Auth
  JWT_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),

  // AI (optional — AI features degrade gracefully when unset)
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_CHAT_MODEL: z.string().default('gemini-flash-latest'),
  GEMINI_EMBED_MODEL: z.string().default('text-embedding-004'),
  // Local embeddings (transformers.js) power semantic search when Gemini has no
  // embedding model. 'off' disables them (keyword search still works).
  EMBEDDINGS: z.enum(['local', 'off']).default('local'),
  EMBEDDING_MODEL: z.string().default('Xenova/all-MiniLM-L6-v2'),

  // Payments (optional for non-checkout flows)
  STRIPE_SECRET: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_SUCCESS_URL: z.string().default('http://localhost:3000/checkout/success'),
  STRIPE_CANCEL_URL: z.string().default('http://localhost:3000/checkout/cancel'),

  // Email (optional)
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default('Bazario <onboarding@resend.dev>'),

  // Storage (optional)
  SUPABASE_URL: z.string().optional(),
  SUPABASE_SERVICE_KEY: z.string().optional(),
  SUPABASE_BUCKET: z.string().default('product-images'),

  // Rate limiting
  THROTTLE_TTL: z.coerce.number().int().positive().default(60),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(120),
});

export type Env = z.infer<typeof envSchema>;

/** Used by @nestjs/config `validate`. Throws a readable error on misconfig. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  // Cross-field guard: postgres driver needs a URL.
  if (parsed.data.DB_DRIVER === 'postgres' && !parsed.data.DATABASE_URL) {
    throw new Error('DB_DRIVER=postgres requires DATABASE_URL to be set.');
  }
  return parsed.data;
}
