import Link from 'next/link';

// Baris tab "Our Story" (pola 새소식 / 소개 / 역사 / BOSE ESG di bose.co.kr).
const TABS = [
  { label: 'Berita', href: '/news' },
  { label: 'Tentang PAI', href: '/about' },
  { label: 'Toko Kami', href: '/stores' },
];

export default function OurStoryTabs({ active }: { active: string }) {
  return (
    <ul className="kr-ui flex w-full border border-[#181818] overflow-x-auto hide-scrollbar">
      {TABS.map((t, i) => (
        <li key={t.href} className={`flex-1 min-w-[96px] ${i > 0 ? 'border-l border-[#181818]' : ''}`}>
          <Link href={t.href}
            className={`block h-[42px] md:h-[50px] leading-[42px] md:leading-[50px] text-center text-[13px] md:text-[15px] whitespace-nowrap px-[8px] ${active === t.href ? 'bg-[#181818] text-white' : 'bg-white text-[#181818] hover:bg-[#f4f4f4]'}`}>
            {t.label}
          </Link>
        </li>
      ))}
    </ul>
  );
}
