'use client';

/** Shown when the layout itself fails, for example when the API is down. */
export default function GlobalError({ reset }: { reset: () => void }) {
  return (
    <html lang="en-GB">
      <body style={{ fontFamily: 'system-ui, sans-serif', maxWidth: '36rem', margin: '4rem auto', padding: '0 1rem' }}>
        <h1>Basketwise is not available right now</h1>
        <p>We are having trouble loading prices. Please try again in a few minutes.</p>
        <button type="button" onClick={reset} style={{ padding: '0.75rem 1.25rem', font: 'inherit' }}>
          Try again
        </button>
      </body>
    </html>
  );
}