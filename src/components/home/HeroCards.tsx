"use client";

import Link from '@/components/AppLink';
import { useCallback, useEffect, useRef, useState } from 'react';

export type HeroCard = { src: string; mobileSrc?: string; title?: string; subtitle?: string; badge?: string; link?: string };

/**
 * Slider kartu hero — ukuran diambil dari bose.co.kr:
 * Desktop: kartu 400×536px, radius 12px, jarak 20px, kartu pertama di x=100px,
 *   berputar tanpa ujung; judul 25px/600, subjudul 16px/500, rata tengah, padding 32px;
 *   tombol panah 48px putih (border 1px rgba(0,0,0,.1)) di 40px dari tepi.
 * HP: satu slide penuh 390×600 (rasio 0.65) dengan titik indikator.
 */
const GAP = 20;
const DESKTOP_OFFSET = 100;

export default function HeroCards({ cards }: { cards: HeroCard[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const settleTimer = useRef<number | undefined>(undefined);
  const [paused, setPaused] = useState(false);
  const [active, setActive] = useState(0);
  const n = cards.length;
  const loop = n > 1;
  const rendered = loop ? [...cards, ...cards, ...cards] : cards;

  const metrics = useCallback(() => {
    const el = trackRef.current;
    const card = el?.querySelector<HTMLElement>('[data-card]');
    if (!el || !card) return null;
    const desktop = window.matchMedia('(min-width: 768px)').matches;
    return { el, step: card.offsetWidth + (desktop ? GAP : 0), offset: desktop ? DESKTOP_OFFSET : 0 };
  }, []);

  // Posisi awal: salinan tengah, kartu pertama di x=100 (desktop) / 0 (HP)
  useEffect(() => {
    if (!loop) return;
    const set = () => {
      const m = metrics();
      if (m) m.el.scrollLeft = n * m.step - m.offset;
    };
    set();
    window.addEventListener('resize', set);
    return () => window.removeEventListener('resize', set);
  }, [loop, n, metrics]);

  // Lompat diam-diam kembali ke salinan tengah agar terasa tanpa ujung
  const onScroll = () => {
    const m = metrics();
    if (!m) return;
    const idx = Math.round((m.el.scrollLeft + m.offset) / m.step);
    setActive(((idx % n) + n) % n);
    if (!loop) return;
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      const i = Math.round((m.el.scrollLeft + m.offset) / m.step);
      if (i < n || i >= 2 * n) {
        const target = (((i % n) + n) % n) + n;
        m.el.style.scrollBehavior = 'auto';
        m.el.scrollLeft = target * m.step - m.offset;
        m.el.style.scrollBehavior = '';
      }
    }, 140);
  };

  const step = (dir: 1 | -1) => {
    const m = metrics();
    if (m) m.el.scrollBy({ left: dir * m.step, behavior: 'smooth' });
  };

  const goTo = (i: number) => {
    const m = metrics();
    if (m) m.el.scrollTo({ left: (n + i) * m.step - m.offset, behavior: 'smooth' });
  };

  useEffect(() => {
    if (paused || !loop) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = setInterval(() => step(1), 4500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, loop]);

  if (!n) return null;

  return (
    <section
      aria-label="Promo utama"
      aria-roledescription="carousel"
      className="kr-ui relative bg-white md:pt-[35px]"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
    >
      <div
        ref={trackRef}
        onScroll={onScroll}
        className="flex md:gap-[20px] overflow-x-auto hide-scrollbar snap-x snap-mandatory md:scroll-pl-[100px]"
      >
        {rendered.map((c, i) => {
          const hasText = Boolean(c.title || c.subtitle);
          const inner = (
            <article className="relative w-full h-full overflow-hidden md:rounded-[12px] bg-[#ddd]">
              <picture>
                {c.mobileSrc && <source media="(max-width: 767px)" srcSet={c.mobileSrc} />}
                <img src={c.src} alt={c.title || 'Promo Bose'} loading={i >= n && i < n + 4 ? 'eager' : 'lazy'}
                  className="absolute inset-0 w-full h-full object-cover" />
              </picture>
              {hasText && (
                <>
                  <div className="absolute inset-0 pointer-events-none" style={{ background: 'linear-gradient(to top, rgba(0,0,0,0.7) 0%, rgba(0,0,0,0) 60%)' }} />
                  <div className="absolute inset-x-0 bottom-0 px-[24px] pb-[48px] md:px-[32px] md:pb-[34px] text-center text-white">
                    {c.title && <p className="text-[22px] leading-[1.45] md:text-[25px] md:leading-[36.25px] font-semibold">{c.title}</p>}
                    {c.subtitle && <p className="text-[14px] leading-[1.6] md:text-[16px] md:leading-[25.6px] font-medium mt-[8px] md:mt-[12px]">{c.subtitle}</p>}
                  </div>
                </>
              )}
              {c.badge && (
                <span className="absolute top-[16px] left-[16px] bg-white text-[#181818] text-[11px] font-bold px-[8px] py-[3px] rounded-[3px]">{c.badge}</span>
              )}
            </article>
          );
          return (
            <div key={i} data-card aria-hidden={loop && (i < n || i >= 2 * n) ? true : undefined}
              className="snap-start shrink-0 w-screen h-[calc(100vw/0.65)] md:w-[400px] md:h-[536px]">
              {c.link ? <Link href={c.link} className="block h-full" tabIndex={loop && (i < n || i >= 2 * n) ? -1 : undefined}>{inner}</Link> : inner}
            </div>
          );
        })}
      </div>

      {loop && (
        <>
          <button type="button" aria-label="Sebelumnya" onClick={() => step(-1)}
            className="hidden md:flex absolute left-[40px] top-[calc(35px+268px)] -translate-y-1/2 w-[48px] h-[48px] items-center justify-center rounded-full bg-white border border-[rgba(0,0,0,0.1)] text-[#181818] hover:bg-[#f5f5f5]">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="1.8" /></svg>
          </button>
          <button type="button" aria-label="Berikutnya" onClick={() => step(1)}
            className="hidden md:flex absolute right-[40px] top-[calc(35px+268px)] -translate-y-1/2 w-[48px] h-[48px] items-center justify-center rounded-full bg-white border border-[rgba(0,0,0,0.1)] text-[#181818] hover:bg-[#f5f5f5]">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="1.8" /></svg>
          </button>
          {/* Titik indikator (HP) */}
          <div className="md:hidden absolute inset-x-0 bottom-[18px] flex justify-center gap-[8px]">
            {cards.map((_, i) => (
              <button key={i} type="button" aria-label={`Slide ${i + 1}`} onClick={() => goTo(i)}
                className={`w-[8px] h-[8px] rounded-full ${i === active ? 'bg-white' : 'bg-white/45'}`} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
