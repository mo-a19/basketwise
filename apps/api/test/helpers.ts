import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createApp } from '../src/app.ts';
import type { AdapterItem, StoreAdapter } from '../src/adapters/types.ts';
import { mapFeedRow } from '../src/adapters/feed.adapter.ts';
import { Mailer, type Mail } from '../src/auth/mailer.ts';
import { SyncService } from '../src/catalogue/sync.service.ts';
import { connect } from '../src/db/client.ts';
import { loadEnv } from '../src/env.ts';

export const ORIGIN = 'http://localhost:3000';

/** Serves whatever rows the test sets, in the feed format. */
export class FakeStore implements StoreAdapter {
  readonly source = 'test';
  rows: Record<string, unknown>[] = [];
  failAfter: number | null = null;
  constructor(readonly storeId: string) {}
  async *fetchListings(): AsyncIterable<AdapterItem> {
    for (const [i, r] of this.rows.entries()) {
      if (this.failAfter === i) throw new Error('Connection lost');
      yield mapFeedRow(this.storeId, { checked_at: new Date().toISOString(), ...r });
    }
    if (this.failAfter === this.rows.length) throw new Error('Connection lost');
  }
}

/** With TEST_DATABASE_URL set, gives each test its own database on a real PostgreSQL server. */
async function realDatabase(): Promise<{ url: string; drop: () => Promise<void> } | null> {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) return null;
  const name = `basketwise_test_${randomBytes(6).toString('hex')}`;
  const run = async (sql: string) => {
    const c = new pg.Client({ connectionString: server });
    await c.connect();
    await c.query(sql).finally(() => c.end());
  };
  await run(`create database ${name}`);
  const url = new URL(server);
  url.pathname = `/${name}`;
  return { url: url.href, drop: () => run(`drop database ${name} with (force)`) };
}

export async function startApi(overrides: Record<string, string> = {}, adapters?: StoreAdapter[]) {
  const real = await realDatabase();
  const env = loadEnv({ NODE_ENV: 'test', PGLITE_DIR: 'memory', DATABASE_URL: real?.url ?? '', WEB_ORIGIN: ORIGIN, ADMIN_EMAILS: 'admin@example.com', ...overrides });
  const { db, close } = await connect(env);
  const app = await createApp(env, db, adapters);
  const mails: Mail[] = [];
  app.get(Mailer).send = async (m: Mail) => void mails.push(m);
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}/api`;

  const client = () => {
    let cookie = '';
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
      const res = await fetch(base + path, {
        method,
        headers: { origin: ORIGIN, ...(body !== undefined && { 'content-type': 'application/json' }), ...(cookie && { cookie }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0]!;
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
    };
    return {
      get: (p: string, h?: Record<string, string>) => call('GET', p, undefined, h),
      post: (p: string, b: unknown = {}, h?: Record<string, string>) => call('POST', p, b, h),
      put: (p: string, b: unknown) => call('PUT', p, b),
      patch: (p: string, b: unknown) => call('PATCH', p, b),
      del: (p: string, b?: unknown, h?: Record<string, string>) => call('DELETE', p, b, h),
    };
  };
  const linkToken = (to: string) => /token=([\w-]+)/.exec(mails.findLast((m) => m.to === to)!.text)![1]!;
  const signUp = async (email: string, password = 'correct horse battery') => {
    const c = client();
    await c.post('/auth/register', { email, name: 'Test Person', password });
    await c.post('/auth/verify-email', { token: linkToken(email) });
    const res = await c.post('/auth/login', { email, password });
    if (res.status !== 200) throw new Error(`Login failed: ${JSON.stringify(res.body)}`);
    return c;
  };
  return {
    app, db, mails, client, linkToken, signUp,
    sync: app.get(SyncService),
    stop: async () => {
      await app.close();
      await close();
      await real?.drop();
    },
  };
}
export type Api = Awaited<ReturnType<typeof startApi>>;
