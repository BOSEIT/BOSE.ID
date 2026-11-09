import Link from 'next/link';

export type LifestyleData = { src: string; mobileSrc?: string; eyebrow?: string; title?: string; buttonText?: string; link?: string; bgColor?: string };

/** Banner lebar: teks kiri, foto kanan (pola Bose Korea). */
export default function LifestyleBanner({ data }: { data: LifestyleData | null }) {
  if (!data?.src) return null;
  const bg = data.bgColor && /^#[0-9a-f]{3,8}$/i.test(data.bgColor) ? data.bgColor : '#f3ece6';
  const body = (
    <div className="relative overflow-hidden h-[200px] md:h-[240px]" style={{ backgroundColor: bg }}>
      <picture>
        {data.mobileSrc && <source media="(max-width: 767px)" srcSet={data.mobileSrc} />}
        <img src={data.src} alt={data.title || ''} loading="lazy" className="absolute inset-y-0 right-0 h-full w-full md:w-[70%] object-cover object-center transition-transform duration-700 group-hover:scale-[1.02]" />
      </picture>
      <div className="absolute inset-0 md:w-[60%]" style={{ background: `linear-gradient(90deg, ${bg} 0%, ${bg} 45%, transparent 100%)` }} />
      <div className="relative h-full flex flex-col justify-center px-6 md:px-16 max-w-[70%] md:max-w-[50%]">
        {data.eyebrow && <p className="text-[12px] md:text-[16px] text-gray-500">{data.eyebrow}</p>}
        {data.title && <p className="text-[16px] md:text-[20px] font-bold text-[#131317] mt-1 leading-snug">{data.title}</p>}
        <p className="text-[11px] md:text-[13px] text-gray-500 mt-3 md:mt-5 group-hover:text-[#131317] transition-colors">{data.buttonText || 'Lihat Produk'} &gt;&gt;</p>
      </div>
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
