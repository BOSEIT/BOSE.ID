"use client";

import { Children, useRef, useState, type ReactNode } from 'react';

/**
 * Section produk pola bose.co.kr:
 * - Desktop: judul Poppins 30px bold rata kiri, grid 4 kolom (kartu 303px, jarak 30px), konten 1300px.
 * - HP: judul Poppins 24px rata tengah, slider 2 kartu per layar (jarak 15px) + titik.
 * Satu set kartu saja (tata letak berganti via CSS) supaya kartu tidak dirender dua kali.
 */
export default function KrRail({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  const items = Children.toArray(children);
  const trackRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const pages = Math.ceil(items.length / 2);

  if (!items.length) return null;

  const pageWidth = (el: HTMLDivElement) => el.clientWidth - 15; // 2 kartu + 2 jarak
  const onScroll = () => {
    const el = trackRef.current;
    if (el) setPage(Math.min(pages - 1, Math.round(el.scrollLeft / pageWidth(el))));
  };
  const goTo = (i: number) => {
    const el = trackRef.current;
    if (el) el.scrollTo({ left: i * pageWidth(el), behavior: 'smooth' });
  };

  return (
    <section id={id} aria-label={title} className="kr-ui bg-white pt-[32px] md:pt-[57px]">
      <div className="max-w-[1340px] mx-auto md:px-[20px]">
        <h2 className="font-poppins text-[24px] leading-[28.8px] md:text-[30px] md:leading-[36px] font-bold text-[#181818] text-center md:text-left mb-[29px] md:mb-[20px] uppercase">
          {title}
        </h2>

        <div
          ref={trackRef}
          onScroll={onScroll}
          className="flex md:grid md:grid-cols-4 gap-[15px] md:gap-x-[30px] md:gap-y-[48px] overflow-x-auto md:overflow-visible snap-x snap-mandatory md:snap-none scroll-px-[15px] px-[15px] md:px-0 hide-scrollbar"
        >
          {items.map((child, i) => (
            <div key={i} className={`shrink-0 w-[calc((100vw-45px)/2)] md:w-auto ${i % 2 === 0 ? 'snap-start' : ''}`}>
              {child}
            </div>
          ))}
        </div>

        {pages > 1 && (
          <div className="md:hidden flex justify-center gap-[8px] mt-[24px]">
            {Array.from({ length: pages }).map((_, i) => (
              <button key={i} type="button" aria-label={`Halaman ${i + 1}`} onClick={() => goTo(i)}
                className={`w-[8px] h-[8px] rounded-full transition-colors ${i === page ? 'bg-[#181818]' : 'bg-[#bbb]'}`} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
