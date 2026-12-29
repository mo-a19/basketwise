import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeStore, startApi, type Api } from './helpers.ts';

let api: Api;
let ids: Record<string, string>;
beforeAll(async () => {
  const tesco = new FakeStore('tesco');
  const sains = new FakeStore('sainsburys');
  const row = (id: string, name: string, gtin: string, price_pence: number, extra = {}) => ({ id, name, brand: name.split(' ')[0], gtin, price_pence, ...extra });
  tesco.rows = [
    row('1', 'Alpha Rice 1kg', '5000157024671', 3000, { url: 'https://www.tesco.com/groceries/en-GB/products/1' }),
    row('2', 'Bravo Tea 80 bags', '5000157076410', 3500, { promotions: [{ kind: 'price', pence: 2500, loyalty_only: true, label: 'Clubcard Price £25' }] }),
  ];
  sains.rows = [row('1', 'Alpha Rice 1kg', '5000157024671', 5200), row('2', 'Bravo Tea 80 bags', '5000157076410', 3000), row('3', 'Charlie Jam 454g', '5010044000268', 200)];
  api = await startApi({}, [tesco, sains]);
  await api.sync.syncAll();
  const items = (await api.client().get('/products')).body.items as { id: string; brand: string }[];
  ids = Object.fromEntries(items.map((i) => [i.brand, i.id]));
});
afterAll(() => api.stop());

describe('optimise endpoint', () => {
  const run = (names: string[], settings = {}) =>
    api.client().post('/optimise', { items: names.map((n) => ({ productId: ids[n], quantity: 1 })), settings });

  it('includes delivery and small-basket fees', async () => {
    const { status, body } = await run(['Alpha', 'Bravo']);
    expect(status).toBe(200);
    // Tesco £65 + £4 = £69. Splitting: £30 + £30, plus £4 + £5 and £4 + £3.50 = £76.50.
    expect(body.result.best).toMatchObject({ totalPence: 6900, orders: [{ storeId: 'tesco' }] });
    expect(body.result).toMatchObject({ provenOptimal: true, cheapestSingleStoreId: 'tesco', savingPence: 0 });
  });
  it('splits when shopping in person', async () => {
    const { body } = await run(['Alpha', 'Bravo'], { delivery: false });
    expect(body.result.best.totalPence).toBe(6000);
    expect(body.result.savingPence).toBe(500);
  });
  it('uses loyalty prices only for card holders', async () => {
    expect((await run(['Alpha', 'Bravo'], { delivery: false, loyaltyStoreIds: ['tesco'] })).body.result.best.totalPence).toBe(5500);
  });
  it('does not claim a store is cheapest when it lacks an item', async () => {
    const { body } = await run(['Alpha', 'Charlie'], { delivery: false });
    expect(body.result.cheapestSingleStoreId).toBe('sainsburys');
    expect(body.result.singleStores.find((s: { storeId: string }) => s.storeId === 'tesco').complete).toBe(false);
  });
  it('rejects bad baskets', async () => {
    expect((await run([])).status).toBe(400);
    const c = api.client();
    expect((await c.post('/optimise', { items: [{ productId: ids.Alpha, quantity: 0 }] })).status).toBe(400);
    expect((await c.post('/optimise', { items: [{ productId: '00000000-0000-4000-8000-000000000000', quantity: 1 }] })).body.error.code).toBe('unknown_product');
  });
});

describe('lists, plans and transfers', () => {
  it('covers the whole journey and keeps lists private', async () => {
    const c = await api.signUp('lists@example.com');
    expect((await api.client().get('/lists')).status).toBe(401);
    const list = (await c.post('/lists', { name: 'Weekly', items: [{ productId: ids.Alpha, quantity: 1 }] })).body;
    expect((await c.put(`/lists/${list.id}/items/${ids.Bravo}`, { quantity: 3 })).body.items).toHaveLength(2);
    expect((await c.put(`/lists/${list.id}/items/${ids.Bravo}`, { quantity: 0 })).body.items).toHaveLength(1);
    expect((await c.patch(`/lists/${list.id}`, { name: 'Big shop' })).body.name).toBe('Big shop');
    expect((await c.get('/lists')).body.lists).toMatchObject([{ name: 'Big shop', itemCount: 1 }]);

    const other = await api.signUp('other@example.com');
    expect((await other.get(`/lists/${list.id}`)).status).toBe(404);
    expect((await other.put(`/lists/${list.id}/items/${ids.Bravo}`, { quantity: 1 })).status).toBe(404);
    expect((await other.del(`/lists/${list.id}`)).status).toBe(404);

    const plan = (await c.post(`/lists/${list.id}/optimise`, { delivery: false })).body;
    expect(plan.result.best.orders[0].storeId).toBe('tesco');

    // Pair the extension, collect the plan, report the outcome, disconnect.
    const { code } = (await c.post('/auth/extension-code')).body;
    const ext = api.client();
    const from = { origin: 'chrome-extension://abcdef' };
    const paired = await ext.post('/extension/pair', { code: code.toLowerCase() }, from);
    expect(paired.status).toBe(200);
    expect((await ext.post('/extension/pair', { code }, from)).status).toBe(400);
    const bearer = { authorization: `Bearer ${paired.body.token}`, ...from };
    expect((await ext.get('/extension/plans')).status).toBe(401);
    const { plans } = (await ext.get('/extension/plans', bearer)).body;
    expect(plans[0]).toMatchObject({ id: plan.id, listName: 'Big shop', orders: [{ storeId: 'tesco', items: [{ quantity: 1, url: expect.stringContaining('tesco.com') }] }] });
    const listingId = plans[0].orders[0].items[0].listingId;
    const report = await ext.post('/extension/transfers', { planId: plan.id, storeId: 'tesco', items: [{ listingId, status: 'added' }] }, bearer);
    expect(report.body).toMatchObject({ added: 1, failed: 0, skipped: 0 });
    // The extension token must not work as a sign-in.
    expect((await ext.get('/lists', bearer)).status).toBe(401);
    expect((await ext.del('/extension/session', undefined, bearer)).status).toBe(204);
    expect((await ext.get('/extension/plans', bearer)).status).toBe(401);

    expect((await c.del(`/lists/${list.id}`)).status).toBe(204);
    expect((await c.get('/lists')).body.lists).toEqual([]);
  });
});

describe('admin', () => {
  it('changes store rules, products and categories, and writes a log', async () => {
    const a = await api.signUp('admin@example.com');
    expect((await a.patch('/admin/stores/tesco', { deliveryPence: 250 })).body.deliveryPence).toBe(250);
    expect((await a.patch('/admin/stores/tesco', { deliveryPence: -1 })).status).toBe(400);
    expect((await a.put('/admin/categories/world-foods', { name: 'World foods' })).status).toBe(200);
    expect((await a.patch(`/admin/products/${ids.Alpha}`, { categoryId: 'world-foods' })).body.categoryId).toBe('world-foods');
    expect((await a.patch(`/admin/products/${ids.Alpha}`, { categoryId: 'nope' })).status).toBe(400);
    expect((await a.get('/admin/users?q=lists@')).body.total).toBe(1);
    expect(JSON.stringify((await a.get('/admin/users')).body)).not.toContain('scrypt');
    expect((await a.get('/admin/products?q=rice')).body.total).toBe(1);
    expect((await a.get('/admin/logs?level=info')).body.items[0].area).toBe('admin');
    expect((await a.post('/admin/stores/tesco/sync')).body.status).toBe('succeeded');
  });
});
