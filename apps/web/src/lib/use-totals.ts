'use client';

import { useEffect, useState } from 'react';
import { api, messageOf } from './api';
import type { Optimised, Settings } from './types';

export interface TotalsState {
  data: Optimised | null;
  error: string;
  busy: boolean;
}

/** Prices a basket as it changes. Waits briefly, so quick changes send one request. */
export function useTotals(items: { productId: string; quantity: number }[], settings: Settings): TotalsState {
  const [state, setState] = useState<TotalsState>({ data: null, error: '', busy: true });
  const body = JSON.stringify({ items: items.map(({ productId, quantity }) => ({ productId, quantity })), settings });
  const empty = items.length === 0;

  useEffect(() => {
    if (empty) return;
    let current = true;
    setState((s) => ({ ...s, busy: true }));
    const timer = setTimeout(async () => {
      try {
        const data = await api<Optimised>('POST', '/optimise', JSON.parse(body));
        if (current) setState({ data, error: '', busy: false });
      } catch (err) {
        if (current) setState({ data: null, error: messageOf(err), busy: false });
      }
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [body, empty]);

  return empty ? { data: null, error: '', busy: false } : state;
}
