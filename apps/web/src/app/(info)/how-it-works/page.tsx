import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage } from '@/components/info-page';
import { getCatalogue } from '@/lib/server';

export const metadata: Metadata = { title: 'How it works' };

export default async function HowItWorks() {
  const { stores, staleAfterHours } = await getCatalogue();
  const names = stores.map((s) => s.name);
  return (
    <InfoPage title="How it works" intro="Build one list. We work out what all of it costs at each supermarket, delivery included.">
      <h2>Three steps</h2>
      <ol>
        <li>Search or browse, and add what you need to your basket.</li>
        <li>Choose Compare totals. Say which loyalty cards you hold and whether you want delivery.</li>
        <li>Buy from the supermarket you pick, on its own website. You check out and pay there.</li>
      </ol>

      <h2>How we match products</h2>
      <p>
        Branded products are matched when they are the same item in the same size, using the barcode where there is one. Two brands are never treated as the
        same product.
      </p>
      <p>
        Own-label goods are paired when the type and size agree, such as {names.map((n) => `${n} eggs`).join(' and ')}. We mark these &ldquo;Own-label
        equivalent&rdquo;. You can turn these swaps off when you compare.
      </p>

      <h2>How we work out the total</h2>
      <ul>
        <li>We price your basket at every supermarket, and at the best split between them if you allow one.</li>
        <li>Delivery fees, minimum orders and small-basket charges are part of the sum.</li>
        <li>Multibuys count when your basket reaches the quantity. Loyalty prices count only for cards you say you hold.</li>
        <li>Offers that mix different products, such as &ldquo;any 3 for £5&rdquo;, are not included.</li>
      </ul>

      <h2>When we say &ldquo;cheapest&rdquo;</h2>
      <p>
        Only when every option has been worked out and every item has a price. If something is missing, we say so. A price we last checked more than{' '}
        {staleAfterHours} hours ago is marked out of date.
      </p>
      <p>
        Prices can change before you order, and delivery fees vary by slot. The supermarket&rsquo;s checkout shows the final amount.
      </p>
      <p>
        <Link href="/search" className="btn btn-primary">
          Start a list
        </Link>
      </p>
    </InfoPage>
  );
}
