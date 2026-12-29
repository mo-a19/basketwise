import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ListIndex } from '@/components/my-lists';
import { getUser, read } from '@/lib/server';
import type { ListSummary } from '@/lib/types';

export const metadata: Metadata = { title: 'My lists' };

export default async function Dashboard() {
  const user = await getUser();
  if (!user) redirect('/login?next=/dashboard');
  const data = await read<{ lists: ListSummary[] }>('/lists');
  return (
    <div className="grid gap-8">
      <h1>Hello, {user.name}</h1>
      <ListIndex initial={data?.lists ?? []} />
      <nav aria-label="Your account" className="flex flex-wrap gap-6">
        <Link href="/account" className="link">
          Account settings
        </Link>
        <Link href="/extension" className="link">
          Set up the browser extension
        </Link>
      </nav>
    </div>
  );
}