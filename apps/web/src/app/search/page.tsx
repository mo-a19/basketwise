import type { Metadata } from 'next';
import Link from 'next/link';
import { Photo } from '@/components/photo';
import { ProductCard } from '@/components/products';
import { plural } from '@/lib/format';
import { aislePhoto } from '@/lib/photos';
import { getCatalogue, read } from '@/lib/server';
import type { SearchPage } from '@/lib/types';

type Params = { q?: string; category?: string; sort?: string; page?: string };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const SORTS = [
  ['relevance', 'Best match'],
  ['price', 'Lowest price'],
  ['unit_price', 'Lowest unit price'],
  ['name', 'Name'],
] as const;

export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const q = one((await searchParams).q)?.slice(0, 100);
  return { title: q ? `${q} prices` : 'Browse groceries' };
}

export default async function Search({ searchParams }: { searchParams: Promise<Params> }) {
  const raw = await searchParams;
  const q = (one(raw.q) ?? '').trim().slice(0, 100);
  const category = one(raw.category);
  const sort = SORTS.find(([id]) => id === one(raw.sort))?.[0] ?? 'relevance';
  const page = Math.min(500, Math.max(1, Number.parseInt(one(raw.page) ?? '1', 10) || 1));
  const { categories } = await getCatalogue();
  const current = categories.find((c) => c.id === category);

  const query = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ q, category: current?.id, sort: sort === 'relevance' ? undefined : sort, ...over })) if (v) p.set(k, String(v));
    return p.toString();
  };
  const data = (await read<SearchPage>(`/products?${query({ page })}`)) ?? { items: [], total: 0, capped: false, page: 1, perPage: 24 };
  const pages = Math.ceil(data.total / data.perPage);

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[14.5rem_minmax(0,1fr)]">
      <nav aria-label="Categories" className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        <ul className="flex gap-2 lg:grid lg:gap-1">
          {[{ id: '', name: 'All aisles' }, ...categories.filter((c) => c.productCount > 0)].map((c) => {
            const active = (current?.id ?? '') === c.id;
            return (
              <li key={c.id} className={active ? 'max-lg:order-first' : undefined}>
                <Link
                  href={`/search?${query({ category: c.id })}`}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-12 items-center gap-3 rounded-md py-1 pr-3 pl-1.5 whitespace-nowrap transition-colors ${active ? 'bg-beet font-semibold text-white' : 'hover:bg-card max-lg:bg-card'}`}
                >
                  <Photo src={c.id ? aislePhoto(c.id) : '/photos/bags.webp'} className="size-9 shrink-0 rounded" />
                  {c.name}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div>
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1>{q ? `“${q}”` : (current?.name ?? 'All groceries')}</h1>
            <p className="mt-1 text-muted">
              {plural(data.total, 'product')}
              {q && current ? ` in ${current.name}` : ''}
              {data.capped ? ' shown. Add another word to narrow this down.' : ''}
            </p>
          </div>
          <nav aria-label="Sort by" className="segments">
            {SORTS.map(([id, label]) => (
              <Link
                key={id}
                href={`/search?${query({ sort: id === 'relevance' ? undefined : id })}`}
                aria-current={sort === id ? 'true' : undefined}
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>

        {data.items.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-3">
            {data.items.map((i) => (
              <ProductCard key={i.id} item={i} />
            ))}
          </ul>
        ) : (
          <div className="card p-6">
            <h2>Nothing matches{q ? ` “${q}”` : ''}</h2>
            <p className="mt-2 text-muted">Check the spelling, or try a simpler word such as &ldquo;milk&rdquo; without a brand or size.</p>
            {(current || page > 1) && (
              <Link href={`/search?${query({ category: undefined })}`} className="link mt-3 inline-block">
                Search every aisle
              </Link>
            )}
          </div>
        )}

        {pages > 1 && (
          <nav aria-label="Pages" className="mt-6 flex items-center gap-4">
            {page > 1 && (
              <Link className="btn btn-quiet" href={`/search?${query({ page: page - 1 })}`}>
                Previous
              </Link>
            )}
            <span className="text-muted">
              Page {page} of {pages}
            </span>
            {page < pages && (
              <Link className="btn btn-quiet" href={`/search?${query({ page: page + 1 })}`}>
                Next
              </Link>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}
