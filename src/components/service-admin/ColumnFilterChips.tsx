"use client";

// Filter cepat di bawah header kolom Kanban (mis. "Tiket Saya", "Bisa Diambil",
// "Perlu Harga") — biar nggak perlu scroll panjang nyari tiket yang relevan.
export interface ColumnFilterOption {
  id: string;
  label: string;
  count: number;
}

export default function ColumnFilterChips({ options, value, onChange, comfort = false }: {
  options: ColumnFilterOption[];
  value: string;
  onChange: (id: string) => void;
  comfort?: boolean;
}) {
  return (
    <div className="flex gap-1 overflow-x-auto custom-scrollbar pb-0.5" role="tablist">
      {options.map(opt => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={(e) => { e.stopPropagation(); onChange(opt.id); }}
            onMouseDown={(e) => e.stopPropagation()}
            className={`shrink-0 flex items-center gap-1 rounded-lg border font-bold uppercase tracking-wider transition ${comfort ? 'px-2.5 py-1.5 text-[11px]' : 'px-2 py-1 text-[10px]'} ${active ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400 hover:text-black'}`}
          >
            {opt.label}
            <span className={`tabular-nums rounded px-1 ${active ? 'bg-white/20' : 'bg-gray-100 text-gray-500'}`}>{opt.count}</span>
          </button>
        );
      })}
    </div>
  );
}
