import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { Env } from '../env.ts';
import * as schema from './schema.ts';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export const DB = Symbol('DB');

export interface Connection {
  db: Db;
  close: () => Promise<void>;
}

/** Works from src/db (development) and from dist (production build). */
function migrationsFolder(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const found = [join(here, '../../migrations'), join(here, '../migrations')].find((p) => existsSync(p));
  if (!found) throw new Error('Migrations folder not found');
  return found;
}

export async function connect(env: Env): Promise<Connection> {
  if (env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10, ssl: env.DATABASE_SSL || undefined });
    // Without a listener, one dropped idle connection would stop the whole process.
    pool.on('error', (err) => console.error(`Database connection lost: ${err.message}`));
    const db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: migrationsFolder() });
    return { db: db as unknown as Db, close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  const memory = env.PGLITE_DIR === 'memory';
  if (!memory) mkdirSync(resolve(env.PGLITE_DIR), { recursive: true });
  const client = memory ? new PGlite() : new PGlite(resolve(env.PGLITE_DIR));
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: migrationsFolder() });
  return { db: db as unknown as Db, close: () => client.close() };
}
