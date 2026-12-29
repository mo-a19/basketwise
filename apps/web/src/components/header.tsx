'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useBasket, useSite } from '@/lib/state';

export function SearchForm({ defaultValue = '', large = false }: { defaultValue?: string; large?: boolean }) {
  return (
    <form action="/search" role="search" className="flex w-full">
      <label htmlFor={large ? 'q-home' : 'q'} className="sr-only">
        Search groceries
      </label>
      <input
        id={large ? 'q-home' : 'q'}
        name="q"
        type="search"
        key={defaultValue}
        defaultValue={defaultValue}
        maxLength={100}
        placeholder="Search for milk, bread, Heinz beans"
        className={`field min-w-0 rounded-r-none border-r-0 text-ink ${large ? 'min-h-14 border-white text-lg' : ''}`}
      />
      <button className={`btn rounded-l-none ${large ? 'min-h-14 bg-flash px-6 text-lg text-ink hover:bg-[#ffe27a]' : 'btn-primary'}`}>Search</button>
    </form>
  );
}

export function Header() {
  const { user, setUser, demo } = useSite();
  const { count, ready } = useBasket();
  const router = useRouter();
  // The home page has its own, larger search box.
  const home = usePathname() === '/';
  const signOut = async () => {
    await api('POST', '/auth/logout').catch(() => undefined);
    setUser(null);
    router.push('/');
    router.refresh();
  };
  const item = 'min-h-11 items-center px-2 font-medium underline-offset-4 hover:underline';

  return (
    <header className="z-20 border-b border-line bg-card md:sticky md:top-0">
      {demo && (
        <p className="bg-ink px-4 py-1.5 text-center text-sm text-white">
          <strong>Demo prices</strong>, invented for testing<span className="max-sm:hidden">. They are not real supermarket prices</span>.
        </p>
      )}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 md:flex-nowrap md:gap-x-6">
        <Link href="/" className="mr-auto font-display text-2xl font-bold tracking-tight md:mr-0">
          basket<span className="flash">wise</span>
        </Link>
        {home ? (
          <div className="hidden md:block md:grow" />
        ) : (
          <div className="w-full max-md:order-last md:w-auto md:grow">
            <SearchForm />
          </div>
        )}
        <nav className={`-mx-2 flex items-center md:mx-0 ${user ? 'max-md:order-1 max-md:w-full' : ''}`} aria-label="Main">
          <Link href="/search" className={`${item} hidden lg:inline-flex`}>
            Browse
          </Link>
          <Link href="/how-it-works" className={`${item} hidden lg:inline-flex`}>
            How it works
          </Link>
          {user ? (
            <>
              {user.role === 'admin' && (
                <Link href="/admin" className={`${item} inline-flex`}>
                  Admin
                </Link>
              )}
              <Link href="/dashboard" className={`${item} inline-flex`}>
                My lists
              </Link>
              <Link href="/account" className={`${item} inline-flex`}>
                Account
              </Link>
              <button type="button" onClick={signOut} className={`${item} inline-flex`}>
                Sign out
              </button>
            </>
          ) : (
            <Link href="/login" className={`${item} inline-flex`}>
              Sign in
            </Link>
          )}
        </nav>
        <Link href="/basket" className="btn btn-primary" aria-label={`Basket, ${count} items`}>
          <svg viewBox="0 0 24 24" aria-hidden className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
            <path d="M3 9h18l-2 11H5L3 9Zm4 0 4-6m6 6-4-6M9 13v3m6-3v3" />
          </svg>
          Basket
          <span className="price grid min-w-6 place-items-center rounded-full bg-flash px-1.5 text-sm leading-6 text-ink">{ready ? count : '\u00a0'}</span>
        </Link>
      </div>
    </header>
  );
}
