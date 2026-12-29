import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage, Operator } from '@/components/info-page';
import { getCatalogue } from '@/lib/server';

export const metadata: Metadata = { title: 'Terms of use' };

export default async function Terms() {
  const { demo } = await getCatalogue();
  return (
    <InfoPage title="Terms of use" intro="These terms apply when you use this website or the Basketwise browser extension." updated="26 December 2026">
      <h2>1. Who we are</h2>
      <Operator />
      <h2>2. What Basketwise does</h2>
      <p>
        Basketwise compares grocery prices. We do not sell goods. When you buy, your contract is with the supermarket, on its terms, and it handles payment,
        delivery, <Link href="/returns">returns and refunds</Link>.
      </p>
      <h2>3. Prices and product information</h2>
      {demo && (
        <p>
          <strong>This version is a demonstration. Every price on it is invented and must not be used to decide where to shop.</strong>
        </p>
      )}
      <p>
        We take care over prices, matches and totals, but they can be wrong or out of date, and they do not include every offer. Check the price at the
        supermarket before you buy. Always read the label for ingredients and allergens. Do not rely on Basketwise for them.
      </p>
      <h2>4. Your account</h2>
      <ul>
        <li>You must be 16 or over to create an account.</li>
        <li>Give an email address you can use, and keep your password to yourself.</li>
        <li>Tell us if you think someone else has used your account.</li>
        <li>You can delete your account at any time.</li>
      </ul>
      <h2>5. Fair use</h2>
      <p>Use Basketwise for your own shopping. Do not:</p>
      <ul>
        <li>copy prices or product data in bulk, or by automated means;</li>
        <li>try to get around security, or disrupt the service for others;</li>
        <li>use the service to break the law or a supermarket&rsquo;s terms.</li>
      </ul>
      <p>We may suspend an account that does this. We will tell you why unless the law prevents it.</p>
      <h2>6. The browser extension</h2>
      <p>
        The extension opens products from your list on the supermarket&rsquo;s website. You add items, check your basket and pay. The supermarket&rsquo;s own
        terms apply while you are on its site.
      </p>
      <h2>7. Ownership</h2>
      <p>
        The Basketwise design, text and software belong to us or our licensors. Supermarket and product names belong to their owners, and we use them only to
        identify what is being compared.
      </p>
      <h2>8. Our responsibility to you</h2>
      <p>
        Nothing in these terms limits liability for death or personal injury caused by negligence, for fraud, or for anything else the law does not allow us
        to limit. Your legal rights as a consumer are not affected.
      </p>
      <p>
        Otherwise, we are responsible for loss you suffer that is a foreseeable result of our breaking these terms or failing to use reasonable care. We are
        not responsible for a supermarket&rsquo;s goods, prices or service, or for business losses.
      </p>
      <h2>9. Changes</h2>
      <p>
        We may change or close parts of the service, and we may update these terms. The date above shows the latest version. If a change matters to account
        holders, we will tell them by email before it applies.
      </p>
      <h2>10. Law and disputes</h2>
      <p>
        The law of England and Wales applies. If you live in Scotland or Northern Ireland, you can also bring a claim in your local courts and keep the
        protection of your local law. Please <Link href="/contact">contact us</Link> first so we can try to put things right.
      </p>
    </InfoPage>
  );
}
