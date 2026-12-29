import Link from 'next/link';
import { getCompany } from '@/lib/company';
import { INFO_PAGES } from '@/lib/info-pages';

const SHOP = [
  { href: '/search', label: 'All groceries' },
  { href: '/basket', label: 'Your basket' },
  { href: '/dashboard', label: 'Saved lists' },
  { href: '/extension', label: 'Browser extension' },
];

function Column({ title, links }: { title: string; links: { href: string; label: string }[] }) {
  return (
    <nav aria-label={title}>
      <p className="font-display font-semibold">{title}</p>
      <ul className="mt-2">
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="inline-flex min-h-11 items-center text-muted underline-offset-4 hover:text-ink hover:underline sm:min-h-9">
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function Footer({ stores, aiList }: { stores: string[]; aiList: boolean }) {
  const company = getCompany();
  return (
    <footer className="mt-8 border-t border-line bg-card">
      <div className="mx-auto max-w-6xl px-4 pt-10 pb-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
          <div className="col-span-2 lg:col-span-1">
            <p className="font-display text-xl font-bold tracking-tight">
              basket<span className="flash">wise</span>
            </p>
            <p className="mt-3 max-w-[34ch] text-muted">One shopping list, and what it costs at each supermarket.</p>
          </div>
          <Column title="Shop" links={aiList ? [SHOP[0]!, { href: '/ai-list', label: 'AI shopping list' }, ...SHOP.slice(1)] : SHOP} />
          <Column title="Help" links={INFO_PAGES.filter((i) => i.group === 'help')} />
          <Column title="About and legal" links={INFO_PAGES.filter((i) => i.group === 'legal')} />
        </div>
        <div className="mt-8 grid gap-2 border-t border-line pt-6 text-sm text-muted">
          <p className="max-w-prose">
            Basketwise is independent. It is not affiliated with or endorsed by any supermarket. {stores.join(' and ')} are trade marks of their owners.
            Prices are a guide: the supermarket&rsquo;s own price is the one you pay. Photos are illustrative.
          </p>
          <p>
            &copy; {new Date().getFullYear()} {company.name ?? 'Basketwise'}
            {company.number && `, company number ${company.number}`}
          </p>
        </div>
      </div>
    </footer>
  );
}
