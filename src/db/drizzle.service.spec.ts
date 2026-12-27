import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../config/env.js';
import { DrizzleService } from './drizzle.service.js';
import { categories } from './schema.js';

/** Minimal ConfigService stub returning in-memory test values. */
function stubConfig(values: Partial<Env>) {
  return { get: (key: keyof Env) => values[key] } as any;
}

describe('DrizzleService (PGlite)', () => {
  let service: DrizzleService;

  beforeAll(async () => {
    service = new DrizzleService(
      stubConfig({ DB_DRIVER: 'pglite', PGLITE_PATH: 'memory://' }),
    );
    await service.onModuleInit();
  });

  afterAll(async () => {
    await service.onModuleDestroy();
  });

  it('boots embedded Postgres, loads pgvector, and applies migrations', async () => {
    await expect(service.ping()).resolves.toBe(true);
  });

  it('can write and read through the schema', async () => {
    const [row] = await service.db
      .insert(categories)
      .values({ name: 'Electronics', slug: 'electronics' })
      .returning();
    expect(row.id).toBeTruthy();

    const found = await service.db
      .select()
      .from(categories)
      .where(eq(categories.id, row.id));
    expect(found).toHaveLength(1);
    expect(found[0].name).toBe('Electronics');
  });
});
