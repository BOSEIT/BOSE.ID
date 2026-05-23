"use client";

import Link from 'next/link';
import { useRef, useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface CategoryNavProps {
  categories?: any[];
}

export default function CategoryNav({ categories = [] }: CategoryNavProps) {
  const scrollRef = useRef<HTMLUListElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // Dummy Default Categories berwujud Object beserta Fallback Image
  const dummyImage = "https://images.unsplash.com/photo-1546435770-a3e426bf472b?auto=format&fit=crop&q=80&w=200&h=200";
  const defaultCategories = [
    { title: 'New & Exclusive', image: dummyImage },
    { title: 'Headphones', image: dummyImage },
    { title: 'Earbuds', image: dummyImage },
    { title: 'Speakers', image: dummyImage },
    { title: 'Home Theater', image: dummyImage },
    { title: 'Portable PA', image: dummyImage }
  ];

  // Gunakan data CMS jika dikirim, pastikan ngambil imageUrl-nya juga
  const displayCategories = categories.length > 0 
    ? categories.map((cat: any) => ({
        title: cat.title,
        image: cat.imageUrl || dummyImage // <-- Fallback kalo CMS belum ada gambar
      }))
    : defaultCategories;

  // Fungsi helper untuk bikin URL Slug persis seperti di Header!
  const makeUrl = (text: string) => {
    const slug = text.toString().toLowerCase()
      .replace(/\s+/g, '-')           
      .replace(/[^\w\-]+/g, '')       
      .replace(/\-\-+/g, '-')         
      .replace(/^-+/, '')             
      .replace(/-+$/, '');            
    return `/shop?category=${slug}`;
  };

  const scroll = (direction: 'left' | 'right') => {
    if (scrollRef.current) {
      const containerWidth = scrollRef.current.clientWidth;
      const scrollAmount = direction === 'left' ? -containerWidth : containerWidth;
      scrollRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
  };

  const handleScroll = () => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setCanScrollLeft(scrollLeft > 5);
      setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 5);
    }
  };

  useEffect(() => {
    handleScroll();
    window.addEventListener('resize', handleScroll);
    return () => window.removeEventListener('resize', handleScroll);
  }, []);

  return (
    <nav className="w-full bg-white relative z-30" aria-label="Secondary navigation">
      <div className="w-full max-w-[1440px] mx-auto relative">
        
        {/* --- TOMBOL PANAH KIRI (Menggunakan gradasi putih bose) --- */}
        <div className={`absolute left-0 top-0 bottom-0 w-16 bg-gradient-to-r from-white to-transparent z-10 flex items-center pl-4 transition-opacity duration-300 ${canScrollLeft ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
          <button 
            onClick={() => scroll('left')} 
            className="bg-white border border-gray-300 w-10 h-10 rounded-full flex items-center justify-center shadow-lg hover:bg-gray-100 active:scale-95 transition-all"
          >
            <ChevronLeft className="w-5 h-5 text-black" strokeWidth={2.5} />
          </button>
        </div>

        {/* --- DAFTAR KATEGORI --- */}
        <ul 
          ref={scrollRef}
          onScroll={handleScroll} 
          className="flex overflow-x-auto hide-scrollbar items-start py-8 scroll-smooth md:justify-center gap-6 px-4 md:px-0"
        >
          {displayCategories.map((cat, index) => (
            <li 
              key={`${cat.title}-${index}`} 
              className="flex-shrink-0 flex flex-col items-center justify-start w-24 md:w-32 group/nav cursor-pointer"
            >
              <Link href={makeUrl(cat.title)} className="flex flex-col items-center w-full">
                {/* Circle Image Premium dengan Named Group/Nav */}
                <div className="w-16 h-16 md:w-20 md:h-20 rounded-full overflow-hidden bg-gray-100 shadow-[0_4px_15px_rgba(0,0,0,0.08)] mb-4 border border-transparent group-hover/nav:border-black transition-all duration-300">
                  <img 
                    src={cat.image} 
                    alt={cat.title} 
                    className="w-full h-full object-cover transform group-hover/nav:scale-110 transition-transform duration-500"
                  />
                </div>
                {/* Text di Bawah Gambar */}
                <span className="text-[12px] md:text-[13px] font-bold text-[#131317] group-hover/nav:text-gray-600 transition-colors uppercase tracking-tight text-center leading-tight">
                  {cat.title}
                </span>
              </Link>
            </li>
          ))}
        </ul>

        {/* --- TOMBOL PANAH KANAN --- */}
        <div className={`absolute right-0 top-0 bottom-0 w-16 bg-gradient-to-l from-white to-transparent z-10 flex items-center justify-end pr-4 transition-opacity duration-300 ${canScrollRight ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
          <button 
            onClick={() => scroll('right')} 
            className="bg-white border border-gray-300 w-10 h-10 rounded-full flex items-center justify-center shadow-lg hover:bg-gray-100 active:scale-95 transition-all"
          >
            <ChevronRight className="w-5 h-5 text-black" strokeWidth={2.5} />
          </button>
        </div>

      </div>
    </nav>
  );
}