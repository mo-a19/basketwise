'use client';

import type { MissingReason, Plan, SingleStoreResult } from '@basketwise/core';
import { money, plural } from '@/lib/format';
import { useSite } from '@/lib/state';
import type { Optimised, Settings } from '@/lib/types';
import { ProductThumb } from './photo';
import { Notice } from './ui';

const REASONS: Record<MissingReason, string> = {
  not_sold: 'not sold here',
  unavailable: 'unavailable',
  stale: 'price is out of date',
  only_equivalent: 'only an own-label equivalent is sold',
};

export function SettingsForm({ value, onChange }: { value: Settings; onChange: (s: Settings) => void }) {
  const { stores } = useSite();
  const row = 'flex min-h-11 items-center gap-3';
  return (
    <div className="card grid gap-5 p-4">
      <fieldset>
        <legend className="mb-1 font-semibold">How will you shop?</legend>
        <label className={row}>
          <input type="radio" name="mode" checked={value.delivery} onChange={() => onChange({ ...value, delivery: true })} />
          Home delivery
        </label>
        <label className={row}>
          <input type="radio" name="mode" checked={!value.delivery} onChange={() => onChange({ ...value, delivery: false })} />
          In store, no delivery fees
        </label>
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-semibold">Loyalty cards you have</legend>
        {stores.filter((s) => s.loyaltyScheme).map((s) => (
          <label key={s.id} className={row}>
            <input
              type="checkbox"
              checked={value.loyaltyStoreIds.includes(s.id)}
              onChange={(e) =>
                onChange({ ...value, loyaltyStoreIds: e.target.checked ? [...value.loyaltyStoreIds, s.id] : value.loyaltyStoreIds.filter((x) => x !== s.id) })
              }
            />
            {s.loyaltyScheme} ({s.name})
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-semibold">Options</legend>
        <label className={row}>
          <input type="checkbox" checked={value.allowEquivalents} onChange={(e) => onChange({ ...value, allowEquivalents: e.target.checked })} />
          Swap between own-label equivalents
        </label>
        <label className={row}>
          <input type="checkbox" checked={value.maxStores > 1} onChange={(e) => onChange({ ...value, maxStores: e.target.checked ? 2 : 1 })} />
          Allow splitting across two supermarkets
        </label>
      </fieldset>
    </div>
  );
}

export function Results({ data, settings }: { data: Optimised; settings: Settings }) {
  const { result } = data;
  const { best } = result;
  const names = best?.orders.map((o) => o.storeName).join(' and ');
  const complete = result.uncovered.length === 0;

  return (
    <div className="grid grid-cols-1 gap-8">
      <section aria-labelledby="answer" className="rounded-xl bg-beet p-6 text-white sm:p-8">
        {best ? (
          <>
            <h2 id="answer" className="text-2xl sm:text-3xl">
              {result.provenOptimal ? 'Cheapest: ' : 'Best we found: '}
              {best.orders.length > 1 ? `split between ${names}` : `everything at ${names}`}
            </h2>
            <p className="price mt-4 text-6xl sm:text-7xl">
              <span className="flash inline-block py-1 text-ink">{money(best.totalPence)}</span>
            </p>
            <p className="mt-4 text-white/85">
              {money(best.goodsPence)} of groceries{settings.delivery ? ` plus ${money(best.feesPence)} in estimated delivery fees` : ', with no delivery fees'}.
            </p>
            <Saving result={result} />
          </>
        ) : (
          <>
            <h2 id="answer">{noPlan(data, settings).title}</h2>
            <p className="mt-2 text-white/85">{noPlan(data, settings).help}</p>
          </>
        )}
      </section>

      {!complete && (
        <Notice tone="warn" title={`${plural(result.uncovered.length, 'item')} left out of the total`}>
          <ul className="mt-1 list-disc pl-5">
            {result.uncovered.map((u) => (
              <li key={u.lineId}>
                {u.name}: {REASONS[u.reason]}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <section aria-labelledby="stores">
        <h2 id="stores" className="mb-3">
          Buying everything in one place
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {result.singleStores.map((s) => (
            <StoreCard key={s.storeId} store={s} cheapest={s.storeId === result.cheapestSingleStoreId} bestPence={best?.totalPence ?? null} />
          ))}
        </div>
      </section>

      {best && <PlanView plan={best} />}

      <p className="max-w-prose text-sm text-muted">
        Delivery fees are estimates because slot prices vary. Offers that combine different products are not included, so the total at the till can be
        lower. Prices are national and can differ by area. Check the supermarket&rsquo;s own total before you pay.
      </p>
    </div>
  );
}

/** Why there is no plan, and what the shopper can change. */
function noPlan({ result }: Optimised, settings: Settings): { title: string; help: string } {
  if (result.singleStores.every((s) => !s.plan)) {
    return { title: 'We could not price this basket', help: 'None of these items has a current price at a supermarket we cover.' };
  }
  if (settings.delivery && result.singleStores.some((s) => s.belowMinimumPence > 0)) {
    return {
      title: 'No delivery order covers this basket',
      help: 'A supermarket you would need has a minimum order that this basket does not reach. Add more items, or choose in store.',
    };
  }
  return { title: 'No single supermarket sells everything here', help: 'Allow splitting across two supermarkets, or remove the items listed as missing below.' };
}

function Saving({ result }: { result: Optimised['result'] }) {
  if (result.savingPence === null) {
    return <p className="mt-2">No supermarket can supply the whole list, so there is no single-store price to compare with.</p>;
  }
  const dearest = result.savingVsDearestPence ?? 0;
  if (result.savingPence > 0) {
    return <p className="mt-2 text-lg font-semibold text-flash">Saves {money(result.savingPence)} compared with the cheapest single supermarket.</p>;
  }
  if (dearest > 0) return <p className="mt-2 text-lg font-semibold text-flash">Saves {money(dearest)} compared with the dearest supermarket. Splitting would not save more.</p>;
  return <p className="mt-2">Your basket costs the same whichever way you buy it.</p>;
}

function StoreCard({ store, cheapest, bestPence }: { store: SingleStoreResult; cheapest: boolean; bestPence: number | null }) {
  const extra = store.complete && store.plan && bestPence !== null ? store.plan.totalPence - bestPence : 0;
  return (
    <div className={`card p-5 ${cheapest ? 'border-2 border-ink' : ''}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-lg">{store.storeName}</h3>
        {extra > 0 && <span className="font-semibold text-bad">{money(extra)} more</span>}
      </div>
      <p className="price mt-2 text-3xl">
        <span className={cheapest ? 'flash' : ''}>{store.plan ? money(store.plan.totalPence) : 'No items'}</span>
      </p>
      {store.complete ? (
        <p className="mt-1 text-sm text-muted">{cheapest ? 'Cheapest single supermarket' : 'Has everything on your list'}</p>
      ) : (
        <div className="mt-1 text-sm text-warn">
          {store.belowMinimumPence > 0 && <p>{money(store.belowMinimumPence)} short of the minimum order.</p>}
          {store.missing.length > 0 && (
            <details>
              <summary className="cursor-pointer py-1 font-medium">Price excludes {plural(store.missing.length, 'item')}</summary>
              <ul className="list-disc pl-5">
                {store.missing.map((m) => (
                  <li key={m.lineId}>
                    {m.name}: {REASONS[m.reason]}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function PlanView({ plan }: { plan: Plan }) {
  return (
    <section aria-labelledby="plan" className="grid grid-cols-1 gap-5">
      <h2 id="plan">What to buy where</h2>
      {plan.orders.map((o) => (
        <div key={o.storeId} className="card overflow-x-auto">
          <h3 className="px-4 pt-5 pb-1 text-xl">{o.storeName}</h3>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Qty</th>
                <th scope="col" className="text-right">
                  Price
                </th>
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => (
                <tr key={l.lineId}>
                  <td>
                    <div className="flex items-center gap-3">
                      <ProductThumb product={l} className="size-12 rounded-md max-sm:size-10" />
                      <div>
                        {l.url ? (
                          <a href={l.url} target="_blank" rel="noopener noreferrer" className="link">
                            {l.name}
                          </a>
                        ) : (
                          l.name
                        )}
                        {l.tier === 'equivalent' && <span className="block text-sm text-muted">Own-label equivalent of what you chose</span>}
                        {l.offers.length > 0 && <span className="block text-sm text-beet">{l.offers.join(' · ')}</span>}
                      </div>
                    </div>
                  </td>
                  <td className="align-middle! tabular-nums">{l.quantity}</td>
                  <td className="text-right align-middle!">
                    <span className="price">{money(l.totalPence)}</span>
                    {l.totalPence < l.shelfPence && <s className="block text-sm text-muted">{money(l.shelfPence)}</s>}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="[&_td]:border-0 [&_td]:py-1.5">
              <SumRow label="Groceries" pence={o.goodsPence} />
              {o.deliveryPence > 0 && <SumRow label="Delivery (estimate)" pence={o.deliveryPence} />}
              {o.smallBasketFeePence > 0 && <SumRow label="Small-basket charge" pence={o.smallBasketFeePence} />}
              <SumRow label={`Total at ${o.storeName}`} pence={o.totalPence} strong />
            </tfoot>
          </table>
        </div>
      ))}
    </section>
  );
}

function SumRow({ label, pence, strong }: { label: string; pence: number; strong?: boolean }) {
  return (
    <tr className={strong ? 'font-semibold' : 'text-muted'}>
      <td colSpan={2}>{label}</td>
      <td className="price text-right">{money(pence)}</td>
    </tr>
  );
}
