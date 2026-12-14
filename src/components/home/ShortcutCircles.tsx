import Link from '@/components/AppLink';

export type Shortcut = { src?: string; eyebrow?: string; label: string; link: string; fallbackText?: string };

/**
 * Pintasan bulat — ukuran bose.co.kr:
 * Desktop: item 190px (padding 15), lingkaran 160px #f7f7f7, eyebrow 12px #999, label 15px.
 * HP: grid 3 kolom, item 123px, lingkaran 115px, hanya label 12px #999.
 */
export default function ShortcutCircles({ items }: { items: Shortcut[] }) {
  if (!items.length) return null;
  return (
    <section aria-label="Pintasan" className="kr-ui bg-white pt-[26px] md:pt-[30px]">
      <ul className="mx-auto grid grid-cols-3 w-[369px] max-w-full md:w-auto md:flex md:flex-wrap md:justify-center">
        {items.map((it, i) => (
          // HP: grid 3 kolom — sisa item yang membuat baris tidak penuh disembunyikan
          <li key={it.label} className={`md:w-[190px] ${i >= items.length - (items.length % 3) && items.length > 3 ? 'hidden md:block' : ''}`}>
            <Link href={it.link} className="group block p-[3.75px] md:p-[15px] rounded-[10px] md:rounded-[20px]">
              <span className="relative mx-auto block w-[115px] h-[115px] md:w-[160px] md:h-[160px] rounded-full bg-[#f7f7f7] overflow-hidden">
                {it.src ? (
                  <img src={it.src} alt="" loading="lazy"
                    className="absolute inset-0 m-auto w-[86%] h-[86%] object-contain mix-blend-multiply transition-transform duration-300 group-hover:scale-[1.06]" />
                ) : (
                  <span className="absolute inset-[14%] rounded-full bg-[#181818] text-white flex items-center justify-center font-poppins text-[15px] md:text-[20px] font-bold leading-none text-center uppercase">
                    {it.fallbackText || it.label}
                  </span>
                )}
              </span>
              {it.eyebrow && (
                <span className="hidden md:block mt-[10px] text-[12px] leading-[20.4px] text-[#999] text-center uppercase">{it.eyebrow}</span>
              )}
              <span className={`block text-center text-[12px] leading-[20.4px] text-[#999] md:text-[15px] md:leading-[25.5px] md:text-[#181818] ${it.eyebrow ? 'mt-[10px] md:mt-0' : 'mt-[10px]'}`}>
                {it.label}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
