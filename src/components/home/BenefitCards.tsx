import Link from '@/components/AppLink';
import type { ReactNode } from 'react';

export type Benefit = { title: string; linkText?: string; link?: string; iconSrc?: string; iconNode?: ReactNode };

/**
 * Kartu keunggulan — ukuran bose.co.kr:
 * Desktop: 3 kartu 413×188px, jarak 30px, radius 16px, latar #f1f1f1.
 * HP: kartu 360×216px radius 20px yang bisa digeser (satu per layar).
 */
export default function BenefitCards({ items }: { items: Benefit[] }) {
  if (!items.length) return null;
  return (
    <section aria-label="Keunggulan belanja" className="kr-ui bg-white pt-[18px] md:pt-[30px]">
      <div className="max-w-[1340px] mx-auto md:px-[20px]">
        <div className="flex md:grid md:grid-cols-3 gap-[15px] md:gap-[30px] overflow-x-auto md:overflow-visible snap-x snap-mandatory scroll-px-[15px] px-[15px] md:px-0 hide-scrollbar">
          {items.map((b, i) => {
            const body = (
              <div className="h-[216px] md:h-[188px] flex items-center justify-between bg-[#f1f1f1] rounded-[20px] md:rounded-[16px] pl-[40px] pr-[30px] md:pl-[52px] md:pr-[44px] transition-colors hover:bg-[#ebebeb]">
                <div className="min-w-0">
                  <p className="text-[18px] leading-[27px] md:text-[20px] md:leading-[30px] font-bold text-[#222] whitespace-pre-line">{b.title}</p>
                  {b.linkText && <p className="text-[14px] leading-[22px] text-[#333] mt-[18px]">{b.linkText}</p>}
                </div>
                <div className="shrink-0 w-[96px] h-[96px] md:w-[100px] md:h-[100px] flex items-center justify-center">
                  {b.iconSrc ? <img src={b.iconSrc} alt="" loading="lazy" className="max-w-full max-h-full object-contain" /> : b.iconNode}
                </div>
              </div>
            );
            return (
              <div key={i} className="snap-start shrink-0 w-[calc(100vw-30px)] max-w-[360px] md:max-w-none md:w-auto">
                {b.link ? <Link href={b.link} className="block">{body}</Link> : body}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
