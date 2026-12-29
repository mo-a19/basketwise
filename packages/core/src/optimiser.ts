import { lineCost, type Promotion } from './pricing.ts';

export interface StoreRules {
  id: string;
  name: string;
  /** Estimated slot price. */
  deliveryPence: number;
  /** Orders below this are refused. 0 means no minimum. */
  minimumPence: number;
  /** Orders below this pay `smallBasketFeePence` on top of delivery. 0 means never. */
  smallBasketThresholdPence: number;
  smallBasketFeePence: number;
}

export interface StoreOption {
  storeId: string;
  listingId: string;
  name: string;
  url: string | null;
  tier: 'exact' | 'equivalent';
  confidence: number;
  shelfPence: number;
  promotions: Promotion[];
  available: boolean;
  /** Price is too old to rely on. */
  stale: boolean;
}

export interface BasketLine {
  id: string;
  name: string;
  quantity: number;
  options: StoreOption[];
}

export interface OptimiseSettings {
  /** Store ids whose loyalty card the shopper has. */
  loyaltyStoreIds: string[];
  /** Allow own-label equivalents as well as exact matches. */
  allowEquivalents: boolean;
  /** Include delivery and small-basket fees and minimum orders. False for shopping in person. */
  delivery: boolean;
  maxStores: number;
  /** Search steps before giving up on proving the result. */
  stepLimit?: number;
}

export type MissingReason = 'not_sold' | 'unavailable' | 'stale' | 'only_equivalent';

export interface PlanLine {
  lineId: string;
  listingId: string;
  name: string;
  url: string | null;
  tier: 'exact' | 'equivalent';
  confidence: number;
  quantity: number;
  totalPence: number;
  shelfPence: number;
  offers: string[];
}

export interface StoreOrder {
  storeId: string;
  storeName: string;
  lines: PlanLine[];
  goodsPence: number;
  deliveryPence: number;
  smallBasketFeePence: number;
  totalPence: number;
}

export interface Plan {
  orders: StoreOrder[];
  goodsPence: number;
  feesPence: number;
  totalPence: number;
}

export interface SingleStoreResult {
  storeId: string;
  storeName: string;
  missing: { lineId: string; name: string; reason: MissingReason }[];
  /** True when every line can be bought here and the order is allowed. */
  complete: boolean;
  /** How far short of the store's minimum order the goods are, in pence. */
  belowMinimumPence: number;
  /** Null when nothing on the list is sold here. */
  plan: Plan | null;
}

export interface OptimiseResult {
  singleStores: SingleStoreResult[];
  /** Cheapest store that can supply the whole list, or null. */
  cheapestSingleStoreId: string | null;
  /** Best plan for every line that can be bought at all. Null if there is none. */
  best: Plan | null;
  /** Lines that no store can supply. */
  uncovered: { lineId: string; name: string; reason: MissingReason }[];
  /** True only when `best` covers every line and the search was completed. */
  provenOptimal: boolean;
  /** Saving of `best` against the cheapest complete single store. Null if not comparable. */
  savingPence: number | null;
  /** Saving of `best` against the dearest complete single store. */
  savingVsDearestPence: number | null;
}

interface Choice {
  store: number;
  cost: number;
  line: PlanLine;
}

export function optimise(lines: BasketLine[], stores: StoreRules[], settings: OptimiseSettings): OptimiseResult {
  const loyalty = new Set(settings.loyaltyStoreIds);
  const choices = lines.map((line) => stores.map((store, s) => bestChoice(line, store, s, loyalty.has(store.id), settings)));

  const singleStores = stores.map((store, s): SingleStoreResult => {
    const missing: SingleStoreResult['missing'] = [];
    const picked: Choice[] = [];
    lines.forEach((line, i) => {
      const c = choices[i]![s]!;
      if ('reason' in c) missing.push({ lineId: line.id, name: line.name, reason: c.reason });
      else picked.push(c);
    });
    const goods = sum(picked.map((c) => c.cost));
    const belowMinimumPence = settings.delivery ? Math.max(0, store.minimumPence - goods) : 0;
    return {
      storeId: store.id,
      storeName: store.name,
      missing,
      belowMinimumPence: picked.length ? belowMinimumPence : 0,
      complete: lines.length > 0 && missing.length === 0 && belowMinimumPence === 0,
      plan: picked.length ? buildPlan(picked, stores, settings) : null,
    };
  });

  const uncovered: OptimiseResult['uncovered'] = [];
  const coverable: Choice[][] = [];
  lines.forEach((line, i) => {
    const usable = choices[i]!.filter((c): c is Choice => !('reason' in c));
    if (usable.length) coverable.push(usable);
    else uncovered.push({ lineId: line.id, name: line.name, reason: worstReason(choices[i]!) });
  });

  const found = coverable.length ? search(coverable, stores, settings) : { picks: null, finished: true };
  const best = found.picks ? buildPlan(found.picks, stores, settings) : null;

  const complete = singleStores.filter((s) => s.complete).sort((a, b) => a.plan!.totalPence - b.plan!.totalPence);
  const comparable = best !== null && uncovered.length === 0 && complete.length > 0;
  return {
    singleStores,
    cheapestSingleStoreId: complete[0]?.storeId ?? null,
    best,
    uncovered,
    provenOptimal: best !== null && uncovered.length === 0 && found.finished,
    savingPence: comparable ? complete[0]!.plan!.totalPence - best.totalPence : null,
    savingVsDearestPence: comparable ? complete.at(-1)!.plan!.totalPence - best.totalPence : null,
  };
}

function bestChoice(
  line: BasketLine,
  store: StoreRules,
  s: number,
  hasLoyalty: boolean,
  settings: OptimiseSettings,
): Choice | { reason: MissingReason } {
  const sold = line.options.filter((o) => o.storeId === store.id);
  if (!sold.length) return { reason: 'not_sold' };
  const allowed = sold.filter((o) => o.tier === 'exact' || settings.allowEquivalents);
  if (!allowed.length) return { reason: 'only_equivalent' };
  const inStock = allowed.filter((o) => o.available);
  if (!inStock.length) return { reason: 'unavailable' };
  const fresh = inStock.filter((o) => !o.stale);
  if (!fresh.length) return { reason: 'stale' };

  // An exact match always beats an equivalent at the same store.
  const pool = fresh.some((o) => o.tier === 'exact') ? fresh.filter((o) => o.tier === 'exact') : fresh;
  let best: Choice | null = null;
  for (const o of pool) {
    const cost = lineCost(o.shelfPence, line.quantity, o.promotions, hasLoyalty);
    if (best && cost.totalPence >= best.cost) continue;
    best = {
      store: s,
      cost: cost.totalPence,
      line: {
        lineId: line.id,
        listingId: o.listingId,
        name: o.name,
        url: o.url,
        tier: o.tier,
        confidence: o.confidence,
        quantity: line.quantity,
        totalPence: cost.totalPence,
        shelfPence: cost.shelfPence,
        offers: cost.applied,
      },
    };
  }
  return best!;
}

const REASON_ORDER: MissingReason[] = ['only_equivalent', 'stale', 'unavailable', 'not_sold'];
function worstReason(row: (Choice | { reason: MissingReason })[]): MissingReason {
  const reasons = row.flatMap((c) => ('reason' in c ? [c.reason] : []));
  return REASON_ORDER.find((r) => reasons.includes(r)) ?? 'not_sold';
}

function fees(store: StoreRules, goods: number, settings: OptimiseSettings): { delivery: number; small: number } {
  if (!settings.delivery) return { delivery: 0, small: 0 };
  return {
    delivery: store.deliveryPence,
    small: goods < store.smallBasketThresholdPence ? store.smallBasketFeePence : 0,
  };
}

/**
 * Exact search: for every allowed set of stores, assign lines to stores with
 * branch and bound. Fees depend on each order's total, so picking the cheapest
 * store per line is not enough.
 */
function search(rows: Choice[][], stores: StoreRules[], settings: OptimiseSettings): { picks: Choice[] | null; finished: boolean } {
  let steps = settings.stepLimit ?? 400_000;
  let bestCost = Infinity;
  let bestPicks: Choice[] | null = null;
  let finished = true;

  for (const subset of subsets(stores.length, Math.max(1, settings.maxStores))) {
    const inSet = new Set(subset);
    const table = rows.map((r) => r.filter((c) => inSet.has(c.store)).sort((a, b) => a.cost - b.cost));
    if (table.some((r) => !r.length)) continue;
    // Decide the most consequential lines first, so bad branches are cut early.
    table.sort((a, b) => spread(b) - spread(a));

    const n = table.length;
    const restMin = new Array<number>(n + 1).fill(0);
    const restStore = Array.from({ length: n + 1 }, () => new Map<number, number>());
    for (let i = n - 1; i >= 0; i--) {
      restMin[i] = restMin[i + 1]! + table[i]![0]!.cost;
      const m = new Map(restStore[i + 1]);
      for (const c of table[i]!) m.set(c.store, (m.get(c.store) ?? 0) + c.cost);
      restStore[i] = m;
    }

    const goods = new Map<number, number>(subset.map((s) => [s, 0]));
    const used = new Map<number, number>(subset.map((s) => [s, 0]));
    const picks: Choice[] = [];

    const visit = (i: number, spent: number): void => {
      if (steps-- <= 0) {
        finished = false;
        return;
      }
      // Lower bound: goods so far, cheapest price for the rest, fees that can't be avoided.
      let bound = spent + restMin[i]!;
      for (const s of subset) {
        const most = goods.get(s)! + (restStore[i]!.get(s) ?? 0);
        // Every store in the subset must be used; smaller sets are searched separately.
        if (used.get(s) === 0 && !restStore[i]!.has(s)) return;
        if (settings.delivery && most < stores[s]!.minimumPence) return;
        const f = fees(stores[s]!, most, settings);
        bound += f.delivery + f.small;
      }
      if (bound >= bestCost) return;
      if (i === n) {
        bestCost = bound;
        bestPicks = [...picks];
        return;
      }
      for (const c of table[i]!) {
        goods.set(c.store, goods.get(c.store)! + c.cost);
        used.set(c.store, used.get(c.store)! + 1);
        picks.push(c);
        visit(i + 1, spent + c.cost);
        picks.pop();
        used.set(c.store, used.get(c.store)! - 1);
        goods.set(c.store, goods.get(c.store)! - c.cost);
      }
    };
    visit(0, 0);
  }
  return { picks: bestPicks, finished };
}

const spread = (row: Choice[]) => (row.length > 1 ? row[1]!.cost - row[0]!.cost : Infinity);

function subsets(n: number, max: number): number[][] {
  const out: number[][] = [];
  for (let mask = 1; mask < 1 << n; mask++) {
    const set = Array.from({ length: n }, (_, i) => i).filter((i) => mask & (1 << i));
    if (set.length <= max) out.push(set);
  }
  // Fewer stores first: on a tie, the simpler shop wins.
  return out.sort((a, b) => a.length - b.length);
}

function buildPlan(picks: Choice[], stores: StoreRules[], settings: OptimiseSettings): Plan {
  const orders = stores.flatMap((store, s): StoreOrder[] => {
    const mine = picks.filter((p) => p.store === s);
    if (!mine.length) return [];
    const goodsPence = sum(mine.map((p) => p.cost));
    const f = fees(store, goodsPence, settings);
    return [
      {
        storeId: store.id,
        storeName: store.name,
        lines: mine.map((p) => p.line),
        goodsPence,
        deliveryPence: f.delivery,
        smallBasketFeePence: f.small,
        totalPence: goodsPence + f.delivery + f.small,
      },
    ];
  });
  const goodsPence = sum(orders.map((o) => o.goodsPence));
  const totalPence = sum(orders.map((o) => o.totalPence));
  return { orders, goodsPence, feesPence: totalPence - goodsPence, totalPence };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
