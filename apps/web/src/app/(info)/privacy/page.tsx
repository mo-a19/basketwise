import type { Metadata } from 'next';
import Link from 'next/link';
import { InfoPage, Operator } from '@/components/info-page';
import { Notice } from '@/components/ui';
import { getCatalogue } from '@/lib/server';

export const metadata: Metadata = { title: 'Privacy' };

const HEADINGS = ['Data', 'Why', 'Legal basis', 'Kept for'];
const USES = [
  ['Name, email and password', 'To run your account and send confirmation and password emails', 'Contract', 'Until you delete your account'],
  ['Saved lists, loyalty cards you hold, and comparison results', 'To price your shopping and show your saved work', 'Contract', 'Until you delete them or your account'],
  ['What you marked as added in the extension', 'To show how a shop went', 'Contract', 'Until you delete your account'],
  ['Sign-in sessions', 'To keep you signed in and protect your account', 'Contract', 'Up to 30 days, then removed'],
  ['Internet address and request details', 'To limit abuse and find faults', 'Legitimate interests: keeping the service safe', 'A short time in our systems. Our hosting company keeps its own logs'],
] as const;

export default async function Privacy() {
  const { demo, aiList } = await getCatalogue();
  return (
    <InfoPage title="Privacy" intro="What we collect, why, and the choices you have." updated="26 December 2026">
      {demo && (
        <div className="mt-5">
          <Notice title="This is a shared demo">
            Anyone with the demo password can use the demo account and see what is saved in it. Do not enter personal details.
          </Notice>
        </div>
      )}
      <h2>In short</h2>
      <ul>
        <li>You can search and compare without an account.</li>
        <li>We do not sell your data, show adverts or use tracking cookies.</li>
        <li>We never see your payment details or your supermarket password.</li>
      </ul>
      <h2>Who is responsible for your data</h2>
      <Operator />
      <h2>What we use and why</h2>
      <div className="mt-3">
        <table className="table table-stack">
          <thead>
            <tr>
              {HEADINGS.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {USES.map((row) => (
              <tr key={row[0]}>
                {row.map((cell, i) => (
                  <td key={cell} data-label={HEADINGS[i]}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Your password is stored only as a one-way hash, so we cannot read it. If you compare without an account, your basket is sent to us to work out the
        totals and is not saved.
      </p>
      <h2>The browser extension</h2>
      <p>
        It runs only on the supermarket sites we compare. It sends us which items you marked as added, failed or skipped. It does not send us the pages you
        visit, your supermarket account or your payment details.
      </p>
      {aiList && (
        <>
          <h2>The AI shopping list</h2>
          <p>
            If you use it, the text you type is sent to Anthropic, the company that runs the AI, to turn it into a list. We do not send your name, email or
            saved lists, and we do not store the text. Anthropic may keep it for a limited time under its own terms, and may handle it outside the UK. The
            legal basis is contract: you asked for the list. Leave out personal details, such as health conditions.
          </p>
        </>
      )}
      <h2>Who else handles your data</h2>
      <p>
        The companies that host our website and database, and the one that sends our emails, handle data for us under contract. We may also have to share data
        when the law requires it.
      </p>
      <p>
        {demo
          ? 'This demo and its database are hosted in the United States.'
          : 'If a supplier handles data outside the UK, we use the safeguards that UK law requires. Ask us for details.'}
      </p>
      <h2>Your rights</h2>
      <p>You can ask us to:</p>
      <ul>
        <li>give you a copy of your data, or move it to another service;</li>
        <li>correct it or delete it;</li>
        <li>limit how we use it, or stop where we rely on legitimate interests.</li>
      </ul>
      <p>
        You can change your details and delete your account yourself from <Link href="/account">Account</Link>. For anything else,{' '}
        <Link href="/contact">contact us</Link>. We reply within one month.
      </p>
      <p>
        If you are unhappy with our answer, you can complain to the Information Commissioner&rsquo;s Office at <a href="https://ico.org.uk/make-a-complaint/">ico.org.uk</a>.
      </p>
      <h2>Children</h2>
      <p>Accounts are for people aged 16 or over.</p>
      <h2>Changes</h2>
      <p>We will update this page when what we do changes, and email account holders if the change matters to them.</p>
    </InfoPage>
  );
}
