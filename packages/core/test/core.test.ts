import { describe, expect, it } from 'vitest';
import {
  checkDigit, compareSizes, formatPence, lineCost, matchItems, normaliseGtin, parseSize, unitPrice,
  type MatchItem, type Promotion,
} from '../src/index.ts';

const item = (name: string, over: Partial<MatchItem> = {}): MatchItem => ({
  name, brand: null, ownLabel: false, gtin: null, size: parseSize(name), category: 'x', ...over,
});

describe('parseSize', () => {
  it.each([
    ['Heinz Beanz 415g', 415, 'g', 1],
    ['Heinz Beanz 4 x 415g', 1660, 'g', 4],
    ['Heinz Beanz 4x415g', 1660, 'g', 4],
    ['Milk 2.272L (4 pints)', 2272, 'ml', 1],
    ['Milk 4 pints', 2273.04, 'ml', 1],
    ['Milk 4 Pints 2.272L', 2272, 'ml', 1],
    ['Rice 1kg', 1000, 'g', 1],
    ['Wine 75cl', 750, 'ml', 1],
    ['Free Range Eggs 12 Pack', 12, 'each', 12],
    ['Toilet Tissue 9 rolls', 9, 'each', 9],
    ['Flour 1,500g', 1500, 'g', 1],
  ])('%s', (text, amount, unit, count) => {
    expect(parseSize(text)).toEqual({ amount, unit, count });
  });

  it('returns null when there is no size', () => {
    expect(parseSize('Loose Bananas')).toBeNull();
    expect(parseSize('Nothing 0g')).toBeNull();
  });

  it('compares sizes', () => {
    expect(compareSizes(parseSize('4 pints'), parseSize('2.272L'))).toBe('same');
    expect(compareSizes(parseSize('4 x 415g'), parseSize('1660g'))).toBe('different');
    expect(compareSizes(parseSize('500g'), parseSize('500ml'))).toBe('different');
    expect(compareSizes(null, parseSize('500g'))).toBe('unknown');
  });

  it('works out unit prices', () => {
    expect(unitPrice(140, parseSize('400g'))).toEqual({ pence: 350, per: 'kg' });
    expect(unitPrice(300, parseSize('12 pack'))).toEqual({ pence: 25, per: 'each' });
    expect(unitPrice(300, null)).toBeNull();
  });
});

describe('normaliseGtin', () => {
  it('accepts valid codes and pads them', () => {
    expect(normaliseGtin('5000157024671')).toBe('05000157024671');
    expect(checkDigit('500015702467')).toBe(1);
  });
  it('treats UPC-A and its EAN-13 form as the same code', () => {
    expect(normaliseGtin('036000291452')).toBe(normaliseGtin('0036000291452'));
  });
  it.each(['5000157024672', '123', 'abc', '', '0000000000000'])('rejects %s', (g) => {
    expect(normaliseGtin(g)).toBeNull();
  });
  it('rejects store-internal codes', () => {
    const body = '200000000001';
    expect(normaliseGtin(body + checkDigit(body))).toBeNull();
  });
});

describe('matchItems', () => {
  const gtin = '05000157024671';
  it('accepts the same barcode', () => {
    const r = matchItems(item('Heinz Beanz 415g', { gtin }), item('Heinz Baked Beans in Tomato Sauce 415g', { gtin }));
    expect(r).toMatchObject({ tier: 'exact', decision: 'accept', confidence: 1 });
  });
  it('sends a barcode match with clashing sizes to review', () => {
    expect(matchItems(item('Heinz Beanz 415g', { gtin }), item('Heinz Beanz 4x415g', { gtin })).decision).toBe('review');
  });
  it('accepts same brand, same size, same words', () => {
    const r = matchItems(item('Warburtons Toastie White Bread 800g', { brand: 'Warburtons' }), item('Warburtons White Toastie Bread 800g', { brand: 'WARBURTONS' }));
    expect(r).toMatchObject({ tier: 'exact', decision: 'accept' });
  });
  it('never makes different brands exact or equivalent', () => {
    const r = matchItems(item('Heinz Baked Beans 415g', { brand: 'Heinz' }), item('Branston Baked Beans 415g', { brand: 'Branston' }));
    expect(r.tier).toBe('similar');
    expect(r.decision).toBe('reject');
  });
  it('does not mix a brand with an own-label', () => {
    const r = matchItems(item('Cathedral City Mature Cheddar 350g', { brand: 'Cathedral City' }), item('Tesco Mature Cheddar 350g', { brand: 'Tesco', ownLabel: true }));
    expect(['similar', 'none']).toContain(r.tier);
  });
  it('treats matching own-label goods as equivalent, not exact', () => {
    const r = matchItems(
      item('Tesco British Semi Skimmed Milk 2.272L, 4 Pints', { brand: 'Tesco', ownLabel: true }),
      item("Sainsbury's British Semi Skimmed Milk 2.27L (4 pint)", { brand: "Sainsbury's", ownLabel: true }),
    );
    expect(r).toMatchObject({ tier: 'equivalent', decision: 'accept' });
  });
  it.each([
    ['Tesco Semi Skimmed Milk 2L', 'Sainsburys Whole Milk 2L'],
    ['Tesco Semi Skimmed Milk 2L', 'Sainsburys Skimmed Milk 2L'],
    ['Tesco Unsalted Butter 250g', 'Sainsburys Salted Butter 250g'],
    ['Tesco Organic Whole Milk 2L', 'Sainsburys Whole Milk 2L'],
    ['Tesco Baked Beans 400g', 'Sainsburys Baked Beans No Added Sugar 400g'],
  ])('does not equate %s and %s', (a, b) => {
    const own = { ownLabel: true };
    expect(['similar', 'none']).toContain(matchItems(item(a, { ...own, brand: 'Tesco' }), item(b, { ...own, brand: 'Sainsburys' })).tier);
  });
  it('does not equate different pack sizes', () => {
    const b = { brand: 'Heinz' };
    expect(matchItems(item('Heinz Baked Beans 415g', b), item('Heinz Baked Beans 200g', b)).tier).toBe('similar');
  });
  it('sends same brand with two different barcodes to review', () => {
    const r = matchItems(item('Heinz Baked Beans 415g', { brand: 'Heinz', gtin }), item('Heinz Baked Beans 415g', { brand: 'Heinz', gtin: '05000157076410' }));
    expect(r.decision).toBe('review');
  });
  it('gives the same answer in either direction', () => {
    const a = item('Heinz Tomato Ketchup 460g', { brand: 'Heinz' });
    const b = item('Heinz Top Down Tomato Ketchup 460g', { brand: 'Heinz' });
    expect(matchItems(a, b)).toEqual(matchItems(b, a));
  });
});

describe('lineCost', () => {
  const two: Promotion = { kind: 'multibuy', quantity: 2, totalPence: 400, loyaltyOnly: false, label: '2 for £4' };
  const club: Promotion = { kind: 'price', pricePence: 200, loyaltyOnly: true, label: 'Clubcard £2' };

  it('applies a multibuy and leaves the odd one at full price', () => {
    expect(lineCost(260, 3, [two], false)).toEqual({ totalPence: 660, shelfPence: 780, applied: ['2 for £4'] });
  });
  it('ignores loyalty offers without the card', () => {
    expect(lineCost(260, 2, [club], false).totalPence).toBe(520);
    expect(lineCost(260, 2, [club], true).totalPence).toBe(400);
  });
  it('mixes bundle sizes when that is cheapest', () => {
    const three: Promotion = { kind: 'multibuy', quantity: 3, totalPence: 540, loyaltyOnly: false, label: '3 for £5.40' };
    // Two threes (1080) beats three twos (1200); for four, two twos (800) equals three + one (800).
    expect(lineCost(260, 6, [two, three], false).totalPence).toBe(1080);
    expect(lineCost(260, 5, [two, three], false).totalPence).toBe(940);
  });
  it('ignores an offer that is worse than the shelf price', () => {
    expect(lineCost(150, 2, [two], false)).toEqual({ totalPence: 300, shelfPence: 300, applied: [] });
  });
  it('formats money', () => {
    expect(formatPence(1234)).toBe('£12.34');
    expect(formatPence(-5)).toBe('-£0.05');
  });
});
