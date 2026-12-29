'use client';

import Link from 'next/link';
import { useBasket } from '@/lib/state';
import { ago, money, perUnit } from '@/lib/format';
import type { Offer, Product, SearchItem } from '@/lib/types';
import { ProductThumb } from './photo';
import { Quantity } from './ui';

export function BasketQuantity({ product }: { product: Pick<Product, 'id' | 'name'> }) {
  const { quantityOf, setQuantity } = useBasket();
  return <Quantity name={product.name} value={quantityOf(product.id)} onChange={(n) => setQuantity(product, n)} />;
}

export function OfferState({ offer }: { offer: Offer }) {
  if (!offer.available) return <span className="font-medium text-bad">Unavailable</span>;
  if (offer.stale) return <span className="font-medium text-warn">Price out of date</span>;
  return null;
}

/** One product laid out like a shelf-edge label: name, then each store's price. */
export function ProductCard({ item }: { item: SearchItem }) {
  // One line per store: exact match first, then the closest own-label.
  const byStore = new Map<string, Offer>();
  for (const o of item.offers) {
    const seen = byStore.get(o.storeId);
    if (!seen || (seen.tier !== 'exact' && o.tier === 'exact')) byStore.set(o.storeId, o);
  }
  const comparable = [...byStore.values()].filter((o) => o.available && !o.stale);
  const lowest = comparable.length > 1 ? Math.min(...comparable.map((o) => o.bestPence)) : null;

  return (
    <li className="card flex flex-col overflow-hidden transition-shadow hover:shadow-lg">
      <Link href={`/product/${item.id}`} tabIndex={-1} aria-hidden className="block">
        <ProductThumb product={item} className="aspect-[4/3] w-full" />
      </Link>
      <div className="flex grow flex-col p-3 sm:p-4">
        <h3>
          <Link href={`/product/${item.id}`} className="underline-offset-4 hover:underline">
            {item.name}
          </Link>
        </h3>
        <dl className="mt-3 mb-4 grid gap-1.5 border-t border-line pt-3">
          {[...byStore.values()].map((o) => {
            const best = o.bestPence === lowest && comparable.includes(o);
            return (
              <div key={o.listingId} className="flex flex-wrap items-baseline justify-between gap-x-1 sm:gap-x-2">
                <dt className="font-medium max-sm:text-[0.95rem]">{o.storeName}</dt>
                <dd className="text-right">
                  <span className={`price text-lg max-sm:text-base ${best ? 'flash' : ''} ${o.available && !o.stale ? '' : 'text-muted line-through'}`}>{money(o.bestPence)}</span>
                  <span className="block text-sm">
                    <OfferState offer={o} />
                  </span>
                </dd>
                {o.tier === 'equivalent' && <dd className="w-full text-sm text-muted">Own-label equivalent</dd>}
                {o.promotions.length > 0 && <dd className="w-full text-sm font-medium text-beet">{o.promotions.map((p) => p.label).join(' · ')}</dd>}
              </div>
            );
          })}
        </dl>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 max-sm:[&>:last-child]:w-full">
          <span className="text-sm text-muted">{item.cheapest ? perUnit(item.cheapest.unitPrice) : 'No current price'}</span>
          <BasketQuantity product={item} />
        </div>
      </div>
    </li>
  );
}

export function OfferTable({ offers, sort }: { offers: Offer[]; sort: 'price' | 'unit' }) {
  const rows = [...offers].sort((a, b) => {
    const usable = Number(b.available && !b.stale) - Number(a.available && !a.stale);
    const price = sort === 'price' ? a.bestPence - b.bestPence : (a.unitPrice?.pence ?? Infinity) - (b.unitPrice?.pence ?? Infinity);
    return usable || price;
  });
  const usable = rows.filter((o) => o.available && !o.stale);
  const lowest = usable.length > 1 ? Math.min(...usable.map((o) => o.bestPence)) : null;
  return (
    <div className="card overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Supermarket</th>
            <th scope="col">Price</th>
            <th scope="col">Unit price</th>
            <th scope="col">Offers</th>
            <th scope="col">Checked</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={o.listingId}>
              <td>
                <span className="font-semibold">{o.storeName}</span>
                <span className="block min-w-44 text-sm text-muted">
                  {o.tier === 'exact' ? 'Same product' : o.tier === 'equivalent' ? 'Own-label equivalent' : 'Similar product'}: {o.name}
                </span>
                {o.url && (
                  <a href={o.url} target="_blank" rel="noopener noreferrer" className="link text-sm">
                    View at {o.storeName}
                  </a>
                )}
              </td>
              <td>
                <span className={`price text-lg ${usable.includes(o) && o.bestPence === lowest ? 'flash' : ''} ${usable.includes(o) ? '' : 'text-muted line-through'}`}>
                  {money(o.bestPence)}
                </span>
                <span className="block text-sm">
                  <OfferState offer={o} />
                </span>
              </td>
              <td className="whitespace-nowrap">{perUnit(o.unitPrice) ?? 'Not known'}</td>
              <td className="min-w-36">
                {o.promotions.length
                  ? o.promotions.map((p) => (
                      <span key={p.label} className="block">
                        {p.label}
                        {p.loyaltyOnly && <span className="text-sm text-muted"> with card</span>}
                      </span>
                    ))
                  : 'None'}
              </td>
              <td className="text-sm whitespace-nowrap text-muted" suppressHydrationWarning>
                {ago(o.checkedAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
