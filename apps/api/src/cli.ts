/**
 * Maintenance commands:
 *   migrate   create or update the database tables
 *   sync      update prices for every supermarket, for use from a scheduler
 *
 * The built-in PGlite database allows one process at a time, so stop the API
 * before running these locally. PostgreSQL has no such limit.
 */
import { existsSync } from 'node:fs';
import { createApp } from './app.ts';
import { SyncService } from './catalogue/sync.service.ts';
import { connect } from './db/client.ts';
import { loadEnv } from './env.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const command = process.argv[2];
if (command !== 'migrate' && command !== 'sync') {
  console.error('Usage: cli migrate | cli sync');
  process.exit(1);
}
const env = loadEnv();
const { db, close } = await connect(env);
if (command === 'sync') {
  const app = await createApp(env, db);
  await app.get(SyncService).syncAll();
  await app.close();
}
await close();
console.log(`${command} finished`);
