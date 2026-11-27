import type { ReactNode } from 'react';

/** Judul halaman admin. Teksnya sama dengan nama di menu (lib/adminNav). */
export default function AdminPageTitle({ title, desc }: { title: string; desc?: ReactNode }) {
  return (
    <div className="min-w-0">
      <h1 className="text-[28px] md:text-[34px] leading-tight font-bold tracking-[-0.03em] text-[#131317]">{title}</h1>
      {desc && <p className="text-sm text-gray-500 mt-1">{desc}</p>}
    </div>
  );
}
