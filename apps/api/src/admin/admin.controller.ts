import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { Allow, CurrentUser, type User } from '../auth/guards.ts';
import { Id } from '../catalogue/catalogue.controller.ts';
import { productView } from '../catalogue/catalogue.service.ts';
import { MatchingService } from '../catalogue/matching.service.ts';
import { SyncService } from '../catalogue/sync.service.ts';
import { ApiError, notFound, Zod } from '../common/http.ts';
import { SystemLog } from '../common/log.ts';
import { DB, type Db } from '../db/client.ts';
import { categories, integrationLogs, integrationRuns, productMatches, products, supermarketProducts, supermarkets, users } from '../db/schema.ts';
import { ENV, type Env } from '../env.ts';

const Page = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1), q: z.string().trim().max(100).default('') });
const LogPage = Page.extend({ level: z.enum(['info', 'warn', 'error']).optional() });
const Decision = z.object({ decision: z.enum(['accept', 'reject']) });
const pence = z.number().int().min(0).max(100_000);
const StorePatch = z
  .object({ deliveryPence: pence, minimumPence: pence, smallBasketThresholdPence: pence, smallBasketFeePence: pence, enabled: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
const ProductPatch = z
  .object({ name: z.string().trim().min(1).max(300), description: z.string().trim().max(2000).nullable(), categoryId: z.string().max(60).nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
const CategoryBody = z.object({ name: z.string().trim().min(1).max(60), sortOrder: z.number().int().min(0).max(1000).default(0) });
const Slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lower-case letters, numbers and hyphens').max(60);
const PER_PAGE = 25;
const like = (q: string) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

@Allow('admin')
@Controller('admin')
export class AdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(SyncService) private readonly syncs: SyncService,
    @Inject(MatchingService) private readonly matching: MatchingService,
    @Inject(SystemLog) private readonly log: SystemLog,
  ) {}

  @Get('overview')
  async overview() {
    const stale = new Date(Date.now() - this.env.PRICE_STALE_HOURS * 3_600_000);
    const [[p], [u], [m], stores, runs] = await Promise.all([
      this.db.select({ n: count() }).from(products),
      this.db.select({ n: count() }).from(users),
      this.db.select({ n: count() }).from(productMatches).where(eq(productMatches.status, 'pending')),
      this.db
        .select({
          store: supermarkets,
          listings: count(supermarketProducts.id),
          stale: sql<number>`(count(*) filter (where ${supermarketProducts.priceCheckedAt} < ${stale.toISOString()}::timestamptz))::int`,
          unavailable: sql<number>`(count(*) filter (where not ${supermarketProducts.available}))::int`,
        })
        .from(supermarkets)
        .leftJoin(supermarketProducts, eq(supermarketProducts.supermarketId, supermarkets.id))
        .groupBy(supermarkets.id)
        .orderBy(asc(supermarkets.name)),
      this.db.select().from(integrationRuns).orderBy(desc(integrationRuns.startedAt)).limit(15),
    ]);
    return { products: p!.n, users: u!.n, pendingMatches: m!.n, stores, runs, source: this.env.CATALOGUE_SOURCE };
  }

  @Post('stores/:id/sync')
  @HttpCode(200)
  async sync(@CurrentUser() user: User, @Param('id') id: string) {
    const run = await this.syncs.sync(id);
    await this.log.write('info', 'admin', `${user.email} updated prices for ${id}`);
    return run;
  }

  @Patch('stores/:id')
  async updateStore(@CurrentUser() user: User, @Param('id') id: string, @Body(new Zod(StorePatch)) body: z.output<typeof StorePatch>) {
    const [row] = await this.db.update(supermarkets).set(body).where(eq(supermarkets.id, id)).returning();
    if (!row) throw notFound('Supermarket');
    await this.log.write('info', 'admin', `${user.email} changed ${id}: ${JSON.stringify(body)}`);
    return row;
  }

  @Get('matches')
  async matches(@Query(new Zod(Page)) q: z.output<typeof Page>) {
    const current = alias(products, 'current');
    const where = eq(productMatches.status, 'pending');
    const [items, [total]] = await Promise.all([
      this.db
        .select({
          id: productMatches.id, tier: productMatches.tier, confidence: productMatches.confidence, reasons: productMatches.reasons,
          product: products, listing: supermarketProducts, storeName: supermarkets.name, currentProductName: current.name,
        })
        .from(productMatches)
        .innerJoin(products, eq(products.id, productMatches.productId))
        .innerJoin(supermarketProducts, eq(supermarketProducts.id, productMatches.supermarketProductId))
        .innerJoin(supermarkets, eq(supermarkets.id, supermarketProducts.supermarketId))
        .innerJoin(current, eq(current.id, supermarketProducts.productId))
        .where(where)
        .orderBy(desc(productMatches.confidence), productMatches.id)
        .limit(PER_PAGE)
        .offset((q.page - 1) * PER_PAGE),
      this.db.select({ n: count() }).from(productMatches).where(where),
    ]);
    return { items: items.map((i) => ({ ...i, product: productView(i.product) })), total: total!.n, perPage: PER_PAGE };
  }

  @Post('matches/:id/review')
  @HttpCode(204)
  async review(@CurrentUser() user: User, @Param('id', new Zod(Id)) id: string, @Body(new Zod(Decision)) body: z.output<typeof Decision>) {
    await this.matching.review(id, body.decision, user.id);
    await this.log.write('info', 'admin', `${user.email} chose ${body.decision} for match ${id}`);
  }

  @Get('products')
  async products(@Query(new Zod(Page)) q: z.output<typeof Page>) {
    const where = q.q ? or(ilike(products.name, like(q.q)), ilike(products.brand, like(q.q)), eq(products.gtin, q.q.padStart(14, '0'))) : undefined;
    const [items, [total]] = await Promise.all([
      this.db.select().from(products).where(where).orderBy(asc(products.name), products.id).limit(PER_PAGE).offset((q.page - 1) * PER_PAGE),
      this.db.select({ n: count() }).from(products).where(where),
    ]);
    return { items: items.map(productView), total: total!.n, perPage: PER_PAGE };
  }

  @Patch('products/:id')
  async updateProduct(@CurrentUser() user: User, @Param('id', new Zod(Id)) id: string, @Body(new Zod(ProductPatch)) body: z.output<typeof ProductPatch>) {
    if (body.categoryId) await this.category(body.categoryId);
    const [row] = await this.db.update(products).set({ ...body, updatedAt: new Date() }).where(eq(products.id, id)).returning();
    if (!row) throw notFound('Product');
    await this.log.write('info', 'admin', `${user.email} edited product ${id}`);
    return productView(row);
  }

  /** Creates the category, or updates it if the id is already in use. */
  @Put('categories/:id')
  async saveCategory(@CurrentUser() user: User, @Param('id', new Zod(Slug)) id: string, @Body(new Zod(CategoryBody)) body: z.output<typeof CategoryBody>) {
    const [row] = await this.db.insert(categories).values({ id, ...body }).onConflictDoUpdate({ target: categories.id, set: body }).returning();
    await this.log.write('info', 'admin', `${user.email} saved category ${id}`);
    return row;
  }

  @Get('users')
  async users(@Query(new Zod(Page)) q: z.output<typeof Page>) {
    const where = q.q ? or(ilike(users.email, like(q.q)), ilike(users.name, like(q.q))) : undefined;
    const [items, [total]] = await Promise.all([
      this.db
        .select({ id: users.id, email: users.email, name: users.name, role: users.role, emailVerifiedAt: users.emailVerifiedAt, createdAt: users.createdAt })
        .from(users)
        .where(where)
        .orderBy(desc(users.createdAt), users.id)
        .limit(PER_PAGE)
        .offset((q.page - 1) * PER_PAGE),
      this.db.select({ n: count() }).from(users).where(where),
    ]);
    return { items, total: total!.n, perPage: PER_PAGE };
  }

  @Get('logs')
  async logs(@Query(new Zod(LogPage)) q: z.output<typeof LogPage>) {
    const where = and(q.level ? eq(integrationLogs.level, q.level) : undefined, lt(integrationLogs.createdAt, new Date(Date.now() + 60_000)));
    const [items, [total]] = await Promise.all([
      this.db.select().from(integrationLogs).where(where).orderBy(desc(integrationLogs.createdAt), integrationLogs.id).limit(PER_PAGE).offset((q.page - 1) * PER_PAGE),
      this.db.select({ n: count() }).from(integrationLogs).where(where),
    ]);
    return { items, total: total!.n, perPage: PER_PAGE };
  }

  private async category(id: string): Promise<void> {
    const [row] = await this.db.select({ id: categories.id }).from(categories).where(eq(categories.id, id));
    if (!row) throw new ApiError(400, 'invalid_input', 'Unknown category');
  }
}
