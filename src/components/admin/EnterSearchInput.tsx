"use client";

import { useState, type InputHTMLAttributes, type Ref } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onKeyDown'> & {
  /** Kata kunci yang sedang dipakai (bukan yang sedang diketik). */
  value: string;
  ref?: Ref<HTMLInputElement>;
  onSearch: (term: string) => void;
};

/** Kotak cari yang baru mencari saat Enter. Dikosongkan = daftar kembali normal. */
export default function EnterSearchInput({ value, onSearch, ...rest }: Props) {
  const [draft, setDraft] = useState(value);
  const [applied, setApplied] = useState(value);
  // Kata kunci diganti dari luar (mis. tombol reset) → isi kotak ikut.
  if (value !== applied) {
    setApplied(value);
    setDraft(value);
  }
  return (
    <input
      type="text"
      {...rest}
      enterKeyHint="search"
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        if (!e.target.value && value) onSearch('');
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        onSearch(draft.trim());
      }}
    />
  );
}
