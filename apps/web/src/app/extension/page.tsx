import type { Metadata } from 'next';
import Link from 'next/link';
import { PairingCode } from '@/components/account';
import { Photo } from '@/components/photo';
import { getUser } from '@/lib/server';

export const metadata: Metadata = { title: 'Browser extension' };

export default async function ExtensionPage() {
  const user = await getUser();
  return (
    <div className="card grid overflow-hidden lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="grid gap-6 p-6 sm:p-10">
      <div>
        <h1>Shop from your list</h1>
        <p className="mt-3 text-lg text-muted">
          The Chrome extension takes you to each product on the supermarket&rsquo;s site and keeps count of what is done.
        </p>
      </div>
      <ol className="grid list-decimal gap-3 pl-5 marker:font-display marker:font-bold marker:text-beet">
        <li>Save a list and choose Compare totals.</li>
        <li>Connect the extension with a code from this page.</li>
        <li>Pick a supermarket in the extension. It opens each product and shows how many you need.</li>
        <li>Press the supermarket&rsquo;s own Add button, then mark the item as added.</li>
      </ol>
      <p>
        You stay in control. The extension does not press buttons on the supermarket&rsquo;s site, and it never sees your payment details. Supermarkets limit
        what automated tools may do on their sites.
      </p>
      {user ? (
        <PairingCode />
      ) : (
        <Link href="/login?next=/extension" className="btn btn-primary justify-self-start">
          Sign in to connect
        </Link>
      )}
      </div>
      <Photo src="/photos/shelf.webp" className="h-56 w-full max-lg:order-first lg:h-full" />
    </div>
  );
}