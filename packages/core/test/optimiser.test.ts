import { describe, expect, it } from 'vitest';
import { lineCost, optimise, type BasketLine, type OptimiseSettings, type StoreOption, type StoreRules } from '../src/index.ts';

const store = (id: string, over: Partial<StoreRules> = {}): StoreRules => ({
  id, name: id.toUpperCase(), deliveryPence: 0, minimumPence: 0, smallBasketThresholdPence: 0, smallBasketFeePence: 0, ...over,
});
const option = (storeId: string, shelfPence: number, over: Partial<StoreOption> = {}): StoreOption => ({
  storeId, listingId: `${storeId}-${shelfPence}`, name: 'thing', url: null, tier: 'exact', confidence: 1,
  shelfPence, promotions: [], available: true, stale: false, ...over,
});
const line = (id: string, options: StoreOption[], quantity = 1): BasketLine => ({ id, name: id, quantity, options });
const settings = (over: Partial<OptimiseSettings> = {}): OptimiseSettings => ({
  loyaltyStoreIds: [], allowEquivalents: true, delivery: true, maxStores: 2, ...over,
});

describe('optimise', () => {
  const lines = [line('a', [option('t', 100), option('s', 200)]), line('b', [option('t', 300), option('s', 100)])];

  it('splits when there are no fees', () => {
    const r = optimise(lines, [store('t'), store('s')], settings());
    expect(r.best!.totalPence).toBe(200);
    expect(r.best!.orders).toHaveLength(2);
    expect(r.cheapestSingleStoreId).toBe('s');
    expect(r.savingPence).toBe(100);
    expect(r.savingVsDearestPence).toBe(200);
    expect(r.provenOptimal).toBe(true);
  });

  it('stays at one store when delivery costs more than the split saves', () => {
    const r = optimise(lines, [store('t', { deliveryPence: 300 }), store('s', { deliveryPence: 300 })], settings());
    expect(r.best!.orders.map((o) => o.storeId)).toEqual(['s']);
    expect(r.savingPence).toBe(0);
  });

  it('ignores delivery fees when shopping in person', () => {
    const r = optimise(lines, [store('t', { deliveryPence: 300 }), store('s', { deliveryPence: 300 })], settings({ delivery: false }));
    expect(r.best!.totalPence).toBe(200);
  });

  it('moves an item to the dearer store to avoid a small-basket fee', () => {
    const rules = { smallBasketThresholdPence: 1000, smallBasketFeePence: 500 };
    const r = optimise(
      [line('big', [option('t', 900), option('s', 2000)]), line('mid', [option('t', 150), option('s', 100)]), line('huge', [option('s', 1500)])],
      [store('t', rules), store('s', rules)], settings(),
    );
    const t = r.best!.orders.find((o) => o.storeId === 't')!;
    expect(t.lines.map((l) => l.lineId).sort()).toEqual(['big', 'mid']);
    expect(r.best!.totalPence).toBe(900 + 150 + 1500);
  });

  it('never recommends an order under the hard minimum', () => {
    const r = optimise(lines, [store('t', { minimumPence: 2500 }), store('s')], settings());
    expect(r.best!.orders.map((o) => o.storeId)).toEqual(['s']);
    expect(r.singleStores.find((x) => x.storeId === 't')).toMatchObject({ complete: false, belowMinimumPence: 2100 });
  });

  it('returns no plan when every order is under its minimum', () => {
    const r = optimise(lines, [store('t', { minimumPence: 2500 }), store('s', { minimumPence: 2500 })], settings());
    expect(r.best).toBeNull();
    expect(r.provenOptimal).toBe(false);
  });

  it('does not rank an incomplete store as cheapest or claim a saving', () => {
    const r = optimise([line('a', [option('t', 100)]), line('b', [option('s', 100)])], [store('t'), store('s')], settings());
    expect(r.cheapestSingleStoreId).toBeNull();
    expect(r.savingPence).toBeNull();
    expect(r.best!.totalPence).toBe(200);
    expect(r.singleStores[0]!.missing).toEqual([{ lineId: 'b', name: 'b', reason: 'not_sold' }]);
  });

  it('reports lines nobody can supply and drops the optimal claim', () => {
    const r = optimise([...lines, line('c', [option('t', 5, { stale: true })]), line('d', [option('t', 5, { available: false })])], [store('t'), store('s')], settings());
    expect(r.uncovered.map((u) => [u.lineId, u.reason])).toEqual([['c', 'stale'], ['d', 'unavailable']]);
    expect(r.provenOptimal).toBe(false);
    expect(r.savingPence).toBeNull();
  });

  it('uses equivalents only when allowed, and prefers exact at the same store', () => {
    const l = [line('a', [option('t', 100), option('t', 50, { tier: 'equivalent' }), option('s', 40, { tier: 'equivalent' })])];
    const both = [store('t'), store('s')];
    expect(optimise(l, both, settings()).best!.totalPence).toBe(40);
    expect(optimise(l, both, settings()).singleStores[0]!.plan!.totalPence).toBe(100);
    const strict = optimise(l, both, settings({ allowEquivalents: false }));
    expect(strict.best!.totalPence).toBe(100);
    expect(strict.singleStores[1]!.missing[0]!.reason).toBe('only_equivalent');
  });

  it('respects the store limit', () => {
    const r = optimise(lines, [store('t'), store('s')], settings({ maxStores: 1 }));
    expect(r.best!.orders).toHaveLength(1);
  });

  it('handles an empty basket', () => {
    const r = optimise([], [store('t')], settings());
    expect(r).toMatchObject({ best: null, cheapestSingleStoreId: null, provenOptimal: false });
  });

  it('admits when it ran out of steps', () => {
    const r = optimise(lines, [store('t'), store('s')], settings({ stepLimit: 4 }));
    expect(r.provenOptimal).toBe(false);
  });

  it('agrees with brute force on 400 random baskets', () => {
    let seed = 42;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 400; round++) {
      const stores = ['t', 's', 'm'].slice(0, 2 + rand(2)).map((id) =>
        store(id, { deliveryPence: rand(5) * 100, minimumPence: rand(3) * 500, smallBasketThresholdPence: rand(4) * 500, smallBasketFeePence: rand(6) * 100 }));
      const basket = Array.from({ length: 1 + rand(6) }, (_, i) =>
        line(`l${i}`, stores.flatMap((s) => rand(5) === 0 ? [] : [option(s.id, 50 + rand(900), {
          promotions: rand(3) === 0 ? [{ kind: 'multibuy', quantity: 2, totalPence: 100 + rand(900), loyaltyOnly: rand(2) === 0, label: 'x' }] : [],
        })]), 1 + rand(3)));
      const cfg = settings({ maxStores: 1 + rand(3), loyaltyStoreIds: rand(2) ? ['t'] : [] });
      const got = optimise(basket, stores, cfg);
      expect(got.best?.totalPence ?? null).toBe(bruteForce(basket, stores, cfg));
    }
  });

  it('proves a 60-line, two-store basket quickly', () => {
    const rules = { deliveryPence: 400, smallBasketThresholdPence: 5000, smallBasketFeePence: 500 };
    const basket = Array.from({ length: 60 }, (_, i) => line(`l${i}`, [option('t', 100 + ((i * 37) % 200)), option('s', 100 + ((i * 53) % 200))]));
    const started = performance.now();
    const r = optimise(basket, [store('t', rules), store('s', rules)], settings());
    expect(r.best).not.toBeNull();
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

function bruteForce(lines: BasketLine[], stores: StoreRules[], cfg: OptimiseSettings): number | null {
  const rows = lines.map((l) => l.options.map((o) => ({
    s: o.storeId, cost: lineCost(o.shelfPence, l.quantity, o.promotions, cfg.loyaltyStoreIds.includes(o.storeId)).totalPence,
  }))).filter((r) => r.length);
  let best = Infinity;
  const go = (i: number, goods: Record<string, number>): void => {
    if (i < rows.length) {
      for (const c of rows[i]!) go(i + 1, { ...goods, [c.s]: (goods[c.s] ?? 0) + c.cost });
      return;
    }
    const used = Object.keys(goods);
    if (!used.length || used.length > cfg.maxStores) return;
    let total = 0;
    for (const id of used) {
      const s = stores.find((x) => x.id === id)!;
      if (goods[id]! < s.minimumPence) return;
      total += goods[id]! + s.deliveryPence + (goods[id]! < s.smallBasketThresholdPence ? s.smallBasketFeePence : 0);
    }
    best = Math.min(best, total);
  };
  go(0, {});
  return best === Infinity ? null : best;
}
