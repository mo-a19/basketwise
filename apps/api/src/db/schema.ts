import { sql } from 'drizzle-orm';
import {
  boolean, check, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at('created_at').notNull().defaultNow();

export const roleEnum = pgEnum('role', ['shopper', 'admin']);
export const tierEnum = pgEnum('match_tier', ['exact', 'equivalent', 'similar']);
export const matchStatusEnum = pgEnum('match_status', ['accepted', 'pending', 'rejected']);
export const promotionKindEnum = pgEnum('promotion_kind', ['multibuy', 'price']);
export const runStatusEnum = pgEnum('run_status', ['running', 'succeeded', 'partial', 'failed']);
export const logLevelEnum = pgEnum('log_level', ['info', 'warn', 'error']);
export const tokenKindEnum = pgEnum('token_kind', ['verify_email', 'reset_password', 'pair_extension']);

// ---- People ----

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role').notNull().default('shopper'),
  emailVerifiedAt: at('email_verified_at'),
  /** Supermarkets whose loyalty card the shopper holds. */
  loyaltyStoreIds: text('loyalty_store_ids').array().notNull().default(sql`'{}'::text[]`),
  createdAt: createdAt(),
});

/** Only hashes of tokens are stored, here and below. */
export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: at('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const authTokens = pgTable(
  'auth_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: tokenKindEnum('kind').notNull(),
    expiresAt: at('expires_at').notNull(),
  },
  (t) => [index('auth_tokens_user_idx').on(t.userId, t.kind)],
);

export const extensionSessions = pgTable(
  'extension_sessions',
  {
    id: id(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: at('expires_at').notNull(),
    lastUsedAt: at('last_used_at'),
    createdAt: createdAt(),
  },
  (t) => [index('extension_sessions_user_idx').on(t.userId)],
);

// ---- Catalogue ----

export const supermarkets = pgTable(
  'supermarkets',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    loyaltyScheme: text('loyalty_scheme'),
    deliveryPence: integer('delivery_pence').notNull(),
    minimumPence: integer('minimum_pence').notNull(),
    smallBasketThresholdPence: integer('small_basket_threshold_pence').notNull(),
    smallBasketFeePence: integer('small_basket_fee_pence').notNull(),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [
    check(
      'supermarkets_fees_positive',
      sql`${t.deliveryPence} >= 0 and ${t.minimumPence} >= 0 and ${t.smallBasketThresholdPence} >= 0 and ${t.smallBasketFeePence} >= 0`,
    ),
  ],
);

export const categories = pgTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
});

const sizeColumns = {
  sizeAmount: doublePrecision('size_amount'),
  sizeUnit: text('size_unit', { enum: ['g', 'ml', 'each'] }),
  sizeCount: integer('size_count'),
};

/** Canonical products. What a shopper adds to a list. */
export const products = pgTable(
  'products',
  {
    id: id(),
    name: text('name').notNull(),
    brand: text('brand'),
    ownLabel: boolean('own_label').notNull().default(false),
    description: text('description'),
    gtin: text('gtin').unique(),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    imageUrl: text('image_url'),
    attributes: jsonb('attributes').$type<Record<string, string>>().notNull().default({}),
    ...sizeColumns,
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('products_category_idx').on(t.categoryId),
    index('products_search_idx').using('gin', sql`to_tsvector('simple', ${t.name} || ' ' || coalesce(${t.brand}, ''))`),
  ],
);

/** One item as sold by one supermarket. */
export const supermarketProducts = pgTable(
  'supermarket_products',
  {
    id: id(),
    supermarketId: text('supermarket_id').notNull().references(() => supermarkets.id),
    externalId: text('external_id').notNull(),
    productId: uuid('product_id').notNull().references(() => products.id),
    name: text('name').notNull(),
    brand: text('brand'),
    ownLabel: boolean('own_label').notNull().default(false),
    gtin: text('gtin'),
    url: text('url'),
    imageUrl: text('image_url'),
    ...sizeColumns,
    pricePence: integer('price_pence').notNull(),
    available: boolean('available').notNull().default(true),
    /** When the provider last confirmed this price. */
    priceCheckedAt: at('price_checked_at').notNull(),
    /** 'demo' marks invented prices. */
    source: text('source').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('supermarket_products_external_idx').on(t.supermarketId, t.externalId),
    // A supermarket has at most one listing per canonical product.
    uniqueIndex('supermarket_products_product_idx').on(t.productId, t.supermarketId),
    index('supermarket_products_gtin_idx').on(t.gtin),
    check('supermarket_products_price_positive', sql`${t.pricePence} > 0`),
  ],
);

/** A row is added only when price or availability changes. */
export const priceHistory = pgTable(
  'price_history',
  {
    id: id(),
    supermarketProductId: uuid('supermarket_product_id').notNull().references(() => supermarketProducts.id, { onDelete: 'cascade' }),
    pricePence: integer('price_pence').notNull(),
    available: boolean('available').notNull(),
    recordedAt: at('recorded_at').notNull(),
  },
  (t) => [index('price_history_listing_idx').on(t.supermarketProductId, t.recordedAt)],
);

export const promotions = pgTable(
  'promotions',
  {
    id: id(),
    supermarketProductId: uuid('supermarket_product_id').notNull().references(() => supermarketProducts.id, { onDelete: 'cascade' }),
    kind: promotionKindEnum('kind').notNull(),
    /** Items in the bundle. 1 for a plain price offer. */
    quantity: integer('quantity').notNull().default(1),
    /** Bundle total, or the offer price per item. */
    pence: integer('pence').notNull(),
    loyaltyOnly: boolean('loyalty_only').notNull().default(false),
    label: text('label').notNull(),
    endsAt: at('ends_at'),
  },
  (t) => [
    index('promotions_listing_idx').on(t.supermarketProductId),
    check('promotions_valid', sql`${t.pence} > 0 and ${t.quantity} > 0`),
  ],
);

/** Links a canonical product to a listing that is, or might be, the same or comparable. */
export const productMatches = pgTable(
  'product_matches',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    supermarketProductId: uuid('supermarket_product_id').notNull().references(() => supermarketProducts.id, { onDelete: 'cascade' }),
    tier: tierEnum('tier').notNull(),
    status: matchStatusEnum('status').notNull(),
    confidence: doublePrecision('confidence').notNull(),
    reasons: jsonb('reasons').$type<string[]>().notNull().default([]),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: at('reviewed_at'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('product_matches_pair_idx').on(t.productId, t.supermarketProductId),
    index('product_matches_status_idx').on(t.status),
    index('product_matches_listing_idx').on(t.supermarketProductId),
    check('product_matches_confidence', sql`${t.confidence} between 0 and 1`),
  ],
);

// ---- Shopping ----

export const shoppingLists = pgTable(
  'shopping_lists',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [index('shopping_lists_user_idx').on(t.userId)],
);

export const shoppingListItems = pgTable(
  'shopping_list_items',
  {
    listId: uuid('list_id').notNull().references(() => shoppingLists.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').notNull().references(() => products.id),
    quantity: integer('quantity').notNull(),
    addedAt: at('added_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.listId, t.productId] }),
    check('shopping_list_items_quantity', sql`${t.quantity} between 1 and 99`),
  ],
);

export const optimizationResults = pgTable(
  'optimization_results',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    listId: uuid('list_id').references(() => shoppingLists.id, { onDelete: 'set null' }),
    listName: text('list_name').notNull(),
    settings: jsonb('settings').notNull(),
    result: jsonb('result').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('optimization_results_user_idx').on(t.userId, t.createdAt)],
);

export const extensionTransfers = pgTable(
  'extension_transfers',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    optimizationResultId: uuid('optimization_result_id').notNull().references(() => optimizationResults.id, { onDelete: 'cascade' }),
    supermarketId: text('supermarket_id').notNull().references(() => supermarkets.id),
    items: jsonb('items').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('extension_transfers_user_idx').on(t.userId)],
);

// ---- Operations ----

export const integrationRuns = pgTable(
  'integration_runs',
  {
    id: id(),
    supermarketId: text('supermarket_id').notNull().references(() => supermarkets.id),
    source: text('source').notNull(),
    status: runStatusEnum('status').notNull(),
    received: integer('received').notNull().default(0),
    created: integer('created').notNull().default(0),
    priceChanges: integer('price_changes').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    error: text('error'),
    startedAt: at('started_at').notNull().defaultNow(),
    finishedAt: at('finished_at'),
  },
  (t) => [index('integration_runs_store_idx').on(t.supermarketId, t.startedAt)],
);

export const integrationLogs = pgTable(
  'integration_logs',
  {
    id: id(),
    runId: uuid('run_id').references(() => integrationRuns.id, { onDelete: 'cascade' }),
    level: logLevelEnum('level').notNull(),
    /** Which part of the system wrote it, for example 'sync' or 'admin'. */
    area: text('area').notNull(),
    message: text('message').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('integration_logs_created_idx').on(t.createdAt)],
);
