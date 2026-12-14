import Link from '@/components/AppLink';

export type WideBannerData = {
  src: string; mobileSrc?: string; eyebrow?: string; title?: string; linkText?: string; link?: string;
  textColor?: 'dark' | 'light'; bgColor?: string;
};

/**
 * Banner lebar — ukuran bose.co.kr:
 * Desktop: tinggi 257–263px; "inset" = selebar 1410px dengan margin 15px, selain itu penuh.
 *   Teks di kiri (mulai ±300px): baris 1 22px, baris 2 22px tebal, link 16px "… >>".
 * HP: tinggi 244px penuh, teks di kiri bawah.
 * Tinggi mengikuti rasio (1440:263 / 390:244) — di layar lebih lebar banner ikut membesar seperti bose.co.kr.
 */
export default function WideBanner({ data, inset = false }: { data: WideBannerData | null; inset?: boolean }) {
  if (!data?.src) return null;
  const light = data.textColor === 'light';
  const body = (
    <div className="relative aspect-[390/244] md:aspect-[1440/263] overflow-hidden" style={{ backgroundColor: data.bgColor || '#f3f3f3' }}>
      <picture>
        {data.mobileSrc && <source media="(max-width: 767px)" srcSet={data.mobileSrc} />}
        <img src={data.src} alt={data.title || ''} loading="lazy" className="absolute inset-0 w-full h-full object-cover object-[75%_50%] md:object-center" />
      </picture>
      <div className={`relative h-full flex flex-col justify-end md:justify-center pb-[30px] md:pb-0 pl-[24px] md:pl-[20.8%] pr-[24px] max-w-[58%] md:max-w-none ${light ? 'text-white' : 'text-[#181818]'}`}>
        {data.eyebrow && <p className={`text-[15px] leading-[1.45] md:text-[22px] ${light ? 'text-white/90' : 'text-[#555]'}`}>{data.eyebrow}</p>}
        {data.title && <p className="text-[15px] leading-[1.45] md:text-[22px] font-bold mt-[2px] md:mt-[4px]">{data.title}</p>}
        <p className={`text-[13px] md:text-[16px] mt-[14px] md:mt-[22px] ${light ? 'text-white/90' : 'text-[#555]'}`}>{data.linkText || 'Lihat produk'} &gt;&gt;</p>
      </div>
    </div>
  );
  return (
    <section aria-label={data.title || 'Banner'} className={`kr-ui bg-white ${inset ? 'pt-[30px] md:pt-[72px] md:px-[15px]' : 'pt-[40px] md:pt-[72px]'}`}>
      {data.link ? <Link href={data.link} className="block">{body}</Link> : body}
    </section>
  );
}
