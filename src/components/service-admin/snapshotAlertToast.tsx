'use client';

import toast from 'react-hot-toast';
import type { SnapshotToastNotifyOptions } from '@/lib/serviceNotificationGuard';

/**
 * Menampilkan toast notifikasi real-time yang dapat diklik untuk langsung
 * membuka tiket terkait dan menutup toast.
 */
export function showClickableSnapshotToast(
  message: string,
  opts: SnapshotToastNotifyOptions
) {
  if (!opts.onClick) {
    toast(message, { icon: opts.icon, duration: opts.duration ?? 5000 });
    return;
  }
  const handleClick = opts.onClick;
  toast(
    (t) => (
      <button
        type="button"
        onClick={() => {
          toast.dismiss(t.id);
          handleClick();
        }}
        className="flex items-center gap-2.5 text-left w-full cursor-pointer group -m-0.5 p-0.5 rounded-md hover:bg-gray-50 transition-colors"
        title="Klik untuk buka tiket"
      >
        <span className="shrink-0 text-base leading-none">{opts.icon}</span>
        <span className="flex-1 min-w-0 text-[13px] leading-snug text-gray-800">{message}</span>
        <span className="shrink-0 text-[11px] font-semibold text-indigo-600 group-hover:underline">
          Buka
        </span>
      </button>
    ),
    { duration: opts.duration ?? 5000 }
  );
}
