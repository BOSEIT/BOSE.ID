"use client";

import { useRef, useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import ProductCard from './ProductCard';
import ProductCardSkeleton from './ProductCardSkeleton';
import { Product } from '../types';

interface ProductCarouselProps {
  products: Product[];
  loading?: boolean;
}

export default function ProductCarousel({ products, loading = false }: ProductCarouselProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true); 

  useEffect(() => {
    handleScroll();
    window.addEventListener('resize', handleScroll);
    return () => window.removeEventListener('resize', handleScroll);
  }, [products]);

  const handleScroll = () => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setCanScrollLeft(scrollLeft > 5);
      setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 5);
    }
  };

  const scroll = (direction: 'left' | 'right') => {
    if (scrollRef.current) {
      // Lebar kartu + gap sedikit
      const scrollAmount = direction === 'left' ? -460 : 460;
      scrollRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
  };

  return (
    <div className="w-full relative flex flex-col">
      
      {/* TRACK CAROUSEL PRODUK */}
      <div 
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex gap-4 md:gap-6 overflow-x-auto snap-x snap-mandatory hide-scrollbar py-4 -my-4 px-2 -mx-2"
      >
        {loading || products.length === 0
          ? Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="min-w-[220px] md:min-w-[380px] lg:min-w-[452px] lg:w-[452px] snap-start flex-shrink-0">
                <ProductCardSkeleton />
              </div>
            ))
          : products.map((product) => (
              <div
                key={product._id}
                className="min-w-[220px] md:min-w-[380px] lg:min-w-[452px] lg:w-[452px] snap-start flex-shrink-0"
              >
                <ProductCard product={product} />
              </div>
            ))
        }
      </div>

      {/* [+] KONTROL TOMBOL PANAH PINDAH KE BAWAH */}
      <div className="flex justify-center md:justify-end gap-3 mt-6">
        <button 
          onClick={() => scroll('left')} 
          disabled={!canScrollLeft}
          suppressHydrationWarning
          className={`w-10 h-10 md:w-12 md:h-12 rounded-full border-2 flex items-center justify-center transition-all duration-300 ${
            !canScrollLeft 
              ? 'border-gray-100 text-gray-300 cursor-not-allowed bg-gray-50' 
              : 'border-gray-300 text-black hover:bg-black hover:text-white hover:border-black active:scale-90 shadow-sm'
          }`}
        >
          <ChevronLeft className="w-5 h-5 md:w-6 md:h-6" strokeWidth={2} />
        </button>
        <button 
          onClick={() => scroll('right')} 
          disabled={!canScrollRight}
          suppressHydrationWarning
          className={`w-10 h-10 md:w-12 md:h-12 rounded-full border-2 flex items-center justify-center transition-all duration-300 ${
            !canScrollRight 
              ? 'border-gray-100 text-gray-300 cursor-not-allowed bg-gray-50' 
              : 'border-gray-300 text-black hover:bg-black hover:text-white hover:border-black active:scale-90 shadow-sm'
          }`}
        >
          <ChevronRight className="w-5 h-5 md:w-6 md:h-6" strokeWidth={2} />
        </button>
      </div>

    </div>
  );
}