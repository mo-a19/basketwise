import { compareSizes, type PackSize } from './size.ts';

export type MatchTier = 'exact' | 'equivalent' | 'similar' | 'none';
export type MatchDecision = 'accept' | 'review' | 'reject';

export interface MatchItem {
  name: string;
  brand: string | null;
  /** True when the brand is the store's own label. */
  ownLabel: boolean;
  /** Normalised GTIN, see normaliseGtin. */
  gtin: string | null;
  size: PackSize | null;
  category: string | null;
}

export interface MatchResult {
  tier: MatchTier;
  /** 0 to 1. How sure we are that the tier is right. */
  confidence: number;
  decision: MatchDecision;
  reasons: string[];
}

/** Words that say nothing about which product it is. */
const NOISE = new Set([
  'the', 'and', 'of', 'in', 'with', 'a', 'our', 'by', 'for', 'fresh', 'british', 'pack', 'x',
  'tesco', 'sainsbury', 'sainsburys', 'asda', 'morrisons', 'pints', 'pint', 'finest', 'taste', 'difference',
]);

/** Only one value from each group can describe a product. A clash means a different product. */
const ATTRIBUTE_GROUPS: Record<string, string[]>[] = [
  { skimmed: ['skimmed'], semi: ['semi'], whole: ['whole'] },
  { unsalted: ['unsalted'], salted: ['salted'] },
  { smooth: ['smooth'], crunchy: ['crunchy'] },
  { white: ['white'], brown: ['brown'], wholemeal: ['wholemeal', 'wholewheat'] },
  { mild: ['mild'], medium: ['medium'], mature: ['mature'], extraMature: ['extramature'] },
  { diet: ['diet', 'zero', 'nosugar'], regular: ['regular'] },
];

/** Present on one side only means a different product, for example organic milk. */
const DEFINING = ['organic', 'decaf', 'glutenfree', 'lactosefree', 'vegan', 'free', 'reduced', 'nosugar', 'zero', 'diet', 'light', 'smoked', 'unsalted'];

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/\bno added sugar\b/g, 'nosugar')
    .replace(/\bsugar[- ]free\b/g, 'nosugar')
    .replace(/\bextra mature\b/g, 'extramature')
    .replace(/\bgluten[- ]free\b/g, 'glutenfree')
    .replace(/\blactose[- ]free\b/g, 'lactosefree')
    .replace(/\bdecaffeinated\b/g, 'decaf')
    .replace(/\bfree[- ]range\b/g, 'freerange')
    .replace(/\bbeanz\b/g, 'beans')
    .replace(/\d+(?:\.\d+)?\s*(?:x|kg|g|ml|cl|l|ltr|litres?|pints?|pt|pack|pk)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function brandKey(brand: string | null): string {
  return (brand ?? '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

export function tokens(name: string, brand: string | null): Set<string> {
  const skip = new Set(normalise(brand ?? '').split(' '));
  const out = new Set<string>();
  for (const word of normalise(name).split(' ')) {
    if (!word || NOISE.has(word) || skip.has(word)) continue;
    out.add(word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
  }
  return out;
}

/** Dice coefficient on words: 1 is identical, 0 is nothing in common. */
export function nameSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return (2 * shared) / (a.size + b.size);
}

export function attributeConflict(aName: string, bName: string): string | null {
  const a = new Set(normalise(aName).split(' '));
  const b = new Set(normalise(bName).split(' '));
  const pick = (words: Set<string>, group: Record<string, string[]>) =>
    // "semi skimmed" contains "skimmed", so semi wins.
    group.semi && words.has('semi')
      ? 'semi'
      : Object.keys(group).find((k) => group[k]!.some((w) => words.has(w)));
  for (const group of ATTRIBUTE_GROUPS) {
    const x = pick(a, group);
    const y = pick(b, group);
    if (x && y && x !== y) return `${x} is not ${y}`;
  }
  for (const word of DEFINING) {
    if (a.has(word) !== b.has(word)) return `only one is "${word}"`;
  }
  return null;
}

const result = (tier: MatchTier, confidence: number, decision: MatchDecision, reasons: string[]): MatchResult => ({
  tier,
  confidence: Math.round(confidence * 100) / 100,
  decision,
  reasons,
});

export function matchItems(a: MatchItem, b: MatchItem): MatchResult {
  const size = compareSizes(a.size, b.size);
  const similarity = nameSimilarity(tokens(a.name, a.brand), tokens(b.name, b.brand));
  const conflict = attributeConflict(a.name, b.name);
  const pct = `${Math.round(similarity * 100)}% name similarity`;

  if (a.gtin && a.gtin === b.gtin) {
    // Trust the barcode, unless the listing visibly describes something else.
    if (size === 'different') return result('exact', 0.6, 'review', ['Same barcode', 'Pack sizes differ']);
    if (conflict) return result('exact', 0.7, 'review', ['Same barcode', conflict]);
    return result('exact', size === 'same' ? 1 : 0.97, 'accept', ['Same barcode']);
  }

  const sameCategory = a.category !== null && a.category === b.category;
  if (a.category && b.category && !sameCategory && similarity < 0.8) {
    return result('none', 0.9, 'reject', ['Different categories', pct]);
  }
  if (similarity < 0.4) return result('none', 1 - similarity, 'reject', [pct]);

  const similar = (why: string) =>
    similarity >= 0.5 ? result('similar', similarity * 0.8, 'reject', [why, pct]) : result('none', 0.8, 'reject', [why, pct]);

  if (conflict) return similar(conflict);
  if (size === 'different') return similar('Different pack sizes');

  if (a.ownLabel && b.ownLabel) {
    const reasons = ['Both are own-label', pct, size === 'same' ? 'Same pack size' : 'Pack size unknown'];
    if (size === 'same' && similarity >= 0.8) return result('equivalent', 0.75 + similarity * 0.2, 'accept', reasons);
    if (similarity >= 0.6) return result('equivalent', similarity * 0.8, 'review', reasons);
    return similar('Names differ too much');
  }

  const brandA = brandKey(a.brand);
  const brandB = brandKey(b.brand);
  if (a.ownLabel !== b.ownLabel || !brandA || !brandB || brandA !== brandB) {
    return similar(brandA && brandB ? 'Different brands' : 'Brand unknown');
  }

  // Same brand. Two different valid barcodes argue against an exact match.
  const differentGtins = a.gtin !== null && b.gtin !== null;
  const reasons = ['Same brand', pct, size === 'same' ? 'Same pack size' : 'Pack size unknown'];
  if (differentGtins) reasons.push('Barcodes differ');
  if (size === 'same' && similarity >= 0.85 && !differentGtins) {
    return result('exact', 0.7 + similarity * 0.25, 'accept', reasons);
  }
  if (similarity >= 0.6) return result('exact', similarity * 0.8, 'review', reasons);
  return similar('Names differ too much');
}
