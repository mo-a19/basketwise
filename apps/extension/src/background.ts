import type { Message, Reply } from './messages.ts';
import { back, currentUrl, isFinished, record, start, STORES, type Plan, type Transfer } from './transfer.ts';

declare const __SITE__: string;

/** The token never leaves this worker: neither the popup nor web pages can read it. */
interface Saved {
  token?: string;
  transfer?: Transfer;
}
const load = () => chrome.storage.local.get(['token', 'transfer']) as Promise<Saved>;
const saveTransfer = (transfer: Transfer) => chrome.storage.local.set({ transfer });

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { token } = await load();
  let res: Response;
  try {
    res = await fetch(`${__SITE__}/api/extension${path}`, {
      method,
      credentials: 'omit',
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Basketwise could not be reached. Check your connection.');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;
  if (res.status === 401) await chrome.storage.local.remove('token');
  throw new Error(data?.error?.message ?? 'Basketwise returned an error. Try again.');
}

async function report(t: Transfer): Promise<Transfer> {
  if (!isFinished(t) || t.reported) return t;
  await call('POST', '/transfers', {
    planId: t.planId, storeId: t.storeId, items: t.items.map((i) => ({ listingId: i.listingId, status: i.outcome })),
  });
  const done = { ...t, reported: true };
  await saveTransfer(done);
  return done;
}

/** All a supermarket page may ask for. Pairing and plans are for the popup only. */
const FROM_PAGE: Message['type'][] = ['panel', 'record', 'back', 'report', 'stop'];

/** `pageTab` is the tab a supermarket page sent this from, or null for the popup. */
async function handle(message: Message, pageTab: number | null): Promise<unknown> {
  const { token, transfer } = await load();
  // A page is only answered in the tab the shopper is using for this shop.
  if (pageTab !== null && (transfer?.tabId !== pageTab || !FROM_PAGE.includes(message.type))) return { transfer: null };

  switch (message.type) {
    case 'status':
      return { paired: Boolean(token), transfer: transfer ?? null };
    case 'panel':
      return { transfer: transfer ?? null };
    case 'pair': {
      const reply = await call<{ token: string }>('POST', '/pair', { code: message.code });
      await chrome.storage.local.set({ token: reply.token });
      return undefined;
    }
    case 'unpair':
      await call('DELETE', '/session').catch(() => undefined);
      await chrome.storage.local.clear();
      return undefined;
    case 'plans':
      return call<{ plans: Plan[] }>('GET', '/plans');
    case 'start': {
      const { plans } = await call<{ plans: Plan[] }>('GET', '/plans');
      const plan = plans.find((p) => p.id === message.planId);
      if (!plan) throw new Error('That plan is no longer available. Compare your list again.');
      const draft = start(plan, message.storeId, -1);
      // Save before navigating, so the page finds the shop as soon as it loads.
      const tab = await chrome.tabs.create({ url: 'about:blank' });
      const next = { ...draft, tabId: tab.id! };
      await saveTransfer(next);
      await chrome.tabs.update(tab.id!, { url: currentUrl(next) ?? STORES[next.storeId]!.home });
      return { transfer: next };
    }
    case 'record': {
      if (!transfer) return { transfer: null };
      const next = record(transfer, message.index, message.outcome);
      if (next === transfer) return { transfer };
      await saveTransfer(next);
      if (isFinished(next)) return { transfer: await report(next).catch(() => next) };
      const url = currentUrl(next);
      if (url) await chrome.tabs.update(next.tabId, { url });
      return { transfer: next };
    }
    case 'back': {
      if (!transfer) return { transfer: null };
      const next = back(transfer);
      await saveTransfer(next);
      const url = currentUrl(next);
      if (url && next !== transfer) await chrome.tabs.update(next.tabId, { url });
      return { transfer: next };
    }
    case 'open': {
      if (!transfer) return { transfer: null };
      const url = currentUrl(transfer) ?? STORES[transfer.storeId]!.home;
      const alive = await chrome.tabs.get(transfer.tabId).catch(() => null);
      if (alive) {
        await chrome.tabs.update(transfer.tabId, { url, active: true });
        return { transfer };
      }
      // The shopper closed the tab. Carry on in a new one.
      const tab = await chrome.tabs.create({ url: 'about:blank' });
      const next = { ...transfer, tabId: tab.id! };
      await saveTransfer(next);
      await chrome.tabs.update(tab.id!, { url });
      return { transfer: next };
    }
    case 'report':
      return { transfer: transfer ? await report(transfer) : null };
    case 'stop':
      await chrome.storage.local.remove('transfer');
      return { transfer: null };
  }
}

// One message at a time, so quick clicks cannot overwrite each other.
let queue: Promise<unknown> = Promise.resolve();

chrome.runtime.onMessage.addListener((message: Message, sender, respond: (r: Reply<unknown>) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  const own = sender.url?.startsWith(chrome.runtime.getURL('')) ?? false;
  const work = queue.then(() => handle(message, own ? null : (sender.tab?.id ?? -1)));
  queue = work.catch(() => undefined);
  work.then(
    (data) => respond({ ok: true, data }),
    (err) => respond({ ok: false, error: err instanceof Error ? err.message : 'Something went wrong' }),
  );
  return true;
});
