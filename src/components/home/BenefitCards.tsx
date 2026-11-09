import Link from 'next/link';
import type { ReactNode } from 'react';

export type Benefit = { title: string; linkText?: string; link?: string; iconSrc?: string; iconNode?: ReactNode };

/** Tiga kotak abu-abu keunggulan (pola Bose Korea). */
export default function BenefitCards({ items }: { items: Benefit[] }) {
  if (!items.length) return null;
  return (
    <section aria-label="Keunggulan belanja" className="bg-white pt-8 md:pt-10">
      <div className="max-w-[1200px] mx-auto px-4 md:px-6 grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-5">
        {items.map((b, i) => {
          const body = (
            <div className="h-full flex items-center justify-between gap-4 bg-[#f3f3f3] rounded-md px-5 py-3.5 md:px-7 md:py-6 transition-colors hover:bg-[#ececec]">
              <div className="min-w-0">
                <p className="text-[14px] md:text-[15px] font-bold text-[#131317] leading-snug whitespace-pre-line">{b.title}</p>
                {b.linkText && <p className="text-[11px] md:text-[12px] text-gray-500 mt-1 md:mt-2">{b.linkText}</p>}
              </div>
              <div className="shrink-0 w-11 h-11 md:w-16 md:h-16 flex items-center justify-center">
                {b.iconSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={b.iconSrc} alt="" loading="lazy" className="max-w-full max-h-full object-contain" />
                ) : b.iconNode}
              </div>
            </div>
          );
          return b.link ? <Link key={i} href={b.link} className="block">{body}</Link> : <div key={i}>{body}</div>;
        })}
      </div>
    </section>
  );
}
