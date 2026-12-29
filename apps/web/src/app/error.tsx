'use client';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <div className="card max-w-xl p-6" role="alert">
      <h1>This page did not load</h1>
      <p className="mt-2 text-muted">Prices are temporarily unavailable. Your basket is safe.</p>
      <button type="button" className="btn btn-primary mt-5" onClick={reset}>
        Try again
      </button>
    </div>
  );
}