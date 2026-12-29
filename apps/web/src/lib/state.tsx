'use client';

import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Catalogue, Product, User } from './types';

// ---- Site data loaded once by the layout ----

interface Site extends Catalogue {
  user: User | null;
  setUser: (u: User | null) => void;
}
const SiteContext = createContext<Site | null>(null);

export function SiteProvider({ catalogue, user: initial, children }: { catalogue: Catalogue; user: User | null; children: ReactNode }) {
  const [user, setUser] = useState(initial);
  const value = useMemo(() => ({ ...catalogue, user, setUser }), [catalogue, user]);
  return <SiteContext value={value}>{children}</SiteContext>;
}
export function useSite(): Site {
  const site = useContext(SiteContext);
  if (!site) throw new Error('SiteProvider is missing');
  return site;
}

// ---- Working basket, kept in this browser ----

export interface BasketEntry {
  productId: string;
  name: string;
  quantity: number;
}
const KEY = 'basketwise.basket';
const EMPTY: BasketEntry[] = [];
let snapshot: BasketEntry[] | null = null;
const listeners = new Set<() => void>();

function readBasket(): BasketEntry[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return EMPTY;
    return raw.filter(
      (e): e is BasketEntry =>
        typeof e?.productId === 'string' && typeof e?.name === 'string' && Number.isInteger(e?.quantity) && e.quantity > 0 && e.quantity < 100,
    );
  } catch {
    return EMPTY;
  }
}
const current = () => (snapshot ??= readBasket());

function write(next: BasketEntry[]) {
  snapshot = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage is full or blocked. The basket still works until the page closes.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) {
      snapshot = null;
      listener();
    }
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useBasket() {
  const entries = useSyncExternalStore(subscribe, current, () => EMPTY);
  /** False while the server's HTML is shown, before this browser's basket is known. */
  const ready = useSyncExternalStore(subscribe, () => true, () => false);

  const setQuantity = useCallback((product: Pick<Product, 'id' | 'name'>, quantity: number) => {
    const list = current();
    const q = Math.max(0, Math.min(99, quantity));
    const exists = list.some((e) => e.productId === product.id);
    if (q === 0) write(list.filter((e) => e.productId !== product.id));
    else if (exists) write(list.map((e) => (e.productId === product.id ? { ...e, quantity: q } : e)));
    else write([...list, { productId: product.id, name: product.name, quantity: q }]);
  }, []);
  return {
    entries,
    ready,
    count: entries.reduce((n, e) => n + e.quantity, 0),
    quantityOf: (id: string) => entries.find((e) => e.productId === id)?.quantity ?? 0,
    setQuantity,
    replace: write,
    clear: () => write(EMPTY),
  };
}
