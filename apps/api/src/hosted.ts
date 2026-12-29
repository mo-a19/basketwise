/**
 * The API as a request handler, for the private demo in /demo-server.mjs.
 * It uses invented prices, so that server must keep the site behind a password.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { createApp } from './app.ts';
import { hashPassword } from './auth/crypto.ts';
import { CatalogueService } from './catalogue/catalogue.service.ts';
import { SyncService } from './catalogue/sync.service.ts';
import { connect, type Db } from './db/client.ts';
import { shoppingLists, users } from './db/schema.ts';
import { loadEnv } from './env.ts';
import { ShoppingService } from './shopping/shopping.service.ts';

export const DEMO_EMAIL = 'demo@example.com';
const SAMPLE = ['semi skimmed', 'heinz baked beans', 'lurpak', 'fusilli', 'colgate'];
const TWELVE_HOURS = 12 * 3_600_000;

export async function startDemoApi(webOrigin: string, password: string): Promise<(req: IncomingMessage, res: ServerResponse) => void> {
  const log = new Logger('Demo');
  const env = loadEnv({
    ...process.env, NODE_ENV: 'development', CATALOGUE_SOURCE: 'demo', SKIP_EMAIL_CONFIRMATION: 'true', WEB_ORIGIN: webOrigin, MAIL_OUTBOX_DIR: join(tmpdir(), 'basketwise-outbox'),
  });
  const { db } = await connect(env);
  const app = await createApp(env, db);
  await app.init();

  // Prices count as out of date after two days, so refresh them well before that.
  const update = () => app.get(SyncService).syncAll().catch((err: unknown) => log.error(`Price update failed: ${String(err)}`));
  setInterval(update, TWELVE_HOURS).unref();
  void update()
    .then(() => seed(db, app.get(CatalogueService), app.get(ShoppingService), password))
    .then(() => log.log('Demo account ready'), (err: unknown) => log.error(`Demo account failed: ${String(err)}`));
  return app.getHttpAdapter().getInstance();
}

/** Creates the demo account, or resets its password, and gives it a sample list. */
async function seed(db: Db, catalogue: CatalogueService, shopping: ShoppingService, password: string): Promise<void> {
  const account = { passwordHash: await hashPassword(password), emailVerifiedAt: new Date(), role: 'shopper' as const };
  const [user] = await db
    .insert(users)
    .values({ email: DEMO_EMAIL, name: 'Demo Shopper', ...account })
    .onConflictDoUpdate({ target: users.email, set: account })
    .returning();
  const [existing] = await db.select({ id: shoppingLists.id }).from(shoppingLists).where(eq(shoppingLists.userId, user!.id)).limit(1);
  if (existing) return;
  const items: { productId: string; quantity: number }[] = [];
  for (const q of SAMPLE) {
    const found = await catalogue.search({ q, sort: 'relevance', page: 1, perPage: 1 });
    if (found.items[0]) items.push({ productId: found.items[0].id, quantity: 3 });
  }
  await shopping.createList(user!.id, 'Weekly shop', items);
}
