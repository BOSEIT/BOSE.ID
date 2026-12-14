import Link from '@/components/AppLink';

export type NewsItem = { src: string; title: string; link?: string };

/** Section "NEWS" bose.co.kr: judul Poppins 30px, 3 kartu 393×245 border #e4e4e4 jarak 60px, judul 18px. HP: 2 kartu 173px berdampingan, jarak 15px, judul 15px. */
export default function NewsSection({ title, items }: { title: string; items: NewsItem[] }) {
  if (!items.length) return null;
  return (
    <section aria-label={title} className="kr-ui bg-white pt-[50px] md:pt-[66px] pb-[50px] md:pb-[80px]">
      <div className="max-w-[1340px] mx-auto md:px-[20px]">
        <h2 className="font-poppins text-[24px] leading-[28.8px] md:text-[30px] md:leading-[36px] font-bold text-[#181818] text-center md:text-left mb-[24px] md:mb-[14px] uppercase">{title}</h2>
        <div className="flex md:grid md:grid-cols-3 gap-[15px] md:gap-[60px] overflow-x-auto md:overflow-visible snap-x snap-mandatory scroll-px-[15px] px-[15px] md:px-0 hide-scrollbar">
          {items.slice(0, 6).map((n, i) => {
            const body = (
              <>
                <div className="relative w-full aspect-[393/245] border border-[#e4e4e4] overflow-hidden bg-[#f4f4f4]">
                  <img src={n.src} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
                </div>
                <p className="text-[15px] md:text-[18px] leading-[19.5px] md:leading-[23.4px] text-[#181818] mt-[12px] md:mt-[20px] line-clamp-3 md:line-clamp-2">{n.title}</p>
              </>
            );
            return (
              <div key={i} className="group snap-start shrink-0 w-[calc((100vw-45px)/2)] md:w-auto">
                {n.link ? <Link href={n.link} className="block">{body}</Link> : body}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
