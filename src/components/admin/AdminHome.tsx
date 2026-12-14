"use client";

import { useState } from 'react';
import Link from '@/components/AppLink';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowUpRight, Minus, Package, Plus, Search, Settings, ShoppingBag, Wrench, type LucideIcon } from 'lucide-react';
import { groupBadge, type NavGroup, type NavLink } from '@/lib/adminNav';
import { useAdminNav } from './AdminNavContext';
import { Count } from './AdminNav';

const GROUP_ICON: Record<string, LucideIcon> = { sales: ShoppingBag, service: Wrench, gudang: Package, it: Settings };
const nomor = (i: number) => String(i + 1).padStart(2, '0');

/** Satu baris menu: nama, fungsinya, dan panah. */
function Row({ item }: { item: NavLink }) {
  return (
    <Link href={item.href} className="group flex items-center gap-3 min-h-[56px] md:min-h-[60px] py-2 border-t border-black/10 hover:border-black transition-colors">
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2.5 text-[15.5px] md:text-[19px] font-semibold tracking-[-0.01em]">
          {item.label} <Count n={item.badge ?? 0} />
        </span>
        <span className="block mt-0.5 text-[12px] md:text-[13px] leading-snug text-neutral-500">{item.desc}</span>
      </span>
      <ArrowUpRight size={19} className="shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
    </Link>
  );
}

// Di layar lebar bagian-bagian mengalir dua kolom supaya muat satu layar tanpa ruang kosong.
const Sections = ({ group }: { group: NavGroup }) => (
  <div className="xl:columns-2 xl:gap-x-11">
    {group.sections.map((sec) => (
      <section key={sec.title} className="break-inside-avoid pb-6">
        <h3 className="pb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-neutral-400">{sec.title}</h3>
        {sec.items.map((i) => <Row key={i.id} item={i} />)}
      </section>
    ))}
  </div>
);

export default function AdminHome() {
  const { groups, userName, subtitle } = useAdminNav();
  const router = useRouter();
  const param = useSearchParams().get('g');
  const [q, setQ] = useState('');
  const [closedOnPhone, setClosedOnPhone] = useState(false);
  // Kolom yang terbuka: pilihan di URL, kalau tidak ada = fungsi utama si pemakai (urutan pertama).
  const activeId = groups.some((g) => g.id === param) ? param : groups[0]?.id;
  const term = q.trim().toLowerCase();
  const results = term
    ? groups.flatMap((g) => g.items.filter((i) => `${g.label} ${i.label} ${i.desc}`.toLowerCase().includes(term)))
    : null;

  const select = (id: string) => {
    setClosedOnPhone(false);
    router.replace(`/admin9726?g=${id}`, { scroll: false });
  };

  const search = (
    <label className="flex items-center gap-2 h-11 border-b border-black/20 focus-within:border-black">
      <Search size={16} className="shrink-0 text-neutral-400" />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari menu" aria-label="Cari menu"
        className="w-full bg-transparent border-0 outline-none text-[16px] md:text-[14px] font-medium" />
    </label>
  );
  const searchResults = results && (
    results.length
      ? <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-11">{results.map((i) => <Row key={i.id} item={i} />)}</div>
      : <p className="py-6 text-[14px] text-neutral-500">Menu tidak ketemu.</p>
  );

  return (
    <>
      {/* DESKTOP — kolom per fungsi, yang dipilih melebar */}
      <div className="hidden md:flex h-[calc(100dvh-56px)] min-h-[520px] bg-white">
        {groups.map((g, i) => {
          const Icon = GROUP_ICON[g.id] ?? Package;
          if (g.id !== activeId) {
            return (
              <button key={g.id} type="button" onClick={() => { setQ(''); select(g.id); }} aria-expanded={false}
                aria-label={`Buka ${g.label}${groupBadge(g) ? `, ${groupBadge(g)} perlu dicek` : ''}`}
                className="group w-[84px] lg:w-[140px] shrink-0 flex flex-col justify-between items-start px-5 lg:px-6 py-7 border-r last:border-r-0 border-black/10 bg-white hover:bg-black hover:text-white transition-colors cursor-pointer">
                <span className="text-[12px] text-neutral-400">{nomor(i)}</span>
                <span className="[writing-mode:vertical-rl] rotate-180 whitespace-nowrap text-[24px] lg:text-[32px] font-bold tracking-[-0.02em]">{g.label}</span>
                <span className="flex flex-col lg:flex-row items-center gap-2.5">
                  <Icon size={22} strokeWidth={1.7} />
                  {groupBadge(g) > 0 && <span className="group-hover:invert"><Count n={groupBadge(g)} /></span>}
                </span>
              </button>
            );
          }
          return (
            <section key={g.id} aria-label={g.label}
              className="flex-1 min-w-0 overflow-y-auto border-r last:border-r-0 border-black/10 bg-[radial-gradient(ellipse_at_85%_0%,#ECECEF,#FFFFFF_62%)] animate-in fade-in duration-300">
              <div className="max-w-[1040px] px-8 lg:px-14 py-7">
                <div className="flex items-start justify-between gap-6">
                  <span className="text-[12px] text-neutral-400">{nomor(i)}</span>
                  <div className="w-[240px]">{search}</div>
                </div>
                <h1 className="mt-1 text-[44px] lg:text-[60px] leading-[1.02] font-bold tracking-[-0.045em] break-words">
                  {results ? 'Cari menu' : g.label}
                </h1>
                <p className="mt-2 mb-6 text-[15px] text-neutral-500">
                  {results ? `${results.length} menu cocok` : g.desc}
                  <span className="text-neutral-400"> · {userName || 'Admin'}, {subtitle}</span>
                </p>
                {searchResults ?? <Sections group={g} />}
              </div>
            </section>
          );
        })}
      </div>

      {/* HP — daftar buka-tutup */}
      <div className="md:hidden px-5 pt-4 pb-6">
        <p className="text-[13px] font-semibold text-neutral-500">{userName || 'Admin'} · {subtitle}</p>
        <div className="mt-1 mb-4">{search}</div>
        {searchResults ?? groups.map((g) => {
          const open = g.id === activeId && !closedOnPhone;
          return (
            <section key={g.id} className="border-t border-black/15 last:border-b">
              <button type="button" aria-expanded={open} onClick={() => (open ? setClosedOnPhone(true) : select(g.id))}
                className="w-full min-h-[70px] flex items-center justify-between gap-3 text-left cursor-pointer">
                <span className="text-[25px] leading-tight font-bold tracking-[-0.025em]">{g.label}</span>
                <span className="shrink-0 flex items-center gap-3">
                  {!open && <Count n={groupBadge(g)} />}
                  {open ? <Minus size={22} /> : <Plus size={22} />}
                </span>
              </button>
              {open && <div className="animate-in fade-in duration-200"><Sections group={g} /></div>}
            </section>
          );
        })}
      </div>
    </>
  );
}
