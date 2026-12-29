import { describe, expect, it } from 'vitest';
import { back, currentUrl, isFinished, isPrivatePage, record, safeUrl, start, summary, type Plan } from '../src/transfer.ts';

const plan: Plan = {
  id: 'p1', listName: 'Weekly', createdAt: '2026-12-26T00:00:00Z',
  orders: [
    {
      storeId: 'tesco', storeName: 'Tesco', goodsPence: 500,
      items: [
        { listingId: 'a', name: 'Milk', quantity: 2, url: 'https://www.tesco.com/groceries/en-GB/products/1' },
        { listingId: 'b', name: 'Bread', quantity: 1, url: 'https://evil.example/' },
        { listingId: 'c', name: 'Eggs', quantity: 1, url: null },
      ],
    },
  ],
};

describe('guided shop', () => {
  it('walks through every item and sums up', () => {
    let t = start(plan, 'tesco', 7);
    expect(currentUrl(t)).toContain('products/1');
    t = record(record(record(t, 0, 'added'), 1, 'failed'), 2, 'skipped');
    expect(isFinished(t)).toBe(true);
    const s = summary(t);
    expect([s.added, s.failed, s.skipped].map((x) => x.map((i) => i.name))).toEqual([['Milk'], ['Bread'], ['Eggs']]);
  });
  it('ignores a double click', () => {
    const once = record(start(plan, 'tesco', 7), 0, 'added');
    expect(record(once, 0, 'added')).toBe(once);
  });
  it('can go back and change an answer', () => {
    const t = back(record(start(plan, 'tesco', 7), 0, 'failed'));
    expect(t.index).toBe(0);
    expect(t.items[0]!.outcome).toBeNull();
    expect(back(t)).toBe(t);
  });
  it('refuses a supermarket that is not in the plan', () => {
    expect(() => start(plan, 'sainsburys', 7)).toThrow();
  });
  it('drops links to other sites', () => {
    expect(start(plan, 'tesco', 7).items[1]!.url).toBeNull();
    for (const bad of ['http://www.tesco.com/x', 'https://www.tesco.com.evil.example/', 'javascript:alert(1)', 'https://www.sainsburys.co.uk/']) {
      expect(safeUrl('tesco', bad)).toBeNull();
    }
  });
  it('stays off checkout and account pages', () => {
    for (const p of ['/groceries/en-GB/checkout', '/account/login', '/gol-ui/payment']) expect(isPrivatePage(p)).toBe(true);
    for (const p of ['/groceries/en-GB/products/1', '/gol-ui/product/milk', '/groceries/en-GB/trolley']) expect(isPrivatePage(p)).toBe(false);
  });
});
