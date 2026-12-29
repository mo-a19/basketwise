import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(4000),
    HOST: z.string().default('127.0.0.1'),
    /** PostgreSQL URL. Empty means the built-in PGlite database (development only). */
    DATABASE_URL: z.string().default(''),
    DATABASE_SSL: flag.default(false),
    /** Folder for the built-in database, or 'memory'. */
    PGLITE_DIR: z.string().default('../../.data/pglite'),
    /** Public address of the web app. Used in emails and for the origin check. */
    WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
    /** Trusted proxies in front of the API, so rate limits see the real client. */
    TRUST_PROXY: z.coerce.number().int().min(0).default(1),
    /** Verified accounts with these addresses become administrators. */
    ADMIN_EMAILS: z
      .string()
      .default('')
      .transform((s) => s.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)),
    /** 'demo' uses invented prices. 'feed' reads a licensed provider feed. */
    CATALOGUE_SOURCE: z.enum(['demo', 'feed']).default('demo'),
    FEED_URL_TESCO: z.string().default(''),
    FEED_URL_SAINSBURYS: z.string().default(''),
    FEED_TOKEN: z.string().default(''),
    /** Set to true only once the data licence allows public price comparison. */
    FEED_LICENCE_CONFIRMED: flag.default(false),
    /** 0 turns scheduled updates off. */
    SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(0).default(0),
    PRICE_STALE_HOURS: z.coerce.number().positive().default(48),
    /** Turns on the AI shopping list. Empty hides it. */
    ANTHROPIC_API_KEY: z.string().trim().default(''),
    ANTHROPIC_BASE_URL: z.string().url().default('https://api.anthropic.com'),
    AI_MODEL: z.enum(['claude-opus-5-6', 'claude-haiku-5-5']).default('claude-opus-5-6'),
    /** Most AI lists per day, for all visitors together. Caps the bill. */
    AI_DAILY_LIMIT: z.coerce.number().int().min(1).default(200),
    SMTP_URL: z.string().default(''),
    MAIL_FROM: z.string().default('Basketwise <no-reply@localhost>'),
    /** Private demo only, where no email is sent: new accounts can sign in without confirming their address. */
    SKIP_EMAIL_CONFIRMATION: flag.default(false),
    MAIL_OUTBOX_DIR: z.string().default('../../.data/outbox'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const need = (ok: boolean, path: string, message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    need(env.DATABASE_URL !== '', 'DATABASE_URL', 'PostgreSQL is required in production');
    need(env.CATALOGUE_SOURCE !== 'demo', 'CATALOGUE_SOURCE', 'Demo prices are invented and must not be used in production');
    need(env.FEED_LICENCE_CONFIRMED, 'FEED_LICENCE_CONFIRMED', 'Confirm the data licence before going live');
    need(env.SMTP_URL !== '', 'SMTP_URL', 'Email delivery is required in production');
    need(!env.SKIP_EMAIL_CONFIRMATION, 'SKIP_EMAIL_CONFIRMATION', 'Email addresses must be confirmed in production');
    need(env.WEB_ORIGIN.startsWith('https://'), 'WEB_ORIGIN', 'Must use https in production');
  });

export type Env = z.infer<typeof schema>;
export const ENV = Symbol('ENV');

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  // An empty value in a .env file means "not set".
  const set = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = schema.safeParse(set);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
