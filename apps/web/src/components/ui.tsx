'use client';

import { useId, type ComponentProps, type ReactNode } from 'react';

export function Notice({ tone = 'info', title, children }: { tone?: 'info' | 'good' | 'warn' | 'bad'; title?: string; children: ReactNode }) {
  const tones = {
    info: 'border-line bg-card',
    good: 'border-good/30 bg-good-soft text-good',
    warn: 'border-warn/30 bg-warn-soft text-warn',
    bad: 'border-bad/30 bg-bad-soft text-bad',
  };
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-md border px-4 py-3 ${tones[tone]}`}>
      {title && <p className="font-semibold">{title}</p>}
      <div className="text-[0.95rem]">{children}</div>
    </div>
  );
}

export function Field({ label, error, hint, ...input }: { label: string; error?: string; hint?: string } & ComponentProps<'input'>) {
  const id = useId();
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm font-medium text-bad">
          {error}
        </p>
      )}
      <input id={id} className={`field ${error ? 'border-bad' : ''}`} aria-invalid={error ? true : undefined} aria-describedby={described} {...input} />
    </div>
  );
}

/** Quantity control. Shows an Add button until the first one is added. */
export function Quantity({ name, value, onChange, disabled }: { name: string; value: number; onChange: (n: number) => void; disabled?: boolean }) {
  if (value === 0) {
    return (
      <button type="button" className="btn btn-primary" disabled={disabled} onClick={() => onChange(1)} aria-label={`Add ${name} to basket`}>
        Add
      </button>
    );
  }
  const step = 'grid size-11 place-items-center text-xl font-semibold hover:bg-beet-soft disabled:opacity-40';
  return (
    <div className="inline-flex items-center justify-between overflow-hidden rounded-md border border-beet bg-card text-beet" role="group" aria-label={`Quantity of ${name}`}>
      <button type="button" className={step} disabled={disabled} onClick={() => onChange(value - 1)} aria-label={value === 1 ? `Remove ${name}` : `One fewer ${name}`}>
        −
      </button>
      <span className="price min-w-8 text-center text-ink" aria-live="polite">
        {value}
      </span>
      <button type="button" className={step} disabled={disabled || value >= 99} onClick={() => onChange(value + 1)} aria-label={`One more ${name}`}>
        +
      </button>
    </div>
  );
}

export function Pager({ page, total, perPage, onPage }: { page: number; total: number; perPage: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  if (pages === 1) return null;
  return (
    <nav className="flex items-center gap-3" aria-label="Pages">
      <button type="button" className="btn btn-quiet" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </button>
      <span className="text-muted">
        Page {page} of {pages}
      </span>
      <button type="button" className="btn btn-quiet" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </button>
    </nav>
  );
}
