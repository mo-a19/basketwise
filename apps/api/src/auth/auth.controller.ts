import { Body, Controller, Delete, Get, HttpCode, Inject, Patch, Post, Req, Res } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ApiError, RateLimiter, Zod } from '../common/http.ts';
import { DB, type Db } from '../db/client.ts';
import { supermarkets, users } from '../db/schema.ts';
import { ENV, type Env } from '../env.ts';
import { AuthService, SESSION_MS } from './auth.service.ts';
import { Allow, CurrentUser, readCookie, SESSION_COOKIE, type User } from './guards.ts';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'));
const password = z.string().min(10, 'Use at least 10 characters').max(200);
const existingPassword = z.string().min(1, 'Enter your password').max(200);
const name = z.string().trim().min(1, 'Enter your name').max(80);
const RegisterBody = z.object({ email, name, password });
const LoginBody = z.object({ email, password: existingPassword });
const EmailBody = z.object({ email });
const TokenBody = z.object({ token: z.string().min(1).max(200) });
const ResetBody = TokenBody.extend({ password });
const ProfileBody = z.object({ name: name.optional(), loyaltyStoreIds: z.array(z.string().max(40)).max(20).optional() });
const ChangePasswordBody = z.object({ currentPassword: existingPassword, newPassword: password });
const DeleteBody = z.object({ password: existingPassword });

const publicUser = (u: User) => ({ id: u.id, email: u.email, name: u.name, role: u.role, loyaltyStoreIds: u.loyaltyStoreIds });
const MIN = 60_000;

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Allow('public')
  @Post('register')
  @HttpCode(202)
  async register(@Req() req: Request, @Body(new Zod(RegisterBody)) body: z.output<typeof RegisterBody>) {
    this.limiter.check(`register:${req.ip}`, 10, 60 * MIN);
    await this.auth.register(body);
    // The same words for a new and a registered address, so nobody can find out who has an account.
    if (this.env.SKIP_EMAIL_CONFIRMATION) return { message: 'You can sign in now. If you already had an account, its password has not changed.' };
    return { message: 'Check your email to finish setting up your account.' };
  }

  @Allow('public')
  @Post('resend-verification')
  @HttpCode(202)
  async resend(@Req() req: Request, @Body(new Zod(EmailBody)) body: z.output<typeof EmailBody>) {
    this.limitMail(req, body.email);
    await this.auth.resendVerification(body.email);
    return { message: 'If that address needs confirming, we have sent a new link.' };
  }

  @Allow('public')
  @Post('verify-email')
  @HttpCode(200)
  async verify(@Body(new Zod(TokenBody)) body: z.output<typeof TokenBody>) {
    await this.auth.verifyEmail(body.token);
    return { message: 'Your email address is confirmed. You can sign in now.' };
  }

  @Allow('public')
  @Post('login')
  @HttpCode(200)
  async login(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body(new Zod(LoginBody)) body: z.output<typeof LoginBody>,
  ) {
    this.limiter.check(`login-ip:${req.ip}`, 30, 15 * MIN);
    this.limiter.check(`login:${body.email}`, 10, 15 * MIN);
    const { user, token } = await this.auth.login(body.email, body.password);
    res.cookie(SESSION_COOKIE, token, { ...this.cookie(), maxAge: SESSION_MS });
    return { user: publicUser(user) };
  }

  @Allow('public')
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await this.auth.logout(token);
    res.clearCookie(SESSION_COOKIE, this.cookie());
  }

  @Allow('public')
  @Post('forgot-password')
  @HttpCode(202)
  async forgot(@Req() req: Request, @Body(new Zod(EmailBody)) body: z.output<typeof EmailBody>) {
    this.limitMail(req, body.email);
    if (this.env.SKIP_EMAIL_CONFIRMATION) return { message: 'This demo does not send email, so passwords cannot be reset here. You can create a new account instead.' };
    await this.auth.forgotPassword(body.email);
    return { message: 'If there is an account for that address, we have sent a reset link.' };
  }

  @Allow('public')
  @Post('reset-password')
  @HttpCode(200)
  async reset(@Req() req: Request, @Body(new Zod(ResetBody)) body: z.output<typeof ResetBody>) {
    this.limiter.check(`reset:${req.ip}`, 20, 60 * MIN);
    await this.auth.resetPassword(body.token, body.password);
    return { message: 'Your password has been changed. Sign in with the new one.' };
  }

  /** Returns null when signed out, so the site can ask without causing an error. */
  @Allow('public')
  @Get('me')
  me(@CurrentUser() user: User | undefined) {
    return { user: user ? publicUser(user) : null };
  }

  @Patch('me')
  async update(@CurrentUser() user: User, @Body(new Zod(ProfileBody)) body: z.output<typeof ProfileBody>) {
    const ids = [...new Set(body.loyaltyStoreIds ?? [])];
    if (ids.length) {
      const known = await this.db.select({ id: supermarkets.id }).from(supermarkets).where(inArray(supermarkets.id, ids));
      if (known.length !== ids.length) throw new ApiError(400, 'invalid_input', 'Unknown supermarket');
    }
    const set = { ...(body.name && { name: body.name }), ...(body.loyaltyStoreIds && { loyaltyStoreIds: ids }) };
    if (!Object.keys(set).length) return { user: publicUser(user) };
    const [updated] = await this.db.update(users).set(set).where(eq(users.id, user.id)).returning();
    return { user: publicUser(updated!) };
  }

  @Post('change-password')
  @HttpCode(204)
  async changePassword(@Req() req: Request, @CurrentUser() user: User, @Body(new Zod(ChangePasswordBody)) body: z.output<typeof ChangePasswordBody>) {
    this.limiter.check(`password:${user.id}`, 10, 15 * MIN);
    await this.auth.changePassword(user, body.currentPassword, body.newPassword, readCookie(req, SESSION_COOKIE)!);
  }

  @Delete('me')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Res({ passthrough: true }) res: Response, @Body(new Zod(DeleteBody)) body: z.output<typeof DeleteBody>) {
    this.limiter.check(`password:${user.id}`, 10, 15 * MIN);
    await this.auth.deleteAccount(user, body.password);
    res.clearCookie(SESSION_COOKIE, this.cookie());
  }

  @Post('extension-code')
  async extensionCode(@CurrentUser() user: User) {
    return { code: await this.auth.pairingCode(user), expiresInMinutes: 10 };
  }

  private limitMail(req: Request, address: string): void {
    this.limiter.check(`mail-ip:${req.ip}`, 20, 60 * MIN);
    this.limiter.check(`mail:${address}`, 5, 60 * MIN);
  }

  private cookie() {
    return { httpOnly: true, sameSite: 'lax' as const, secure: this.env.WEB_ORIGIN.startsWith('https://'), path: '/' };
  }
}
