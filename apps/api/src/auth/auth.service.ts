import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, lt, ne } from 'drizzle-orm';
import { ApiError } from '../common/http.ts';
import { DB, type Db } from '../db/client.ts';
import { authTokens, extensionSessions, sessions, users } from '../db/schema.ts';
import { ENV, type Env } from '../env.ts';
import { DUMMY_HASH, hashPassword, hashToken, newPairingCode, newToken, verifyPassword } from './crypto.ts';
import type { User } from './guards.ts';
import { Mailer } from './mailer.ts';

const HOUR = 3_600_000;
export const SESSION_MS = 30 * 24 * HOUR;
type TokenKind = 'verify_email' | 'reset_password' | 'pair_extension';

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(Mailer) private readonly mailer: Mailer,
  ) {}

  /** Behaves the same whether or not the address is already registered. */
  async register(input: { email: string; name: string; password: string }): Promise<void> {
    const passwordHash = await hashPassword(input.password);
    const [created] = await this.db
      .insert(users)
      .values({ email: input.email, name: input.name, passwordHash })
      .onConflictDoNothing()
      .returning();
    if (this.env.SKIP_EMAIL_CONFIRMATION) return;
    if (created) return this.sendVerification(created);
    const existing = await this.byEmail(input.email);
    if (existing && !existing.emailVerifiedAt) return this.sendVerification(existing);
    await this.mailer.send({
      to: input.email,
      subject: 'You already have a Basketwise account',
      text: `Someone tried to register with this address, which already has an account.\n\nSign in: ${this.env.WEB_ORIGIN}/login\nForgotten your password? ${this.env.WEB_ORIGIN}/forgot-password`,
    });
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.byEmail(email);
    if (user && !user.emailVerifiedAt) await this.sendVerification(user);
  }

  async verifyEmail(token: string): Promise<void> {
    const userId = await this.consume(token, 'verify_email');
    const [user] = await this.db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, userId)).returning();
    if (user && this.env.ADMIN_EMAILS.includes(user.email)) {
      await this.db.update(users).set({ role: 'admin' }).where(eq(users.id, userId));
    }
  }

  async login(email: string, password: string): Promise<{ user: User; token: string }> {
    const user = await this.byEmail(email);
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw new ApiError(401, 'bad_credentials', 'Email or password is incorrect');
    if (!user.emailVerifiedAt && !this.env.SKIP_EMAIL_CONFIRMATION) throw new ApiError(403, 'unverified', 'Confirm your email address first. Check your inbox for the link.');
    await this.db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
    const token = newToken();
    await this.db.insert(sessions).values({ tokenHash: hashToken(token), userId: user.id, expiresAt: new Date(Date.now() + SESSION_MS) });
    return { user, token };
  }

  async logout(token: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }

  async forgotPassword(email: string): Promise<void> {
    const user = await this.byEmail(email);
    if (!user) return;
    const token = await this.issue(user.id, 'reset_password', HOUR);
    await this.mailer.send({
      to: user.email,
      subject: 'Reset your Basketwise password',
      text: `Choose a new password here. The link works for one hour.\n\n${this.env.WEB_ORIGIN}/reset-password?token=${token}\n\nIf you did not ask for this, you can ignore this email.`,
    });
  }

  /** Signs out every device, because the old password may have been stolen. */
  async resetPassword(token: string, password: string): Promise<void> {
    const userId = await this.consume(token, 'reset_password');
    const passwordHash = await hashPassword(password);
    await this.db.update(users).set({ passwordHash }).where(eq(users.id, userId));
    await this.revokeAll(userId);
  }

  async changePassword(user: User, current: string, next: string, keepToken: string): Promise<void> {
    if (!(await verifyPassword(current, user.passwordHash))) throw new ApiError(400, 'bad_credentials', 'Current password is incorrect');
    await this.db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, user.id));
    await this.revokeAll(user.id, hashToken(keepToken));
  }

  async deleteAccount(user: User, password: string): Promise<void> {
    if (!(await verifyPassword(password, user.passwordHash))) throw new ApiError(400, 'bad_credentials', 'Password is incorrect');
    await this.db.delete(users).where(eq(users.id, user.id));
  }

  pairingCode(user: User): Promise<string> {
    return this.issue(user.id, 'pair_extension', HOUR / 6, newPairingCode());
  }

  async pairExtension(code: string): Promise<string> {
    const userId = await this.consume(code.toUpperCase().replace(/[\s-]/g, ''), 'pair_extension');
    const token = newToken();
    await this.db.insert(extensionSessions).values({ tokenHash: hashToken(token), userId, expiresAt: new Date(Date.now() + SESSION_MS) });
    return token;
  }

  private async byEmail(email: string): Promise<User | undefined> {
    return (await this.db.select().from(users).where(eq(users.email, email)))[0];
  }

  private async sendVerification(user: User): Promise<void> {
    const token = await this.issue(user.id, 'verify_email', 24 * HOUR);
    await this.mailer.send({
      to: user.email,
      subject: 'Confirm your Basketwise email address',
      text: `Hello ${user.name},\n\nConfirm your address to finish setting up your account. The link works for 24 hours.\n\n${this.env.WEB_ORIGIN}/verify-email?token=${token}`,
    });
  }

  /** Issuing a new token cancels earlier ones of the same kind. */
  private async issue(userId: string, kind: TokenKind, ttlMs: number, token = newToken()): Promise<string> {
    await this.db.delete(authTokens).where(and(eq(authTokens.userId, userId), eq(authTokens.kind, kind)));
    await this.db.insert(authTokens).values({ tokenHash: hashToken(token), userId, kind, expiresAt: new Date(Date.now() + ttlMs) });
    return token;
  }

  /** Deleting in one statement means a token can only ever be used once. */
  private async consume(token: string, kind: TokenKind): Promise<string> {
    const [row] = await this.db
      .delete(authTokens)
      .where(and(eq(authTokens.tokenHash, hashToken(token)), eq(authTokens.kind, kind), gt(authTokens.expiresAt, new Date())))
      .returning();
    if (!row) throw new ApiError(400, 'bad_token', kind === 'pair_extension' ? 'That code is wrong or has expired' : 'This link is invalid or has expired');
    return row.userId;
  }

  private async revokeAll(userId: string, exceptHash?: string): Promise<void> {
    const mine = eq(sessions.userId, userId);
    await this.db.delete(sessions).where(exceptHash ? and(mine, ne(sessions.tokenHash, exceptHash)) : mine);
    await this.db.delete(extensionSessions).where(eq(extensionSessions.userId, userId));
  }
}
