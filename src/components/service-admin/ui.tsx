"use client";

import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * Primitif UI bersama Service Center.
 * - Dropdown: satu pola popover untuk semua "tombol pintas" (brand, aksi, menu lainnya).
 * - PageHeader: judul + deskripsi + slot aksi, supaya semua halaman terlihat satu keluarga.
 */

export function Dropdown({
  trigger,
  children,
  align = 'right',
  triggerClassName = '',
  panelClassName = '',
  label,
}: {
  trigger: ReactNode | ((open: boolean) => ReactNode);
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  triggerClassName?: string;
  panelClassName?: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left?: number; right?: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Panel dipasang `fixed` mengikuti posisi tombol, supaya tidak terpotong induk yang overflow
  // (mis. baris tab yang bisa di-scroll horizontal).
  useLayoutEffect(() => {
    if (!open || !ref.current) { setPos(null); return; }
    const r = ref.current.getBoundingClientRect();
    setPos(align === 'right'
      ? { top: r.bottom + 8, right: Math.max(12, window.innerWidth - r.right) }
      : { top: r.bottom + 8, left: Math.max(12, r.left) });
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    // Scroll di dalam panel sendiri tidak menutupnya.
    const onScroll = (e: Event) => { if (!(e.target instanceof Node && ref.current?.contains(e.target))) setOpen(false); };
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    return () => { window.removeEventListener('resize', close); window.removeEventListener('scroll', onScroll, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className={triggerClassName}
      >
        {typeof trigger === 'function' ? trigger(open) : trigger}
      </button>
      {open && pos && (
        <div
          role="menu"
          style={{ position: 'fixed', top: pos.top, left: pos.left, right: pos.right }}
          className={`z-[70] min-w-[220px] max-w-[calc(100vw-1.5rem)] bg-white border border-gray-200 rounded-2xl shadow-[0_16px_48px_rgba(0,0,0,0.14)] p-1.5 animate-in fade-in duration-100 ${panelClassName}`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  icon: Icon,
  label,
  hint,
  badge,
  active,
  disabled,
  onClick,
}: {
  icon?: any;
  label: string;
  hint?: string;
  badge?: number;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2.5 min-h-[44px] md:min-h-0 rounded-xl text-left text-sm transition disabled:opacity-40 ${active ? 'bg-gray-100 text-black font-bold' : 'text-gray-700 hover:bg-gray-50 active:bg-gray-100 font-medium'}`}
    >
      {Icon && <Icon size={16} className={`shrink-0 ${active ? 'text-black' : 'text-gray-400'}`} />}
      <span className="flex-1 min-w-0">
        <span className="block truncate">{label}</span>
        {hint && <span className="block text-xs text-gray-400 font-normal truncate">{hint}</span>}
      </span>
      {badge !== undefined && badge > 0 && (
        <span className="bg-rose-500 text-white text-[11px] font-bold px-1.5 min-w-[20px] h-5 rounded-full flex items-center justify-center">{badge > 99 ? '99+' : badge}</span>
      )}
    </button>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <p className="px-3 pt-2.5 pb-1 text-[11px] font-semibold text-gray-400 uppercase tracking-wider">{children}</p>;
}

export function MenuDivider() {
  return <div className="my-1.5 h-px bg-gray-100" />;
}

export function Chevron({ open }: { open: boolean }) {
  return <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />;
}

/** Judul halaman seragam untuk semua tab Service Center. */
export function PageHeader({
  title,
  description,
  icon: Icon,
  actions,
  badge,
}: {
  title: string;
  description?: string;
  icon?: any;
  actions?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 md:gap-6 mb-6 pb-4 border-b border-black/10 max-md:mb-4">
      <div className="min-w-0">
        <h1 className="text-2xl md:text-[32px] leading-tight font-bold tracking-[-0.03em] text-black flex items-center gap-2.5 flex-wrap">
          {Icon && <Icon size={20} className="text-neutral-400 shrink-0" />}
          <span>{title}</span>
          {badge}
        </h1>
        {description && <p className="text-xs md:text-sm text-neutral-500 mt-1">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap shrink-0">{actions}</div>}
    </div>
  );
}

/** Pembungkus isi halaman: padding & latar seragam, scroll di dalam. */
export function PageBody({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="h-full overflow-y-auto custom-scrollbar bg-[#FAFAFA]">
      <div className={`p-4 md:p-8 ${wide ? '' : 'max-w-[1360px]'} mx-auto`}>{children}</div>
    </div>
  );
}
