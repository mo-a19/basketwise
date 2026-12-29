/** Pack size expressed in a base unit so sizes can be compared. */
export type BaseUnit = 'g' | 'ml' | 'each';

export interface PackSize {
  /** Total amount across the whole pack, in the base unit. */
  amount: number;
  unit: BaseUnit;
  /** Number of items in a multipack. 1 for a single item. */
  count: number;
}

const UNIT_FACTORS: Record<string, { unit: BaseUnit; factor: number }> = {
  g: { unit: 'g', factor: 1 },
  gram: { unit: 'g', factor: 1 },
  grams: { unit: 'g', factor: 1 },
  kg: { unit: 'g', factor: 1000 },
  ml: { unit: 'ml', factor: 1 },
  cl: { unit: 'ml', factor: 10 },
  l: { unit: 'ml', factor: 1000 },
  lt: { unit: 'ml', factor: 1000 },
  ltr: { unit: 'ml', factor: 1000 },
  litre: { unit: 'ml', factor: 1000 },
  litres: { unit: 'ml', factor: 1000 },
  pint: { unit: 'ml', factor: 568.26 },
  pints: { unit: 'ml', factor: 568.26 },
  pt: { unit: 'ml', factor: 568.26 },
};

const UNIT = '(kg|grams?|g|ml|cl|litres?|ltr|lt|l|pints?|pt)';
const MULTI = new RegExp(`(\\d+)\\s*x\\s*(\\d+(?:\\.\\d+)?)\\s*${UNIT}\\b`, 'i');
const SINGLE = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${UNIT}\\b`, 'gi');
const COUNT = /(\d+)\s*(?:pack|pk|pieces?|rolls?|bags?|tablets?|capsules?|s\b|eggs?)\b|\bx\s*(\d+)\b|\bpack of (\d+)\b/i;

/** Reads a pack size from free text such as "4 x 415g" or "2.272L / 4 pints". */
export function parseSize(text: string): PackSize | null {
  const clean = text.replace(/,/g, '');

  const multi = MULTI.exec(clean);
  if (multi) {
    const count = Number(multi[1]);
    const def = UNIT_FACTORS[multi[3]!.toLowerCase()]!;
    const amount = round(count * Number(multi[2]) * def.factor);
    return amount > 0 ? { amount, unit: def.unit, count } : null;
  }

  // Prefer metric over pints when both appear, because pints are rounded.
  const singles = [...clean.matchAll(SINGLE)];
  const pick = singles.find((m) => !/^p/i.test(m[2]!)) ?? singles[0];
  if (pick) {
    const def = UNIT_FACTORS[pick[2]!.toLowerCase()]!;
    const amount = round(Number(pick[1]) * def.factor);
    return amount > 0 ? { amount, unit: def.unit, count: 1 } : null;
  }

  const each = COUNT.exec(clean);
  if (each) {
    const amount = Number(each[1] ?? each[2] ?? each[3]);
    return amount > 0 ? { amount, unit: 'each', count: amount } : null;
  }
  return null;
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

export type SizeComparison = 'same' | 'different' | 'unknown';

/** Sizes within 1% are the same: 4 pints (2273ml) equals 2.272L. */
export function compareSizes(a: PackSize | null, b: PackSize | null): SizeComparison {
  if (!a || !b) return 'unknown';
  if (a.unit !== b.unit) return 'different';
  if (Math.abs(a.amount - b.amount) > Math.max(a.amount, b.amount) * 0.01) return 'different';
  // 4 x 415g and one 1660g pack weigh the same but are not the same product.
  return a.count === b.count ? 'same' : 'different';
}

export interface UnitPrice {
  /** Pence per kg, per litre, or per item. May be fractional. */
  pence: number;
  per: 'kg' | 'litre' | 'each';
}

export function unitPrice(pricePence: number, size: PackSize | null): UnitPrice | null {
  if (!size || size.amount <= 0) return null;
  if (size.unit === 'each') return { pence: pricePence / size.amount, per: 'each' };
  return { pence: (pricePence / size.amount) * 1000, per: size.unit === 'g' ? 'kg' : 'litre' };
}
