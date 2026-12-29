import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage } from '@/components/info-page';
import { getCatalogue } from '@/lib/server';

export const metadata: Metadata = { title: 'About' };

export default async function About() {
  const { stores } = await getCatalogue();
  return (
    <InfoPage title="About Basketwise" intro="A low price on one item says little about the whole shop. We compare the total.">
      <h2>What we do</h2>
      <p>
        Basketwise takes one shopping list and works out what it costs at {stores.map((s) => s.name).join(' and ')}. It counts delivery, minimum orders,
        multibuys and the loyalty cards you hold, then shows whether splitting the shop would save money.
      </p>
      <h2>What we do not do</h2>
      <ul>
        <li>We do not sell groceries, take payment or place orders.</li>
        <li>We do not call two brands the same product.</li>
        <li>We do not call a basket cheapest when a price is missing.</li>
      </ul>
      <h2>Independence</h2>
      <p>
        No supermarket owns, runs or endorses Basketwise, and none pays to appear first. Results are ordered by price. If that ever changes, we will say so
        on this page and beside the results.
      </p>
      <p>
        Read <Link href="/how-it-works">how the comparison works</Link>.
      </p>
    </InfoPage>
  );
}
