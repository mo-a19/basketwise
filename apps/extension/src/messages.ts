import type { Outcome, Plan, Transfer } from './transfer.ts';

export type Message =
  | { type: 'status' }
  | { type: 'pair'; code: string }
  | { type: 'unpair' }
  | { type: 'plans' }
  | { type: 'start'; planId: string; storeId: string }
  | { type: 'record'; index: number; outcome: Outcome }
  | { type: 'back' }
  | { type: 'open' }
  | { type: 'report' }
  | { type: 'stop' }
  /** Sent by the page panel. Answers only for the tab being used for the shop. */
  | { type: 'panel' };

export interface Replies {
  status: { paired: boolean; transfer: Transfer | null };
  plans: { plans: Plan[] };
  transfer: { transfer: Transfer | null };
}
export type Reply<T> = { ok: true; data: T } | { ok: false; error: string };

export async function send<T = void>(message: Message): Promise<T> {
  const reply = (await chrome.runtime.sendMessage(message)) as Reply<T> | undefined;
  if (!reply) throw new Error('The extension is not responding. Reload the page.');
  if (!reply.ok) throw new Error(reply.error);
  return reply.data;
}
