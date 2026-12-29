import { h, STYLE } from './dom.ts';
import { send, type Message, type Replies } from './messages.ts';
import { isFinished, isPrivatePage, summary, type Outcome, type Transfer } from './transfer.ts';

/**
 * Shows a small panel on the supermarket's site. It tells the shopper what to
 * add. It does not read the page, press the site's buttons or call the site.
 */
const host = document.createElement('div');
host.id = 'basketwise-panel';
host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;width:320px;max-width:calc(100vw - 32px)';
const root = host.attachShadow({ mode: 'closed' });

async function act(message: Message): Promise<void> {
  root.querySelectorAll('button').forEach((b) => (b.disabled = true));
  try {
    const { transfer } = await send<Replies['transfer']>(message);
    render(transfer);
  } catch (err) {
    root.querySelectorAll('button').forEach((b) => (b.disabled = false));
    const line = root.querySelector('.error');
    if (line) line.textContent = err instanceof Error ? err.message : 'Something went wrong';
  }
}

function render(t: Transfer | null): void {
  if (!t || isPrivatePage(location.pathname)) {
    host.remove();
    return;
  }
  const style = h('style');
  style.textContent = `${STYLE} .box { background:#fff; border:1px solid #1e211f; border-radius:10px; padding:16px; box-shadow:0 8px 28px rgb(0 0 0 / .22); max-height:70vh; overflow:auto }`;
  const body = isFinished(t) ? done(t) : step(t);
  root.replaceChildren(style, h('section', { class: 'box stack', role: 'region' }, ...body, h('p', { class: 'error', role: 'alert' })));
  if (!host.isConnected) document.documentElement.append(host);
}

function step(t: Transfer): Node[] {
  const item = t.items[t.index]!;
  const mark = (label: string, outcome: Outcome, main = false) =>
    h('button', { type: 'button', class: main ? 'main' : '', onclick: () => act({ type: 'record', index: t.index, outcome }) }, label);
  return [
    h('p', { class: 'muted' }, `Basketwise: item ${t.index + 1} of ${t.items.length}`),
    h('h2', {}, item.name),
    h('p', {}, 'Add ', h('span', { class: 'qty' }, String(item.quantity)), ` to your ${t.storeName} basket.`),
    item.url
      ? h('p', { class: 'muted' }, `Use ${t.storeName}'s own Add button, then mark it here.`)
      : h('p', { class: 'muted' }, 'We have no link for this product. Search for it by name, then mark it here.'),
    h('div', { class: 'row' }, mark("I've added it", 'added', true), mark("Couldn't add", 'failed'), mark('Skip', 'skipped')),
    h(
      'div',
      { class: 'row' },
      t.index > 0 && h('button', { type: 'button', class: 'plain', onclick: () => act({ type: 'back' }) }, 'Previous item'),
      h('button', { type: 'button', class: 'plain', onclick: () => act({ type: 'stop' }) }, 'Stop'),
    ),
  ];
}

function done(t: Transfer): Node[] {
  const s = summary(t);
  const missed = [...s.failed, ...s.skipped];
  return [
    h('h2', {}, 'List finished'),
    h('p', {}, `${s.added.length} added, ${s.failed.length} not added, ${s.skipped.length} skipped.`),
    ...(missed.length ? [h('p', {}, 'Still to find:'), h('ul', {}, ...missed.map((i) => h('li', {}, `${i.name} × ${i.quantity}`)))] : []),
    h('p', { class: 'muted' }, `Check your basket and pay on ${t.storeName}'s site as usual.`),
    ...(t.reported ? [] : [h('p', { class: 'muted' }, 'The summary has not been saved to Basketwise yet.')]),
    h(
      'div',
      { class: 'row' },
      !t.reported && h('button', { type: 'button', onclick: () => act({ type: 'report' }) }, 'Save summary'),
      h('button', { type: 'button', class: 'main', onclick: () => act({ type: 'stop' }) }, 'Close'),
    ),
  ];
}

const refresh = () => send<Replies['transfer']>({ type: 'panel' }).then((r) => render(r.transfer), () => host.remove());
void refresh();

// Supermarket sites change page without reloading.
let path = location.pathname;
setInterval(() => {
  if (location.pathname === path) return;
  path = location.pathname;
  void refresh();
}, 500);
