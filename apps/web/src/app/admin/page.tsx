import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Admin } from '@/components/admin';
import { getUser } from '@/lib/server';

export const metadata: Metadata = { title: 'Admin' };

export default async function AdminPage() {
  const user = await getUser();
  if (!user) redirect('/login?next=/admin');
  // The API checks the role on every request. This only hides the page.
  if (user.role !== 'admin') notFound();
  return <Admin />;
}