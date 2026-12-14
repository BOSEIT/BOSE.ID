"use client";

import Link from '@/components/AppLink';
import Image from 'next/image';
import { useState, useEffect } from 'react';
import { sanityImageUrl, type SanityImageRef } from '@/lib/sanityImage';

interface HeroProps {
  data: {
    heroBadge: string;
    heroTitle: string;
    heroSubtitle: string;
    heroImage?: SanityImageRef | null;
    heroImageMobile?: SanityImageRef | null;
    heroImages?: SanityImageRef[];
    heroImagesMobile?: SanityImageRef[];
    heroButtonText: string;
    heroButtonLink: string;
  } | null;
}

// Ukuran target crop hero: desktop lebar & pendek, mobile mendekati rasio
// layar HP (potrait) supaya fokus foto (hotspot) tidak kepotong ke pinggir.
// Rasio mobile sengaja tidak dibuat terlalu tinggi (lihat h-[60vh] di bawah) —
// makin tinggi kotaknya dibanding lebar foto sumber (16:9), makin banyak sisi
// kiri-kanan foto yang harus dibuang supaya menutupi kotak itu.
const DESKTOP_CROP: [number, number] = [1920, 960];
const MOBILE_CROP: [number, number] = [828, 1080];

export default function Hero({ data }: HeroProps) {
  if (!data) return null;

  const rawImages: SanityImageRef[] = data.heroImages && data.heroImages.length > 0
    ? data.heroImages
    : (data.heroImage ? [data.heroImage] : []);

  const rawMobileImages: SanityImageRef[] = data.heroImagesMobile && data.heroImagesMobile.length > 0
    ? data.heroImagesMobile
    : (data.heroImageMobile ? [data.heroImageMobile] : []);

  const images = rawImages.map(img => sanityImageUrl(img, ...DESKTOP_CROP, 90));
  // Tanpa gambar mobile khusus, tetap crop dari gambar desktop yang sama —
  // fit=crop+focalpoint di sanityImageUrl yang menjaga fokusnya, bukan CSS.
  const mobileImages = rawImages.map((img, idx) =>
    sanityImageUrl(rawMobileImages[idx] || img, ...MOBILE_CROP, 90)
  );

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
    <section className="relative w-full h-[60vh] md:h-[95vh] bg-[#131317] overflow-hidden font-sans group">

      {/* Background Images Slider */}
      {images.map((img, idx) => {
        const mobileImg = mobileImages[idx] || img;
        return (
          <div
            key={idx}
            className={`absolute inset-0 w-full h-full pointer-events-none transition-opacity duration-1000 ease-in-out ${
              currentIndex === idx ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {/* Desktop */}
            <Image
              src={img}
              alt={`${data.heroTitle} - ${idx}`}
              fill
              preload={idx === 0}
              sizes="100vw"
              unoptimized
              className={`object-cover transition-transform duration-[6000ms] hidden md:block ${
                currentIndex === idx ? 'scale-105' : 'scale-100'
              }`}
            />
            {/* Mobile */}
            <Image
              src={mobileImg}
              alt={`${data.heroTitle} - ${idx}`}
              fill
              preload={idx === 0}
              sizes="100vw"
              unoptimized
              className={`object-cover transition-transform duration-[6000ms] md:hidden ${
                currentIndex === idx ? 'scale-105' : 'scale-100'
              }`}
            />
          </div>
        );
      })}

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
            {/* Eyebrow */}
            {data.heroBadge && (
              <p className="text-white text-[13px] font-bold tracking-[0.15em] uppercase mb-4 drop-shadow-md">
                {data.heroBadge}
              </p>
            )}

            {/* Heading Raksasa (Pakai class font-headline anti-badai) */}
            <h1 className="text-white text-5xl md:text-7xl lg:text-[85px] font-headline tracking-tighter leading-[0.95] mb-5 drop-shadow-lg">
              {data.heroTitle}
            </h1>

            {/* Subheading (Menggunakan font-normal standar Bose Text) */}
            {data.heroSubtitle && (
              <p className="text-white text-base md:text-lg lg:text-[20px] font-normal mb-10 leading-relaxed max-w-lg drop-shadow-md">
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
