import {
  Catch, HttpException, Injectable, Logger,
  type ArgumentsHost, type CanActivate, type ExceptionFilter, type ExecutionContext, type PipeTransform,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { z } from 'zod';

/** An error whose message is safe to show to the user. */
export class ApiError extends HttpException {
  constructor(status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message, status);
  }
}
export const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found`);

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('HTTP');

  catch(err: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    if (res.headersSent) return;
    if (err instanceof ApiError) {
      res.status(err.getStatus()).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    // body-parser and Nest errors carry a client-side status.
    const status = err instanceof HttpException ? err.getStatus() : Number((err as { status?: number })?.status) || 500;
    if (status < 500) {
      const missing = status === 404;
      res.status(status).json({ error: { code: missing ? 'not_found' : 'bad_request', message: missing ? 'Not found' : 'The request could not be read' } });
      return;
    }
    const req = http.getRequest<Request>();
    this.log.error(`${req.method} ${req.path}: ${err instanceof Error ? err.stack : String(err)}`);
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong. Please try again.' } });
  }
}

/** Validates and converts a body, query or parameter. */
export class Zod<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.output<T> {
    const parsed = this.schema.safeParse(value ?? {});
    if (parsed.success) return parsed.data;
    const issues = parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    throw new ApiError(400, 'invalid_input', issues[0]?.message ?? 'Invalid input', issues);
  }
}

/** Fixed-window counter held in memory. Correct for a single API process. */
@Injectable()
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  check(key: string, limit: number, windowMs: number): void {
    const now = Date.now();
    if (this.hits.size > 50_000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }
    if (++entry.count > limit) {
      const seconds = Math.ceil((entry.resetAt - now) / 1000);
      throw new ApiError(429, 'rate_limited', `Too many attempts. Try again in ${seconds} seconds.`);
    }
  }
}

/** General limit for every route. Auth routes add tighter ones. */
export class GlobalLimitGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<Request>();
    this.limiter.check(`all:${req.ip}`, 600, 60_000);
    return true;
  }
}
