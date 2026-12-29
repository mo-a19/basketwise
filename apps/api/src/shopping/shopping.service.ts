import { optimise, type OptimiseResult, type OptimiseSettings } from '@basketwise/core';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { CatalogueService, productView } from '../catalogue/catalogue.service.ts';
import { ApiError, notFound } from '../common/http.ts';
import { DB, type Db } from '../db/client.ts';
import { extensionTransfers, optimizationResults, products, shoppingListItems, shoppingLists } from '../db/schema.ts';

export interface BasketItem {
  productId: string;
  quantity: number;
}
export type Settings = Omit<OptimiseSettings, 'stepLimit'>;
export interface TransferItem {
  listingId: string;
  status: 'added' | 'failed' | 'skipped';
  note?: string;
}

const MAX_LISTS = 50;
export const MAX_LINES = 150;
const KEEP_RESULTS = 20;

@Injectable()
export class ShoppingService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
  ) {}

  // ---- Lists. Every query includes the owner. ----

  lists(userId: string) {
    return this.db
      .select({ id: shoppingLists.id, name: shoppingLists.name, updatedAt: shoppingLists.updatedAt, itemCount: count(shoppingListItems.productId) })
      .from(shoppingLists)
      .leftJoin(shoppingListItems, eq(shoppingListItems.listId, shoppingLists.id))
      .where(eq(shoppingLists.userId, userId))
      .groupBy(shoppingLists.id)
      .orderBy(desc(shoppingLists.updatedAt));
  }

  async list(userId: string, listId: string) {
    const list = await this.owned(userId, listId);
    const rows = await this.db
      .select({ quantity: shoppingListItems.quantity, product: products })
      .from(shoppingListItems)
      .innerJoin(products, eq(products.id, shoppingListItems.productId))
      .where(eq(shoppingListItems.listId, listId))
      .orderBy(asc(shoppingListItems.addedAt), asc(products.name));
    return { id: list.id, name: list.name, updatedAt: list.updatedAt, items: rows.map((r) => ({ quantity: r.quantity, product: productView(r.product) })) };
  }

  async createList(userId: string, name: string, items: BasketItem[]) {
    const [existing] = await this.db.select({ n: count() }).from(shoppingLists).where(eq(shoppingLists.userId, userId));
    if (existing!.n >= MAX_LISTS) throw new ApiError(409, 'too_many_lists', `You can save up to ${MAX_LISTS} lists`);
    const merged = mergeItems(items);
    await this.assertProducts(merged);
    const id = await this.db.transaction(async (tx) => {
      const [list] = await tx.insert(shoppingLists).values({ userId, name }).returning();
      if (merged.length) await tx.insert(shoppingListItems).values(merged.map((i) => ({ ...i, listId: list!.id })));
      return list!.id;
    });
    return this.list(userId, id);
  }

  async renameList(userId: string, listId: string, name: string) {
    await this.owned(userId, listId);
    await this.db.update(shoppingLists).set({ name, updatedAt: new Date() }).where(eq(shoppingLists.id, listId));
    return this.list(userId, listId);
  }

  async deleteList(userId: string, listId: string): Promise<void> {
    await this.owned(userId, listId);
    await this.db.delete(shoppingLists).where(eq(shoppingLists.id, listId));
  }

  /** Sets the quantity of one product. Zero removes it. */
  async setItem(userId: string, listId: string, item: BasketItem) {
    await this.owned(userId, listId);
    if (item.quantity === 0) {
      await this.db.delete(shoppingListItems).where(and(eq(shoppingListItems.listId, listId), eq(shoppingListItems.productId, item.productId)));
    } else {
      await this.assertProducts([item]);
      const [lines] = await this.db
        .select({ n: count(), has: sql<boolean>`coalesce(bool_or(${shoppingListItems.productId} = ${item.productId}::uuid), false)` })
        .from(shoppingListItems)
        .where(eq(shoppingListItems.listId, listId));
      if (!lines!.has && lines!.n >= MAX_LINES) throw new ApiError(409, 'list_full', `A list can hold up to ${MAX_LINES} products`);
      await this.db
        .insert(shoppingListItems)
        .values({ listId, ...item })
        .onConflictDoUpdate({ target: [shoppingListItems.listId, shoppingListItems.productId], set: { quantity: item.quantity } });
    }
    await this.db.update(shoppingLists).set({ updatedAt: new Date() }).where(eq(shoppingLists.id, listId));
    return this.list(userId, listId);
  }

  // ---- Optimising ----

  async optimise(items: BasketItem[], settings: Settings): Promise<{ result: OptimiseResult; pricedAt: string }> {
    const merged = mergeItems(items);
    const rows = await this.assertProducts(merged);
    const [stores, options] = await Promise.all([this.catalogue.stores(), this.catalogue.options(merged.map((i) => i.productId))]);
    const lines = merged.map((i) => ({
      id: i.productId, name: rows.get(i.productId)!, quantity: i.quantity, options: options.get(i.productId) ?? [],
    }));
    return { result: optimise(lines, stores, settings), pricedAt: new Date().toISOString() };
  }

  /** Optimises a saved list and keeps the result, so the extension can collect it. */
  async optimiseList(userId: string, listId: string, settings: Settings) {
    const list = await this.list(userId, listId);
    if (!list.items.length) throw new ApiError(400, 'empty_list', 'Add something to the list first');
    const done = await this.optimise(list.items.map((i) => ({ productId: i.product.id, quantity: i.quantity })), settings);
    const [saved] = await this.db
      .insert(optimizationResults)
      .values({ userId, listId, listName: list.name, settings, result: done.result })
      .returning({ id: optimizationResults.id });
    const old = await this.db
      .select({ id: optimizationResults.id })
      .from(optimizationResults)
      .where(eq(optimizationResults.userId, userId))
      .orderBy(desc(optimizationResults.createdAt))
      .offset(KEEP_RESULTS)
      .limit(1000);
    if (old.length) await this.db.delete(optimizationResults).where(inArray(optimizationResults.id, old.map((o) => o.id)));
    return { id: saved!.id, ...done };
  }

  // ---- Extension ----

  /** Recent plans, reduced to what the extension needs. */
  async plans(userId: string) {
    const rows = await this.db
      .select()
      .from(optimizationResults)
      .where(eq(optimizationResults.userId, userId))
      .orderBy(desc(optimizationResults.createdAt))
      .limit(5);
    return rows.map((r) => {
      const { best } = r.result as OptimiseResult;
      return {
        id: r.id,
        listName: r.listName,
        createdAt: r.createdAt,
        orders: (best?.orders ?? []).map((o) => ({
          storeId: o.storeId,
          storeName: o.storeName,
          goodsPence: o.goodsPence,
          items: o.lines.map((l) => ({ listingId: l.listingId, name: l.name, quantity: l.quantity, url: l.url, pence: l.totalPence })),
        })),
      };
    });
  }

  async recordTransfer(userId: string, input: { planId: string; storeId: string; items: TransferItem[] }) {
    const plan = (await this.plans(userId)).find((p) => p.id === input.planId);
    const order = plan?.orders.find((o) => o.storeId === input.storeId);
    if (!order) throw notFound('Plan');
    const known = new Set(order.items.map((i) => i.listingId));
    if (input.items.some((i) => !known.has(i.listingId))) throw new ApiError(400, 'invalid_input', 'That product is not in this plan');
    const [row] = await this.db
      .insert(extensionTransfers)
      .values({ userId, optimizationResultId: input.planId, supermarketId: input.storeId, items: input.items })
      .returning({ id: extensionTransfers.id });
    const tally = (s: TransferItem['status']) => input.items.filter((i) => i.status === s).length;
    return { id: row!.id, added: tally('added'), failed: tally('failed'), skipped: tally('skipped') };
  }

  // ---- Helpers ----

  private async owned(userId: string, listId: string) {
    const [list] = await this.db.select().from(shoppingLists).where(and(eq(shoppingLists.id, listId), eq(shoppingLists.userId, userId)));
    if (!list) throw notFound('List');
    return list;
  }

  /** Returns product names by id. Throws if any product is unknown. */
  private async assertProducts(items: BasketItem[]): Promise<Map<string, string>> {
    const ids = items.map((i) => i.productId);
    if (!ids.length) return new Map();
    const rows = await this.db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, ids));
    const names = new Map(rows.map((r) => [r.id, r.name]));
    const missing = ids.filter((id) => !names.has(id));
    if (missing.length) throw new ApiError(400, 'unknown_product', 'A product in this basket is no longer available', { productIds: missing });
    return names;
  }
}

/** Adds up repeated products. */
function mergeItems(items: BasketItem[]): BasketItem[] {
  const by = new Map<string, number>();
  for (const i of items) by.set(i.productId, Math.min(99, (by.get(i.productId) ?? 0) + i.quantity));
  return [...by].map(([productId, quantity]) => ({ productId, quantity }));
}
