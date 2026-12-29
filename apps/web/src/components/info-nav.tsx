'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { INFO_PAGES } from '@/lib/info-pages';

/** Side menu on wide screens. On a phone the footer has the same links. */
export function InfoNav() {
  const path = usePathname();
  return (
    <nav aria-label="Information pages" className="hidden lg:block">
      <ul className="grid gap-1">
        {INFO_PAGES.map((p) => (
          <li key={p.href}>
            <Link
              href={p.href}
              aria-current={path === p.href ? 'page' : undefined}
              className={`flex min-h-11 items-center rounded-md px-3 ${path === p.href ? 'bg-beet font-semibold text-white' : 'text-muted hover:bg-card hover:text-ink'}`}
            >
              {p.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
