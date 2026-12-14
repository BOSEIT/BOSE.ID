import Link from '@/components/AppLink';

export type FaqBannerData = { title: string; linkText?: string; link?: string; imageSrc?: string; bgColor?: string };

/** Banner bantuan bose.co.kr: selebar layar 387px, latar abu-abu, judul 36px tebal, tombol bulat panah + teks 20px. */
export default function FaqBanner({ data }: { data: FaqBannerData | null }) {
  if (!data?.title) return null;
  const bg = data.bgColor && /^#[0-9a-f]{3,8}$/i.test(data.bgColor) ? data.bgColor : '#dadada';
  return (
    <section aria-label="Bantuan" className="kr-ui">
      <Link href={data.link || '/contact-us'} className="group block relative aspect-[390/235] md:aspect-[1440/386] overflow-hidden" style={{ backgroundColor: bg }}>
        {data.imageSrc && (
          <img src={data.imageSrc} alt="" loading="lazy"
            className="absolute right-[-12%] md:right-[9%] bottom-[-8%] h-[72%] md:h-[112%] w-auto aspect-square object-contain transition-transform duration-500 group-hover:scale-[1.03]" />
        )}
        <div className="relative h-full flex flex-col justify-center pl-[24px] md:pl-[142px] pr-[24px] max-w-[72%] md:max-w-[820px]">
          <p className="text-[16px] leading-[24px] font-medium md:text-[36px] md:leading-[46px] md:font-bold text-[#181818] whitespace-pre-line">{data.title}</p>
          <span className="mt-[14px] md:mt-[36px] flex items-center gap-[10px] md:gap-[16px] text-[14px] md:text-[20px] font-semibold md:font-medium text-[#181818]">
            <span className="w-[28px] h-[28px] md:w-[52px] md:h-[52px] rounded-full bg-white flex items-center justify-center shadow-sm transition-transform group-hover:translate-x-1">
              <svg className="w-[14px] h-[14px] md:w-[20px] md:h-[20px]" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" /></svg>
            </span>
            {data.linkText || 'Lihat bantuan'}
          </span>
        </div>
      </Link>
    </section>
  );
}
