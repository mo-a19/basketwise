import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FeedAdapter, mapFeedRow, safeStoreUrl } from '../src/adapters/feed.adapter.ts';
import type { AdapterItem } from '../src/adapters/types.ts';
import { FakeStore, startApi, type Api } from './helpers.ts';

const gtin = '5000157024671';
const beans = { id: 'b1', name: 'Heinz Beanz 415g', brand: 'Heinz', gtin, price_pence: 140, category: 'food-cupboard' };

describe('sync and matching', () => {
  let api: Api;
  let tesco: FakeStore;
  let sains: FakeStore;
  beforeEach(async () => {
    tesco = new FakeStore('tesco');
    sains = new FakeStore('sainsburys');
    api = await startApi({}, [tesco, sains]);
    return () => api.stop();
  });
  const search = async (q: string) => (await api.client().get(`/products?q=${encodeURIComponent(q)}`)).body.items;

  it('joins the same barcode into one product with two prices', async () => {
    tesco.rows = [beans];
    sains.rows = [{ ...beans, id: 's1', name: 'Heinz Baked Beans in Tomato Sauce 415g', price_pence: 130 }];
    await api.sync.syncAll();
    const items = await search('heinz');
    expect(items).toHaveLength(1);
    expect(items[0].offers.map((o: { storeId: string; pricePence: number }) => [o.storeId, o.pricePence])).toEqual([['sainsburys', 130], ['tesco', 140]]);
    expect(items[0].cheapest).toMatchObject({ storeId: 'sainsburys', pence: 130 });
  });

  it('links own-label goods both ways without merging them', async () => {
    tesco.rows = [{ id: 't', name: 'Tesco Penne Pasta 500g', brand: 'Tesco', own_label: true, price_pence: 75 }];
    sains.rows = [{ id: 's', name: "Sainsbury's Penne Pasta 500g", brand: "Sainsbury's", own_label: true, price_pence: 70 }];
    await api.sync.syncAll();
    const items = await search('penne');
    expect(items).toHaveLength(2);
    for (const i of items) expect(i.offers.map((o: { tier: string }) => o.tier).sort()).toEqual(['equivalent', 'exact']);
  });

  it('records history only when something changes, and ignores older prices', async () => {
    tesco.rows = [beans];
    await api.sync.sync('tesco');
    await api.sync.sync('tesco');
    tesco.rows = [{ ...beans, price_pence: 150 }];
    expect((await api.sync.sync('tesco')).priceChanges).toBe(1);
    tesco.rows = [{ ...beans, price_pence: 99, checked_at: '2020-01-01T00:00:00Z' }];
    expect((await api.sync.sync('tesco')).priceChanges).toBe(0);
    const [item] = await search('heinz');
    const { body } = await api.client().get(`/products/${item.id}`);
    expect(body.history.map((h: { pricePence: number }) => h.pricePence)).toEqual([150, 140]);
  });

  it('skips bad rows, keeps good ones, and reports it', async () => {
    tesco.rows = [beans, { id: 'x', name: 'Free lunch', price_pence: 0 }, beans, { name: 'No id', price_pence: 5 }];
    const run = await api.sync.sync('tesco');
    expect(run).toMatchObject({ status: 'partial', received: 4, created: 1, skipped: 3 });
  });

  it('marks missing products unavailable, unless the feed looks broken', async () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Item ${'abcdefghij'[i]} 100g`, brand: `B${i}`, price_pence: 100 }));
    tesco.rows = make(10);
    await api.sync.sync('tesco');
    tesco.rows = make(2);
    expect(await api.sync.sync('tesco')).toMatchObject({ status: 'partial', error: expect.stringContaining('8 of 10') });
    expect((await search('item')).every((i: { offers: { available: boolean }[] }) => i.offers[0]!.available)).toBe(true);
    tesco.rows = make(9);
    expect((await api.sync.sync('tesco')).status).toBe('succeeded');
    expect((await search('item')).filter((i: { offers: { available: boolean }[] }) => !i.offers[0]!.available)).toHaveLength(1);
  });

  it('keeps existing prices when a run fails', async () => {
    tesco.rows = [beans];
    await api.sync.sync('tesco');
    tesco.failAfter = 0;
    expect(await api.sync.sync('tesco')).toMatchObject({ status: 'failed', error: 'Connection lost' });
    expect((await search('heinz'))[0].offers[0].available).toBe(true);
  });

  it('flags prices that are too old and leaves them out of "cheapest"', async () => {
    tesco.rows = [{ ...beans, checked_at: new Date(Date.now() - 72 * 3_600_000).toISOString() }];
    await api.sync.sync('tesco');
    const [item] = await search('heinz');
    expect(item.offers[0].stale).toBe(true);
    expect(item.cheapest).toBeNull();
  });

  it('sends uncertain matches to review, and merging keeps saved lists', async () => {
    tesco.rows = [{ id: 't', name: 'Heinz Tomato Ketchup 460g', brand: 'Heinz', price_pence: 330 }];
    sains.rows = [{ id: 's', name: 'Heinz Squeezy Tomato Ketchup 460g', brand: 'Heinz', price_pence: 315 }];
    await api.sync.syncAll();
    const items = await search('ketchup');
    expect(items).toHaveLength(2);

    const shopper = await api.signUp('shopper@example.com');
    const list = (await shopper.post('/lists', { name: 'Both', items: items.map((i: { id: string }) => ({ productId: i.id, quantity: 2 })) })).body;

    const admin = await api.signUp('admin@example.com');
    const queue = (await admin.get('/admin/matches')).body;
    expect(queue.total).toBe(1);
    expect((await admin.post(`/admin/matches/${queue.items[0].id}/review`, { decision: 'accept' })).status).toBe(204);
    expect((await admin.post(`/admin/matches/${queue.items[0].id}/review`, { decision: 'accept' })).status).toBeGreaterThanOrEqual(400);

    const merged = await search('ketchup');
    expect(merged).toHaveLength(1);
    expect(merged[0].offers).toHaveLength(2);
    expect((await shopper.get(`/lists/${list.id}`)).body.items).toMatchObject([{ quantity: 4 }]);
  });

  it('does not ask again after a match is rejected', async () => {
    tesco.rows = [{ id: 't', name: 'Heinz Tomato Ketchup 460g', brand: 'Heinz', price_pence: 330 }];
    sains.rows = [{ id: 's', name: 'Heinz Squeezy Tomato Ketchup 460g', brand: 'Heinz', price_pence: 315 }];
    await api.sync.syncAll();
    const admin = await api.signUp('admin@example.com');
    const queue = (await admin.get('/admin/matches')).body;
    await admin.post(`/admin/matches/${queue.items[0].id}/review`, { decision: 'reject' });
    await api.sync.syncAll();
    expect((await admin.get('/admin/matches')).body.total).toBe(0);
    expect(await search('ketchup')).toHaveLength(2);
  });
});
