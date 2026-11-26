'use client';

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface TablePaginationProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  pageSizeOptions?: number[];
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  itemLabel?: string;
}

export default function TablePagination({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  pageSizeOptions = [15, 25, 50, 100],
  onPageChange,
  onPageSizeChange,
  itemLabel = 'data',
}: TablePaginationProps) {
  if (totalItems === 0) return null;

  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, currentPage), safeTotalPages);
  const startIndex = (safePage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);

  const pages: (number | '...')[] = [];
  if (safeTotalPages <= 7) {
    for (let i = 1; i <= safeTotalPages; i++) pages.push(i);
  } else if (safePage <= 4) {
    pages.push(1, 2, 3, 4, 5, '...', safeTotalPages);
  } else if (safePage >= safeTotalPages - 3) {
    pages.push(
      1,
      '...',
      safeTotalPages - 4,
      safeTotalPages - 3,
      safeTotalPages - 2,
      safeTotalPages - 1,
      safeTotalPages
    );
  } else {
    pages.push(1, '...', safePage - 1, safePage, safePage + 1, '...', safeTotalPages);
  }

  return (
    <div className="px-5 sm:px-6 py-4 bg-slate-50/80 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-center gap-4 flex-wrap">
        <p className="text-xs sm:text-sm text-slate-600 font-medium">
          Menampilkan <b className="text-slate-900">{startIndex + 1}</b> –{' '}
          <b className="text-slate-900">{endIndex}</b> dari{' '}
          <b className="text-slate-900">{totalItems}</b> {itemLabel}
        </p>

        {onPageSizeChange && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span className="hidden sm:inline">| Tampilkan:</span>
            <select
              value={pageSize}
              onChange={e => onPageSizeChange(Number(e.target.value))}
              className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-black cursor-pointer shadow-2xs"
            >
              {pageSizeOptions.map(opt => (
                <option key={opt} value={opt}>
                  {opt} baris
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1.5 self-center sm:self-auto">
        <button
          aria-label="Halaman Pertama"
          type="button"
          disabled={safePage === 1}
          onClick={() => onPageChange(1)}
          className="w-9 h-9 bg-white border border-slate-200 rounded-xl text-slate-600 hover:text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs flex items-center justify-center cursor-pointer"
          title="Halaman Pertama"
        >
          <ChevronsLeft size={16} />
        </button>

        <button
          aria-label="Halaman Sebelumnya"
          type="button"
          disabled={safePage === 1}
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
          className="w-9 h-9 bg-white border border-slate-200 rounded-xl text-slate-600 hover:text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs flex items-center justify-center cursor-pointer"
          title="Halaman Sebelumnya"
        >
          <ChevronLeft size={16} />
        </button>

        <div className="flex items-center gap-1 mx-1">
          {pages.map((page, idx) =>
            page === '...' ? (
              <span
                key={`dots-${idx}`}
                className="px-2 text-xs text-slate-400 font-bold select-none"
              >
                ...
              </span>
            ) : (
              <button
                key={`page-${page}`}
                type="button"
                onClick={() => onPageChange(Number(page))}
                className={`w-9 h-9 rounded-xl text-xs font-bold transition flex items-center justify-center cursor-pointer ${
                  page === safePage
                    ? 'bg-slate-950 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {page}
              </button>
            )
          )}
        </div>

        <button
          aria-label="Halaman Selanjutnya"
          type="button"
          disabled={safePage === safeTotalPages}
          onClick={() => onPageChange(Math.min(safeTotalPages, safePage + 1))}
          className="w-9 h-9 bg-white border border-slate-200 rounded-xl text-slate-600 hover:text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs flex items-center justify-center cursor-pointer"
          title="Halaman Selanjutnya"
        >
          <ChevronRight size={16} />
        </button>

        <button
          aria-label="Halaman Terakhir"
          type="button"
          disabled={safePage === safeTotalPages}
          onClick={() => onPageChange(safeTotalPages)}
          className="w-9 h-9 bg-white border border-slate-200 rounded-xl text-slate-600 hover:text-black hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs flex items-center justify-center cursor-pointer"
          title="Halaman Terakhir"
        >
          <ChevronsRight size={16} />
        </button>
      </div>
    </div>
  );
}
