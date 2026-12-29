import { lineCost, unitPrice, type Promotion, type StoreOption, type UnitPrice } from '@basketwise/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, ne, sql, type SQL } from 'drizzle-orm';
import { notFound } from '../common/http.ts';
import { DB, type Db } from '../db/client.ts';
import { categories, priceHistory, productMatches, products, promotions, supermarketProducts, supermarkets } from '../db/schema.ts';
import { ENV, type Env } from '../env.ts';
import { toSize } from './matching.service.ts';

export interface Offer {
  listingId: string;
  storeId: string;
  storeName: string;
  name: string;
  brand: string | null;
  tier: 'exact' | 'equivalent' | 'similar';
  confidence: number;
  pricePence: number;
  /** Lowest single-item price open to everyone / to loyalty card holders. */
  bestPence: number;
  loyaltyPence: number;
  unitPrice: UnitPrice | null;
  promotions: (Promotion & { endsAt: Date | null })[];
  available: boolean;
  stale: boolean;
  checkedAt: Date;
  url: string | null;
}

export interface SearchQuery {
  q: string;
  category?: string;
  sort: 'relevance' | 'price' | 'unit_price' | 'name';
  page: number;
  perPage: number;
}

/** Sorting by price needs every match in memory, so broad searches are capped. */
const MAX_RESULTS = 500;

@Injectable()
export class CatalogueService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Demo listings left over from development never appear beside real ones. */
  private visible(): SQL | undefined {
    return this.env.CATALOGUE_SOURCE === 'demo' ? undefined : ne(supermarketProducts.source, 'demo');
  }

  stores() {
    return this.db.select().from(supermarkets).where(eq(supermarkets.enabled, true)).orderBy(asc(supermarkets.name));
  }

  categories() {
    return this.db
      .select({ id: categories.id, name: categories.name, productCount: count(products.id) })
      .from(categories)
      .leftJoin(products, eq(products.categoryId, categories.id))
      .groupBy(categories.id)
      .orderBy(asc(categories.sortOrder), asc(categories.name));
  }

  async search(query: SearchQuery) {
    const words = query.q.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}.]+/u).filter(Boolean).slice(0, 10);
    // Apostrophes are dropped on both sides, so "kelloggs" finds "Kellogg's".
    const haystack = sql`lower(replace(replace(${products.name} || ' ' || coalesce(${products.brand}, ''), '''', ''), '’', ''))`;
    const conditions: SQL[] = words.map((w) => sql`${haystack} like ${`%${w.replace(/[\\%_]/g, '\\$&').replace(/(?<=\p{L}{3})s$/u, '')}%`}`);
    if (query.category) conditions.push(eq(products.categoryId, query.category));
    // Hide products that no supermarket currently lists.
    const live = this.db
      .select({ one: sql`1` })
      .from(supermarketProducts)
      .innerJoin(supermarkets, eq(supermarkets.id, supermarketProducts.supermarketId))
      .where(and(eq(supermarketProducts.productId, products.id), eq(supermarkets.enabled, true), this.visible()));
    conditions.push(sql`exists ${live}`);

    const found = await this.db
      .select()
      .from(products)
      .where(and(...conditions))
      .orderBy(sql`length(${products.name})`, asc(products.name))
      .limit(MAX_RESULTS + 1);
    const capped = found.length > MAX_RESULTS;
    const rows = found.slice(0, MAX_RESULTS);
    const offers = await this.offers(rows.map((r) => r.id), ['exact', 'equivalent']);

    const items = rows.map((p) => {
      const mine = offers.get(p.id) ?? [];
      const usable = mine.filter((o) => o.available && !o.stale);
      const cheapest = usable.length ? usable.reduce((a, b) => (b.bestPence < a.bestPence ? b : a)) : null;
      return { ...productView(p), offers: mine, cheapest: cheapest && { storeId: cheapest.storeId, pence: cheapest.bestPence, unitPrice: cheapest.unitPrice } };
    });
    // Unpriced products go last. Unit prices only compare within the same unit.
    if (query.sort === 'price') items.sort((a, b) => (a.cheapest?.pence ?? Infinity) - (b.cheapest?.pence ?? Infinity));
    if (query.sort === 'unit_price') {
      const key = (i: (typeof items)[number]) => i.cheapest?.unitPrice?.pence ?? Infinity;
      items.sort((a, b) => (a.cheapest?.unitPrice?.per ?? '~').localeCompare(b.cheapest?.unitPrice?.per ?? '~') || key(a) - key(b));
    }
    if (query.sort === 'name') items.sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));

    const start = (query.page - 1) * query.perPage;
    return { items: items.slice(start, start + query.perPage), total: items.length, capped, page: query.page, perPage: query.perPage };
  }

  async product(id: string) {
    const [p] = await this.db.select().from(products).where(eq(products.id, id));
    if (!p) throw notFound('Product');
    const offers = (await this.offers([id], ['exact', 'equivalent', 'similar'])).get(id) ?? [];
    const own = offers.filter((o) => o.tier === 'exact');
    const history = own.length
      ? await this.db
          .select({ storeId: supermarketProducts.supermarketId, pricePence: priceHistory.pricePence, available: priceHistory.available, recordedAt: priceHistory.recordedAt })
          .from(priceHistory)
          .innerJoin(supermarketProducts, eq(supermarketProducts.id, priceHistory.supermarketProductId))
          .where(inArray(priceHistory.supermarketProductId, own.map((o) => o.listingId)))
          .orderBy(desc(priceHistory.recordedAt))
          .limit(200)
      : [];
    return { ...productView(p), offers: offers.filter((o) => o.tier !== 'similar'), similar: offers.filter((o) => o.tier === 'similar'), history };
  }

  /** Current offers for each product, cheapest first. */
  async offers(productIds: string[], tiers: Offer['tier'][]): Promise<Map<string, Offer[]>> {
    const out = new Map<string, Offer[]>();
    if (!productIds.length) return out;
    const rows = await this.db
      .select({ productId: productMatches.productId, tier: productMatches.tier, confidence: productMatches.confidence, listing: supermarketProducts, store: supermarkets })
      .from(productMatches)
      .innerJoin(supermarketProducts, eq(supermarketProducts.id, productMatches.supermarketProductId))
      .innerJoin(supermarkets, eq(supermarkets.id, supermarketProducts.supermarketId))
      .where(
        and(
          inArray(productMatches.productId, productIds),
          eq(productMatches.status, 'accepted'),
          inArray(productMatches.tier, tiers),
          eq(supermarkets.enabled, true),
          this.visible(),
        ),
      );
    const listingIds = [...new Set(rows.map((r) => r.listing.id))];
    const promos = listingIds.length ? await this.db.select().from(promotions).where(inArray(promotions.supermarketProductId, listingIds)) : [];
    const now = Date.now();
    const staleBefore = now - this.env.PRICE_STALE_HOURS * 3_600_000;

    for (const { productId, tier, confidence, listing, store } of rows) {
      const live = promos
        .filter((p) => p.supermarketProductId === listing.id && (!p.endsAt || p.endsAt.getTime() > now))
        .map((p): Offer['promotions'][number] =>
          p.kind === 'multibuy'
            ? { kind: 'multibuy', quantity: p.quantity, totalPence: p.pence, loyaltyOnly: p.loyaltyOnly, label: p.label, endsAt: p.endsAt }
            : { kind: 'price', pricePence: p.pence, loyaltyOnly: p.loyaltyOnly, label: p.label, endsAt: p.endsAt },
        );
      const bestPence = lineCost(listing.pricePence, 1, live, false).totalPence;
      const offer: Offer = {
        listingId: listing.id, storeId: store.id, storeName: store.name, name: listing.name, brand: listing.brand, tier, confidence,
        pricePence: listing.pricePence, bestPence, loyaltyPence: lineCost(listing.pricePence, 1, live, true).totalPence,
        unitPrice: unitPrice(bestPence, toSize(listing)), promotions: live, available: listing.available,
        stale: listing.priceCheckedAt.getTime() < staleBefore, checkedAt: listing.priceCheckedAt, url: listing.url,
      };
      out.set(productId, [...(out.get(productId) ?? []), offer]);
    }
    for (const list of out.values()) list.sort((a, b) => Number(b.available) - Number(a.available) || a.bestPence - b.bestPence);
    return out;
  }

  /** The same offers in the shape the optimiser takes. */
  async options(productIds: string[]): Promise<Map<string, StoreOption[]>> {
    const offers = await this.offers(productIds, ['exact', 'equivalent']);
    return new Map(
      [...offers].map(([id, list]) => [
        id,
        list.map((o) => ({
          storeId: o.storeId, listingId: o.listingId, name: o.name, url: o.url, tier: o.tier as 'exact' | 'equivalent', confidence: o.confidence,
          shelfPence: o.pricePence, promotions: o.promotions, available: o.available, stale: o.stale,
        })),
      ]),
    );
  }
}

export function productView(p: typeof products.$inferSelect) {
  return {
    id: p.id, name: p.name, brand: p.brand, ownLabel: p.ownLabel, description: p.description, gtin: p.gtin,
    categoryId: p.categoryId, imageUrl: p.imageUrl, attributes: p.attributes, size: toSize(p),
  };
}
