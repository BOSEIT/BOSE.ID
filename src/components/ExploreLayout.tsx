"use client";

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image'; // <-- TAMBAHAN IMPORT INI
import { ChevronLeft, ChevronRight } from 'lucide-react';
import ProductCard from './ProductCard';
import { sanityImageUrl, type SanityImageRef } from '@/lib/sanityImage';

// [+] FIX: Sanity hotspot x/y disimpan relatif terhadap area crop yang diset di
// Studio, bukan terhadap file mentah — CSS object-position dari hotspot mentah
// jadi salah kalau crop-nya tidak nol. Sekarang minta Sanity CDN yang bikin
// crop hotspot+crop-aware server-side (fit=crop&crop=focalpoint) per breakpoint,
// baru object-cover/object-center default yang menampilkannya (sama pola
// dengan src/lib/sanityImage.ts + Hero.tsx di homepage).
const HERO_DESKTOP_CROP: [number, number] = [1920, 960];
const HERO_MOBILE_CROP: [number, number] = [828, 1472];
const EXPAND_DESKTOP_CROP: [number, number] = [1600, 1200];
const EXPAND_MOBILE_CROP: [number, number] = [900, 1200];
const SLIDER_DESKTOP_CROP: [number, number] = [1360, 624];
const SLIDER_MOBILE_CROP: [number, number] = [800, 464];

// ==========================================
// 1. KOMPONEN: TEKS TEMBUS PANDANG (HERO 3)
// ==========================================
function TextMaskReveal({ topText, bottomText, image }: { topText: string, bottomText: string, image?: SanityImageRef }) {
  const desktopSrc = sanityImageUrl(image, ...HERO_DESKTOP_CROP, 90);
  const mobileSrc = sanityImageUrl(image, ...HERO_MOBILE_CROP, 90);
  const containerRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const handleScroll = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const windowHeight = window.innerHeight;
      let p = 0;
      if (rect.top <= 0) {
        p = Math.abs(rect.top) / windowHeight;
      }
      setProgress(Math.min(Math.max(p, 0), 1));
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const scale = 1 + Math.pow(progress * 12, 3); 
  const overlayOpacity = progress > 0.8 ? 1 - ((progress - 0.8) * 5) : 1; 

  return (
    <div ref={containerRef} className="h-[300vh] w-full relative bg-white">
      <div className="sticky top-0 h-screen overflow-hidden flex items-center justify-center bg-white">
        
        {/* Gambar Background Asli (OPTIMASI NEXT/IMAGE) */}
        <div className="absolute inset-0 w-full h-full">
           <Image
             src={desktopSrc}
             alt={topText || "Explore"}
             fill
             quality={100}
             unoptimized // [+] ULTIMATE FIX
             sizes="100vw"
             className="object-cover hidden md:block"
           />
           <Image
             src={mobileSrc}
             alt={topText || "Explore"}
             fill
             quality={100}
             unoptimized // [+] ULTIMATE FIX
             sizes="100vw"
             className="object-cover md:hidden"
           />
        </div>

        {/* Layar Tembus Pandang (Mix Blend Mode) */}
        <div
          className="absolute inset-0 bg-white flex flex-col items-center justify-center mix-blend-screen text-center px-4"
          style={{ opacity: Math.max(overlayOpacity, 0) }}
        >
          <h3
            className="text-2xl md:text-5xl font-medium text-black mb-4 transition-opacity max-w-2xl"
            style={{ opacity: 1 - progress * 2 }}
          >
            {topText}
          </h3>
          <h2
            className="text-[22vw] md:text-[180px] font-black text-black leading-none transform-origin-center will-change-transform"
            style={{ transform: `scale(${scale})` }}
          >
            {bottomText}
          </h2>
        </div>

      </div>
    </div>
  );
}

// ==========================================
// 1.5. KOMPONEN: SMART VIDEO (Intersection Observer)
// ==========================================
function SmartVideo({ src, className }: { src: string, className?: string }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          videoRef.current?.play().catch(()=>{});
        } else {
          videoRef.current?.pause();
        }
      });
    }, { threshold: 0.5 });
    if (videoRef.current) observer.observe(videoRef.current);
    return () => observer.disconnect();
  }, []);
  return <video ref={videoRef} src={src} loop muted playsInline className={className} />;
}

// ==========================================
// 2. KOMPONEN: KOTAK EXPAND MEMBESAR
// ==========================================
function ExpandBox({ isVideo, src, link, image }: { isVideo?: boolean, src?: string, link?: string, image?: SanityImageRef }) {
  const desktopSrc = sanityImageUrl(image, ...EXPAND_DESKTOP_CROP, 90);
  const mobileSrc = sanityImageUrl(image, ...EXPAND_MOBILE_CROP, 90);
  const containerRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const handleScroll = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const windowHeight = window.innerHeight;
      let p = 0;
      if (rect.top <= 0) {
        p = Math.abs(rect.top) / windowHeight;
      }
      setProgress(Math.min(Math.max(p, 0), 1));
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const startW = isMobile ? 88 : 60;
  const startH = isMobile ? 50 : 60;
  const width = startW + progress * (100 - startW);
  const height = startH + progress * (100 - startH);

  const content = (
    <div 
      className="relative overflow-hidden transition-all ease-out duration-100 origin-center"
      style={{ width: `${width}vw`, height: `${height}vh` }}
    >
      {isVideo ? (
        <SmartVideo src={src!} className="w-full h-full object-cover" />
      ) : (
        // OPTIMASI NEXT/IMAGE
        <>
          <Image src={desktopSrc} alt="Expand" fill quality={100} unoptimized sizes="80vw" className="object-cover hidden md:block" />
          <Image src={mobileSrc} alt="Expand" fill quality={100} unoptimized sizes="100vw" className="object-cover md:hidden" />
        </>
      )}
    </div>
  );

  return (
    <div ref={containerRef} className="h-[200vh] w-full relative bg-white">
      <div className="sticky top-0 h-screen flex items-center justify-center overflow-hidden">
        {link ? <Link href={link} className="flex justify-center items-center w-full h-full">{content}</Link> : content}
      </div>
    </div>
  );
}

// ==========================================
// 3. KOMPONEN: TEKS ZOOM & BLUR
// ==========================================
function ZoomText({ topText, bottomText }: { topText: string, bottomText: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const handleScroll = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const windowHeight = window.innerHeight;
      let p = 0;
      if (rect.top <= 0) {
        p = Math.abs(rect.top) / windowHeight;
      }
      setProgress(Math.min(Math.max(p, 0), 1));
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const scale = 1 + progress * 25;
  const blur = progress * 15;
  const opacity = 1 - progress * 1.5;

  return (
    <div ref={containerRef} className="h-[200vh] w-full relative bg-white">
      <div className="sticky top-0 h-screen flex flex-col items-center justify-center overflow-hidden text-center px-4">
        <h2 className="text-2xl md:text-5xl font-medium text-black z-10 transition-opacity mb-4 max-w-2xl" style={{ opacity: opacity }}>
          {topText}
        </h2>
        <h2
          className="text-[18vw] md:text-[150px] font-black text-black transform-origin-center will-change-transform leading-none"
          style={{ transform: `scale(${scale})`, filter: `blur(${blur}px)`, opacity: opacity }}
        >
          {bottomText}
        </h2>
      </div>
    </div>
  );
}

// ==========================================
// 4. KOMPONEN: SLIDER GAMBAR BESAR
// ==========================================
function BigSlider({ slides }: { slides: any[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const scroll = (direction: 'left' | 'right') => {
    if (scrollRef.current) {
      const w = scrollRef.current.clientWidth;
      scrollRef.current.scrollBy({ left: direction === 'left' ? -w : w, behavior: 'smooth' });
    }
  };

  if (!slides || slides.length === 0) return null;

  return (
    <section className="py-10 md:py-24 bg-white px-0 md:px-12">
      <div className="max-w-[1360px] mx-auto">

        {/* Track Slider */}
        <div ref={scrollRef} className="flex overflow-x-auto gap-0 md:gap-6 snap-x snap-mandatory hide-scrollbar">
          {slides.map((slide, i) => {
            const desktopSrc = sanityImageUrl(slide.image, ...SLIDER_DESKTOP_CROP, 90);
            const mobileSrc = sanityImageUrl(slide.image, ...SLIDER_MOBILE_CROP, 90);
            return (
              <Link key={i} href={slide.link || '#'} className="min-w-full h-[58vw] md:h-[624px] snap-center shrink-0 block group overflow-hidden relative">
                <img src={desktopSrc} className="absolute inset-0 w-full h-full object-cover hidden md:block group-hover:scale-105 transition-transform duration-700" alt="" />
                <img src={mobileSrc} className="absolute inset-0 w-full h-full object-cover md:hidden group-hover:scale-105 transition-transform duration-700" alt="" />
              </Link>
            );
          })}
        </div>

        {/* Tombol Panah Kiri Kanan */}
        <div className="flex gap-3 mt-5 md:mt-8 justify-end px-4 md:px-0">
          <button onClick={() => scroll('left')} className="w-10 h-10 md:w-12 md:h-12 rounded-full border border-gray-300 flex items-center justify-center hover:bg-gray-100 transition-colors">
            <ChevronLeft className="w-5 h-5 md:w-6 md:h-6" strokeWidth={1.5} />
          </button>
          <button onClick={() => scroll('right')} className="w-10 h-10 md:w-12 md:h-12 rounded-full border border-gray-300 flex items-center justify-center hover:bg-gray-100 transition-colors">
            <ChevronRight className="w-5 h-5 md:w-6 md:h-6" strokeWidth={1.5} />
          </button>
        </div>

      </div>
    </section>
  );
}


// ==========================================
// 5. MAIN LAYOUT BERDASARKAN ALUR BOSE.COM
// ==========================================
export default function ExploreLayout({ data, products }: { data: any, products: any[] }) {
  const hero1Desktop = sanityImageUrl(data.heroImage1, ...HERO_DESKTOP_CROP, 90);
  const hero1Mobile = sanityImageUrl(data.heroImage1, ...HERO_MOBILE_CROP, 90);

  return (
    <div className="bg-white">

      {/* 1. HERO 1: Fullscreen Gambar & Teks Tengah */}
      {data.heroImage1 && (
        <section className="relative w-full h-screen flex flex-col items-center justify-center text-center overflow-hidden">
          <Image
            src={hero1Desktop}
            alt="Hero Background"
            fill
            priority
            sizes="100vw"
            className="object-cover hidden md:block"
          />
          <Image
            src={hero1Mobile}
            alt="Hero Background"
            fill
            priority
            sizes="100vw"
            className="object-cover md:hidden"
          />
          <div className="absolute inset-0 bg-black/30" />
          <div className="relative z-10 text-white px-6 text-center">
            <h2 className="text-xl md:text-5xl font-medium mb-3 md:mb-4">{data.heroText1Top}</h2>
            <h1 className="text-4xl md:text-8xl font-black tracking-tighter">{data.heroText1Bottom}</h1>
          </div>
        </section>
      )}

      {/* 2. HERO 2: Judul Teks + Gambar Membesar */}
      {data.heroImage2 && (
        <>
          <div className="bg-white pt-16 md:pt-32 pb-8 md:pb-10 text-center px-6">
            <h2 className="text-2xl md:text-5xl font-black tracking-tighter">{data.heroText2}</h2>
          </div>
          <ExpandBox image={data.heroImage2} link="/shop" />
        </>
      )}

      {/* 3. HERO 3: Teks Tembus Pandang Membesar ke Gambar */}
      {data.heroImage3 && (
        <TextMaskReveal
          topText={data.heroText3Top}
          bottomText={data.heroText3Bottom}
          image={data.heroImage3}
        />
      )}

      {/* 4. SLIDER: Gambar Raksasa 1360px Kiri Kanan */}
      <BigSlider slides={data.sliderImages} />

      {/* 5. ZOOM TEKS 1 (Makin dekat makin blur) */}
      {data.zoomText1Top && (
        <ZoomText topText={data.zoomText1Top} bottomText={data.zoomText1Bottom} />
      )}

      {/* 6. EXPAND GAMBAR 1 */}
      {data.expandImage1 && (
        <ExpandBox image={data.expandImage1} link={data.expandImage1Link} />
      )}

      {/* 7. ZOOM TEKS 2 (Makin dekat makin blur) */}
      {data.zoomText2Top && (
        <ZoomText topText={data.zoomText2Top} bottomText={data.zoomText2Bottom} />
      )}

      {/* 8. EXPAND VIDEO (Autoplay Berulang Tanpa Diklik) */}
      {(() => {
        const fileUrl: string | null = data.expandVideoUrl || null;
        const linkUrl: string | null = data.expandVideoLinkUrl || null;
        const ytMatch = linkUrl?.match(/(?:youtu\.be\/|v\/|watch\?v=|embed\/)([^#&?]{11})/);
        const ytId = ytMatch ? ytMatch[1] : null;
        const isDirectVideoLink = linkUrl && /\.(mp4|webm|mov|ogg)(\?.*)?$/i.test(linkUrl);
        const isExternalLink = linkUrl && !ytId && !isDirectVideoLink;

        if (fileUrl) {
          return <ExpandBox isVideo={true} src={fileUrl} />;
        }
        if (isDirectVideoLink) {
          return <ExpandBox isVideo={true} src={linkUrl!} />;
        }
        if (ytId) {
          return (
            <div className="w-full aspect-video bg-black overflow-hidden">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&mute=1&loop=1&playlist=${ytId}&controls=0&modestbranding=1`}
                className="w-full h-full"
                allow="autoplay; encrypted-media"
                allowFullScreen
              />
            </div>
          );
        }
        if (isExternalLink) {
          return (
            <div className="w-full py-24 flex flex-col items-center justify-center bg-[#111] text-white text-center gap-6">
              <p className="text-xl font-black uppercase tracking-widest">Experience It Live</p>
              <a
                href={linkUrl!}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-3 px-10 py-4 bg-white text-black font-black text-[12px] uppercase tracking-[0.2em] hover:bg-gray-100 transition-colors"
              >
                Tonton Demo
              </a>
            </div>
          );
        }
        return null;
      })()}

      {/* 9. EXPAND GAMBAR 2 */}
      {data.expandImage2 && (
        <ExpandBox image={data.expandImage2} link={data.expandImage2Link} />
      )}

      {/* 10. PRODUCT GRID (Hanya nampilin produk Purpose ini) */}
      <section className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 py-16 md:py-32 bg-white">
        <h2 className="text-3xl md:text-[56px] font-black tracking-tighter mb-8 md:mb-12 text-center text-[#131317]">
          {data.productSectionTitle || `Max out your ${data.title}`}
        </h2>
        
        {products && products.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-0.5 transition-all duration-500 bg-white border border-gray-100 shadow-sm">
            {products.map((product: any) => (
              <ProductCard key={product._id} product={product} />
            ))}
          </div>
        ) : (
          <div className="text-center py-20 border border-gray-200">
             <h3 className="text-2xl font-bold tracking-tighter uppercase text-gray-400">Products coming soon</h3>
          </div>
        )}
      </section>

    </div>
  );
}