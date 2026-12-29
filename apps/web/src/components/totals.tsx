'use client';

import { money } from '@/lib/format';
import { useSite } from '@/lib/state';
import type { TotalsState } from '@/lib/use-totals';

/** The total at each supermarket, with the cheapest one flagged, and the best plan in a sentence. */
export function StoreTotals({ totals, emptyText }: { totals: TotalsState; emptyText: string }) {
  const { stores } = useSite();
  const { data, error, busy } = totals;
  const result = data?.result;
  if (error) return <p className="text-sm font-medium text-bad">{error}</p>;

  return (
    <div aria-busy={busy} aria-live="polite">
      <dl className="grid gap-1">
        {stores.map((s) => {
          const store = result?.singleStores.find((x) => x.storeId === s.id);
          const cheapest = store?.complete && s.id === result?.cheapestSingleStoreId;
          return (
            <div key={s.id} className="flex min-h-11 items-center justify-between gap-3 border-b border-dashed border-line">
              <dt className="font-semibold">{s.name}</dt>
              <dd className={`price text-xl transition-opacity ${busy && result ? 'opacity-50' : ''}`}>
                {store?.belowMinimumPence ? (
                  <span className="font-sans text-sm font-medium text-warn">{money(store.belowMinimumPence)} below minimum order</span>
                ) : store && !store.complete ? (
                  <span className="font-sans text-sm font-medium text-warn">Does not sell everything</span>
                ) : (
                  <span className={cheapest ? 'flash' : ''}>{store?.plan ? money(store.plan.totalPence) : '£–'}</span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <p className="mt-3 min-h-12 text-[0.95rem]">{verdict(result, busy) ?? emptyText}</p>
    </div>
  );
}

function verdict(result: NonNullable<TotalsState['data']>['result'] | undefined, busy: boolean) {
  if (!result) return busy ? 'Adding it up…' : null;
  const { best } = result;
  if (!best) return 'No delivery order covers this yet. Add more, or shop in store.';
  const names = best.orders.map((o) => o.storeName).join(' and ');
  if (best.orders.length > 1) {
    return (
      <>
        Splitting between {names} costs <strong>{money(best.totalPence)}</strong>
        {result.savingPence ? <strong className="text-good">, saving {money(result.savingPence)}</strong> : ''}.
      </>
    );
  }
  return (
    <>
      Buy it all at <strong>{names}</strong>
      {result.savingVsDearestPence ? <strong className="text-good"> and save {money(result.savingVsDearestPence)}</strong> : ''}.
    </>
  );
}
