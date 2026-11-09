import Link from 'next/link';

export type Shortcut = { src?: string; eyebrow?: string; label: string; link: string; fallbackText?: string };

/** Ikon bulat pintasan kategori/promo (pola Bose Korea). */
export default function ShortcutCircles({ items }: { items: Shortcut[] }) {
  if (!items.length) return null;
  return (
    <section aria-label="Pintasan" className="bg-white pt-8 md:pt-10">
      <ul className="max-w-[1200px] mx-auto flex md:flex-wrap md:justify-center gap-4 md:gap-7 overflow-x-auto hide-scrollbar px-4 md:px-6">
        {items.map((it) => (
          <li key={it.label} className="shrink-0">
            <Link href={it.link} className="group flex flex-col items-center w-[68px] md:w-[104px]">
              <span className="relative w-[64px] h-[64px] md:w-[100px] md:h-[100px] rounded-full bg-[#f2f2f2] overflow-hidden flex items-center justify-center ring-1 ring-black/5 transition-transform duration-300 group-hover:-translate-y-1">
                {it.src ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={it.src} alt="" loading="lazy" className="w-[78%] h-[78%] object-contain mix-blend-multiply" />
                ) : (
                  <span className="w-[74%] h-[74%] rounded-full bg-[#131317] text-white flex items-center justify-center text-[11px] md:text-[15px] font-black leading-none text-center uppercase">
                    {it.fallbackText || it.label}
                  </span>
                )}
              </span>
              {it.eyebrow && <span className="mt-2 text-[8px] md:text-[9px] text-gray-400 uppercase tracking-wider">{it.eyebrow}</span>}
              <span className={`${it.eyebrow ? 'mt-0.5' : 'mt-2'} text-[11px] md:text-[13px] text-[#131317] font-medium text-center leading-tight`}>{it.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
