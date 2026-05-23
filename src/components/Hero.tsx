"use client";

import Link from 'next/link';
import { useState, useEffect } from 'react';

interface HeroProps {
  data: {
    heroBadge: string;
    heroTitle: string;
    heroSubtitle: string;
    heroImageUrl?: string; // Fallback gambar tunggal lama
    heroImages?: string[]; // Array gambar baru untuk slider
    heroButtonText: string;
    heroButtonLink: string;
  } | null;
}

export default function Hero({ data }: HeroProps) {
  if (!data) return null;

  // Siapkan array gambar (Bisa nerima dari field array baru, atau fallback ke gambar lama)
  const images = data.heroImages && data.heroImages.length > 0 
    ? data.heroImages 
    : (data.heroImageUrl ? [data.heroImageUrl] : []);

  const [currentIndex, setCurrentIndex] = useState(0);

  // Efek Autoplay Slider (Ganti tiap 5 detik)
  useEffect(() => {
    if (images.length <= 1) return;
    const interval = setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % images.length);
    }, 5000);
    return () => clearInterval(interval);
  }, [images.length]);

  return (
    <section className="relative w-full h-[85vh] md:h-[95vh] bg-[#131317] overflow-hidden font-sans group">
      
      {/* Background Images Slider */}
      {images.map((img, idx) => (
        <picture 
          key={idx} 
          className={`absolute inset-0 w-full h-full pointer-events-none transition-opacity duration-1000 ease-in-out ${
            currentIndex === idx ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <img 
            src={img} 
            alt={`${data.heroTitle} - ${idx}`} 
            className={`w-full h-full object-cover object-center transition-transform duration-[6000ms] ${
              currentIndex === idx ? 'scale-105' : 'scale-100'
            }`} // Efek zoom pelan saat aktif
          />
        </picture>
      ))}

      {/* Gradient Overlay (Fokus di Bawah dan KIRI agar teks putih selalu terbaca) */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent pointer-events-none"></div>
      <div className="absolute inset-0 bg-gradient-to-r from-black/60 via-transparent to-transparent pointer-events-none z-10"></div>

      {/* Premium Navigation Dots (Kanan Bawah atau Tengah Bawah) */}
      {images.length > 1 && (
        <div className="absolute bottom-10 right-10 md:bottom-12 md:right-12 z-30 flex gap-3">
          {images.map((_, idx) => (
            <button
              key={idx}
              onClick={() => setCurrentIndex(idx)}
              className={`transition-all duration-300 rounded-full h-2 ${
                currentIndex === idx ? 'w-8 bg-white' : 'w-2 bg-white/40 hover:bg-white/70'
              }`}
              aria-label={`Go to slide ${idx + 1}`}
            />
          ))}
        </div>
      )}

      {/* --- TEXT CONTENT (Mentok KIRI BAWAH) --- */}
      <div className="absolute bottom-0 left-0 w-full h-full flex flex-col justify-end">
        <div className="w-full px-4 md:px-8 lg:px-10 pb-12 md:pb-16 lg:pb-24 flex justify-start">
          
          <div className="max-w-xl text-left flex flex-col items-start">
            {/* Eyebrow (NEW) */}
            {data.heroBadge && (
              <p className="text-white text-[13px] font-bold tracking-[0.15em] uppercase mb-4">
                {data.heroBadge}
              </p>
            )}

            {/* Heading Raksasa */}
            <h1 className="text-white text-5xl md:text-7xl lg:text-[85px] font-black tracking-tighter leading-[0.95] mb-5 uppercase">
              {data.heroTitle}
            </h1>

            {/* Subheading */}
            {data.heroSubtitle && (
              <p className="text-white text-base md:text-lg lg:text-[20px] font-medium mb-10 leading-snug max-w-lg">
                {data.heroSubtitle}
              </p>
            )}

            {/* CTA Button */}
            <div>
              <Link 
                href={data.heroButtonLink || '/shop'} 
                className="inline-flex items-center justify-center bg-white text-[#131317] px-8 py-3.5 md:px-10 md:py-4 font-bold text-sm md:text-[15px] uppercase hover:bg-gray-200 transition-all duration-300 shadow-md"
              >
                {data.heroButtonText || 'LEARN MORE'}
              </Link>
            </div>
          </div>

        </div>
      </div>
    </section>
  );
}