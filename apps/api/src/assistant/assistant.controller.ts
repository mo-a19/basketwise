import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { Allow } from '../auth/guards.ts';
import { ApiError, notFound, RateLimiter, Zod } from '../common/http.ts';
import { ENV, type Env } from '../env.ts';
import { AssistantService } from './assistant.service.ts';

const Note = z.object({ text: z.string().trim().min(3, 'Type a few items or a meal').max(1000, 'Keep it under 1,000 characters') });
const HOUR = 3_600_000;

@Controller('assistant')
export class AssistantController {
  constructor(
    @Inject(AssistantService) private readonly assistant: AssistantService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Works without an account. The note is not saved. Each call costs money, so the limits are tight. */
  @Allow('public')
  @Post('list')
  @HttpCode(200)
  list(@Req() req: Request, @Body(new Zod(Note)) body: z.output<typeof Note>) {
    if (!this.assistant.enabled) throw notFound('Page');
    this.limiter.check(`ai:${req.ip}`, 15, HOUR);
    try {
      this.limiter.check('ai-all', this.env.AI_DAILY_LIMIT, 24 * HOUR);
    } catch {
      throw new ApiError(429, 'ai_limit', 'The AI list has reached its limit for today. Search for products instead.');
    }
    return this.assistant.list(body.text);
  }
}
