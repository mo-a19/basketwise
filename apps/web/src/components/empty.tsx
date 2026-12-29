import type { ReactNode } from 'react';
import { Photo } from './photo';

/** A page with nothing on it yet: a photo, what is missing and what to do next. */
export function Empty({ title, children, photo = '/photos/bags.webp' }: { title: string; children: ReactNode; photo?: string }) {
  return (
    <div className="card grid max-w-4xl overflow-hidden sm:grid-cols-2">
      <Photo src={photo} eager className="h-52 w-full sm:h-full sm:min-h-80" />
      <div className="self-center p-6 sm:p-10">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}
