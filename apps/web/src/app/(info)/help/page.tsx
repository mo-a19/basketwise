import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage } from '@/components/info-page';
import { getCatalogue } from '@/lib/server';

export const metadata: Metadata = { title: 'Questions' };

export default async function Help() {
  const { stores, aiList } = await getCatalogue();
  return (
    <InfoPage title="Questions" intro="Short answers about prices, orders and your account.">
      <h2>Prices</h2>
      <h3>Why is the price different at the supermarket?</h3>
      <p>
        It may have changed since we last checked it. The product page shows when that was. The supermarket&rsquo;s own price is the one you pay.
      </p>
      <h3>Which supermarkets do you compare?</h3>
      <p>{stores.map((s) => s.name).join(' and ')}.</p>
      <h3>Do you include loyalty prices?</h3>
      <p>Yes, if you tell us you hold the card. Choose your cards when you compare, or save them in your account.</p>
      <h3>Why can&rsquo;t you give me a total?</h3>
      <p>An item may have no current price, or your basket may be below a supermarket&rsquo;s minimum order. The results page says which.</p>

      {aiList && (
        <>
          <h2>AI shopping list</h2>
          <h3>What does the AI do?</h3>
          <p>
            It reads your note and suggests items and quantities. We then look those up in our catalogue. The AI does not set prices or decide which basket is
            cheapest.
          </p>
          <h3>Can I rely on it for allergies?</h3>
          <p>No. It can misread a request. Check every product, and always read the label for allergens.</p>
        </>
      )}

      <h2>Orders</h2>
      <h3>Can I buy groceries here?</h3>
      <p>No. You order and pay on the supermarket&rsquo;s website. We never ask for card details.</p>
      <h3>Something is wrong with my order. Who do I ask?</h3>
      <p>
        The supermarket you bought it from. See <Link href="/returns">returns and refunds</Link>.
      </p>
      <h3>What does the browser extension do?</h3>
      <p>
        It opens each product on your list at the supermarket and keeps count. You press the Add button yourself. <Link href="/extension">More about the
        extension</Link>.
      </p>

      <h2>Your account</h2>
      <h3>Do I need an account?</h3>
      <p>Not to search, compare or fill a basket. You need one to save lists and use the extension.</p>
      <h3>I did not get the confirmation email</h3>
      <p>Check your spam folder, then try to sign in. You will be offered a new link. Each link works for 24 hours.</p>
      <h3>How do I delete my account?</h3>
      <p>
        Open <Link href="/account">Account</Link> and choose Delete account. Your lists and saved results are deleted with it.
      </p>
    </InfoPage>
  );
}
