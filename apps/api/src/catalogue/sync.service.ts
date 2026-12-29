import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, lt } from 'drizzle-orm';
import { CATEGORIES, STORES } from '../adapters/stores.ts';
import { ADAPTERS, type NormalisedListing, type StoreAdapter } from '../adapters/types.ts';
import { ApiError, notFound } from '../common/http.ts';
import { SystemLog } from '../common/log.ts';
import { DB, type Db } from '../db/client.ts';
import { categories, integrationLogs, integrationRuns, priceHistory, promotions, supermarketProducts, supermarkets } from '../db/schema.ts';
import { fromSize, MatchingService } from './matching.service.ts';

const MAX_LOGGED_SKIPS = 20;

@Injectable()
export class SyncService {
  private readonly running = new Set<string>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ADAPTERS) private readonly adapters: StoreAdapter[],
    @Inject(MatchingService) private readonly matching: MatchingService,
    @Inject(SystemLog) private readonly log: SystemLog,
  ) {}

  /** Adds the launch supermarkets and categories without overwriting admin changes. */
  async prepare(): Promise<void> {
    await this.db.insert(supermarkets).values(STORES).onConflictDoNothing();
    await this.db.insert(categories).values(CATEGORIES).onConflictDoNothing();
    // A run still marked as running belongs to a process that stopped.
    await this.db
      .update(integrationRuns)
      .set({ status: 'failed', error: 'The server stopped during this run', finishedAt: new Date() })
      .where(eq(integrationRuns.status, 'running'));
  }

  async syncAll(): Promise<void> {
    for (const a of this.adapters) await this.sync(a.storeId);
    await this.tidy();
  }

  async sync(storeId: string) {
    const adapter = this.adapters.find((a) => a.storeId === storeId);
    if (!adapter) throw notFound('Supermarket integration');
    if (this.running.has(storeId)) throw new ApiError(409, 'already_running', 'An update is already running for this supermarket');
    this.running.add(storeId);
    try {
      return await this.run(adapter);
    } finally {
      this.running.delete(storeId);
    }
  }

  private async run(adapter: StoreAdapter) {
    const { storeId } = adapter;
    const [run] = await this.db.insert(integrationRuns).values({ supermarketId: storeId, source: adapter.source, status: 'running' }).returning();
    const runId = run!.id;
    const known = new Set((await this.db.select({ id: categories.id }).from(categories)).map((c) => c.id));
    const seen = new Set<string>();
    const n = { received: 0, created: 0, priceChanges: 0, skipped: 0 };

    const skip = async (reason: string) => {
      if (++n.skipped <= MAX_LOGGED_SKIPS) await this.log.write('warn', 'sync', `${storeId}: ${reason}`, runId);
    };
    const finish = async (status: 'succeeded' | 'partial' | 'failed', error: string | null) => {
      const [row] = await this.db
        .update(integrationRuns)
        .set({ status, error, ...n, finishedAt: new Date() })
        .where(eq(integrationRuns.id, runId))
        .returning();
      return row!;
    };

    let warning: string | null;
    try {
      for await (const item of adapter.fetchListings()) {
        n.received++;
        if (!item.ok) {
          await skip(item.reason);
          continue;
        }
        const { categoryId, externalId } = item.listing;
        if (seen.has(externalId)) {
          await skip(`Row ${externalId}: repeated`);
          continue;
        }
        // Counted as seen even if saving fails, so it is not retired below.
        seen.add(externalId);
        try {
          const change = await this.save(storeId, adapter.source, { ...item.listing, categoryId: categoryId && known.has(categoryId) ? categoryId : null });
          if (change.created) n.created++;
          if (change.priceChanged) n.priceChanges++;
        } catch (err) {
          await skip(`Row ${externalId}: ${message(err)}`);
        }
      }
      if (!seen.size) throw new Error('The source returned no usable rows');
      warning = await this.retireMissing(storeId, seen);
    } catch (err) {
      await this.log.write('error', 'sync', `${storeId}: ${message(err)}`, runId);
      return finish(seen.size ? 'partial' : 'failed', message(err));
    }
    if (warning) await this.log.write('warn', 'sync', `${storeId}: ${warning}`, runId);
    await this.log.write('info', 'sync', `${storeId}: ${seen.size} products, ${n.created} new, ${n.priceChanges} price changes, ${n.skipped} skipped`, runId);
    return finish(warning || n.skipped ? 'partial' : 'succeeded', warning);
  }

  private save(storeId: string, source: string, listing: NormalisedListing): Promise<{ created: boolean; priceChanged: boolean }> {
    return this.db.transaction(async (tx) => {
      const db = tx as unknown as Db;
      const [existing] = await db
        .select()
        .from(supermarketProducts)
        .where(and(eq(supermarketProducts.supermarketId, storeId), eq(supermarketProducts.externalId, listing.externalId)));
      const values = {
        name: listing.name, brand: listing.brand, ownLabel: listing.ownLabel, gtin: listing.gtin, url: listing.url, imageUrl: listing.imageUrl,
        ...fromSize(listing.size), pricePence: listing.pricePence, available: listing.available, priceCheckedAt: listing.priceCheckedAt, source,
      };
      let id: string;
      if (existing) {
        // Feeds can arrive out of order. Never replace a price with an older one.
        if (existing.source === source && listing.priceCheckedAt < existing.priceCheckedAt) return { created: false, priceChanged: false };
        id = existing.id;
        await db.update(supermarketProducts).set(values).where(eq(supermarketProducts.id, id));
      } else {
        const plan = await this.matching.place(db, storeId, listing);
        const [row] = await db
          .insert(supermarketProducts)
          .values({ supermarketId: storeId, externalId: listing.externalId, productId: plan.productId, ...values })
          .returning({ id: supermarketProducts.id });
        id = row!.id;
        await this.matching.link(db, id, plan);
      }

      const priceChanged = existing !== undefined && existing.pricePence !== listing.pricePence;
      if (!existing || priceChanged || existing.available !== listing.available) {
        await db.insert(priceHistory).values({
          supermarketProductId: id, pricePence: listing.pricePence, available: listing.available, recordedAt: listing.priceCheckedAt,
        });
      }
      await db.delete(promotions).where(eq(promotions.supermarketProductId, id));
      if (listing.promotions.length) {
        await db.insert(promotions).values(
          listing.promotions.map((p) => ({
            supermarketProductId: id,
            kind: p.kind,
            quantity: p.kind === 'multibuy' ? p.quantity : 1,
            pence: p.kind === 'multibuy' ? p.totalPence : p.pricePence,
            loyaltyOnly: p.loyaltyOnly,
            label: p.label,
            endsAt: p.endsAt ?? null,
          })),
        );
      }
      return { created: !existing, priceChanged };
    });
  }

  /**
   * Marks items the source no longer lists as unavailable. Skipped when far fewer
   * items arrive than expected, because that points to a broken feed.
   */
  private async retireMissing(storeId: string, seen: Set<string>): Promise<string | null> {
    const current = await this.db
      .select({ id: supermarketProducts.id, externalId: supermarketProducts.externalId })
      .from(supermarketProducts)
      .where(and(eq(supermarketProducts.supermarketId, storeId), eq(supermarketProducts.available, true)));
    const gone = current.filter((c) => !seen.has(c.externalId)).map((c) => c.id);
    if (gone.length > current.length / 2) {
      return `${gone.length} of ${current.length} products were missing from the source, so none were marked unavailable`;
    }
    for (let i = 0; i < gone.length; i += 500) {
      await this.db.transaction(async (tx) => {
        const rows = await tx
          .update(supermarketProducts)
          .set({ available: false })
          .where(inArray(supermarketProducts.id, gone.slice(i, i + 500)))
          .returning();
        await tx.insert(priceHistory).values(rows.map((r) => ({ supermarketProductId: r.id, pricePence: r.pricePence, available: false, recordedAt: new Date() })));
      });
    }
    return null;
  }

  /** Deletes old operational records so the tables do not grow for ever. */
  private async tidy(): Promise<void> {
    const cutoff = new Date(Date.now() - 90 * 86_400_000);
    await this.db.delete(integrationRuns).where(lt(integrationRuns.startedAt, cutoff));
    await this.db.delete(integrationLogs).where(lt(integrationLogs.createdAt, cutoff));
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
