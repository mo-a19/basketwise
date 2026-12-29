'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { api, messageOf } from '@/lib/api';
import { money, plural } from '@/lib/format';
import { useBasket } from '@/lib/state';
import type { SearchItem } from '@/lib/types';
import { Notice, Quantity } from './ui';

interface Line {
  name: string;
  options: SearchItem[];
  chosen: string;
  quantity: number;
}
const EXAMPLES = ['Cheese on toast and beans for 4', 'Milk, eggs, bread, 2 packs of bacon', 'Full English breakfast for 2, plus washing-up liquid'];

export function AiList() {
  const basket = useBasket();
  const router = useRouter();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lines, setLines] = useState<Line[] | null>(null);
  const results = useRef<HTMLHeadingElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setLines(null);
    try {
      const { items } = await api<{ items: { name: string; quantity: number; options: SearchItem[] }[] }>('POST', '/assistant/list', { text });
      setLines(items.map((i) => ({ ...i, chosen: i.options[0]?.id ?? '' })));
      requestAnimationFrame(() => results.current?.focus());
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const change = (index: number, patch: Partial<Line>) => setLines((all) => all && all.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  const found = lines?.filter((l) => l.options.length) ?? [];
  const missing = lines?.filter((l) => !l.options.length) ?? [];
  const picked = found.filter((l) => l.quantity > 0);
  const add = () => {
    // Two lines can end up on the same product, so add them together first.
    const totals = new Map<string, { product: SearchItem; quantity: number }>();
    for (const l of picked) {
      const product = l.options.find((o) => o.id === l.chosen)!;
      totals.set(product.id, { product, quantity: (totals.get(product.id)?.quantity ?? 0) + l.quantity });
    }
    for (const { product, quantity } of totals.values()) basket.setQuantity(product, basket.quantityOf(product.id) + quantity);
    router.push('/basket');
  };

  return (
    <div className="grid gap-8">
      <form onSubmit={submit} className="grid max-w-2xl gap-3">
        <label htmlFor="note" className="font-semibold">
          What do you need?
        </label>
        <textarea
          id="note"
          className="field min-h-32 py-3"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1000}
          required
          minLength={3}
          aria-describedby="note-hint"
        />
        <p className="flex flex-wrap items-center gap-x-4">
          <span className="text-muted">Try</span>
          {EXAMPLES.map((x) => (
            <button key={x} type="button" className="link inline-flex min-h-11 items-center text-left" onClick={() => setText(x)}>
              {x}
            </button>
          ))}
        </p>
        <p id="note-hint" className="text-sm text-muted">
          Your text is sent to Anthropic, whose AI reads it. Leave out personal details.{' '}
          <Link href="/privacy" className="link">
            Privacy
          </Link>
        </p>
        <button className="btn btn-primary justify-self-start" disabled={busy}>
          {busy ? 'Making your list…' : 'Make my list'}
        </button>
        <div role="status" className="sr-only">
          {busy ? 'Making your list' : ''}
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
      </form>

      {lines && (
        <section aria-labelledby="check" className="grid max-w-3xl gap-4">
          <div>
            <h2 id="check" ref={results} tabIndex={-1} className="outline-none">
              Check your list
            </h2>
            <p className="mt-1 text-muted">AI can misread a request. Change or remove anything before you add it.</p>
          </div>
          {found.length > 0 && (
            <ul className="card divide-y divide-line">
              {lines.map((l, i) => {
                const product = l.options.find((o) => o.id === l.chosen);
                if (!product) return null;
                return (
                  <li key={i} className="grid gap-x-4 gap-y-2 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                    <div className="min-w-0">
                      <p className="text-sm text-muted">{l.name}</p>
                      {l.options.length > 1 ? (
                        <select aria-label={`Product for ${l.name}`} className="field mt-1" value={l.chosen} onChange={(e) => change(i, { chosen: e.target.value })}>
                          {l.options.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <p className="font-medium">{product.name}</p>
                      )}
                      <p className="mt-1 text-sm text-muted">{product.cheapest ? `From ${money(product.cheapest.pence)} each` : 'No current price'}</p>
                    </div>
                    <div>
                      <Quantity name={product.name} value={l.quantity} onChange={(quantity) => change(i, { quantity })} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {missing.length > 0 && (
            <Notice tone="warn" title="Not found in our catalogue">
              {missing.map((l) => l.name).join(', ')}. You will need to buy {missing.length === 1 ? 'this' : 'these'} separately, or{' '}
              <Link href="/search" className="link">
                search
              </Link>{' '}
              under another name.
            </Notice>
          )}
          {found.length > 0 && (
            <button type="button" className="btn btn-primary justify-self-start" disabled={!picked.length} onClick={add}>
              Add {plural(picked.length, 'product')} to basket
            </button>
          )}
        </section>
      )}
    </div>
  );
}
