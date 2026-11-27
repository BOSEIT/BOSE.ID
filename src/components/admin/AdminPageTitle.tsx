import type { ReactNode } from 'react';

/** Judul halaman admin. Teksnya sama dengan nama di menu (lib/adminNav). */
export default function AdminPageTitle({ title, desc, eyebrow }: { title: string; desc?: ReactNode; eyebrow?: string }) {
  return (
    <div className="min-w-0">
      {eyebrow && (
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-neutral-400 mb-1.5">{eyebrow}</p>
      )}
      <h1 className="text-[30px] md:text-[40px] leading-[1.06] font-bold tracking-[-0.035em] text-black">{title}</h1>
      {desc && <p className="text-[13px] md:text-sm text-neutral-500 mt-1.5">{desc}</p>}
    </div>
  );
}
