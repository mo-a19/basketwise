import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import { AuthService } from '../auth/auth.service.ts';
import { Allow, CurrentUser, type AuthedRequest, type User } from '../auth/guards.ts';
import { Id } from '../catalogue/catalogue.controller.ts';
import { RateLimiter, Zod } from '../common/http.ts';
import { DB, type Db } from '../db/client.ts';
import { extensionSessions } from '../db/schema.ts';
import { MAX_LINES, ShoppingService } from './shopping.service.ts';

const name = z.string().trim().min(1, 'Give the list a name').max(80);
const item = z.object({ productId: Id, quantity: z.number().int().min(1).max(99) });
const items = z.array(item).max(MAX_LINES, `A basket can hold up to ${MAX_LINES} products`);
const CreateList = z.object({ name, items: items.default([]) });
const RenameList = z.object({ name });
const SetQuantity = z.object({ quantity: z.number().int().min(0).max(99) });
const Settings = z.object({
  loyaltyStoreIds: z.array(z.string().max(40)).max(20).default([]),
  allowEquivalents: z.boolean().default(true),
  delivery: z.boolean().default(true),
  maxStores: z.number().int().min(1).max(4).default(2),
});
const OptimiseBasket = z.object({ items: items.min(1, 'Add something to the basket first'), settings: Settings.prefault({}) });
const Pair = z.object({ code: z.string().min(1).max(20) });
const Transfer = z.object({
  planId: Id,
  storeId: z.string().max(40),
  items: z.array(z.object({ listingId: Id, status: z.enum(['added', 'failed', 'skipped']), note: z.string().max(200).optional() })).min(1).max(MAX_LINES),
});

@Controller('lists')
export class ListsController {
  constructor(@Inject(ShoppingService) private readonly shopping: ShoppingService) {}

  @Get()
  async all(@CurrentUser() user: User) {
    return { lists: await this.shopping.lists(user.id) };
  }

  @Post()
  create(@CurrentUser() user: User, @Body(new Zod(CreateList)) body: z.output<typeof CreateList>) {
    return this.shopping.createList(user.id, body.name, body.items);
  }

  @Get(':id')
  one(@CurrentUser() user: User, @Param('id', new Zod(Id)) id: string) {
    return this.shopping.list(user.id, id);
  }

  @Patch(':id')
  rename(@CurrentUser() user: User, @Param('id', new Zod(Id)) id: string, @Body(new Zod(RenameList)) body: z.output<typeof RenameList>) {
    return this.shopping.renameList(user.id, id, body.name);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: User, @Param('id', new Zod(Id)) id: string) {
    return this.shopping.deleteList(user.id, id);
  }

  @Put(':id/items/:productId')
  setItem(
    @CurrentUser() user: User,
    @Param('id', new Zod(Id)) id: string,
    @Param('productId', new Zod(Id)) productId: string,
    @Body(new Zod(SetQuantity)) body: z.output<typeof SetQuantity>,
  ) {
    return this.shopping.setItem(user.id, id, { productId, quantity: body.quantity });
  }

  @Post(':id/optimise')
  @HttpCode(200)
  optimise(@CurrentUser() user: User, @Param('id', new Zod(Id)) id: string, @Body(new Zod(Settings)) settings: z.output<typeof Settings>) {
    return this.shopping.optimiseList(user.id, id, settings);
  }
}

@Controller('optimise')
export class OptimiseController {
  constructor(
    @Inject(ShoppingService) private readonly shopping: ShoppingService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  /** Works without an account. Nothing is saved. */
  @Allow('public')
  @Post()
  @HttpCode(200)
  run(@Req() req: Request, @Body(new Zod(OptimiseBasket)) body: z.output<typeof OptimiseBasket>) {
    this.limiter.check(`optimise:${req.ip}`, 60, 60_000);
    return this.shopping.optimise(body.items, body.settings);
  }
}

@Controller('extension')
export class ExtensionController {
  constructor(
    @Inject(ShoppingService) private readonly shopping: ShoppingService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(DB) private readonly db: Db,
  ) {}

  @Allow('public')
  @Post('pair')
  @HttpCode(200)
  async pair(@Req() req: Request, @Body(new Zod(Pair)) body: z.output<typeof Pair>) {
    this.limiter.check(`pair:${req.ip}`, 10, 15 * 60_000);
    return { token: await this.auth.pairExtension(body.code) };
  }

  @Allow('extension')
  @Get('plans')
  async plans(@CurrentUser() user: User) {
    return { plans: await this.shopping.plans(user.id) };
  }

  @Allow('extension')
  @Post('transfers')
  transfer(@CurrentUser() user: User, @Body(new Zod(Transfer)) body: z.output<typeof Transfer>) {
    return this.shopping.recordTransfer(user.id, body);
  }

  @Allow('extension')
  @Delete('session')
  @HttpCode(204)
  async unpair(@Req() req: AuthedRequest) {
    await this.db.delete(extensionSessions).where(eq(extensionSessions.tokenHash, req.extensionTokenHash!));
  }
}
