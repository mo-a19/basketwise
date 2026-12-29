import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage } from '@/components/info-page';

export const metadata: Metadata = { title: 'Returns and refunds' };

export default function Returns() {
  return (
    <InfoPage
      title="Returns and refunds"
      intro="Basketwise does not sell groceries or take payment, so returns and refunds are handled by the supermarket you bought from."
      updated="26 December 2026"
    >
      <h2>Return an item or ask for a refund</h2>
      <ol>
        <li>Find your order in your account on the supermarket&rsquo;s website or app, or find your receipt.</li>
        <li>Use its help or refund option. Many supermarkets also take items back at the door when they deliver.</li>
        <li>Keep a photo of anything damaged, out of date or wrong.</li>
      </ol>
      <p>We cannot see, change, cancel or refund a supermarket order.</p>

      <h2>Substitutions and missing items</h2>
      <p>The supermarket chooses substitutes and decides what is in stock. Tell the driver or the supermarket if you do not want one.</p>

      <h2>Your rights</h2>
      <p>
        Your contract is with the supermarket. Under UK law, goods must be as described, fit for purpose and of satisfactory quality. The right to change your
        mind about an online order has exceptions, including food that goes off quickly. Citizens Advice can explain your rights for free.
      </p>

      <h2>Paid services from Basketwise</h2>
      <p>There are none. Using Basketwise is free, so there is nothing for us to refund.</p>

      <h2>If our price was wrong</h2>
      <p>
        We cannot refund the difference, but we do want to fix it. <Link href="/contact">Tell us</Link> the product, the supermarket and the price you saw.
      </p>
    </InfoPage>
  );
}
