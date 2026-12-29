import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { ProductThumb } from '@/components/photo';
import { BasketQuantity, OfferTable } from '@/components/products';
import { dateTime, money, sizeText } from '@/lib/format';
import { getCatalogue, read } from '@/lib/server';
import type { ProductDetail } from '@/lib/types';

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ sort?: string }> };
const load = cache((id: string) => read<ProductDetail>(`/products/${encodeURIComponent(id)}`));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await load((await params).id);
  return { title: product ? `${product.name} prices` : 'Product not found' };
}

export default async function ProductPage({ params, searchParams }: Props) {
  const { id } = await params;
  const [product, { categories, stores }, { sort }] = await Promise.all([load(id), getCatalogue(), searchParams]);
  if (!product) notFound();
  const category = categories.find((c) => c.id === product.categoryId);
  const storeName = (sid: string) => stores.find((s) => s.id === sid)?.name ?? sid;
  const byUnit = sort === 'unit';
  const usable = product.offers.filter((o) => o.available && !o.stale).sort((a, b) => a.bestPence - b.bestPence);
  const lowest = usable[0];
  const saving = lowest ? usable.at(-1)!.bestPence - lowest.bestPence : 0;

  return (
    <div className="grid grid-cols-1 gap-10">
      <section className="grid items-center gap-6 md:grid-cols-2 md:gap-10">
        <ProductThumb product={product} className="aspect-[4/3] w-full rounded-xl" />
        <div>
          {category && (
            <Link href={`/search?category=${category.id}`} className="link">
              {category.name}
            </Link>
          )}
          <h1 className="mt-1 text-[clamp(1.9rem,1.4rem+2vw,2.9rem)]">{product.name}</h1>
          <p className="mt-2 text-muted">{[product.ownLabel ? 'Own label' : product.brand, sizeText(product.size)].filter(Boolean).join(', ')}</p>
          {product.description && <p className="mt-3 max-w-prose">{product.description}</p>}
          {saving > 0 && (
            <p className="mt-5 text-lg">
              Cheapest at <strong>{lowest!.storeName}</strong>, <strong className="text-good">{money(saving)} less</strong> than the dearest.
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <BasketQuantity product={product} />
            <Link href={`/compare?ids=${product.id}`} className="btn btn-quiet">
              Compare
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="prices">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="prices">Prices</h2>
          <nav aria-label="Sort prices" className="segments">
            {[
              ['price', 'By price', !byUnit],
              ['unit', 'By unit price', byUnit],
            ].map(([key, label, on]) => (
              <Link key={String(key)} href={`?sort=${key}`} scroll={false} aria-current={on ? 'true' : undefined}>
                {label}
              </Link>
            ))}
          </nav>
        </div>
        {product.offers.length ? <OfferTable offers={product.offers} sort={byUnit ? 'unit' : 'price'} /> : <p className="card p-4">No supermarket we cover sells this at the moment.</p>}
      </section>

      {product.similar.length > 0 && (
        <section aria-labelledby="similar">
          <h2 id="similar">Similar, but not the same</h2>
          <p className="mt-1 mb-3 text-muted">A different brand, size or variety. We never swap these into your basket.</p>
          <OfferTable offers={product.similar} sort={byUnit ? 'unit' : 'price'} />
        </section>
      )}

      {product.history.length > 0 && (
        <section aria-labelledby="history">
          <h2 id="history" className="mb-3">
            Shelf price changes
          </h2>
          <ul className="card divide-y divide-line">
            {product.history.slice(0, 12).map((h, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-x-6 px-4 py-2.5">
                <span>
                  {storeName(h.storeId)}: <span className="price">{h.available ? money(h.pricePence) : 'Unavailable'}</span>
                </span>
                <time dateTime={h.recordedAt} className="text-muted">
                  {dateTime(h.recordedAt)}
                </time>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
