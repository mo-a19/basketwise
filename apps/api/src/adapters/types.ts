import type { PackSize, Promotion } from '@basketwise/core';

/** One supermarket item in our own format, whatever the provider sent. */
export interface NormalisedListing {
  externalId: string;
  name: string;
  brand: string | null;
  ownLabel: boolean;
  gtin: string | null;
  size: PackSize | null;
  categoryId: string | null;
  url: string | null;
  imageUrl: string | null;
  pricePence: number;
  available: boolean;
  priceCheckedAt: Date;
  promotions: (Promotion & { endsAt?: Date | null })[];
}

export type AdapterItem = { ok: true; listing: NormalisedListing } | { ok: false; reason: string };

/**
 * The only thing a new supermarket has to implement. Adapters read from an
 * authorised source and never touch the database.
 */
export interface StoreAdapter {
  readonly storeId: string;
  /** Recorded on each listing. 'demo' marks invented prices. */
  readonly source: string;
  /** Yields the full current range. Throws if the source cannot be read to the end. */
  fetchListings(): AsyncIterable<AdapterItem>;
}

export const ADAPTERS = Symbol('ADAPTERS');
