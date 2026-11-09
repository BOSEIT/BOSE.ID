'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Eye, RefreshCw, X } from 'lucide-react';

export default function DraftModeBanner() {
  const [isDraft, setIsDraft] = useState(false);
  const [isInIframe, setIsInIframe] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    const checkDraftStatus = () => {
      const hasCookie = document.cookie
        .split(';')
        .some((c) => c.trim().startsWith('bose_draft_preview=1'));
      const previewParam = searchParams?.get('preview');
      const hasParam = previewParam === 'draft' || previewParam === '1';

      setIsDraft(hasCookie || hasParam);
      try {
        setIsInIframe(window.self !== window.top);
      } catch {
        setIsInIframe(true);
      }
    };

    checkDraftStatus();
  }, [pathname, searchParams]);

  if (!isDraft) return null;

  // Di dalam iframe Split-Pane Sanity Studio, tampilkan indikator ringkas di pojok kiri bawah
  // karena tombol kontrol lengkap sudah ada di toolbar Sanity Studio di atasnya.
  if (isInIframe) {
    return (
      <div className="fixed bottom-3 left-3 z-[9999] pointer-events-none flex items-center gap-2 rounded-full bg-[#131317]/90 backdrop-blur-md text-white px-3 py-1.5 text-[11px] font-medium shadow-lg border border-amber-400/40">
        <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
        <span>Mode Preview Draft</span>
      </div>
    );
  }

  const handleRefresh = () => {
    setIsRefreshing(true);
    router.refresh();
    setTimeout(() => setIsRefreshing(false), 600);
  };

  const currentUrl = `${pathname || '/'}${searchParams?.toString() ? `?${searchParams.toString()}` : ''}`;
  const disableHref = `/api/draft-mode/disable?redirect=${encodeURIComponent(currentUrl)}`;

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-3 rounded-full bg-[#131317] text-white px-4 py-2.5 shadow-2xl border border-amber-400/50 text-xs sm:text-sm max-w-[95vw]">
      <div className="flex items-center gap-2 pl-1">
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-400" />
        </span>
        <Eye className="w-4 h-4 text-amber-400 shrink-0 hidden sm:block" />
        <span className="font-bold tracking-wide text-amber-300 uppercase text-[11px] sm:text-xs">
          Draft Preview
        </span>
        <span className="text-gray-300 hidden md:inline text-xs">
          — Menampilkan perubahan Sanity yang belum di-publish
        </span>
      </div>

      <div className="h-4 w-[1px] bg-white/20" />

      <button
        type="button"
        onClick={handleRefresh}
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-white text-[11px] font-semibold transition cursor-pointer"
        title="Muat ulang perubahan draft terbaru"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
        <span>Refresh</span>
      </button>

      <a
        href={disableHref}
        className="flex items-center gap-1 px-3 py-1 rounded-full bg-amber-400 hover:bg-amber-300 text-[#131317] text-[11px] font-bold transition whitespace-nowrap"
        title="Matikan mode preview dan kembali ke tampilan Live (Published)"
      >
        <X className="w-3.5 h-3.5" />
        <span>Keluar Preview</span>
      </a>
    </div>
  );
}

