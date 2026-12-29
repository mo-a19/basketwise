import type { Metadata } from 'next';
import { Suspense } from 'react';
import { VerifyForm } from '@/components/auth-forms';

export const metadata: Metadata = { title: 'Confirm your email' };

export default function Page() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}