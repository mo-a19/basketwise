import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage } from '@/components/info-page';

export const metadata: Metadata = { title: 'Cookies' };

export default function Cookies() {
  return (
    <InfoPage
      title="Cookies"
      intro="We use one cookie, and only when you sign in. There are no advertising or analytics cookies, so there is no cookie banner."
      updated="26 December 2026"
    >
      <h2>What we store on your device</h2>
      <div className="mt-3">
        <table className="table table-stack">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">What it is for</th>
              <th scope="col">How long</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td data-label="Name">bw_session (cookie)</td>
              <td data-label="What it is for">Keeps you signed in</td>
              <td data-label="How long">30 days, or until you sign out</td>
            </tr>
            <tr>
              <td data-label="Name">basketwise.basket (browser storage)</td>
              <td data-label="What it is for">Remembers your basket on this device</td>
              <td data-label="How long">Until you empty the basket or clear your browser data</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>Both are needed for something you asked for, so the law does not require consent for them.</p>
      <h2>The browser extension</h2>
      <p>If you install it, it stores its connection to your account and the shop in progress. Disconnecting it removes both.</p>
      <h2>Your choices</h2>
      <p>
        You can clear or block storage in your browser settings. Without the cookie you cannot stay signed in. Without browser storage your basket is lost
        when you close the page.
      </p>
      <p>
        Supermarket websites set their own cookies when you visit them. See also our <Link href="/privacy">privacy page</Link>.
      </p>
    </InfoPage>
  );
}
