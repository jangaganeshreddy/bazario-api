import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Env } from '../config/env.js';
import { schema } from './schema.js';

/**
 * Unified DB handle. Both drivers (postgres.js for Supabase, PGlite for local/test)
 * expose an identical Drizzle query API, so services depend only on `AppDb`. We type
 * it as the postgres variant and cast the PGlite instance — they are interchangeable
 * at runtime, and a single type keeps method overloads resolvable.
 */
export type AppDb = PostgresJsDatabase<typeof schema>;

const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle');

@Injectable()
export class DrizzleService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DrizzleService.name);
  private _db!: AppDb;
  private closeFn?: () => Promise<void>;

  constructor(@Inject(ConfigService) private readonly config: ConfigService<Env, true>) {}

  /** The Drizzle database instance. */
  get db(): AppDb {
    if (!this._db) throw new Error('Database not initialised yet.');
    return this._db;
  }

  async onModuleInit(): Promise<void> {
    const driver = this.config.get('DB_DRIVER', { infer: true });
    if (driver === 'postgres') {
      await this.initPostgres();
    } else {
      await this.initPglite();
    }
    this.logger.log(`Database ready (driver=${driver}).`);
  }

  private async initPglite(): Promise<void> {
    // Loaded natively by Node (not bundled) so PGlite's internal asset URLs
    // (its pgvector tarball) resolve from node_modules correctly.
    const { PGlite } = await import(/* @vite-ignore */ '@electric-sql/pglite');
    const { vector } = await import(/* @vite-ignore */ '@electric-sql/pglite/vector');
    const { drizzle } = await import(/* @vite-ignore */ 'drizzle-orm/pglite');
    const { migrate } = await import(/* @vite-ignore */ 'drizzle-orm/pglite/migrator');

    // Resolve the pgvector bundle by absolute path so it works even under test
    // runners that rewrite import.meta.url (which the extension relies on).
    const req = createRequire(join(process.cwd(), 'index.js'));
    // Main entry lives in dist/, where vector.tar.gz sits beside it.
    const pgliteMain = req.resolve('@electric-sql/pglite');
    const bundlePath = pathToFileURL(join(dirname(pgliteMain), 'vector.tar.gz'));
    const vectorExt = {
      name: (vector as { name: string }).name,
      setup: async (pg: unknown, opts: unknown) => {
        const res = await (
          vector as { setup: (p: unknown, o: unknown) => Promise<Record<string, unknown>> }
        ).setup(pg, opts);
        return { ...res, bundlePath };
      },
    };

    const path = this.config.get('PGLITE_PATH', { infer: true });
    const client = new PGlite({
      ...(path && path !== 'memory://' ? { dataDir: path } : {}),
      extensions: { vector: vectorExt },
    });
    await client.waitReady;
    await client.exec('CREATE EXTENSION IF NOT EXISTS vector;');

    const db = drizzle(client, { schema });
    await migrate(db as unknown as PgliteDatabase<typeof schema>, {
      migrationsFolder: MIGRATIONS_FOLDER,
    });
    this._db = db as unknown as AppDb;
    this.closeFn = () => client.close();
  }

  private async initPostgres(): Promise<void> {
    const postgres = (await import(/* @vite-ignore */ 'postgres')).default;
    const { drizzle } = await import(/* @vite-ignore */ 'drizzle-orm/postgres-js');
    const { migrate } = await import(/* @vite-ignore */ 'drizzle-orm/postgres-js/migrator');

    const url = this.config.get('DATABASE_URL', { infer: true })!;
    // prepare:false keeps us compatible with transaction-pooled Postgres (Supabase pooler).
    const client = postgres(url, { max: 5, prepare: false });
    await client`CREATE EXTENSION IF NOT EXISTS vector;`;

    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    this._db = db;
    this.closeFn = () => client.end({ timeout: 5 });
  }

  /** Lightweight connectivity check. */
  async ping(): Promise<boolean> {
    await this._db.execute(sql`select 1`);
    return true;
  }

  async onModuleDestroy(): Promise<void> {
    await this.closeFn?.();
  }
}
