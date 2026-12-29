import { readFileSync } from 'node:fs';
import { matchItems } from '@basketwise/core';
import { describe, expect, it } from 'vitest';
import { mapFeedRow } from '../src/adapters/feed.adapter.ts';

/** The Python cleaner's sample output (services/pricefeed) must be accepted here as it is. */
const dir = new URL('../../../services/pricefeed/samples/clean/', import.meta.url);
const load = (shop: string) =>
  readFileSync(new URL(`${shop}.ndjson`, dir), 'utf8').trim().split('\n').map((line) => mapFeedRow(shop, JSON.parse(line)));
const pairs = readFileSync(new URL('matches.csv', dir), 'utf8')
  .trim().split(/\r?\n/).slice(1)
  // Only the reason can be quoted, and none of the columns used here come after a comma in the names.
  .map((l) => l.replace(/"[^"]*"/, 'reason').split(','));

describe('files from the Python cleaner', () => {
  const tesco = load('tesco');
  const sainsburys = load('sainsburys');

  it('are read without a single rejected row', () => {
    expect([...tesco, ...sainsburys].filter((r) => !r.ok)).toEqual([]);
    expect(tesco).toHaveLength(20);
    expect(sainsburys).toHaveLength(20);
  });

  it.each(pairs.filter(([decision]) => decision === 'accept'))('%s %s: the app agrees on the pair', (_decision, kind, ...rest) => {
    const find = (rows: typeof tesco, id: string) => {
      const row = rows.find((r) => r.ok && r.listing.externalId === id);
      if (!row?.ok) throw new Error(`No row ${id}`);
      return { ...row.listing, category: row.listing.categoryId };
    };
    const result = matchItems(find(tesco, rest[3]!), find(sainsburys, rest[6]!));
    expect(result).toMatchObject({ tier: kind === 'own_label' ? 'equivalent' : 'exact', decision: 'accept' });
  });
});
