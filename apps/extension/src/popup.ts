import { h, STYLE } from './dom.ts';
import { send, type Replies } from './messages.ts';
import { isFinished, STORES } from './transfer.ts';

declare const __SITE__: string;

const style = h('style');
style.textContent = `${STYLE} body { width: 340px; margin: 0; padding: 16px; } .plan { border-top: 1px solid #d9ddd7; padding-top: 12px; }`;
document.head.append(style);
const app = document.getElementById('app')!;
const error = h('p', { class: 'error', role: 'alert' });
const show = (...nodes: Node[]) => app.replaceChildren(h('div', { class: 'stack' }, h('h1', {}, 'Basketwise'), ...nodes, error));

/** Runs an action, shows any problem, and redraws. */
async function run(action: () => Promise<unknown>): Promise<void> {
  error.textContent = '';
  try {
    await action();
    await draw();
  } catch (err) {
    error.textContent = err instanceof Error ? err.message : 'Something went wrong';
  }
}

async function draw(): Promise<void> {
  const { paired, transfer } = await send<Replies['status']>({ type: 'status' });
  if (!paired) return drawPairing();
  const disconnect = h('button', { type: 'button', class: 'plain', onclick: () => run(() => send({ type: 'unpair' })) }, 'Disconnect');
  if (transfer) {
    show(
      h('p', {}, isFinished(transfer) ? `Your ${transfer.storeName} list is finished.` : `Shopping at ${transfer.storeName}: item ${transfer.index + 1} of ${transfer.items.length}.`),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'main', onclick: () => run(() => send({ type: 'open' })) }, 'Go to the tab'),
        h('button', { type: 'button', onclick: () => run(() => send({ type: 'stop' })) }, 'Stop this shop'),
      ),
      disconnect,
    );
    return;
  }
  show(h('p', { class: 'muted' }, 'Loading your plans…'));
  const { plans } = await send<Replies['plans']>({ type: 'plans' });
  const usable = plans.filter((p) => p.orders.length > 0);
  show(
    ...(usable.length
      ? usable.map((p) =>
          h(
            'section',
            { class: 'plan stack' },
            h('div', {}, h('h2', {}, p.listName), h('p', { class: 'muted' }, new Date(p.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }))),
            h(
              'div',
              { class: 'row' },
              ...p.orders.map((o) =>
                h(
                  'button',
                  { type: 'button', class: 'main', disabled: !STORES[o.storeId], onclick: () => run(() => send({ type: 'start', planId: p.id, storeId: o.storeId })) },
                  `${o.storeName}: ${o.items.length} ${o.items.length === 1 ? 'product' : 'products'}`,
                ),
              ),
            ),
          ),
        )
      : [h('p', {}, 'No plans yet. Save a list on Basketwise and choose Compare totals.')]),
    h('a', { href: `${__SITE__}/dashboard`, target: '_blank' }, 'Open my lists'),
    disconnect,
  );
}

function drawPairing(): void {
  const input = h('input', { type: 'text' });
  input.maxLength = 12;
  input.autocomplete = 'off';
  const form = h('form', { class: 'stack' }, h('label', { class: 'stack' }, 'Connection code', input), h('button', { class: 'main' }, 'Connect'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void run(() => send({ type: 'pair', code: input.value }));
  });
  show(h('p', {}, 'Get a code from Basketwise, then type it here.'), h('a', { href: `${__SITE__}/extension`, target: '_blank' }, 'Get a code'), form);
}

void run(async () => undefined);
