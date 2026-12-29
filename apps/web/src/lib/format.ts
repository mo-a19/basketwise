import type { PackSize, UnitPrice } from '@basketwise/core';

export { formatPence as money } from '@basketwise/core';

export function perUnit(u: UnitPrice | null): string | null {
  if (!u) return null;
  const amount = u.pence < 100 ? `${u.pence.toFixed(1)}p` : `£${(u.pence / 100).toFixed(2)}`;
  return u.per === 'each' ? `${amount} each` : `${amount} per ${u.per}`;
}

export function sizeText(s: PackSize | null): string | null {
  if (!s) return null;
  if (s.unit === 'each') return `${s.amount} items`;
  const one = s.amount / s.count;
  const big = s.unit === 'g' ? 'kg' : 'L';
  const text = one >= 1000 ? `${Number((one / 1000).toFixed(3))}${big}` : `${Number(one.toFixed(1))}${s.unit}`;
  return s.count > 1 ? `${s.count} × ${text}` : text;
}

/** "Checked 3 hours ago". */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
