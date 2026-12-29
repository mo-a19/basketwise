'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useBasket } from '@/lib/state';
import { useTotals } from '@/lib/use-totals';
import { Photo } from './photo';
import { StoreTotals } from './totals';

export interface SampleProduct {
  id: string;
  name: string;
  label: string;
  photo: string;
}

/** A working basket on the home page. Every total comes from the same sum the results page uses. */
export function TryBasket({ products }: { products: SampleProduct[] }) {
  const router = useRouter();
  const { quantityOf, setQuantity } = useBasket();
  const [on, setOn] = useState(() => new Set(products.slice(0, 7).map((p) => p.id)));
  const [delivery, setDelivery] = useState(false);
  const chosen = products.filter((p) => on.has(p.id));
  const totals = useTotals(
    chosen.map((p) => ({ productId: p.id, quantity: 1 })),
    { loyaltyStoreIds: [], allowEquivalents: true, delivery, maxStores: 2 },
  );
  const toggle = (id: string) => {
    const next = new Set(on);
    if (!next.delete(id)) next.add(id);
    setOn(next);
  };
  const use = () => {
    for (const p of chosen) if (!quantityOf(p.id)) setQuantity(p, 1);
    router.push('/results');
  };

  return (
    <section aria-labelledby="try" className="receipt w-full max-w-md bg-card px-5 pt-5 pb-8 text-ink sm:px-6">
      <h2 id="try">Try it: tap what you need</h2>
      <ul className="mt-4 grid grid-cols-5 gap-2">
        {products.map((p) => {
          const active = on.has(p.id);
          return (
            <li key={p.id}>
              <button type="button" aria-pressed={active} aria-label={p.name} onClick={() => toggle(p.id)} className="group grid w-full gap-1 text-center text-[0.8rem] leading-tight">
                <span className={`relative block aspect-square overflow-hidden rounded-lg border-2 transition ${active ? 'border-beet' : 'border-transparent opacity-45 grayscale group-hover:opacity-80'}`}>
                  <Photo src={p.photo} eager className="size-full" />
                  {active && (
                    <svg viewBox="0 0 20 20" aria-hidden className="absolute right-0 bottom-0 size-5 rounded-tl-md bg-beet p-1 text-white">
                      <path d="M3 10.5 8 15l9-10" fill="none" stroke="currentColor" strokeWidth="3" />
                    </svg>
                  )}
                </span>
                <span className={active ? 'font-semibold' : 'text-muted'}>{p.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <fieldset className="mt-4 grid grid-cols-2 rounded-md bg-paper p-1 text-[0.95rem]">
        <legend className="sr-only">How will you shop?</legend>
        {[
          [false, 'In store'],
          [true, 'Delivered'],
        ].map(([value, label]) => (
          <label
            key={String(label)}
            className={`grid min-h-10 cursor-pointer place-items-center rounded font-semibold has-focus-visible:outline-3 has-focus-visible:outline-beet ${delivery === value ? 'bg-card shadow-sm' : 'text-muted'}`}
          >
            <input type="radio" name="try-mode" className="sr-only" checked={delivery === value} onChange={() => setDelivery(value === true)} />
            {label}
          </label>
        ))}
      </fieldset>
      <div className="mt-3">
        <StoreTotals totals={totals} emptyText="Tap at least one item to see its total." />
      </div>
      <button type="button" className="btn btn-primary mt-3 min-h-12 w-full text-base" disabled={!chosen.length} onClick={use}>
        See the full comparison
      </button>
    </section>
  );
}
