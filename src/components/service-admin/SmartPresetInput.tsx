"use client";

import { useMemo, useRef, useState } from 'react';
import { Check, Loader2, Plus, Search, X } from 'lucide-react';
import { matchPresets } from '@/lib/servicePresets';

interface SmartPresetInputProps {
  label: string;
  value: string;
  onChange: (next: string) => void;
  presets: string[];
  onSaveNewPreset?: (newLabel: string) => Promise<void>;
  placeholder: string;
  quickChipsCount?: number;
  allowAppend?: boolean;
  required?: boolean;
}

export default function SmartPresetInput({
  label,
  value,
  onChange,
  presets,
  onSaveNewPreset,
  placeholder,
  quickChipsCount = 7,
  allowAppend = false,
  required = false,
}: SmartPresetInputProps) {
  const [open, setOpen] = useState(false);
  const [savingNew, setSavingNew] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const { prefixParts, activeSegment } = useMemo(() => {
    if (!allowAppend) {
      return { prefixParts: [] as string[], activeSegment: value.trim() };
    }
    const parts = value.split(',');
    return {
      prefixParts: parts.slice(0, -1).map((s) => s.trim()).filter(Boolean),
      activeSegment: (parts[parts.length - 1] ?? '').trim(),
    };
  }, [value, allowAppend]);

  const filtered = useMemo(
    () => matchPresets(allowAppend ? activeSegment : value, presets),
    [allowAppend, activeSegment, value, presets]
  );
  const topChips = useMemo(() => presets.slice(0, quickChipsCount), [presets, quickChipsCount]);

  const trimmed = (allowAppend ? activeSegment : value).trim();
  const hasExactMatch = presets.some((p) => p.toLowerCase() === trimmed.toLowerCase());
  const canSaveNew = Boolean(trimmed.length >= 3 && !hasExactMatch && onSaveNewPreset);

  const isExclusivePreset = (labelText: string) => {
    const low = labelText.toLowerCase();
    return low.startsWith('unit only') || low.startsWith('fullset');
  };

  const applyValue = (preset: string, source: 'dropdown' | 'chip' = 'dropdown') => {
    if (!allowAppend) {
      onChange(preset);
      setOpen(false);
      return;
    }

    if (isExclusivePreset(preset)) {
      onChange(preset);
      setOpen(false);
      return;
    }

    if (source === 'dropdown') {
      // Ganti segmen yang sedang diketik (mis. "adap" → "Adaptor"), bukan menempel di belakangnya.
      const base = prefixParts.filter((p) => !isExclusivePreset(p));
      const alreadyExists = base.some((p) => p.toLowerCase() === preset.toLowerCase());
      const nextList = alreadyExists ? base : [...base, preset];
      onChange(nextList.join(', '));
      setOpen(false);
      return;
    }

    // Klik chip cepat: buang "Unit Only"/"Fullset" bila ada, toggle jika sudah dipilih.
    const existingParts = value
      .split(',')
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && !isExclusivePreset(s));
    const idx = existingParts.findIndex((p) => p.toLowerCase() === preset.toLowerCase());
    if (idx >= 0) {
      const remaining = existingParts.filter((_, i) => i !== idx);
      onChange(remaining.join(', '));
    } else {
      onChange([...existingParts, preset].join(', '));
    }
    setOpen(false);
  };

  const handleSaveToServer = async () => {
    if (!canSaveNew || !onSaveNewPreset) return;
    setSavingNew(true);
    try {
      await onSaveNewPreset(trimmed);
      if (allowAppend) {
        const base = prefixParts.filter((p) => !isExclusivePreset(p));
        const alreadyExists = base.some((p) => p.toLowerCase() === trimmed.toLowerCase());
        onChange((alreadyExists ? base : [...base, trimmed]).join(', '));
      }
      setOpen(false);
    } finally {
      setSavingNew(false);
    }
  };

  return (
    <div className="space-y-2">
      <label className="text-xs font-bold text-gray-700 flex items-center justify-between">
        <span>
          {label} {required && <span className="text-rose-500">*</span>}
        </span>
        {value && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              inputRef.current?.focus();
            }}
            className="text-[11px] font-semibold text-gray-400 hover:text-black inline-flex items-center gap-0.5"
          >
            <X size={11} /> Kosongkan
          </button>
        )}
      </label>

      <div className="relative">
        <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          required={required}
          value={value}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!open) setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full h-12 pl-9 pr-3.5 bg-[#FAFAFB] border border-black/12 rounded-2xl text-[15px] font-medium text-[#111113] placeholder:text-gray-400 focus:bg-white focus:outline-none focus:border-black focus:ring-2 focus:ring-black/5 transition"
        />

        {open && (filtered.length > 0 || canSaveNew) && (
          <div className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-black/10 rounded-2xl shadow-xl z-30 max-h-60 overflow-y-auto divide-y divide-gray-50">
            {filtered.slice(0, 10).map((item) => {
              const selected = allowAppend
                ? value
                    .split(',')
                    .some((p) => p.trim().toLowerCase() === item.toLowerCase())
                : value.trim().toLowerCase() === item.toLowerCase();
              return (
                <button
                  key={item}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyValue(item, 'dropdown');
                  }}
                  className="w-full text-left px-4 py-3 text-sm font-medium text-gray-800 hover:bg-gray-50 flex items-center justify-between gap-2 transition"
                >
                  <span className="truncate">{item}</span>
                  {selected && <Check size={14} className="text-emerald-600 shrink-0" />}
                </button>
              );
            })}
            {canSaveNew && (
              <button
                type="button"
                disabled={savingNew}
                onMouseDown={(e) => {
                  e.preventDefault();
                  void handleSaveToServer();
                }}
                className="w-full text-left px-4 py-3 bg-gray-50 hover:bg-black hover:text-white text-xs font-bold text-black flex items-center gap-2 transition disabled:opacity-50"
              >
                {savingNew ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                <span>Simpan &ldquo;{trimmed}&rdquo; ke database server</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Pilihan cepat */}
      <div className="flex flex-wrap gap-2 pt-0.5">
        {topChips.map((chip) => {
          const active = allowAppend
            ? value
                .split(',')
                .some((p) => p.trim().toLowerCase() === chip.toLowerCase())
            : value.toLowerCase().includes(chip.toLowerCase());
          return (
            <button
              key={chip}
              type="button"
              onClick={() => applyValue(chip, 'chip')}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                active
                  ? 'bg-[#111113] text-white border-[#111113]'
                  : 'bg-white text-gray-700 border-black/10 hover:border-black/40'
              }`}
            >
              {chip}
            </button>
          );
        })}
        {canSaveNew && !open && (
          <button
            type="button"
            disabled={savingNew}
            onClick={() => void handleSaveToServer()}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 hover:bg-indigo-100 inline-flex items-center gap-1 transition disabled:opacity-50"
          >
            {savingNew ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />}
            <span>Simpan preset baru</span>
          </button>
        )}
      </div>
    </div>
  );
}
