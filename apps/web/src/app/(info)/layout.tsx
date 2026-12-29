import type { ReactNode } from 'react';
import { InfoNav } from '@/components/info-nav';

export default function InfoLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[13rem_minmax(0,1fr)]">
      <InfoNav />
      {children}
    </div>
  );
}
