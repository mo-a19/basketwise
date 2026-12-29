import { createParamDecorator, Inject, Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, gt } from 'drizzle-orm';
import type { Request } from 'express';
import { ApiError } from '../common/http.ts';
import { DB, type Db } from '../db/client.ts';
import { extensionSessions, sessions, users } from '../db/schema.ts';
import { ENV, type Env } from '../env.ts';
import { hashToken } from './crypto.ts';

export type User = typeof users.$inferSelect;
export type Access = 'public' | 'user' | 'admin' | 'extension';
export type AuthedRequest = Request & { user?: User; extensionTokenHash?: string };

export const SESSION_COOKIE = 'bw_session';

/** Every route needs a signed-in user unless it says otherwise. */
export const Allow = (access: Access) => SetMetadata('access', access);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user as User);

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<Access | undefined>('access', [ctx.getHandler(), ctx.getClass()]) ?? 'user';
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (access === 'extension') return this.extension(req);

    const token = readCookie(req, SESSION_COOKIE);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) this.checkOrigin(req.headers.origin, token !== null);
    if (token) {
      const [row] = await this.db
        .select({ user: users })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date())));
      req.user = row?.user;
    }
    if (access === 'public') return true;
    if (!req.user) throw new ApiError(401, 'signed_out', 'Please sign in');
    if (access === 'admin' && req.user.role !== 'admin') throw new ApiError(403, 'forbidden', 'Administrators only');
    return true;
  }

  /** Stops other sites from using a visitor's cookie or signing them in. */
  private checkOrigin(origin: string | undefined, hasCookie: boolean): void {
    if (origin === this.env.WEB_ORIGIN) return;
    // Scripts and the extension send no cookie, so there is nothing to abuse.
    const cookieless = !hasCookie && (!origin || origin.startsWith('chrome-extension://'));
    if (!cookieless) throw new ApiError(403, 'bad_origin', 'This request came from an unexpected site');
  }

  private async extension(req: AuthedRequest): Promise<boolean> {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new ApiError(401, 'not_paired', 'Connect the extension to your account');
    const tokenHash = hashToken(token);
    const [row] = await this.db
      .update(extensionSessions)
      .set({ lastUsedAt: new Date() })
      .where(and(eq(extensionSessions.tokenHash, tokenHash), gt(extensionSessions.expiresAt, new Date())))
      .returning({ userId: extensionSessions.userId });
    if (!row) throw new ApiError(401, 'not_paired', 'Connect the extension to your account');
    [req.user] = await this.db.select().from(users).where(eq(users.id, row.userId));
    req.extensionTokenHash = tokenHash;
    return true;
  }
}
