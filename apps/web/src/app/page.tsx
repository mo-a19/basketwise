import Link from 'next/link';
import { SearchForm } from '@/components/header';
import { Photo } from '@/components/photo';
import { ProductCard } from '@/components/products';
import { TryBasket, type SampleProduct } from '@/components/try-basket';
import { plural } from '@/lib/format';
import { aislePhoto, productPhoto } from '@/lib/photos';
import { getCatalogue, read } from '@/lib/server';
import type { SearchItem, SearchPage } from '@/lib/types';

const POPULAR = ['milk', 'bread', 'eggs', 'baked beans', 'pasta', 'tea bags'];
/** What the sample basket offers: a search, and a short label for its tile. */
const SAMPLES = [
  ['semi skimmed milk', 'Milk'], ['warburtons', 'Bread'], ['eggs', 'Eggs'], ['bananas', 'Bananas'], ['chicken breast', 'Chicken'],
  ['penne', 'Pasta'], ['cheddar', 'Cheese'], ['yorkshire tea', 'Tea'], ['orange juice', 'Juice'], ['persil', 'Laundry'],
] as const;

const search = async (params: Record<string, string>) => (await read<SearchPage>(`/products?${new URLSearchParams(params)}`))?.items ?? [];

async function getSamples(): Promise<SampleProduct[]> {
  const found = await Promise.all(SAMPLES.map(([q]) => search({ q, perPage: '1' })));
  return found.flatMap(([p], i) => (p ? [{ id: p.id, name: p.name, label: SAMPLES[i]![1], photo: productPhoto(p) }] : []));
}

/** The difference between the dearest and cheapest supermarket, as a share of the dearest. */
function priceGap(item: SearchItem): number {
  const prices = item.offers.filter((o) => o.available && !o.stale && o.tier === 'exact').map((o) => o.bestPence);
  return prices.length > 1 ? 1 - Math.min(...prices) / Math.max(...prices) : 0;
}

export default async function Home() {
  const [{ categories, stores, aiList }, samples, browse] = await Promise.all([getCatalogue(), getSamples(), search({ perPage: '50' })]);
  const aisles = categories.filter((c) => c.productCount > 0);
  const gaps = browse.filter((p) => priceGap(p) > 0).sort((a, b) => priceGap(b) - priceGap(a)).slice(0, 4);

  return (
    <div className="grid grid-cols-1 gap-14 sm:gap-20">
      <section className="bleed relative -mt-8 overflow-hidden bg-beet text-white">
        <Photo src="/photos/shelf.webp" eager className="absolute max-lg:inset-x-0 max-lg:bottom-0 max-lg:h-[26rem] max-lg:w-full lg:inset-y-0 lg:right-0 lg:h-full lg:w-[42%]" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 pt-12 pb-10 lg:grid-cols-[minmax(0,1fr)_27rem] lg:gap-16 lg:py-14">
          <div className="lg:max-w-[33rem]">
            <h1 className="text-[clamp(2.75rem,1.6rem+4.6vw,4.75rem)] leading-[1.02] tracking-[-0.03em]">
              One shopping list. <span className="flash text-ink">Every total.</span>
            </h1>
            <p className="mt-6 mb-7 max-w-[44ch] text-lg text-white/90">
              See what your whole shop costs at {stores.map((s) => s.name).join(' and ')}, delivery included, and whether splitting it is worth the trouble.
            </p>
            <SearchForm large />
            <p className="mt-4 flex flex-wrap items-center gap-2">
              {POPULAR.map((q) => (
                <Link key={q} href={`/search?q=${encodeURIComponent(q)}`} className="inline-flex min-h-10 items-center rounded-full border border-white/40 px-4 font-medium transition-colors hover:bg-white hover:text-beet">
                  {q}
                </Link>
              ))}
            </p>
            {aiList && (
              <p className="mt-4">
                <Link href="/ai-list" className="btn btn-quiet">
                  Turn a list or a meal into a basket with AI
                </Link>
              </p>
            )}
          </div>
          {samples.length > 0 && (
            <div className="justify-self-center lg:justify-self-end">
              <TryBasket products={samples} />
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="aisles">
        <h2 id="aisles" className="mb-5 text-3xl">
          Browse the aisles
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
          {aisles.map((c) => (
            <li key={c.id}>
              <Link href={`/search?category=${c.id}`} className="card group block h-full overflow-hidden transition-shadow hover:shadow-lg">
                <span className="block aspect-[16/10] overflow-hidden">
                  <Photo src={aislePhoto(c.id)} className="size-full transition-transform duration-300 group-hover:scale-105" />
                </span>
                <span className="flex justify-between gap-x-3 px-4 py-3 max-sm:flex-col sm:flex-wrap sm:items-baseline">
                  <span className="font-display text-lg font-semibold">{c.name}</span>
                  <span className="text-sm text-muted">{plural(c.productCount, 'product')}</span>
                </span>
              </Link>
            </li>
          ))}
          <li>
            <Link href="/search" className="flex h-full min-h-32 flex-col justify-end rounded-lg bg-beet p-4 text-white transition-colors hover:bg-beet-dark">
              <span className="font-display text-2xl leading-tight font-semibold">See all groceries</span>
            </Link>
          </li>
        </ul>
      </section>

      {gaps.length > 0 && (
        <section aria-labelledby="gaps">
          <h2 id="gaps" className="text-3xl">
            Same product, different price
          </h2>
          <p className="mt-2 mb-5 text-muted">Small gaps on a few items add up over a whole shop.</p>
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {gaps.map((i) => (
              <ProductCard key={i.id} item={i} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="how" className="grid overflow-hidden rounded-xl bg-card lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Photo src="/photos/bags.webp" className="h-56 w-full lg:h-full" />
        <div className="p-6 sm:p-10">
          <h2 id="how" className="text-3xl">
            What the total includes
          </h2>
          <dl className="mt-6 grid gap-x-10 gap-y-6 sm:grid-cols-2 [&_dd]:mt-1 [&_dd]:text-muted [&_dt]:font-display [&_dt]:text-lg [&_dt]:font-semibold">
            <div>
              <dt>Like for like</dt>
              <dd>The same branded product at each supermarket, and own-label goods of the same type and size.</dd>
            </div>
            <div>
              <dt>Offers you can use</dt>
              <dd>Multibuys count. Loyalty prices count only if you have the card.</dd>
            </div>
            <div>
              <dt>Delivery and minimum orders</dt>
              <dd>A split that looks cheaper on the shelf but costs more on the doorstep does not win.</dd>
            </div>
            <div>
              <dt>No guessing</dt>
              <dd>If a price is missing or out of date, we tell you.</dd>
            </div>
          </dl>
          <Link href="/how-it-works" className="link mt-7 inline-block">
            Read how it works
          </Link>
        </div>
      </section>
    </div>
  );
}
