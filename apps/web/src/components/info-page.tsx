import type { ReactNode } from 'react';
import { getCompany } from '@/lib/company';
import { Notice } from './ui';

export function InfoPage({ title, intro, updated, children }: { title: string; intro: string; updated?: string; children: ReactNode }) {
  return (
    <article className="prose">
      <h1>{title}</h1>
      <p className="mt-3 text-lg text-muted">{intro}</p>
      {updated && <p className="mt-2 text-sm text-muted">Last updated {updated}</p>}
      {updated && !getCompany().complete && (
        <div className="mt-5">
          <Notice tone="warn" title="Draft for review">
            The operator&rsquo;s details are still to be added, and a solicitor should check this page before launch.
          </Notice>
        </div>
      )}
      {children}
    </article>
  );
}

/** Company name and contact details, or a clear gap where they belong. */
export function Operator() {
  const { name, address, number, email } = getCompany();
  return (
    <ul>
      <li>Operator: {name ?? '[company name to be added]'}</li>
      {number && <li>Company number: {number}</li>}
      <li>Address: {address ?? '[address to be added]'}</li>
      <li>Email: {email ? <a href={`mailto:${email}`}>{email}</a> : '[email to be added]'}</li>
    </ul>
  );
}
