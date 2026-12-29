import { existsSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { count } from 'drizzle-orm';
import { createApp } from './app.ts';
import { SyncService } from './catalogue/sync.service.ts';
import { connect } from './db/client.ts';
import { supermarketProducts } from './db/schema.ts';
import { loadEnv } from './env.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = loadEnv();
const log = new Logger('Main');
const { db, close } = await connect(env);
const app = await createApp(env, db);
const sync = app.get(SyncService);

await app.listen(env.PORT, env.HOST);
log.log(`API listening on http://${env.HOST}:${env.PORT}/api`);
if (env.CATALOGUE_SOURCE === 'demo') log.warn('Using DEMO DATA. All prices are invented.');

const update = () => sync.syncAll().catch((err) => log.error(`Price update failed: ${err instanceof Error ? err.message : err}`));

// Load an empty database once, so a new installation has something to show.
const [existing] = await db.select({ n: count() }).from(supermarketProducts);
if (existing!.n === 0) void update();
const timer = env.SYNC_INTERVAL_MINUTES ? setInterval(update, env.SYNC_INTERVAL_MINUTES * 60_000) : null;

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    if (timer) clearInterval(timer);
    await app.close();
    await close();
    process.exit(0);
  });
}
