'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Empty } from '@/components/empty';
import { Results, SettingsForm } from '@/components/results';
import { Notice } from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import { useBasket, useSite } from '@/lib/state';
import type { Optimised, Settings } from '@/lib/types';

export default function ResultsPage() {
  return (
    <Suspense>
      <ResultsView />
    </Suspense>
  );
}

/** Compares the working basket, or a saved list when the address has ?list=. */
function ResultsView() {
  const listId = useSearchParams().get('list');
  const { user } = useSite();
  const { entries, ready } = useBasket();
  const [settings, setSettings] = useState<Settings>({ loyaltyStoreIds: user?.loyaltyStoreIds ?? [], allowEquivalents: true, delivery: true, maxStores: 2 });
  const [shown, setShown] = useState<{ data: Optimised; settings: Settings } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [showOptions, setShowOptions] = useState(false);
  const items = JSON.stringify(entries.map(({ productId, quantity }) => ({ productId, quantity })));
  const empty = !listId && ready && entries.length === 0;

  useEffect(() => {
    if ((!listId && !ready) || empty) return;
    let current = true;
    setBusy(true);
    // Wait briefly, so ticking several options sends one request.
    const timer = setTimeout(async () => {
      try {
        const data = listId
          ? await api<Optimised>('POST', `/lists/${encodeURIComponent(listId)}/optimise`, settings)
          : await api<Optimised>('POST', '/optimise', { items: JSON.parse(items), settings });
        if (!current) return;
        setShown({ data, settings });
        setError('');
      } catch (err) {
        if (current) setError(messageOf(err));
      } finally {
        if (current) setBusy(false);
      }
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [listId, ready, empty, items, settings]);

  if (empty) {
    return (
      <Empty title="Nothing to compare yet">
        <p className="mt-2 text-muted">Fill your basket first, then come back for the totals.</p>
        <Link href="/search" className="btn btn-primary mt-5">
          Browse groceries
        </Link>
      </Empty>
    );
  }
  return (
    <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="grid grid-cols-1 gap-5">
        <div>
          <Link href={listId ? `/lists/${listId}` : '/basket'} className="link">
            {listId ? 'Back to list' : 'Back to basket'}
          </Link>
          <h1 className="mt-1">Your totals</h1>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        {!shown && !error && <p className="text-muted">Working out your totals…</p>}
        {shown && !error && (
          <div aria-busy={busy} className={busy ? 'opacity-60' : ''}>
            <Results data={shown.data} settings={shown.settings} />
          </div>
        )}
      </div>
      <aside className="grid gap-4 max-lg:order-first lg:sticky lg:top-24">
        {/* On a phone the options stay folded, so the answer comes first. */}
        <button type="button" className="btn btn-quiet lg:hidden" aria-expanded={showOptions} onClick={() => setShowOptions(!showOptions)}>
          {showOptions ? 'Hide options' : `Options: ${settings.delivery ? 'home delivery' : 'in store'}`}
        </button>
        <div className={showOptions ? '' : 'max-lg:hidden'}>
          <SettingsForm value={settings} onChange={setSettings} />
        </div>
        {shown && listId && !error && (
          <Notice tone="good" title="Ready for the extension">
            This plan is saved. Open the Basketwise extension to start your shop.{' '}
            <Link href="/extension" className="underline underline-offset-4">
              Set it up
            </Link>
          </Notice>
        )}
      </aside>
    </div>
  );
}
