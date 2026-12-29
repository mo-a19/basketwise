/** Calls the API from the browser. */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

// A free host puts the API to sleep. demo-server.mjs answers "starting" until it
// is awake, and does so before the request reaches the API, so sending it again is safe.
const RETRY_MS = 3_000;
const GIVE_UP_MS = 4 * 60_000;
let waiting = 0;
const listeners = new Set<() => void>();
const count = (change: number) => {
  waiting += change;
  for (const listener of listeners) listener();
};
export const isStarting = () => waiting > 0;
export function onStarting(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Sends a request, and waits for the API when it is still starting. */
export async function api<T = void>(method: Method, path: string, body?: unknown): Promise<T> {
  const asleep = (err: unknown) => err instanceof ApiFailure && err.code === 'starting';
  try {
    return await send<T>(method, path, body);
  } catch (err) {
    if (!asleep(err)) throw err;
  }
  count(1);
  try {
    for (const end = Date.now() + GIVE_UP_MS; ; ) {
      await new Promise((done) => setTimeout(done, RETRY_MS));
      try {
        return await send<T>(method, path, body);
      } catch (err) {
        if (!asleep(err) || Date.now() > end) throw err;
      }
    }
  } finally {
    count(-1);
  }
}

async function send<T>(method: Method, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiFailure(0, 'offline', 'We could not reach Basketwise. Check your connection and try again.');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error;
    const fields: Record<string, string> = {};
    if (Array.isArray(e?.details)) for (const d of e.details) if (d.field) fields[d.field] ??= d.message;
    throw new ApiFailure(res.status, e?.code ?? 'unknown', e?.message ?? 'Something went wrong. Please try again.', fields);
  }
  return data as T;
}

export const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Please try again.');
