import Link from 'next/link';
import { Empty } from '@/components/empty';

export default function NotFound() {
  return (
    <Empty title="We can’t find that page" photo="/photos/shelf.webp">
      <p className="mt-2 text-muted">It may have been removed, or the address may be wrong.</p>
      <Link href="/search" className="btn btn-primary mt-5">
        Browse groceries
      </Link>
    </Empty>
  );
}
