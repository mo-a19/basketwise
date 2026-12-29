import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AdminController } from './admin/admin.controller.ts';
import { DemoAdapter } from './adapters/demo.adapter.ts';
import { FeedAdapter } from './adapters/feed.adapter.ts';
import { ADAPTERS, type StoreAdapter } from './adapters/types.ts';
import { AssistantController } from './assistant/assistant.controller.ts';
import { AssistantService } from './assistant/assistant.service.ts';
import { AuthController } from './auth/auth.controller.ts';
import { AuthService } from './auth/auth.service.ts';
import { AuthGuard } from './auth/guards.ts';
import { Mailer } from './auth/mailer.ts';
import { CatalogueController } from './catalogue/catalogue.controller.ts';
import { CatalogueService } from './catalogue/catalogue.service.ts';
import { MatchingService } from './catalogue/matching.service.ts';
import { SyncService } from './catalogue/sync.service.ts';
import { ErrorFilter, GlobalLimitGuard, RateLimiter } from './common/http.ts';
import { SystemLog } from './common/log.ts';
import { DB, type Db } from './db/client.ts';
import { ENV, type Env } from './env.ts';
import { ExtensionController, ListsController, OptimiseController } from './shopping/shopping.controller.ts';
import { ShoppingService } from './shopping/shopping.service.ts';

export function createAdapters(env: Env): StoreAdapter[] {
  if (env.CATALOGUE_SOURCE === 'demo') return [new DemoAdapter('tesco'), new DemoAdapter('sainsburys')];
  return [new FeedAdapter('tesco', env.FEED_URL_TESCO, env.FEED_TOKEN), new FeedAdapter('sainsburys', env.FEED_URL_SAINSBURYS, env.FEED_TOKEN)];
}

@Module({})
export class AppModule {
  static create(env: Env, db: Db, adapters: StoreAdapter[]): DynamicModule {
    return {
      module: AppModule,
      controllers: [AuthController, CatalogueController, ListsController, OptimiseController, ExtensionController, AssistantController, AdminController],
      providers: [
        { provide: ENV, useValue: env },
        { provide: DB, useValue: db },
        { provide: ADAPTERS, useValue: adapters },
        RateLimiter, SystemLog, Mailer, AuthService, CatalogueService, MatchingService, SyncService, ShoppingService, AssistantService,
        // Guards run in this order: rate limit first, then sign-in.
        { provide: APP_GUARD, useFactory: (l: RateLimiter) => new GlobalLimitGuard(l), inject: [RateLimiter] },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    };
  }
}

export async function createApp(env: Env, db: Db, adapters = createAdapters(env)): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.create(env, db, adapters), {
    logger: env.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'],
    abortOnError: false,
  });
  app.setGlobalPrefix('api');
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  await app.get(SyncService).prepare();
  return app;
}
