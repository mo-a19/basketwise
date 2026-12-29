'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Empty } from '@/components/empty';
import { ProductRow } from '@/components/product-row';
import { StoreTotals } from '@/components/totals';
import { Field, Notice, Quantity } from '@/components/ui';
import { api, messageOf } from '@/lib/api';
import { plural } from '@/lib/format';
import { useBasket, useSite } from '@/lib/state';
import type { SavedList } from '@/lib/types';
import { useTotals } from '@/lib/use-totals';

export default function BasketPage() {
  const { entries, ready, setQuantity, clear } = useBasket();
  const { user } = useSite();
  const router = useRouter();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const totals = useTotals(entries, { loyaltyStoreIds: user?.loyaltyStoreIds ?? [], allowEquivalents: true, delivery: true, maxStores: 2 });

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name'));
    setSaving(true);
    setError('');
    try {
      const list = await api<SavedList>('POST', '/lists', { name, items: entries.map(({ productId, quantity }) => ({ productId, quantity })) });
      router.push(`/lists/${list.id}`);
    } catch (err) {
      setError(messageOf(err));
      setSaving(false);
    }
  };

  if (!ready) return <p className="text-muted">Loading your basket…</p>;
  if (!entries.length) {
    return (
      <Empty title="Your basket is empty">
        <p className="mt-2 text-muted">Add what you need, then compare the total at each supermarket.</p>
        <Link href="/search" className="btn btn-primary mt-5">
          Browse groceries
        </Link>
      </Empty>
    );
  }
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section>
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <h1>Your basket</h1>
            <p className="mt-1 text-muted">{plural(entries.length, 'product')}</p>
          </div>
          <button type="button" className="btn btn-text" onClick={() => confirm('Remove everything from your basket?') && clear()}>
            Empty basket
          </button>
        </div>
        <ul className="card divide-y divide-line">
          {entries.map((e) => (
            <ProductRow key={e.productId} product={{ id: e.productId, name: e.name }}>
              <Quantity name={e.name} value={e.quantity} onChange={(n) => setQuantity({ id: e.productId, name: e.name }, n)} />
            </ProductRow>
          ))}
        </ul>
      </section>

      <aside className="card grid gap-4 p-5 lg:sticky lg:top-24">
        <div>
          <h2 className="mb-1">Delivered to your door</h2>
          <StoreTotals totals={totals} emptyText="Your totals appear here." />
        </div>
        <Link href="/results" className="btn btn-primary min-h-12 text-lg">
          Compare totals
        </Link>
        <hr className="border-line" />
        {user ? (
          <form onSubmit={save} className="grid gap-3">
            <Field label="Save as a list" name="name" defaultValue="Weekly shop" maxLength={80} required />
            {error && <Notice tone="bad">{error}</Notice>}
            <button className="btn btn-quiet" disabled={saving}>
              {saving ? 'Saving…' : 'Save list'}
            </button>
          </form>
        ) : (
          <p className="text-muted">
            <Link href="/login?next=/basket" className="link">
              Sign in
            </Link>{' '}
            to save this as a list and use the browser extension.
          </p>
        )}
      </aside>
    </div>
  );
}
