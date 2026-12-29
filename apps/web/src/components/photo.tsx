import { productPhoto } from '@/lib/photos';

/** Always sits next to the product's name, so it is hidden from screen readers. */
export function Photo({ src, className = '', eager = false }: { src: string; className?: string; eager?: boolean }) {
  return (
    // Provider images come from arbitrary hosts, so next/image is not used.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" loading={eager ? 'eager' : 'lazy'} className={`bg-line object-cover ${className}`} />
  );
}

export function ProductThumb({ product, className = 'size-14 rounded-md' }: { product: Parameters<typeof productPhoto>[0]; className?: string }) {
  return <Photo src={productPhoto(product)} className={`shrink-0 ${className}`} />;
}
