import { matchItems, tokens, type MatchItem, type MatchTier, type PackSize } from '@basketwise/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { NormalisedListing } from '../adapters/types.ts';
import { ApiError, notFound } from '../common/http.ts';
import { DB, type Db } from '../db/client.ts';
import { productMatches, products, shoppingListItems, supermarketProducts } from '../db/schema.ts';

type SizeColumns = { sizeAmount: number | null; sizeUnit: 'g' | 'ml' | 'each' | null; sizeCount: number | null };
type Tier = Exclude<MatchTier, 'none'>;

export const toSize = (r: SizeColumns): PackSize | null =>
  r.sizeAmount && r.sizeUnit ? { amount: r.sizeAmount, unit: r.sizeUnit, count: r.sizeCount ?? 1 } : null;
export const fromSize = (s: PackSize | null): SizeColumns => ({
  sizeAmount: s?.amount ?? null,
  sizeUnit: s?.unit ?? null,
  sizeCount: s?.count ?? null,
});

const CANDIDATE_LIMIT = 100;
const MAX_SIMILAR = 5;

@Injectable()
export class MatchingService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Finds or creates the canonical product for a new listing. Pass the result to
   * `link` once the listing row exists.
   */
  async place(db: Db, storeId: string, listing: NormalisedListing) {
    const item: MatchItem = { ...listing, category: listing.categoryId };
    const candidates = await this.candidates(db, listing);
    const ids = candidates.map((c) => c.id);
    const taken = new Set(
      ids.length
        ? (
            await db
              .select({ productId: supermarketProducts.productId })
              .from(supermarketProducts)
              .where(and(eq(supermarketProducts.supermarketId, storeId), inArray(supermarketProducts.productId, ids)))
          ).map((r) => r.productId)
        : [],
    );

    const scored = candidates
      // Comparisons are between supermarkets, so skip products this store already sells.
      .filter((c) => !taken.has(c.id))
      .map((c) => ({
        productId: c.id,
        match: matchItems(item, { name: c.name, brand: c.brand, ownLabel: c.ownLabel, gtin: c.gtin, size: toSize(c), category: c.categoryId }),
      }))
      .filter((s) => s.match.tier !== 'none')
      .sort((a, b) => b.match.confidence - a.match.confidence);

    const exact = scored.filter((s) => s.match.tier === 'exact' && s.match.decision === 'accept');
    // Two equally good candidates means we cannot tell which is right.
    const ambiguous = exact.length > 1 && exact[0]!.match.confidence - exact[1]!.match.confidence < 0.01;
    if (exact[0] && !ambiguous) {
      return { productId: exact[0].productId, confidence: exact[0].match.confidence, reasons: exact[0].match.reasons, others: [] };
    }

    const gtinTaken = listing.gtin !== null && candidates.some((c) => c.gtin === listing.gtin);
    const [created] = await db
      .insert(products)
      .values({
        name: listing.name,
        brand: listing.brand,
        ownLabel: listing.ownLabel,
        gtin: gtinTaken ? null : listing.gtin,
        categoryId: listing.categoryId,
        imageUrl: listing.imageUrl,
        ...fromSize(listing.size),
      })
      .returning({ id: products.id });
    const others = scored.map((s) => ({
      productId: s.productId,
      tier: s.match.tier as Tier,
      accepted: s.match.tier === 'similar' || (s.match.decision === 'accept' && s.match.tier !== 'exact'),
      confidence: s.match.confidence,
      reasons: s.match.reasons,
    }));
    return { productId: created!.id, confidence: 1, reasons: ['Product created from this listing'], others };
  }

  async link(db: Db, listingId: string, plan: Awaited<ReturnType<MatchingService['place']>>): Promise<void> {
    await db
      .insert(productMatches)
      .values({ productId: plan.productId, supermarketProductId: listingId, tier: 'exact', status: 'accepted', confidence: plan.confidence, reasons: plan.reasons })
      .onConflictDoNothing();
    let similar = 0;
    for (const o of plan.others) {
      if (o.tier === 'similar' && ++similar > MAX_SIMILAR) continue;
      await db
        .insert(productMatches)
        .values({
          productId: o.productId, supermarketProductId: listingId, tier: o.tier,
          status: o.accepted ? 'accepted' : 'pending', confidence: o.confidence, reasons: o.reasons,
        })
        .onConflictDoNothing();
      if (o.accepted) await this.mirror(db, plan.productId, o.productId, o.tier, o.confidence, o.reasons);
    }
  }

  /** "A's listing suits product B" also means "B's listing suits product A". */
  private async mirror(db: Db, productId: string, otherId: string, tier: Tier, confidence: number, reasons: string[]) {
    const own = await db.select({ store: supermarketProducts.supermarketId }).from(supermarketProducts).where(eq(supermarketProducts.productId, productId));
    const listings = await db.select().from(supermarketProducts).where(eq(supermarketProducts.productId, otherId));
    for (const l of listings) {
      if (own.some((o) => o.store === l.supermarketId)) continue;
      await db
        .insert(productMatches)
        .values({ productId, supermarketProductId: l.id, tier, status: 'accepted', confidence, reasons })
        .onConflictDoNothing();
    }
  }

  private async candidates(db: Db, listing: NormalisedListing): Promise<(typeof products.$inferSelect)[]> {
    const words = [...tokens(listing.name, listing.brand)].slice(0, 12);
    const query = words.map((w) => `${w}:*`).join(' | ');
    const text = sql`to_tsvector('simple', ${products.name} || ' ' || coalesce(${products.brand}, ''))`;
    const byGtin = listing.gtin ? await db.select().from(products).where(eq(products.gtin, listing.gtin)) : [];
    if (!query) return byGtin;
    const byName = await db
      .select()
      .from(products)
      .where(sql`${text} @@ to_tsquery('simple', ${query})`)
      .orderBy(sql`ts_rank(${text}, to_tsquery('simple', ${query})) desc`, products.id)
      .limit(CANDIDATE_LIMIT);
    return [...byGtin, ...byName.filter((p) => !byGtin.some((g) => g.id === p.id))];
  }

  /** Applies an administrator's decision on an uncertain match. */
  async review(matchId: string, decision: 'accept' | 'reject', reviewerId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const db = tx as unknown as Db;
      const [match] = await db.select().from(productMatches).where(eq(productMatches.id, matchId)).for('update');
      if (!match) throw notFound('Match');
      if (match.status !== 'pending') throw new ApiError(409, 'already_reviewed', 'This match has already been reviewed');
      const status = decision === 'accept' ? ('accepted' as const) : ('rejected' as const);
      await db.update(productMatches).set({ status, reviewedBy: reviewerId, reviewedAt: new Date() }).where(eq(productMatches.id, matchId));
      if (decision === 'reject') return;

      const [listing] = await db.select().from(supermarketProducts).where(eq(supermarketProducts.id, match.supermarketProductId));
      if (match.tier === 'exact') await this.merge(db, listing!.productId, match.productId);
      else await this.mirror(db, listing!.productId, match.productId, match.tier, match.confidence, match.reasons);
    });
  }

  /** Folds product `from` into `into`, keeping shoppers' lists intact. */
  private async merge(db: Db, from: string, into: string): Promise<void> {
    if (from === into) return;
    const listings = await db
      .select({ store: supermarketProducts.supermarketId })
      .from(supermarketProducts)
      .where(or(eq(supermarketProducts.productId, from), eq(supermarketProducts.productId, into)));
    if (new Set(listings.map((l) => l.store)).size !== listings.length) {
      throw new ApiError(409, 'store_conflict', 'Both products already have a listing at the same supermarket');
    }
    await db.execute(sql`
      insert into shopping_list_items (list_id, product_id, quantity, added_at)
      select list_id, ${into}::uuid, quantity, added_at from shopping_list_items where product_id = ${from}::uuid
      on conflict (list_id, product_id)
      do update set quantity = least(99, shopping_list_items.quantity + excluded.quantity)`);
    await db.delete(shoppingListItems).where(eq(shoppingListItems.productId, from));
    const moved = await db
      .update(supermarketProducts)
      .set({ productId: into })
      .where(eq(supermarketProducts.productId, from))
      .returning({ id: supermarketProducts.id });
    for (const { id } of moved) {
      await db
        .insert(productMatches)
        .values({ productId: into, supermarketProductId: id, tier: 'exact', status: 'accepted', confidence: 1, reasons: ['Confirmed by an administrator'] })
        .onConflictDoUpdate({ target: [productMatches.productId, productMatches.supermarketProductId], set: { tier: 'exact', status: 'accepted' } });
    }
    const [old] = await db.delete(products).where(eq(products.id, from)).returning();
    if (old?.gtin) await db.update(products).set({ gtin: old.gtin }).where(and(eq(products.id, into), isNull(products.gtin)));
  }
}
