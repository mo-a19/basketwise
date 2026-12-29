'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, messageOf } from '@/lib/api';
import { dateTime, money, plural, sizeText } from '@/lib/format';
import { useSite } from '@/lib/state';
import type { Product, Store } from '@/lib/types';
import { Notice, Pager } from './ui';

interface Paged<T> {
  items: T[];
  total: number;
  perPage: number;
}
interface Run {
  id: string;
  supermarketId: string;
  source: string;
  status: 'running' | 'succeeded' | 'partial' | 'failed';
  received: number;
  created: number;
  priceChanges: number;
  skipped: number;
  error: string | null;
  startedAt: string;
}
interface Overview {
  products: number;
  users: number;
  pendingMatches: number;
  source: string;
  stores: { store: Store; listings: number; stale: number; unavailable: number }[];
  runs: Run[];
}

/** Loads admin data and reloads it after a change. */
function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setData(await api<T>('GET', path));
      setError('');
    } catch (err) {
      setError(messageOf(err));
    }
  }, [path]);
  useEffect(() => void load(), [load]);
  const act = async (work: () => Promise<unknown>) => {
    try {
      await work();
      await load();
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    }
  };
  return { data, error, act };
}

const TABS = { overview: 'Supermarkets', matches: 'Match review', products: 'Products', categories: 'Categories', users: 'Users', logs: 'Logs' } as const;
type Tab = keyof typeof TABS;

export function Admin() {
  const [tab, setTab] = useState<Tab>('overview');
  const views: Record<Tab, ReactNode> = {
    overview: <OverviewTab />, matches: <MatchesTab />, products: <ProductsTab />, categories: <CategoriesTab />, users: <UsersTab />, logs: <LogsTab />,
  };
  return (
    <div className="grid grid-cols-1 gap-6">
      <h1>Admin</h1>
      <nav aria-label="Admin sections" className="flex gap-1 overflow-x-auto border-b border-line">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            aria-current={t === tab ? 'page' : undefined}
            onClick={() => setTab(t)}
            className={`min-h-11 border-b-3 px-3 whitespace-nowrap ${t === tab ? 'border-beet font-semibold' : 'border-transparent text-muted hover:text-ink'}`}
          >
            {TABS[t]}
          </button>
        ))}
      </nav>
      {views[tab]}
    </div>
  );
}

function Tone({ value }: { value: string }) {
  const tone = value === 'succeeded' || value === 'info' ? 'text-good' : value === 'failed' || value === 'error' ? 'text-bad' : 'text-warn';
  return <span className={`font-semibold capitalize ${tone}`}>{value}</span>;
}

function OverviewTab() {
  const { data, error, act } = useLoad<Overview>('/admin/overview');
  const [busy, setBusy] = useState('');
  const sync = async (id: string) => {
    setBusy(id);
    await act(() => api('POST', `/admin/stores/${id}/sync`));
    setBusy('');
  };
  return (
    <div className="grid grid-cols-1 gap-8">
      {error && <Notice tone="bad">{error}</Notice>}
      {data && (
        <>
          <p className="text-lg">
            {plural(data.products, 'product')}, {plural(data.users, 'user')}, {plural(data.pendingMatches, 'match', 'matches')} waiting for review. Price source:{' '}
            <strong>{data.source}</strong>.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            {data.stores.map((s) => (
              <StorePanel key={s.store.id} row={s} busy={busy === s.store.id} onSync={() => sync(s.store.id)} onSave={(patch) => act(() => api('PATCH', `/admin/stores/${s.store.id}`, patch))} />
            ))}
          </div>
          <section>
            <h2 className="mb-3">Recent price updates</h2>
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    {['Started', 'Supermarket', 'Result', 'Rows', 'New', 'Price changes', 'Skipped'].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.runs.map((r) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap">{dateTime(r.startedAt)}</td>
                      <td>{r.supermarketId}</td>
                      <td>
                        <Tone value={r.status} />
                        {r.error && <span className="block text-sm text-muted">{r.error}</span>}
                      </td>
                      <td>{r.received}</td>
                      <td>{r.created}</td>
                      <td>{r.priceChanges}</td>
                      <td>{r.skipped}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

const RULES = [
  ['deliveryPence', 'Delivery estimate'],
  ['minimumPence', 'Minimum order'],
  ['smallBasketThresholdPence', 'Small-basket limit'],
  ['smallBasketFeePence', 'Small-basket charge'],
] as const;

function StorePanel({ row, busy, onSync, onSave }: { row: Overview['stores'][number]; busy: boolean; onSync: () => void; onSave: (p: object) => Promise<boolean> }) {
  const [saved, setSaved] = useState(false);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setSaved(await onSave({ ...Object.fromEntries(RULES.map(([k]) => [k, Math.round(Number(f.get(k)) * 100)])), enabled: f.get('enabled') === 'on' }));
  };
  return (
    <form onSubmit={save} onChange={() => setSaved(false)} className="card grid gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2>{row.store.name}</h2>
          <p className="text-sm text-muted">
            {plural(row.listings, 'listing')}, {row.unavailable} unavailable, {row.stale} out of date
          </p>
        </div>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={onSync}>
          {busy ? 'Updating…' : 'Update prices'}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {RULES.map(([key, label]) => (
          <label key={key} className="grid gap-1 text-sm font-semibold">
            {label} (£)
            <input name={key} type="number" min={0} max={1000} step="0.01" required defaultValue={(row.store[key] / 100).toFixed(2)} className="field" />
          </label>
        ))}
      </div>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" name="enabled" defaultChecked={row.store.enabled} /> Show to shoppers
      </label>
      <button className="btn btn-primary justify-self-start">{saved ? 'Saved' : 'Save rules'}</button>
    </form>
  );
}

interface MatchRow {
  id: string;
  tier: string;
  confidence: number;
  reasons: string[];
  storeName: string;
  product: Product;
  listing: { name: string; brand: string | null; gtin: string | null; pricePence: number };
}

function MatchesTab() {
  const [page, setPage] = useState(1);
  const { data, error, act } = useLoad<Paged<MatchRow>>(`/admin/matches?page=${page}`);
  const review = (id: string, decision: 'accept' | 'reject') => act(() => api('POST', `/admin/matches/${id}/review`, { decision }));
  return (
    <div className="grid grid-cols-1 gap-4">
      <p className="max-w-prose text-muted">Accept only when both are the same item. Accepting an exact match joins the two products and moves shoppers&rsquo; lists with them.</p>
      {error && <Notice tone="bad">{error}</Notice>}
      {data?.items.length === 0 && <p className="card p-5">Nothing to review.</p>}
      {data?.items.map((m) => (
        <article key={m.id} className="card grid gap-4 p-5 md:grid-cols-[1fr_1fr_auto]">
          <div>
            <p className="text-sm text-muted">Our product</p>
            <p className="font-semibold">{m.product.name}</p>
            <p className="text-sm">{[m.product.brand, sizeText(m.product.size), m.product.gtin].filter(Boolean).join(', ')}</p>
          </div>
          <div>
            <p className="text-sm text-muted">Listed at {m.storeName}</p>
            <p className="font-semibold">{m.listing.name}</p>
            <p className="text-sm">{[m.listing.brand, money(m.listing.pricePence), m.listing.gtin].filter(Boolean).join(', ')}</p>
          </div>
          <div className="flex gap-2 md:flex-col">
            <button type="button" className="btn btn-primary" onClick={() => review(m.id, 'accept')}>
              Accept
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => review(m.id, 'reject')}>
              Reject
            </button>
          </div>
          <p className="text-sm text-muted md:col-span-3">
            Possible {m.tier} match, {Math.round(m.confidence * 100)}% confidence. {m.reasons.join('. ')}.
          </p>
        </article>
      ))}
      {data && <Pager page={page} total={data.total} perPage={data.perPage} onPage={setPage} />}
    </div>
  );
}

function SearchBox({ label, onSearch }: { label: string; onSearch: (q: string) => void }) {
  return (
    <form action={(f) => onSearch(String(f.get('q')).trim())} className="flex max-w-lg">
      <input name="q" aria-label={label} placeholder={label} className="field rounded-r-none border-r-0" />
      <button className="btn btn-quiet rounded-l-none border-[#a9b0a8]">Find</button>
    </form>
  );
}

function ProductsTab() {
  const { categories } = useSite();
  const [{ q, page }, setQuery] = useState({ q: '', page: 1 });
  const { data, error, act } = useLoad<Paged<Product>>(`/admin/products?${new URLSearchParams({ q, page: String(page) })}`);
  return (
    <div className="grid grid-cols-1 gap-4">
      <SearchBox label="Name, brand or barcode" onSearch={(v) => setQuery({ q: v, page: 1 })} />
      {error && <Notice tone="bad">{error}</Notice>}
      {data && (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Brand</th>
                <th scope="col">Barcode</th>
                <th scope="col">Category</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id}>
                  <td className="min-w-72">
                    <input
                      key={p.name}
                      aria-label={`Name of ${p.name}`}
                      defaultValue={p.name}
                      maxLength={300}
                      className="field"
                      onBlur={(e) => {
                        const name = e.target.value.trim();
                        if (name && name !== p.name) void act(() => api('PATCH', `/admin/products/${p.id}`, { name }));
                      }}
                    />
                  </td>
                  <td>{p.brand}</td>
                  <td className="tabular-nums">{p.gtin ?? 'None'}</td>
                  <td>
                    <select
                      aria-label={`Category of ${p.name}`}
                      className="field min-w-44"
                      value={p.categoryId ?? ''}
                      onChange={(e) => act(() => api('PATCH', `/admin/products/${p.id}`, { categoryId: e.target.value || null }))}
                    >
                      <option value="">None</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={page} total={data.total} perPage={data.perPage} onPage={(n) => setQuery({ q, page: n })} />}
    </div>
  );
}

function CategoriesTab() {
  const { data, error, act } = useLoad<{ categories: { id: string; name: string; productCount: number }[] }>('/catalogue');
  const save = (id: string, name: string, sortOrder: number) => act(() => api('PUT', `/admin/categories/${id}`, { name, sortOrder }));
  const add = (f: FormData) => {
    const name = String(f.get('name')).trim();
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (id) void save(id, name, data?.categories.length ?? 0);
  };
  return (
    <div className="grid max-w-xl gap-4">
      {error && <Notice tone="bad">{error}</Notice>}
      <ul className="card divide-y divide-line">
        {data?.categories.map((c, i) => (
          <li key={c.id} className="flex items-center gap-3 p-3">
            <input
              key={c.name}
              aria-label={`Category name, ${c.name}`}
              defaultValue={c.name}
              maxLength={60}
              className="field"
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== c.name) void save(c.id, name, i);
              }}
            />
            <span className="text-sm whitespace-nowrap text-muted">{plural(c.productCount, 'product')}</span>
          </li>
        ))}
      </ul>
      <form action={add} className="flex">
        <input name="name" aria-label="New category name" placeholder="New category name" maxLength={60} required className="field rounded-r-none border-r-0" />
        <button className="btn btn-primary rounded-l-none">Add category</button>
      </form>
    </div>
  );
}

function UsersTab() {
  const [{ q, page }, setQuery] = useState({ q: '', page: 1 });
  const { data, error } = useLoad<Paged<{ id: string; email: string; name: string; role: string; emailVerifiedAt: string | null; createdAt: string }>>(
    `/admin/users?${new URLSearchParams({ q, page: String(page) })}`,
  );
  return (
    <div className="grid grid-cols-1 gap-4">
      <SearchBox label="Name or email" onSearch={(v) => setQuery({ q: v, page: 1 })} />
      {error && <Notice tone="bad">{error}</Notice>}
      {data && (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                {['Name', 'Email', 'Role', 'Email confirmed', 'Joined'].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td className="capitalize">{u.role}</td>
                  <td>{u.emailVerifiedAt ? 'Yes' : 'No'}</td>
                  <td className="whitespace-nowrap">{dateTime(u.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={page} total={data.total} perPage={data.perPage} onPage={(n) => setQuery({ q, page: n })} />}
    </div>
  );
}

function LogsTab() {
  const [{ level, page }, setQuery] = useState({ level: '', page: 1 });
  const { data, error } = useLoad<Paged<{ id: string; level: string; area: string; message: string; createdAt: string }>>(
    `/admin/logs?page=${page}${level ? `&level=${level}` : ''}`,
  );
  return (
    <div className="grid grid-cols-1 gap-4">
      <label className="flex items-center gap-3 font-semibold">
        Show
        <select className="field max-w-48" value={level} onChange={(e) => setQuery({ level: e.target.value, page: 1 })}>
          <option value="">Everything</option>
          <option value="info">Information</option>
          <option value="warn">Warnings</option>
          <option value="error">Errors</option>
        </select>
      </label>
      {error && <Notice tone="bad">{error}</Notice>}
      {data && (
        <div className="card overflow-x-auto">
          <table className="table">
            <tbody>
              {data.items.map((l) => (
                <tr key={l.id}>
                  <td className="text-sm whitespace-nowrap text-muted">{dateTime(l.createdAt)}</td>
                  <td>
                    <Tone value={l.level} />
                  </td>
                  <td>{l.area}</td>
                  <td className="min-w-72 break-words">{l.message}</td>
                </tr>
              ))}
              {!data.items.length && (
                <tr>
                  <td>No entries.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={page} total={data.total} perPage={data.perPage} onPage={(n) => setQuery({ level, page: n })} />}
    </div>
  );
}
