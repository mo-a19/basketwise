export type Promotion =
  /** Buy `quantity` for `totalPence`, for example "2 for £4". */
  | { kind: 'multibuy'; quantity: number; totalPence: number; loyaltyOnly: boolean; label: string }
  /** A lower price per item, for example a Clubcard Price. */
  | { kind: 'price'; pricePence: number; loyaltyOnly: boolean; label: string };

export interface LineCost {
  totalPence: number;
  /** What the same quantity costs at the shelf price. */
  shelfPence: number;
  applied: string[];
}

/** Lowest cost of buying `quantity` of one item, using only offers the shopper can get. */
export function lineCost(shelfPence: number, quantity: number, promotions: Promotion[], hasLoyalty: boolean): LineCost {
  const usable = promotions.filter((p) => hasLoyalty || !p.loyaltyOnly);
  let single = shelfPence;
  let singleLabel: string | null = null;
  for (const p of usable) {
    if (p.kind === 'price' && p.pricePence < single) {
      single = p.pricePence;
      singleLabel = p.label;
    }
  }
  const bundles = usable.filter(
    (p): p is Extract<Promotion, { kind: 'multibuy' }> => p.kind === 'multibuy' && p.quantity > 1,
  );

  // best[n] = cheapest way to buy exactly n, mixing singles and bundles.
  const best = [0];
  const step: (null | (typeof bundles)[number])[] = [null];
  for (let n = 1; n <= quantity; n++) {
    let cost = best[n - 1]! + single;
    let used: (typeof bundles)[number] | null = null;
    for (const b of bundles) {
      if (b.quantity <= n && best[n - b.quantity]! + b.totalPence < cost) {
        cost = best[n - b.quantity]! + b.totalPence;
        used = b;
      }
    }
    best.push(cost);
    step.push(used);
  }

  const applied = new Set<string>();
  for (let n = quantity; n > 0; ) {
    const b = step[n];
    if (b) {
      applied.add(b.label);
      n -= b.quantity;
    } else {
      if (singleLabel) applied.add(singleLabel);
      n -= 1;
    }
  }
  return { totalPence: best[quantity]!, shelfPence: shelfPence * quantity, applied: [...applied] };
}

export function formatPence(pence: number): string {
  return `${pence < 0 ? '-' : ''}£${(Math.abs(pence) / 100).toFixed(2)}`;
}
