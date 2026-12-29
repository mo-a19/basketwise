import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { z } from 'zod';
import { Allow } from '../auth/guards.ts';
import { Zod } from '../common/http.ts';
import { ENV, type Env } from '../env.ts';
import { CatalogueService } from './catalogue.service.ts';

const SearchParams = z.object({
  q: z.string().trim().max(100).default(''),
  category: z.string().max(60).optional(),
  sort: z.enum(['relevance', 'price', 'unit_price', 'name']).default('relevance'),
  page: z.coerce.number().int().min(1).max(500).default(1),
  perPage: z.coerce.number().int().min(1).max(50).default(24),
});
export const Id = z.uuid('Not a valid id');

@Allow('public')
@Controller()
export class CatalogueController {
  constructor(
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('health')
  health() {
    return { status: 'ok' };
  }

  /** Everything the site needs once: stores, categories, and whether prices are invented. */
  @Get('catalogue')
  async catalogueInfo() {
    const [stores, categories] = await Promise.all([this.catalogue.stores(), this.catalogue.categories()]);
    return { stores, categories, demo: this.env.CATALOGUE_SOURCE === 'demo', aiList: this.env.ANTHROPIC_API_KEY !== '', staleAfterHours: this.env.PRICE_STALE_HOURS };
  }

  @Get('products')
  search(@Query(new Zod(SearchParams)) query: z.output<typeof SearchParams>) {
    return this.catalogue.search(query);
  }

  @Get('products/:id')
  product(@Param('id', new Zod(Id)) id: string) {
    return this.catalogue.product(id);
  }
}
