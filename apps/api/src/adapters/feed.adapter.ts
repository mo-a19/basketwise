import { readFile } from 'node:fs/promises';
import { normaliseGtin, parseSize } from '@basketwise/core';
import { z } from 'zod';
import { STORE_HOSTS } from './stores.ts';
import type { AdapterItem, StoreAdapter } from './types.ts';

/** The row format a provider's data must be delivered in, or mapped to. See docs/FEED_FORMAT.md. */
export const FeedRow = z.object({
  id: z.coerce.string().min(1).max(200),
  name: z.string().trim().min(1).max(300),
  brand: z.string().trim().max(120).nullish(),
  own_label: z.boolean().default(false),
  gtin: z.coerce.string().nullish(),
  size: z.string().max(100).nullish(),
  category: z.string().max(60).nullish(),
  url: z.string().nullish(),
  image_url: z.string().nullish(),
  price_pence: z.number().int().positive().max(100_000),
  available: z.boolean().default(true),
  checked_at: z.coerce.date(),
  promotions: z
    .array(
      z.object({
        kind: z.enum(['multibuy', 'price']),
        quantity: z.number().int().min(1).max(50).default(1),
        pence: z.number().int().positive(),
        loyalty_only: z.boolean().default(false),
        label: z.string().trim().min(1).max(200),
        ends_at: z.coerce.date().nullish(),
      }),
    )
    .max(10)
    .default([]),
});

/** Links are shown to shoppers and opened by the extension, so only the store's own site is allowed. */
export function safeStoreUrl(storeId: string, raw: string | null | undefined): string | null {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  const host = STORE_HOSTS[storeId];
  const ok = url.protocol === 'https:' && host && (url.hostname === host || url.hostname.endsWith(`.${host}`));
  return ok ? url.href : null;
}

const httpsOnly = (raw: string | null | undefined) => (raw && URL.canParse(raw) && raw.startsWith('https://') ? raw : null);

export function mapFeedRow(storeId: string, raw: unknown): AdapterItem {
  const parsed = FeedRow.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    const id = (raw as { id?: unknown } | null)?.id;
    return { ok: false, reason: `Row ${typeof id === 'string' || typeof id === 'number' ? id : '(no id)'}: ${issue.path.join('.')} ${issue.message}` };
  }
  const row = parsed.data;
  if (row.checked_at.getTime() > Date.now() + 3_600_000) return { ok: false, reason: `Row ${row.id}: checked_at is in the future` };
  return {
    ok: true,
    listing: {
      externalId: row.id,
      name: row.name,
      brand: row.brand || null,
      ownLabel: row.own_label,
      gtin: normaliseGtin(row.gtin),
      size: (row.size ? parseSize(row.size) : null) ?? parseSize(row.name),
      categoryId: row.category ?? null,
      url: safeStoreUrl(storeId, row.url),
      imageUrl: httpsOnly(row.image_url),
      pricePence: row.price_pence,
      available: row.available,
      priceCheckedAt: row.checked_at,
      promotions: row.promotions.map((p) =>
        p.kind === 'multibuy'
          ? { kind: 'multibuy', quantity: p.quantity, totalPence: p.pence, loyaltyOnly: p.loyalty_only, label: p.label, endsAt: p.ends_at }
          : { kind: 'price', pricePence: p.pence, loyaltyOnly: p.loyalty_only, label: p.label, endsAt: p.ends_at },
      ),
    },
  };
}

/** Reads newline-delimited JSON from a licensed provider, over HTTPS or from a file. */
export class FeedAdapter implements StoreAdapter {
  readonly source = 'feed';
  constructor(
    readonly storeId: string,
    private readonly location: string,
    private readonly token: string,
  ) {}

  async *fetchListings(): AsyncIterable<AdapterItem> {
    if (!this.location) throw new Error(`No feed is configured for ${this.storeId}`);
    const text = /^https?:/.test(this.location) ? await this.download() : await readFile(this.location, 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        yield { ok: false, reason: `Unreadable line: ${line.slice(0, 80)}` };
        continue;
      }
      yield mapFeedRow(this.storeId, raw);
    }
  }

  private async download(): Promise<string> {
    const url = new URL(this.location);
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Feed URL must use https');
    const headers: Record<string, string> = this.token ? { authorization: `Bearer ${this.token}` } : {};
    for (let attempt = 1; ; attempt++) {
      let failure: string;
      let retry = true;
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(120_000) });
        if (res.ok) return await res.text();
        failure = `Feed returned HTTP ${res.status}`;
        retry = res.status === 429 || res.status >= 500;
      } catch (err) {
        failure = `Feed could not be reached: ${err instanceof Error ? err.message : err}`;
      }
      if (!retry || attempt === 3) throw new Error(failure);
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
}
