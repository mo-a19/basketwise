import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.ts';
import { startApi, type Api } from './helpers.ts';

let api: Api;
beforeAll(async () => void (api = await startApi()));
afterAll(() => api.stop());

const password = 'correct horse battery';

describe('accounts', () => {
  it('needs a confirmed email before signing in', async () => {
    const c = api.client();
    expect((await c.post('/auth/register', { email: 'New@Example.com ', name: 'New', password })).status).toBe(202);
    expect((await c.post('/auth/login', { email: 'new@example.com', password })).body.error.code).toBe('unverified');
    const token = api.linkToken('new@example.com');
    expect((await c.post('/auth/verify-email', { token })).status).toBe(200);
    expect((await c.post('/auth/verify-email', { token })).status).toBe(400);
    const login = await c.post('/auth/login', { email: 'new@example.com', password });
    expect(login.status).toBe(200);
    expect(login.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(login.headers.get('set-cookie')).toMatch(/SameSite=Lax/i);
    expect(JSON.stringify(login.body)).not.toContain('scrypt');
    expect((await c.get('/auth/me')).body.user.email).toBe('new@example.com');
  });

  it('answers the same for a new and a registered address', async () => {
    await api.signUp('taken@example.com');
    const a = await api.client().post('/auth/register', { email: 'taken@example.com', name: 'X', password });
    const b = await api.client().post('/auth/register', { email: 'fresh@example.com', name: 'X', password });
    expect([a.status, a.body]).toEqual([b.status, b.body]);
    // Registering again must not change the existing password.
    await api.client().post('/auth/register', { email: 'taken@example.com', name: 'X', password: 'attacker password' });
    expect((await api.client().post('/auth/login', { email: 'taken@example.com', password: 'attacker password' })).status).toBe(401);
  });

  it('rejects weak input with a readable message', async () => {
    const r = await api.client().post('/auth/register', { email: 'nope', name: '', password: 'short' });
    expect(r.status).toBe(400);
    expect(r.body.error.details.map((d: { field: string }) => d.field).sort()).toEqual(['email', 'name', 'password']);
  });

  it('resets a password once and signs out other devices', async () => {
    const c = await api.signUp('reset@example.com');
    await api.client().post('/auth/forgot-password', { email: 'reset@example.com' });
    const token = api.linkToken('reset@example.com');
    expect((await api.client().post('/auth/reset-password', { token, password: 'a brand new password' })).status).toBe(200);
    expect((await api.client().post('/auth/reset-password', { token, password: 'another password!' })).status).toBe(400);
    expect((await c.get('/auth/me')).body.user).toBeNull();
    expect((await api.client().post('/auth/login', { email: 'reset@example.com', password })).status).toBe(401);
    expect((await api.client().post('/auth/login', { email: 'reset@example.com', password: 'a brand new password' })).status).toBe(200);
  });

  it('does not reveal whether an address exists when resetting', async () => {
    const before = api.mails.length;
    expect((await api.client().post('/auth/forgot-password', { email: 'nobody@example.com' })).status).toBe(202);
    expect(api.mails.length).toBe(before);
  });

  it('changes password, keeps this device, and signs out', async () => {
    const c = await api.signUp('change@example.com');
    expect((await c.post('/auth/change-password', { currentPassword: 'wrong', newPassword: 'the next password' })).status).toBe(400);
    expect((await c.post('/auth/change-password', { currentPassword: password, newPassword: 'the next password' })).status).toBe(204);
    expect((await c.get('/auth/me')).body.user).not.toBeNull();
    await c.post('/auth/logout');
    expect((await c.get('/auth/me')).body.user).toBeNull();
  });

  it('saves the profile and deletes the account', async () => {
    const c = await api.signUp('profile@example.com');
    expect((await c.patch('/auth/me', { name: 'Sam', loyaltyStoreIds: ['tesco'] })).body.user).toMatchObject({ name: 'Sam', loyaltyStoreIds: ['tesco'] });
    expect((await c.patch('/auth/me', { loyaltyStoreIds: ['nowhere'] })).status).toBe(400);
    expect((await c.del('/auth/me', { password: 'wrong' })).status).toBe(400);
    expect((await c.del('/auth/me', { password })).status).toBe(204);
    expect((await api.client().post('/auth/login', { email: 'profile@example.com', password })).status).toBe(401);
  });

  it('blocks requests from other sites', async () => {
    const c = await api.signUp('csrf@example.com');
    expect((await c.post('/lists', { name: 'x' }, { origin: 'https://evil.example' })).body.error.code).toBe('bad_origin');
    expect((await api.client().post('/auth/login', { email: 'csrf@example.com', password }, { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('limits repeated sign-in attempts', async () => {
    await api.signUp('brute@example.com');
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await api.client().post('/auth/login', { email: 'brute@example.com', password: `guess ${i}` })).status);
    expect(codes.at(-1)).toBe(429);
  });

  it('keeps shoppers out of the admin area', async () => {
    expect((await api.client().get('/admin/overview')).status).toBe(401);
    // A second API, because this one has reached its sign-in limit.
    const other = await startApi();
    try {
      expect((await (await other.signUp('shopper@example.com')).get('/admin/overview')).status).toBe(403);
      expect((await (await other.signUp('admin@example.com')).get('/admin/overview')).status).toBe(200);
    } finally {
      await other.stop();
    }
  });
});

describe('private demo without email', () => {
  it('lets a new account sign in straight away, and gives nobody extra rights', async () => {
    const demo = await startApi({ SKIP_EMAIL_CONFIRMATION: 'true' });
    try {
      const c = demo.client();
      const first = await c.post('/auth/register', { email: 'visitor@example.com', name: 'Visitor', password });
      expect(first.status).toBe(202);
      expect(first.body.message).toMatch(/sign in now/);
      expect((await c.post('/auth/login', { email: 'visitor@example.com', password })).status).toBe(200);
      expect((await c.get('/lists')).status).toBe(200);

      // Registering again says the same and must not change the password.
      const again = await demo.client().post('/auth/register', { email: 'visitor@example.com', name: 'X', password: 'attacker password' });
      expect(again.body).toEqual(first.body);
      expect((await demo.client().post('/auth/login', { email: 'visitor@example.com', password: 'attacker password' })).status).toBe(401);

      // Admin rights still need a confirmed address.
      const admin = demo.client();
      await admin.post('/auth/register', { email: 'admin@example.com', name: 'Not the admin', password });
      expect((await admin.post('/auth/login', { email: 'admin@example.com', password })).status).toBe(200);
      expect((await admin.get('/admin/overview')).status).toBe(403);

      expect((await c.post('/auth/forgot-password', { email: 'visitor@example.com' })).body.message).toMatch(/does not send email/);
    } finally {
      await demo.stop();
    }
  });
});

describe('configuration', () => {
  const live = {
    NODE_ENV: 'production', DATABASE_URL: 'postgres://x', CATALOGUE_SOURCE: 'feed', FEED_LICENCE_CONFIRMED: 'true', SMTP_URL: 'smtp://x', WEB_ORIGIN: 'https://example.com',
  };
  it('accepts a complete production set-up', () => expect(loadEnv(live).NODE_ENV).toBe('production'));
  it('refuses demo prices in production', () => expect(() => loadEnv({ ...live, CATALOGUE_SOURCE: 'demo' })).toThrow(/invented/));
  it('refuses to skip email confirmation in production', () => expect(() => loadEnv({ ...live, SKIP_EMAIL_CONFIRMATION: 'true' })).toThrow(/confirmed/));
  it('refuses an unconfirmed data licence', () => expect(() => loadEnv({ ...live, FEED_LICENCE_CONFIRMED: '' })).toThrow(/licence/));
});
