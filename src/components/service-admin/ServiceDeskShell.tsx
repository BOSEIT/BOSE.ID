"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import React, { useEffect, useRef } from 'react';
import {
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Inbox, Search, X,
  type LucideIcon,
} from 'lucide-react';

export interface DeskFolderItem {
  id: string;
  label: string;
  count: number;
  icon: LucideIcon;
  dotTone?: 'amber' | 'rose' | 'emerald' | 'sky';
}

export interface DeskFolderGroup {
  title: string;
  items: DeskFolderItem[];
}

export interface DeskNavControls {
  index: number;
  total: number;
  hasPrev: boolean;
  hasNext: boolean;
  prev: () => void;
  next: () => void;
}

interface ServiceDeskShellProps<T extends { id: string }> {
  topBar?: React.ReactNode;
  folderStripExtra?: React.ReactNode;
  folderGroups: DeskFolderGroup[];
  activeFolderId: string;
  onSelectFolder: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchPlaceholder?: string;
  listToolbarExtra?: React.ReactNode;
  searchNotice?: React.ReactNode;
  items: T[];
  totalCount: number;
  limit: number;
  onLoadMore: () => void;
  selectedItem: T | null;
  onSelectItem: (item: T | null) => void;
  renderRow: (item: T, isSelected: boolean) => React.ReactNode;
  renderDetail: (item: T, nav: DeskNavControls) => React.ReactNode;
  emptyListText?: string;
  emptyDetailTitle: string;
  emptyDetailHint: string;
}

const DOT_CLASSES: Record<NonNullable<DeskFolderItem['dotTone']>, string> = {
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  emerald: 'bg-emerald-500',
  sky: 'bg-sky-500',
};

export default function ServiceDeskShell<T extends { id: string }>({
  topBar,
  folderStripExtra,
  folderGroups,
  activeFolderId,
  onSelectFolder,
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'Cari ID, nama, SN, produk... (/)',
  listToolbarExtra,
  searchNotice,
  items,
  totalCount,
  limit,
  onLoadMore,
  selectedItem,
  onSelectItem,
  renderRow,
  renderDetail,
  emptyListText = 'Tidak ada tiket di antrean ini.',
  emptyDetailTitle,
  emptyDetailHint,
}: ServiceDeskShellProps<T>) {
  const searchInputRef = useRef<HTMLInputElement>(null);

  const visibleItems = items.slice(0, limit);
  const hasMore = items.length > visibleItems.length;
  const currentIndex = selectedItem ? items.findIndex(x => x.id === selectedItem.id) : -1;

  const primaryGroup = folderGroups[0];
  const secondaryGroups = folderGroups.slice(1);
  const activeInSecondary = secondaryGroups
    .flatMap(g => g.items)
    .find(f => f.id === activeFolderId);

  const activeFolderLabel = folderGroups
    .flatMap(g => g.items)
    .find(f => f.id === activeFolderId)?.label || 'Antrean';

  const navControls: DeskNavControls = {
    index: currentIndex,
    total: items.length,
    hasPrev: currentIndex > 0,
    hasNext: currentIndex >= 0 ? currentIndex < items.length - 1 : items.length > 0,
    prev: () => {
      if (currentIndex > 0) onSelectItem(items[currentIndex - 1]);
    },
    next: () => {
      if (currentIndex < 0 && items.length > 0) onSelectItem(items[0]);
      else if (currentIndex >= 0 && currentIndex < items.length - 1) onSelectItem(items[currentIndex + 1]);
    },
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = target && (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      );
      if (inInput) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'j') {
        if (items.length === 0) return;
        e.preventDefault();
        if (currentIndex < 0) onSelectItem(items[0]);
        else if (currentIndex < items.length - 1) onSelectItem(items[currentIndex + 1]);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        if (items.length === 0 || currentIndex <= 0) return;
        e.preventDefault();
        onSelectItem(items[currentIndex - 1]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items, currentIndex, onSelectItem]);

  return (
    <div className="h-full min-h-0 flex flex-col bg-white overflow-hidden">
      {/* TOP BAR MODE & AKSI CEPAT */}
      {topBar && (
        <div className="shrink-0 border-b border-gray-200 bg-white px-4 max-md:px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
          {topBar}
        </div>
      )}

      {/* HORIZONTAL QUEUE STRIP (Hemat ruang kiri agar workspace kanan lebar & nyamping) */}
      <div className="shrink-0 border-b border-gray-200 bg-slate-50/75 px-4 max-md:px-3 py-1.5 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 flex-1 min-w-0">
          {primaryGroup?.items.map(folder => {
            const active = activeFolderId === folder.id;
            const Icon = folder.icon;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => onSelectFolder(folder.id)}
                className={`shrink-0 h-7 px-2.5 rounded-lg text-xs transition flex items-center gap-1.5 border ${
                  active
                    ? 'bg-gray-900 text-white border-gray-900 font-semibold shadow-2xs'
                    : 'bg-white text-gray-700 border-gray-200/90 hover:border-gray-400 font-medium'
                }`}
              >
                <Icon size={12} className={active ? 'text-white' : 'text-gray-400'} />
                <span>{folder.label}</span>
                {folder.dotTone && folder.count > 0 && !active && (
                  <span className={`w-1.5 h-1.5 rounded-full ${DOT_CLASSES[folder.dotTone]}`} />
                )}
                <span className={`text-[11px] font-mono tabular-nums ${active ? 'text-gray-300' : 'text-gray-400'}`}>
                  {folder.count}
                </span>
              </button>
            );
          })}

          {secondaryGroups.length > 0 && (
            <select
              aria-label="Antrean Pemantauan & Lainnya"
              value={activeInSecondary ? activeInSecondary.id : '__PICK__'}
              onChange={(e) => {
                if (e.target.value !== '__PICK__') onSelectFolder(e.target.value);
              }}
              className={`shrink-0 h-7 px-2.5 rounded-lg text-xs border transition focus:outline-none cursor-pointer ${
                activeInSecondary
                  ? 'bg-gray-900 text-white border-gray-900 font-semibold'
                  : 'bg-white text-gray-600 border-gray-200/90 hover:border-gray-400 font-medium'
              }`}
            >
              <option value="__PICK__">Pemantauan / Semua ({secondaryGroups.flatMap(g => g.items).find(i => i.id === 'ALL')?.count ?? ''})</option>
              {secondaryGroups.map(g => (
                <optgroup key={g.title} label={g.title}>
                  {g.items.map(f => (
                    <option key={f.id} value={f.id}>
                      {f.label} ({f.count})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </div>

        {folderStripExtra && (
          <div className="flex items-center gap-2 shrink-0">{folderStripExtra}</div>
        )}
      </div>

      {/* 2-PANE BODY: QUEUE LIST (Kiri ~290px) + WIDE BENTO WORKSPACE (Kanan Penuh) */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <section
          aria-label="Daftar Antrean"
          className={`w-full md:w-[292px] xl:w-[320px] shrink-0 border-r border-gray-200 bg-white flex flex-col min-h-0 ${
            selectedItem ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="p-2.5 border-b border-gray-200 space-y-2 shrink-0 bg-white">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-1.5">
                <h2 className="text-xs font-extrabold text-gray-900 truncate">{activeFolderLabel}</h2>
                <span className="text-[11px] font-mono font-bold text-gray-400 tabular-nums">{totalCount}</span>
              </div>
              {listToolbarExtra}
            </div>

            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <EnterSearchInput
                ref={searchInputRef}
                value={searchQuery}
                onSearch={(term) => onSearchChange(term)}
                placeholder={`${searchPlaceholder} ↵`}
                className="w-full h-8 pl-8 pr-7 bg-slate-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:border-gray-900 transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded text-gray-400 hover:text-black flex items-center justify-center"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            {searchNotice}
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-gray-100">
            {visibleItems.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <Inbox size={26} className="mx-auto text-gray-200 mb-2" />
                <p className="text-xs font-semibold text-gray-500">{emptyListText}</p>
              </div>
            ) : (
              visibleItems.map(item => {
                const selected = selectedItem?.id === item.id;
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectItem(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectItem(item);
                      }
                    }}
                    className={`w-full text-left block transition focus:outline-none cursor-pointer ${
                      selected
                        ? 'bg-slate-900/[0.045] border-l-2 border-l-black'
                        : 'hover:bg-slate-50/90 border-l-2 border-l-transparent'
                    }`}
                  >
                    {renderRow(item, selected)}
                  </div>
                );
              })
            )}

            {hasMore && (
              <div className="p-2.5 text-center bg-white">
                <button
                  type="button"
                  onClick={onLoadMore}
                  className="w-full h-8 rounded-lg border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 hover:text-black transition"
                >
                  Muat {Math.min(60, items.length - visibleItems.length)} berikutnya ({items.length - visibleItems.length} tersisa)
                </button>
              </div>
            )}
          </div>
        </section>

        <main
          aria-label="Workspace Tiket"
          className={`flex-1 min-w-0 flex flex-col bg-[#F8FAFC] min-h-0 ${
            selectedItem ? 'flex' : 'hidden md:flex'
          }`}
        >
          {!selectedItem ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-11 h-11 rounded-2xl bg-white border border-gray-200/80 shadow-2xs flex items-center justify-center text-gray-400 mb-3">
                <Inbox size={20} />
              </div>
              <h3 className="text-sm font-bold text-gray-800">{emptyDetailTitle}</h3>
              <p className="text-xs text-gray-500 mt-1 max-w-md leading-relaxed">{emptyDetailHint}</p>
              <div className="mt-4 flex items-center gap-3 text-[11px] text-gray-400 font-medium">
                <span className="inline-flex items-center gap-1"><kbd className="px-1.5 py-0.5 rounded bg-white border border-gray-200 font-mono text-[10px] text-gray-600">↑</kbd><kbd className="px-1.5 py-0.5 rounded bg-white border border-gray-200 font-mono text-[10px] text-gray-600">↓</kbd> pindah baris</span>
                <span className="inline-flex items-center gap-1"><kbd className="px-1.5 py-0.5 rounded bg-white border border-gray-200 font-mono text-[10px] text-gray-600">/</kbd> cari</span>
              </div>
            </div>
          ) : (
            renderDetail(selectedItem, navControls)
          )}
        </main>
      </div>
    </div>
  );
}

export function DeskQueueStepper({ nav }: { nav: DeskNavControls }) {
  return (
    <div className="inline-flex items-center gap-0.5 mr-1 bg-slate-100 rounded-lg p-0.5 border border-gray-200/60">
      <button
        type="button"
        onClick={nav.prev}
        disabled={!nav.hasPrev}
        title="Tiket sebelumnya (↑ / K)"
        aria-label="Tiket sebelumnya"
        className="w-6 h-6 rounded-md flex items-center justify-center text-gray-600 hover:bg-white hover:text-black disabled:opacity-30 transition"
      >
        <ChevronUp size={13} className="hidden md:block" />
        <ChevronLeft size={13} className="md:hidden" />
      </button>
      {nav.index >= 0 && (
        <span className="px-1.5 text-[10px] font-mono font-semibold text-gray-500 tabular-nums">
          {nav.index + 1}/{nav.total}
        </span>
      )}
      <button
        type="button"
        onClick={nav.next}
        disabled={!nav.hasNext}
        title="Tiket berikutnya (↓ / J)"
        aria-label="Tiket berikutnya"
        className="w-6 h-6 rounded-md flex items-center justify-center text-gray-600 hover:bg-white hover:text-black disabled:opacity-30 transition"
      >
        <ChevronDown size={13} className="hidden md:block" />
        <ChevronRight size={13} className="md:hidden" />
      </button>
    </div>
  );
}
