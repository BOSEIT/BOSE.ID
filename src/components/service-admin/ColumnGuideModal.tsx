"use client";

import { useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, X } from 'lucide-react';

export interface ColumnGuideFlowItem {
  title: string;
  description: string;
}

export interface ColumnGuide {
  id: string;
  title: string;
  owner: string;
  statuses: string[];
  summary: string;
  items: ColumnGuideFlowItem[];
}

interface ColumnGuideModalProps {
  guide: ColumnGuide | null;
  onClose: () => void;
}

const emptySubscribe = () => () => {};

/**
 * Modal panduan kolom Kanban yang dibuka lewat ikon tanda seru (!) pada header kolom.
 */
export default function ColumnGuideModal({ guide, onClose }: ColumnGuideModalProps) {
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);

  useEffect(() => {
    if (!guide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guide, onClose]);

  if (!guide || !isClient || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="svc-mobile fixed inset-0 z-[220] bg-black/50 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Panduan kolom ${guide.title}`}
    >
      <div
        className="bg-white w-full max-w-md rounded-3xl max-md:rounded-b-none p-6 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl border border-gray-100 max-h-[88dvh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
              <AlertCircle size={18} />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-gray-400">Panduan Kolom Kanban</p>
              <h3 className="text-base font-extrabold text-gray-900 truncate">{guide.title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panduan"
            className="p-1.5 rounded-lg text-gray-400 hover:text-black hover:bg-gray-100 transition shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 mb-3">
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-gray-900 text-white text-[11px] font-bold">
            PJ: {guide.owner}
          </span>
          {guide.statuses.map((st) => (
            <span
              key={st}
              className="inline-flex items-center px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 border border-gray-200 text-[10px] font-semibold font-mono"
            >
              {st}
            </span>
          ))}
        </div>

        <p className="text-xs text-gray-600 leading-relaxed mb-4 bg-slate-50 border border-gray-100 rounded-xl p-3">
          {guide.summary}
        </p>

        <div className="space-y-2.5 mb-5">
          <p className="text-[11px] font-bold text-gray-400">
            {guide.items.length > 1 ? 'Fungsi & Alur Proses:' : 'Fungsi & Alur:'}
          </p>
          <ol className="space-y-2">
            {guide.items.map((item, idx) => (
              <li
                key={item.title}
                className="flex items-start gap-2.5 rounded-xl border border-gray-100 bg-white p-3"
              >
                <span className="w-5 h-5 rounded-full bg-gray-900 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-900 leading-snug">{item.title}</p>
                  <p className="text-[11px] text-gray-600 leading-relaxed mt-0.5">{item.description}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 bg-gray-900 hover:bg-black text-white text-xs font-bold rounded-xl transition"
        >
          Mengerti
        </button>
      </div>
    </div>,
    document.body
  );
}
