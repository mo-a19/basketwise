import Link from 'next/link';
import type { ReactNode } from 'react';
import { ProductThumb } from './photo';

/** One line of a basket or list: photo, name, then its quantity control. */
export function ProductRow({ product, children }: { product: { id: string; name: string; categoryId?: string | null; imageUrl?: string | null }; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 p-3 sm:gap-4 sm:px-4">
      <ProductThumb product={product} className="size-14 rounded-md sm:size-16" />
      <Link href={`/product/${product.id}`} className="min-w-0 grow font-medium underline-offset-4 hover:underline">
        {product.name}
      </Link>
      <div className="shrink-0">{children}</div>
    </li>
  );
}
