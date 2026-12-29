import 'server-only';
import { headers } from 'next/headers';
import { cache } from 'react';
import type { Catalogue, User } from './types';

const ORIGIN = process.env.API_ORIGIN ?? 'http://127.0.0.1:4000';

/** Set by demo-server.mjs, which adds the secret that the API asks for. */
type ApiCall = (url: string, init: { headers: Record<string, string>; cache: 'no-store' }) => Promise<Response>;
const call: ApiCall = (url, init) => ((globalThis as { basketwiseApi?: ApiCall }).basketwiseApi ?? fetch)(url, init);

/** Reads from the API while rendering. Returns null when the item does not exist. */
export async function read<T>(path: string): Promise<T | null> {
  const incoming = await headers();
  const forward: Record<string, string> = {};
  for (const name of ['cookie', 'x-forwarded-for', 'x-basketwise-visitor']) {
    const value = incoming.get(name);
    if (value) forward[name] = value;
  }
  const res = await call(`${ORIGIN}/api${path}`, { headers: forward, cache: 'no-store' });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`API returned ${res.status} for ${path.split('?')[0]}`);
  return (await res.json()) as T;
}

export const getCatalogue = cache(async () => (await read<Catalogue>('/catalogue'))!);
export const getUser = cache(async () => (await read<{ user: User | null }>('/auth/me'))?.user ?? null);
