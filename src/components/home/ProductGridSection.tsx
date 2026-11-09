import ProductCard from '@/components/ProductCard';
import KrRail from '@/components/home/KrRail';
import type { Product } from '@/types';

/** Section "NEW PRODUCT" bose.co.kr — 4 kolom di desktop, slider 2 kartu di HP. */
export default function ProductGridSection({ title, products }: { title: string; products: Product[] }) {
  if (!products.length) return null;
  return (
    <KrRail title={title}>
      {products.map((p) => <ProductCard key={p._id} product={p} />)}
    </KrRail>
  );
}
