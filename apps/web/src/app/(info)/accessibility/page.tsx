import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage } from '@/components/info-page';

export const metadata: Metadata = { title: 'Accessibility' };

export default function Accessibility() {
  return (
    <InfoPage title="Accessibility" intro="We want everyone to be able to compare their shopping." updated="26 December 2026">
      <h2>What we aim for</h2>
      <p>Our target is level AA of the Web Content Accessibility Guidelines, version 2.2. You should be able to:</p>
      <ul>
        <li>use the whole site with a keyboard, and see where you are;</li>
        <li>skip past the header to the main content;</li>
        <li>use it on a phone without scrolling sideways, except inside price comparison tables;</li>
        <li>understand prices and messages without relying on colour.</li>
      </ul>
      <h2>Where we are now</h2>
      <p>
        We have not yet had an independent accessibility audit, and we have not completed testing with screen readers. We do not claim full compliance until
        both are done.
      </p>
      <h2>Tell us about a problem</h2>
      <p>
        <Link href="/contact">Contact us</Link> with the page address, what went wrong, and any assistive technology you use.
      </p>
    </InfoPage>
  );
}
