import type { Metadata } from 'next';
import Link from 'next/link';
import { ProductThumb } from '@/components/photo';
import { BasketQuantity, OfferState } from '@/components/products';
import { money, perUnit, sizeText } from '@/lib/format';
import { getCatalogue, read } from '@/lib/server';
import type { ProductDetail, SearchPage } from '@/lib/types';

export const metadata: Metadata = { title: 'Compare products' };
const MAX = 4;

/** Side-by-side products. The choice lives in the address, so it can be shared. */
export default async function Compare({ searchParams }: { searchParams: Promise<{ ids?: string; q?: string }> }) {
  const raw = await searchParams;
  const ids = [...new Set(String(raw.ids ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)))].slice(0, MAX);
  const q = String(raw.q ?? '').trim().slice(0, 100);
  const [{ stores }, loaded, found] = await Promise.all([
    getCatalogue(),
    Promise.all(ids.map((id) => read<ProductDetail>(`/products/${id}`))),
    q ? read<SearchPage>(`/products?${new URLSearchParams({ q, perPage: '9' })}`) : null,
  ]);
  const items = loaded.filter((p) => p !== null);
  const link = (next: string[]) => `/compare?ids=${next.join(',')}`;

  return (
    <div className="grid grid-cols-1 gap-8">
      <div>
        <h1>Compare products</h1>
        <p className="mt-2 max-w-prose text-muted">Put up to {MAX} products side by side. Unit prices show the best value when pack sizes differ.</p>
      </div>

      {items.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="table min-w-[36rem]">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Detail</span>
                </th>
                {items.map((p) => (
                  <th key={p.id} scope="col" className="min-w-44 !whitespace-normal align-top">
                    <ProductThumb product={p} className="mb-3 aspect-[4/3] w-full max-w-60 rounded-md" />
                    <Link href={`/product/${p.id}`} className="link text-base">
                      {p.name}
                    </Link>
                    <Link href={link(ids.filter((i) => i !== p.id))} className="mt-1 block text-sm font-normal text-muted underline" aria-label={`Remove ${p.name}`}>
                      Remove
                    </Link>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Size</th>
                {items.map((p) => (
                  <td key={p.id}>{sizeText(p.size) ?? 'Not known'}</td>
                ))}
              </tr>
              {stores.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{s.name}</th>
                  {items.map((p) => {
                    const o = p.offers.find((x) => x.storeId === s.id && x.tier === 'exact') ?? p.offers.find((x) => x.storeId === s.id);
                    return (
                      <td key={p.id}>
                        {o ? (
                          <>
                            <span className="price text-lg">{money(o.bestPence)}</span>
                            <span className="block text-sm text-muted">{perUnit(o.unitPrice)}</span>
                            {o.tier === 'equivalent' && <span className="block text-sm text-muted">Own-label equivalent</span>}
                            {o.promotions.map((x) => (
                              <span key={x.label} className="block text-sm text-beet">
                                {x.label}
                              </span>
                            ))}
                            <span className="block text-sm">
                              <OfferState offer={o} />
                            </span>
                          </>
                        ) : (
                          <span className="text-muted">Not sold</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr>
                <th scope="row">Basket</th>
                {items.map((p) => (
                  <td key={p.id}>
                    <BasketQuantity product={p} />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {items.length < MAX && (
        <section aria-labelledby="add">
          <h2 id="add" className="mb-3">
            Add a product
          </h2>
          <form action="/compare" className="flex max-w-xl">
            <input type="hidden" name="ids" value={ids.join(',')} />
            <label htmlFor="cq" className="sr-only">
              Find a product to compare
            </label>
            <input id="cq" name="q" defaultValue={q} className="field rounded-r-none border-r-0" placeholder="Baked beans" />
            <button className="btn btn-primary rounded-l-none">Find</button>
          </form>
          {found && (
            <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {found.items.filter((f) => !ids.includes(f.id)).map((f) => (
                <li key={f.id}>
                  <Link href={link([...ids, f.id])} className="card flex min-h-14 items-center gap-3 p-3 transition-shadow hover:shadow-md">
                    <ProductThumb product={f} />
                    <span className="grow">{f.name}</span>
                    <span className="price">{f.cheapest ? money(f.cheapest.pence) : ''}</span>
                  </Link>
                </li>
              ))}
              {found.total === 0 && <li className="text-muted">Nothing matches &ldquo;{q}&rdquo;.</li>}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
