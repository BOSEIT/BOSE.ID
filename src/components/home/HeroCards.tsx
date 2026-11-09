"use client";

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type HeroCard = { src: string; title?: string; subtitle?: string; badge?: string; link?: string };

/**
 * Slider kartu portrait di paling atas homepage (pola Bose Korea):
 * kanvas putih, kartu 3:4 bergeser otomatis, kartu tepi terpotong sebagai
 * petunjuk bisa digeser. Di HP digeser pakai jari (scroll-snap).
 */
export default function HeroCards({ cards }: { cards: HeroCard[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);

  const step = (dir: 1 | -1) => {
    const el = trackRef.current;
    if (!el) return;
    const card = el.querySelector<HTMLElement>('[data-card]');
    const amount = card ? card.offsetWidth + 12 : el.clientWidth * 0.8;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    const atStart = el.scrollLeft <= 4;
    if (dir === 1 && atEnd) el.scrollTo({ left: 0, behavior: 'smooth' });
    else if (dir === -1 && atStart) el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
    else el.scrollBy({ left: dir * amount, behavior: 'smooth' });
  };

  useEffect(() => {
    if (paused || cards.length < 2) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    const id = setInterval(() => step(1), 4500);
    return () => clearInterval(id);
  }, [paused, cards.length]);

  if (!cards.length) return null;

  return (
    <section
      aria-label="Promo utama"
      className="relative bg-white pt-4 md:pt-6"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
    >
      <div
        ref={trackRef}
        className="flex gap-3 overflow-x-auto hide-scrollbar snap-x snap-mandatory scroll-smooth px-4 md:px-6 scroll-px-4 md:scroll-px-6"
      >
        {cards.map((c, i) => {
          const inner = (
            <div className="relative w-full aspect-[3/4] overflow-hidden rounded-md bg-[#f2f2f2]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.src} alt={c.title || 'Promo Bose'} loading={i < 5 ? 'eager' : 'lazy'} className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.03]" />
              {c.badge && (
                <span className="absolute top-3 left-3 bg-white/90 text-[#131317] text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-sm">{c.badge}</span>
              )}
              {(c.title || c.subtitle) && (
                <>
                  <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/70 via-black/25 to-transparent pointer-events-none" />
                  <div className="absolute inset-x-0 bottom-0 p-4 md:p-5 text-white text-center">
                    {c.title && <p className="text-[17px] md:text-[19px] font-bold leading-tight drop-shadow-sm">{c.title}</p>}
                    {c.subtitle && <p className="text-[12px] md:text-[13px] text-white/85 mt-1 line-clamp-2">{c.subtitle}</p>}
                  </div>
                </>
              )}
            </div>
          );
          return (
            <div key={i} data-card className="group snap-start shrink-0 w-[70vw] sm:w-[42vw] md:w-[30vw] lg:w-[23vw] xl:w-[19.2vw] max-w-[380px]">
              {c.link ? <Link href={c.link} className="block">{inner}</Link> : inner}
            </div>
          );
        })}
      </div>

      {cards.length > 1 && (
        <>
          <button type="button" aria-label="Sebelumnya" onClick={() => step(-1)}
            className="hidden md:flex absolute left-8 top-1/2 -translate-y-1/2 mt-2 w-10 h-10 items-center justify-center rounded-full bg-white/80 hover:bg-white text-[#131317] shadow-md backdrop-blur">
            <ChevronLeft size={20} />
          </button>
          <button type="button" aria-label="Berikutnya" onClick={() => step(1)}
            className="hidden md:flex absolute right-8 top-1/2 -translate-y-1/2 mt-2 w-10 h-10 items-center justify-center rounded-full bg-white/80 hover:bg-white text-[#131317] shadow-md backdrop-blur">
            <ChevronRight size={20} />
          </button>
        </>
      )}
    </section>
  );
}
