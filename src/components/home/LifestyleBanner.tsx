import Link from 'next/link';

export type LifestyleData = { src: string; mobileSrc?: string; eyebrow?: string; title?: string; buttonText?: string; link?: string; bgColor?: string };

/** Banner lebar: teks kiri, foto kanan (pola Bose Korea). */
export default function LifestyleBanner({ data }: { data: LifestyleData | null }) {
  if (!data?.src) return null;
  const bg = data.bgColor && /^#[0-9a-f]{3,8}$/i.test(data.bgColor) ? data.bgColor : '#f3ece6';
  const body = (
    <div className="relative overflow-hidden md:h-[240px]" style={{ backgroundColor: bg }}>
      {/* HP: teks di atas, foto di bawah. Desktop: foto penuh, teks di kiri di atas gradien. */}
      <div className="relative z-10 flex flex-col justify-center px-6 pt-7 md:pt-0 md:px-16 md:h-full md:max-w-[50%]">
        {data.eyebrow && <p className="text-[12px] md:text-[16px] text-gray-500">{data.eyebrow}</p>}
        {data.title && <p className="text-[17px] md:text-[20px] font-bold text-[#131317] mt-1 leading-snug">{data.title}</p>}
        <p className="text-[11px] md:text-[13px] text-gray-500 mt-3 md:mt-5 group-hover:text-[#131317] transition-colors">{data.buttonText || 'Lihat Produk'} &gt;&gt;</p>
      </div>
      <div className="relative h-[170px] md:absolute md:inset-0 md:h-auto">
        <picture>
          {data.mobileSrc && <source media="(max-width: 767px)" srcSet={data.mobileSrc} />}
          <img src={data.src} alt={data.title || ''} loading="lazy" className="absolute inset-0 h-full w-full object-cover object-[78%_50%] md:object-right transition-transform duration-700 group-hover:scale-[1.02]" />
        </picture>
      </div>
      <div className="hidden md:block absolute inset-y-0 left-0 w-[60%]" style={{ background: `linear-gradient(90deg, ${bg} 0%, ${bg} 45%, transparent 100%)` }} />
    </div>
  );
  return (
    <section aria-label={data.title || 'Banner'} className="bg-white pt-8 md:pt-12">
      <div className="max-w-[1290px] mx-auto md:px-6">
        {data.link ? <Link href={data.link} className="group block">{body}</Link> : <div className="group">{body}</div>}
      </div>
    </section>
  );
}
