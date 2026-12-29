'use client';
import { useSyncExternalStore } from 'react';
import { isStarting, onStarting } from '@/lib/api';

/** Shown while an action waits for the API to wake up. The action then carries on by itself. */
export function Starting() {
  const starting = useSyncExternalStore(onStarting, isStarting, () => false);
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-4">
      {starting && (
        <p className="card max-w-md px-4 py-3 shadow-sm">
          <strong>Starting the demo, please wait.</strong> This takes about a minute. There is no need to press anything again.
        </p>
      )}
    </div>
  );
}
