import { expect, it } from 'vitest';
import { startApi } from './helpers.ts';

it('demo catalogue loads cleanly, is labelled as demo, and pairs the two supermarkets', async () => {
  const api = await startApi();
  try {
    await api.sync.syncAll();
    const { body } = await api.client().get('/catalogue');
    expect(body.demo).toBe(true);
    const admin = await api.signUp('admin@example.com');
    const o = (await admin.get('/admin/overview')).body;
    expect(o.runs.map((r: { status: string }) => r.status)).toEqual(['succeeded', 'succeeded']);
    expect(o.pendingMatches).toBe(1);
    const milk = (await api.client().get('/products?q=semi skimmed')).body.items;
    expect(milk[0].offers).toHaveLength(2);
    const hovis = (await api.client().get('/products?q=hovis')).body.items;
    expect(hovis).toHaveLength(1);
    expect((await api.client().get('/products?q=kelloggs')).body.items).toHaveLength(1);
    const byPrice = (await api.client().get('/products?sort=price&perPage=50')).body.items.map((i: { cheapest: { pence: number } | null }) => i.cheapest?.pence ?? Infinity);
    expect(byPrice).toEqual([...byPrice].sort((a, b) => a - b));
  } finally {
    await api.stop();
  }
});
