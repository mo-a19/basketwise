/** The state of one guided shop. Pure functions, so it can be tested without Chrome. */

export type Outcome = 'added' | 'failed' | 'skipped';

export interface PlanItem {
  listingId: string;
  name: string;
  quantity: number;
  url: string | null;
}
export interface PlanOrder {
  storeId: string;
  storeName: string;
  goodsPence: number;
  items: PlanItem[];
}
export interface Plan {
  id: string;
  listName: string;
  createdAt: string;
  orders: PlanOrder[];
}

export interface Transfer {
  planId: string;
  storeId: string;
  storeName: string;
  tabId: number;
  items: (PlanItem & { outcome: Outcome | null })[];
  index: number;
  reported: boolean;
}

/** Where to start when a product has no link of its own. */
export const STORES: Record<string, { host: string; home: string }> = {
  tesco: { host: 'www.tesco.com', home: 'https://www.tesco.com/groceries/en-GB/' },
  sainsburys: { host: 'www.sainsburys.co.uk', home: 'https://www.sainsburys.co.uk/gol-ui/groceries' },
};

export function start(plan: Plan, storeId: string, tabId: number): Transfer {
  const order = plan.orders.find((o) => o.storeId === storeId);
  if (!order || !STORES[storeId]) throw new Error('This supermarket is not supported yet');
  return {
    planId: plan.id, storeId, storeName: order.storeName, tabId, index: 0, reported: false,
    items: order.items.map((i) => ({ ...i, url: safeUrl(storeId, i.url), outcome: null })),
  };
}

/** Never open anything except the chosen supermarket, whatever the server sends. */
export function safeUrl(storeId: string, raw: string | null): string | null {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.protocol === 'https:' && url.hostname === STORES[storeId]?.host ? url.href : null;
}

export const isFinished = (t: Transfer) => t.index >= t.items.length;

/** `index` must match, so a double click cannot mark the next product too. */
export function record(t: Transfer, index: number, outcome: Outcome): Transfer {
  if (index !== t.index || isFinished(t)) return t;
  return { ...t, index: t.index + 1, items: t.items.map((item, i) => (i === index ? { ...item, outcome } : item)) };
}

export function back(t: Transfer): Transfer {
  if (t.index === 0 || t.reported) return t;
  const index = t.index - 1;
  return { ...t, index, items: t.items.map((item, i) => (i === index ? { ...item, outcome: null } : item)) };
}

export function currentUrl(t: Transfer): string | null {
  return t.items[t.index]?.url ?? null;
}

export function summary(t: Transfer) {
  const by = (o: Outcome) => t.items.filter((i) => i.outcome === o);
  return { added: by('added'), failed: by('failed'), skipped: by('skipped') };
}

/** Checkout, payment and account pages are none of our business. */
export function isPrivatePage(path: string): boolean {
  return /(checkout|payment|\/pay\b|account|login|signin|sign-in|register)/i.test(path);
}
