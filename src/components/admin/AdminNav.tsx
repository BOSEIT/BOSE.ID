"use client";

import { useEffect } from 'react';
import Link from '@/components/AppLink';
import { ArrowRight, Bell, ChevronLeft, Home, LogOut, Menu, Package, Settings, ShoppingBag, Wrench, X } from 'lucide-react';
import { groupBadge, type NavGroup } from '@/lib/adminNav';

export const Count = ({ n }: { n: number }) =>
  n > 0 ? (
    <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-black text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums">
      {n > 99 ? '99+' : n}
    </span>
  ) : null;

/** Navbar atas semua halaman admin. */
export function AdminTopBar({ atHome, userName, notifCount, onMenu, onNotif }: {
  atHome: boolean; userName: string; notifCount: number; onMenu: () => void; onNotif: () => void;
}) {
  return (
    <header className="print:hidden sticky top-0 z-40 h-14 shrink-0 bg-white/90 backdrop-blur-xl border-b border-black/10">
      <div className="h-full px-4 md:px-6 flex items-center gap-3 md:gap-5">
        <Link href="/admin9726" aria-label="Beranda admin" className="shrink-0">
          <img src="/bose-logo.png" alt="BOSE" className="h-[14px] w-auto brightness-0" />
        </Link>
        {!atHome && (
          <Link href="/admin9726" aria-label="Kembali ke Beranda" className="inline-flex items-center gap-1 text-[13px] font-bold text-black min-h-[40px] min-w-[32px]">
            <ChevronLeft size={15} /> <span className="hidden sm:inline">Beranda</span>
          </Link>
        )}
        <div className="ml-auto flex items-center gap-1 md:gap-2">
          <button type="button" data-notif-bell onClick={onNotif} aria-label={`Kotak masuk${notifCount ? `, ${notifCount} baru` : ''}`}
            className="h-10 px-2.5 inline-flex items-center gap-2 rounded-full text-[13px] font-bold hover:bg-black/5 cursor-pointer">
            <Bell size={16} /> <span className="hidden sm:inline">Kotak Masuk</span> <Count n={notifCount} />
          </button>
          <button type="button" onClick={onMenu} aria-label="Buka menu admin"
            className="h-10 px-3.5 sm:px-4 shrink-0 inline-flex items-center gap-2 rounded-full bg-black text-white text-[13px] font-bold hover:bg-neutral-800 cursor-pointer">
            <Menu size={15} /> Menu
          </button>
          <span className="hidden lg:inline pl-2 text-[13px] font-semibold text-neutral-500 max-w-[160px] truncate">{userName}</span>
        </div>
      </div>
    </header>
  );
}

/** Panel semua menu — bisa dibuka dari halaman mana pun. */
export function AdminMenuPanel({ groups, userName, roleLabel, showPushButton, onEnablePush, onLogout, onClose }: {
  groups: NavGroup[]; userName: string; roleLabel: string; showPushButton: boolean;
  onEnablePush: () => void; onLogout: () => void; onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="print:hidden fixed inset-0 z-[90] bg-black/30" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label="Menu admin" onClick={(e) => e.stopPropagation()}
        className="absolute right-0 top-0 h-dvh w-full sm:w-[420px] bg-white flex flex-col shadow-2xl animate-in slide-in-from-right duration-200">
        <div className="h-14 shrink-0 px-5 flex items-center justify-between border-b border-black/10">
          <div className="min-w-0">
            <p className="text-[14px] font-bold truncate">{userName}</p>
            <p className="text-[11px] font-semibold text-neutral-500 truncate">{roleLabel}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup menu" className="w-10 h-10 rounded-full inline-flex items-center justify-center hover:bg-black/5 cursor-pointer">
            <X size={18} />
          </button>
        </div>
        <nav aria-label="Semua menu admin" className="flex-1 overflow-y-auto px-5 pb-6">
          <Link href="/admin9726" onClick={onClose} className="flex items-center min-h-[52px] text-[16px] font-bold border-b border-black/10">Beranda</Link>
          {groups.map((g) => (
            <section key={g.id} className="pt-5">
              <h3 className="pb-2 border-b-2 border-black text-[13px] font-extrabold">{g.label}</h3>
              {g.sections.map((sec) => (
                <div key={sec.title}>
                  <p className="pt-3 text-[11px] font-bold text-neutral-400">{sec.title}</p>
                  {sec.items.map((i) => (
                    <Link key={i.id} href={i.href} onClick={onClose} className="flex items-center justify-between gap-3 min-h-[46px] border-b border-black/10 text-[14px] font-semibold active:bg-black/5 hover:bg-black/[0.03]">
                      <span>{i.label}</span>
                      <span className="inline-flex items-center gap-2"><Count n={i.badge ?? 0} /><ArrowRight size={15} /></span>
                    </Link>
                  ))}
                </div>
              ))}
            </section>
          ))}
        </nav>
        <div className="shrink-0 border-t border-black/10 px-5 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] flex items-center justify-between gap-3">
          {showPushButton ? (
            <button type="button" onClick={onEnablePush} className="min-h-[44px] inline-flex items-center gap-2 text-[13px] font-bold cursor-pointer">
              <Bell size={14} /> Aktifkan notifikasi
            </button>
          ) : <span />}
          <button type="button" onClick={onLogout} className="min-h-[44px] inline-flex items-center gap-2 text-[13px] font-bold cursor-pointer">
            <LogOut size={14} /> Keluar
          </button>
        </div>
      </aside>
    </div>
  );
}

const GROUP_TAB: Record<string, { label: string; Icon: typeof Home }> = {
  sales: { label: 'Sales', Icon: ShoppingBag }, service: { label: 'Servis', Icon: Wrench },
  gudang: { label: 'Gudang', Icon: Package }, it: { label: 'IT', Icon: Settings },
};

/** Navbar bawah (HP): dua kelompok teratas sesuai pemakai. Service Center memakai navbar bawahnya sendiri. */
export function AdminBottomNav({ groups, pathname, groupParam, onMenu }: {
  groups: NavGroup[]; pathname: string; groupParam: string | null; onMenu: () => void;
}) {
  const atHome = pathname === '/admin9726';
  const shortcuts = [
    { id: '', label: 'Beranda', Icon: Home, badge: 0, show: true },
    // Urutan `groups` sudah mengikuti pemakai (lib/adminNav).
    ...groups.slice(0, 2).map((g) => ({ id: g.id, ...GROUP_TAB[g.id], badge: groupBadge(g), show: true })),
  ].filter((s) => s.show);

  return (
    <nav aria-label="Navigasi bawah admin" className="print:hidden md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-xl border-t border-black/10 pb-[env(safe-area-inset-bottom)]">
      <div className="flex h-[60px]">
        {shortcuts.map(({ id, label, Icon, badge }) => {
          const active = atHome && (groupParam ?? '') === id;
          return (
            <Link key={label} href={id ? `/admin9726?g=${id}` : '/admin9726'} aria-current={active ? 'page' : undefined}
              className={`flex-1 flex flex-col items-center justify-center gap-1 ${active ? 'text-black' : 'text-neutral-400'}`}>
              <span className="relative">
                <Icon size={20} strokeWidth={active ? 2.4 : 1.7} />
                {badge > 0 && <span className="absolute -top-2 -right-3"><Count n={badge} /></span>}
              </span>
              <span className="text-[11px] font-bold">{label}</span>
            </Link>
          );
        })}
        <button type="button" onClick={onMenu} className="flex-1 flex flex-col items-center justify-center gap-1 text-neutral-400 cursor-pointer">
          <Menu size={20} strokeWidth={1.7} />
          <span className="text-[11px] font-bold">Menu</span>
        </button>
      </div>
    </nav>
  );
}
