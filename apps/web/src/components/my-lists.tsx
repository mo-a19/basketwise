'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, messageOf } from '@/lib/api';
import { dateTime, plural } from '@/lib/format';
import { useBasket } from '@/lib/state';
import type { ListSummary, SavedList, SearchPage } from '@/lib/types';
import { ProductRow } from './product-row';
import { Notice, Quantity } from './ui';

export function ListIndex({ initial }: { initial: ListSummary[] }) {
  const router = useRouter();
  const [lists, setLists] = useState(initial);
  const [error, setError] = useState('');

  const create = async () => {
    const name = prompt('Name for the new list', 'New list')?.trim();
    if (!name) return;
    try {
      const list = await api<SavedList>('POST', '/lists', { name });
      router.push(`/lists/${list.id}`);
    } catch (err) {
      setError(messageOf(err));
    }
  };
  const remove = async (l: ListSummary) => {
    if (!confirm(`Delete "${l.name}"? This cannot be undone.`)) return;
    try {
      await api('DELETE', `/lists/${l.id}`);
      setLists((all) => all.filter((x) => x.id !== l.id));
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <section aria-labelledby="lists" className="grid gap-4">
      <div className="flex items-center justify-between gap-4">
        <h2 id="lists">Saved lists</h2>
        <button type="button" className="btn btn-primary" onClick={create}>
          New list
        </button>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {lists.length ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {lists.map((l) => (
            <li key={l.id} className="card flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-5">
              <div>
                <Link href={`/lists/${l.id}`} className="font-display text-xl font-semibold underline-offset-4 hover:underline">
                  {l.name}
                </Link>
                <p className="text-sm text-muted">
                  {plural(l.itemCount, 'product')}, changed {dateTime(l.updatedAt)}
                </p>
              </div>
              <div className="flex gap-2">
                {l.itemCount > 0 && (
                  <Link href={`/results?list=${l.id}`} className="btn btn-quiet">
                    Compare totals
                  </Link>
                )}
                <button type="button" className="btn btn-text" onClick={() => remove(l)} aria-label={`Delete ${l.name}`}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="card p-5 text-muted">No lists yet. Make one here, or fill your basket and save it.</p>
      )}
    </section>
  );
}

export function ListEditor({ initial }: { initial: SavedList }) {
  const { replace } = useBasket();
  const router = useRouter();
  const [list, setList] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<SearchPage | null>(null);

  const run = async (work: () => Promise<SavedList>) => {
    setBusy(true);
    setError('');
    try {
      setList(await work());
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const setItem = (productId: string, quantity: number) => run(() => api<SavedList>('PUT', `/lists/${list.id}/items/${productId}`, { quantity }));
  const rename = () => {
    const name = prompt('Rename list', list.name)?.trim();
    if (name && name !== list.name) void run(() => api<SavedList>('PATCH', `/lists/${list.id}`, { name }));
  };
  const find = async (form: FormData) => {
    const q = String(form.get('q')).trim();
    if (!q) return;
    try {
      setFound(await api<SearchPage>('GET', `/products?${new URLSearchParams({ q, perPage: '8' })}`));
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <section className="grid gap-4">
        <div>
          <Link href="/dashboard" className="link">
            My lists
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-4">
            <h1>{list.name}</h1>
            <button type="button" className="btn btn-text" onClick={rename}>
              Rename
            </button>
          </div>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        {list.items.length ? (
          <ul className="card divide-y divide-line">
            {list.items.map(({ product, quantity }) => (
              <ProductRow key={product.id} product={product}>
                <Quantity name={product.name} value={quantity} disabled={busy} onChange={(n) => setItem(product.id, n)} />
              </ProductRow>
            ))}
          </ul>
        ) : (
          <p className="card p-5 text-muted">This list is empty. Search below to add the first product.</p>
        )}

        <form action={find} className="mt-4 grid gap-2">
          <label htmlFor="find" className="font-semibold">
            Add a product
          </label>
          <div className="flex max-w-xl">
            <input id="find" name="q" className="field rounded-r-none border-r-0" maxLength={100} />
            <button className="btn btn-quiet rounded-l-none border-[#a9b0a8]">Find</button>
          </div>
        </form>
        {found && (
          <ul className="card divide-y divide-line">
            {found.items.map((p) => (
              <ProductRow key={p.id} product={p}>
                <Quantity name={p.name} disabled={busy} value={list.items.find((i) => i.product.id === p.id)?.quantity ?? 0} onChange={(n) => setItem(p.id, n)} />
              </ProductRow>
            ))}
            {!found.items.length && <li className="p-4 text-muted">Nothing found. Try a simpler word.</li>}
          </ul>
        )}
      </section>

      {list.items.length > 0 && (
        <aside className="card grid gap-3 p-5 lg:sticky lg:top-24">
          <Link href={`/results?list=${list.id}`} className="btn btn-primary min-h-12 text-lg">
            Compare totals
          </Link>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => {
              replace(list.items.map(({ product, quantity }) => ({ productId: product.id, name: product.name, quantity })));
              router.push('/basket');
            }}
          >
            Copy to basket
          </button>
          <p className="text-sm text-muted">Copying replaces what is in your basket now.</p>
        </aside>
      )}
    </div>
  );
}
