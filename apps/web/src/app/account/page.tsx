import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AccountSettings } from '@/components/account';
import { getUser } from '@/lib/server';

export const metadata: Metadata = { title: 'Account settings' };

export default async function Account() {
  const user = await getUser();
  if (!user) redirect('/login?next=/account');
  return (
    <div className="grid gap-6">
      <h1>Account settings</h1>
      <AccountSettings user={user} />
    </div>
  );
}