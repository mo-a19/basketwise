type Child = Node | string | null | false;
type Props = { class?: string; onclick?: () => void; type?: string; disabled?: boolean; role?: string; href?: string; target?: string };

/** Builds an element. Text is always inserted as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'onclick') el.addEventListener('click', v as () => void);
    else if (typeof v === 'boolean') el.toggleAttribute(k, v);
    else if (v !== undefined) el.setAttribute(k, String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

export const STYLE = `
  :host, body { font: 15px/1.45 system-ui, sans-serif; color: #1e211f; }
  * { box-sizing: border-box; }
  h1, h2, p, ul { margin: 0; }
  h1 { font-size: 18px; } h2 { font-size: 16px; }
  .stack { display: grid; gap: 12px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; }
  .muted { color: #5c635e; font-size: 13px; }
  .error { color: #a3221b; }
  .qty { display: inline-block; background: #ffd640; padding: 2px 8px; font-weight: 700; font-size: 18px; }
  button { font: inherit; font-weight: 600; min-height: 40px; padding: 0 14px; border-radius: 6px; border: 1px solid #a9b0a8; background: #fff; color: inherit; cursor: pointer; }
  button.main { background: #86184a; border-color: #86184a; color: #fff; }
  button.plain { border-color: transparent; color: #86184a; padding: 0 6px; }
  button:disabled { opacity: .55; cursor: default; }
  button:focus-visible, input:focus-visible, a:focus-visible { outline: 3px solid #86184a; outline-offset: 2px; }
  input { font: inherit; min-height: 40px; width: 100%; padding: 0 10px; border-radius: 6px; border: 1px solid #a9b0a8; }
  a { color: #86184a; }
`;
