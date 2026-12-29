import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage, Operator } from '@/components/info-page';
import { getCompany } from '@/lib/company';

export const metadata: Metadata = { title: 'Contact' };

export default function Contact() {
  const { email } = getCompany();
  return (
    <InfoPage title="Contact" intro="Write to us about prices, your account or your data.">
      {email && (
        <p>
          <a href={`mailto:${email}`} className="btn btn-primary">
            Email {email}
          </a>
        </p>
      )}
      <h2>A supermarket order</h2>
      <p>
        We cannot see your order. Contact the supermarket you bought from. See <Link href="/returns">returns and refunds</Link>.
      </p>
      <h2>A wrong price or match</h2>
      <p>Send the product name, the supermarket, the price we showed and the price you found.</p>
      <h2>Your account or data</h2>
      <p>
        You can change your details or delete your account from <Link href="/account">Account</Link>. For a copy of your data, write from the email address on
        the account.
      </p>
      <h2>Who we are</h2>
      <Operator />
    </InfoPage>
  );
}
