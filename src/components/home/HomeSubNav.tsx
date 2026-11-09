import Link from 'next/link';

export type SubNavItem = { label: string; href: string };

/** Pita hitam berisi pil kategori di bawah header (pola Bose Korea). */
export default function HomeSubNav({ items }: { items: SubNavItem[] }) {
  return (
    <nav aria-label="Kategori" className="bg-[#131317]">
      <ul className="max-w-[1440px] mx-auto flex items-center gap-1 md:gap-2 md:justify-center overflow-x-auto hide-scrollbar px-4 py-2.5">
        <li className="shrink-0">
          <Link href="/" aria-current="page" className="block bg-white text-[#131317] text-[12px] font-bold uppercase tracking-wide px-4 py-1.5 rounded-full">
            Home
          </Link>
        </li>
        {items.map((it) => (
          <li key={it.href + it.label} className="shrink-0">
            <Link href={it.href} className="block text-white/80 hover:text-white text-[12px] font-medium px-3 md:px-4 py-1.5 rounded-full hover:bg-white/10 transition-colors whitespace-nowrap">
              {it.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
