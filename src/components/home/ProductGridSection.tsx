import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import ProductCard from '@/components/ProductCard';
import type { Product } from '@/types';

/** Grid produk 4 kolom (pola "NEW PRODUCT" Bose Korea). */
export default function ProductGridSection({ title, href, products }: { title: string; href: string; products: Product[] }) {
  if (!products.length) return null;
  return (
    <section aria-label={title} className="bg-white pt-12 md:pt-16">
      <div className="max-w-[1200px] mx-auto px-4 md:px-6">
        <div className="flex items-end justify-between mb-4 md:mb-5">
          <h2 className="text-[18px] md:text-[22px] font-bold text-[#131317] uppercase tracking-tight">{title}</h2>
          <Link href={href} className="text-[12px] text-gray-500 hover:text-[#131317] flex items-center gap-0.5">
            Lihat semua <ChevronRight size={14} />
          </Link>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-x-3 md:gap-x-5 gap-y-8 md:gap-y-10">
          {products.map((p) => <ProductCard key={p._id} product={p} />)}
        </div>
      </div>
    </section>
  );
}
