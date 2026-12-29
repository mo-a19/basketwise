import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { Starting } from '@/components/starting';
import { getCatalogue, getUser } from '@/lib/server';
import { SiteProvider } from '@/lib/state';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Basketwise: compare UK supermarket prices', template: '%s | Basketwise' },
  description: 'Build one shopping list and see what it costs at each supermarket, or split between them.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [catalogue, user] = await Promise.all([getCatalogue(), getUser()]);
  return (
    <html lang="en-GB">
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-card focus:p-3">
          Skip to content
        </a>
        {/* The key resets the client copy when a different person signs in. */}
        <SiteProvider key={user?.id ?? 'guest'} catalogue={catalogue} user={user}>
          <Header />
          <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
            {children}
          </main>
        </SiteProvider>
        <Starting />
        <Footer stores={catalogue.stores.map((s) => s.name)} aiList={catalogue.aiList} />
      </body>
    </html>
  );
}
