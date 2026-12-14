"use client";

import Link from '@/components/AppLink';
import React, { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, setDoc, where, orderBy, limit } from 'firebase/firestore';
import { ArrowRightLeft, ClipboardCheck, ClipboardPaste, Link2, Package, RefreshCw, Search, Trash2, Wrench, X } from 'lucide-react';
import { db } from '@/lib/firebase';
import { PremiumAlert, PremiumConfirm, PremiumToast } from '@/lib/premiumAlert';
import { offColors } from '@/lib/webOff';
import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { accurateStockApi, unlinkedColors } from '@/lib/accurateStockApi';

type Product = { _id: string; name: string; imageUrl?: string; variants: string[]; rawProductData: any };
type Store = { id: string; name?: string };
export type RawPatch = { stocks?: Record<string, Record<string, number>>; webOff?: string[]; webHidden?: boolean; accurateCodes?: Record<string, string> };
type Filter = 'ALL' | 'LOW' | 'EMPTY' | 'OFF' | 'UNLINKED';

type Props = {
  products: Product[];
  stores: Store[];
  storeId: string;
  role: string;
  onPatch: (productId: string, patch: RawPatch) => void;
  onOp: (type: 'TRANSFER' | 'ADJUSTMENT' | 'INTERNAL_SERVICE', productId?: string) => void;
  onRefresh: () => void;
  onDelete: (productId: string, name: string) => void;
};

const PER_PAGE = 20;
const qtyOf = (p: Product, store: string, color: string): number => p.rawProductData?.stocks?.[store]?.[color] || 0;
const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, ' ');

async function saveStocks(productId: string, stocks: Record<string, Record<string, number>>) {
  await setDoc(doc(db, 'products', productId), { stocks }, { merge: true });
}

function Switch({ on, onClick, label, disabled }: { on: boolean; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick}
      className={`relative h-5 w-9 shrink-0 !rounded-full transition-colors disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${on ? 'bg-black' : 'bg-neutral-300'}`}>
      <span className={`absolute top-0.5 left-0.5 h-4 w-4 !rounded-full bg-white transition-transform ${on ? 'translate-x-4' : ''}`} />
    </button>
  );
}

export default function StockManager({ products, stores, storeId, role, onPatch, onOp, onRefresh, onDelete }: Props) {
  const [accurate, setAccurate] = useState<boolean | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const canToggle = role === 'SUPERADMIN' || role === 'ADMIN';

  useEffect(() => {
    getDoc(doc(db, 'settings', 'global_config'))
      .then((s) => setAccurate(Boolean(s.data()?.accurateEnabled)))
      // Kalau tidak bisa dibaca, anggap aktif supaya tidak ada edit yang diam-diam ketimpa sinkron.
      .catch(() => setAccurate(true));
  }, []);

  const rows = products.map((p) => {
    const off = offColors(p.rawProductData).filter((c) => p.variants.includes(c));
    const qty = p.variants.map((v) => qtyOf(p, storeId, v));
    return {
      p, off, hidden: Boolean(p.rawProductData?.webHidden),
      // Belum punya kode Accurate = stok tidak pernah tersinkron, di web tampil habis.
      unlinked: accurate ? unlinkedColors(p.variants, p.rawProductData) : [],
      total: qty.reduce((a, b) => a + b, 0),
      empty: qty.filter((q) => q === 0).length,
      low: qty.filter((q) => q > 0 && q <= 5).length,
    };
  });
  const matches = (r: (typeof rows)[number], f: Filter) =>
    f === 'ALL' || (f === 'LOW' ? r.low > 0 : f === 'EMPTY' ? r.empty > 0 : f === 'UNLINKED' ? r.unlinked.length > 0 : r.hidden || r.off.length > 0);
  const unlinkedCount = rows.reduce((n, r) => n + r.unlinked.length, 0);
  const tabs: [Filter, string][] = [['ALL', 'Semua'], ['LOW', 'Menipis'], ['EMPTY', 'Habis'], ['OFF', 'Dimatikan'],
    ...(unlinkedCount > 0 || filter === 'UNLINKED' ? [['UNLINKED', 'Belum terhubung'] as [Filter, string]] : [])];
  const searched = rows.filter((r) => r.p.name.toLowerCase().includes(search.toLowerCase()));
  const list = searched.filter((r) => matches(r, filter));
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const current = Math.min(page, pages);
  const visible = list.slice((current - 1) * PER_PAGE, current * PER_PAGE);
  const open = products.find((p) => p._id === openId) || null;
  const allPicked = visible.length > 0 && visible.every((r) => selected.includes(r.p._id));

  const setWebOff = async (p: Product, next: string[]) => {
    await setDoc(doc(db, 'products', p._id), { webOff: next }, { merge: true });
    onPatch(p._id, { webOff: next });
  };

  const bulkWeb = async (turnOn: boolean) => {
    const targets = products.filter((p) => selected.includes(p._id));
    const ok = await PremiumConfirm.fire({
      title: turnOn ? 'Nyalakan di web?' : 'Matikan di web?',
      text: `${targets.length} produk, semua warnanya. Angka stok tidak berubah.`,
      icon: 'question', confirmButtonText: turnOn ? 'Nyalakan' : 'Matikan', cancelButtonText: 'Batal',
    });
    if (!ok.isConfirmed) return;
    setBusy(true);
    try {
      for (const p of targets) await setWebOff(p, turnOn ? [] : [...p.variants]);
      setSelected([]);
      PremiumToast.fire({ icon: 'success', title: `${targets.length} produk ${turnOn ? 'dinyalakan' : 'dimatikan'}` });
    } catch {
      PremiumAlert.fire({ title: 'Gagal', text: 'Sebagian produk mungkin belum berubah. Muat ulang lalu cek lagi.', icon: 'error' });
    } finally { setBusy(false); }
  };

  const action = 'h-9 px-3 border border-black/15 hover:border-black bg-white text-xs font-medium flex items-center gap-2 transition-colors';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 h-10 w-full sm:w-80 px-3 border border-black/15 bg-white focus-within:border-black">
          <Search size={16} strokeWidth={1.5} className="text-neutral-400 shrink-0" />
          <EnterSearchInput placeholder="Cari produk, tekan Enter" value={search} onSearch={(t) => { setSearch(t); setPage(1); }}
            className="w-full bg-transparent text-sm outline-none placeholder:text-neutral-400" />
        </label>
        <div className="flex flex-wrap gap-2">
          {/* Saat Accurate aktif, mutasi manual akan tertimpa sinkron — jadi disembunyikan. */}
          {!accurate && <button className={action} onClick={() => onOp('TRANSFER')}><ArrowRightLeft size={16} strokeWidth={1.5} />Mutasi</button>}
          {!accurate && <button className={action} onClick={() => onOp('ADJUSTMENT')}><ClipboardCheck size={16} strokeWidth={1.5} />Koreksi stok</button>}
          <Link className={action} href="/admin9726/opname"><ClipboardCheck size={16} strokeWidth={1.5} />Stock opname</Link>
          <button className={action} onClick={() => onOp('INTERNAL_SERVICE')}><Wrench size={16} strokeWidth={1.5} />Servis internal</button>
          {accurate === false && <button className={action} onClick={() => setBulkOpen(true)}><ClipboardPaste size={16} strokeWidth={1.5} />Isi massal</button>}
          <button className={action} onClick={onRefresh} aria-label="Muat ulang data"><RefreshCw size={16} strokeWidth={1.5} /></button>
        </div>
      </div>

      {unlinkedCount > 0 && filter !== 'UNLINKED' && (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 border border-black/15 bg-white text-sm">
          <Link2 size={16} strokeWidth={1.5} className="shrink-0 text-amber-700" />
          <span className="flex-1 min-w-0 text-black">
            {unlinkedCount} warna belum terhubung ke kode Accurate. <span className="text-neutral-500">Di web stoknya tampil habis sampai dipasangkan.</span>
          </span>
          <button onClick={() => { setFilter('UNLINKED'); setPage(1); }} className="text-xs font-medium underline underline-offset-4 hover:text-black">Lihat</button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/10">
        <div className="flex flex-wrap gap-x-6">
          {tabs.map(([key, label]) => (
            <button key={key} onClick={() => { setFilter(key); setPage(1); }}
              className={`pb-2 -mb-px border-b-2 text-sm transition-colors ${filter === key ? 'border-black text-black font-medium' : 'border-transparent text-neutral-500 hover:text-black'}`}>
              {label} <span className="tabular-nums text-neutral-400">{searched.filter((r) => matches(r, key)).length}</span>
            </button>
          ))}
        </div>
        {accurate && <p className="pb-2 text-xs text-neutral-500">Angka stok mengikuti Accurate SIM, diperbarui sekitar tiap 20 menit</p>}
      </div>

      <div className="border border-black/10 bg-white">
        <div className="flex items-center gap-4 px-4 h-11 border-b border-black/10 text-xs text-neutral-500">
          {canToggle && (
            <input type="checkbox" aria-label="Pilih semua di halaman ini" className="h-4 w-4 accent-black" checked={allPicked}
              onChange={() => setSelected(allPicked ? selected.filter((id) => !visible.some((r) => r.p._id === id)) : [...new Set([...selected, ...visible.map((r) => r.p._id)])])} />
          )}
          {selected.length > 0 ? (
            <div className="flex items-center gap-3 flex-1">
              <span className="text-black font-medium tabular-nums">{selected.length} dipilih</span>
              <button disabled={busy} onClick={() => bulkWeb(false)} className="h-8 px-3 bg-black text-white font-medium disabled:opacity-40">Matikan di web</button>
              <button disabled={busy} onClick={() => bulkWeb(true)} className="h-8 px-3 border border-black/15 hover:border-black text-black font-medium disabled:opacity-40">Nyalakan</button>
              <button onClick={() => setSelected([])} className="hover:text-black">Batal</button>
            </div>
          ) : (
            <>
              <span className="flex-1">Produk</span>
              <span className="hidden md:block w-56">Warna</span>
              <span className="w-16 text-right">Stok</span>
              <span className="hidden sm:block w-28">Di web</span>
            </>
          )}
        </div>

        {visible.map(({ p, off, total, empty, hidden, unlinked }) => (
          <div key={p._id} className="flex items-center gap-4 px-4 min-h-16 py-2 border-b last:border-b-0 border-black/5 hover:bg-neutral-50 transition-colors">
            {canToggle && (
              <input type="checkbox" aria-label={`Pilih ${p.name}`} className="h-4 w-4 accent-black" checked={selected.includes(p._id)}
                onChange={() => setSelected(selected.includes(p._id) ? selected.filter((id) => id !== p._id) : [...selected, p._id])} />
            )}
            <button onClick={() => setOpenId(p._id)} className="flex flex-1 min-w-0 items-center gap-4 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
              <span className="w-12 h-12 shrink-0 bg-neutral-100 flex items-center justify-center overflow-hidden">
                {p.imageUrl
                  ? <img src={`${p.imageUrl}?w=96&h=96&fit=max`} alt="" className="w-10 h-10 object-contain mix-blend-multiply" />
                  : <Package size={18} strokeWidth={1.5} className="text-neutral-300" />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-black truncate">{p.name}</span>
                <span className="block text-xs text-neutral-500">{p.variants.length} warna{empty > 0 && <span className="text-red-700">, {empty} habis</span>}{unlinked.length > 0 && <span className="text-amber-700">, {unlinked.length} belum terhubung</span>}</span>
              </span>
              <span className="hidden md:block w-56 text-xs text-neutral-500 truncate">
                {p.variants.map((v, i) => (
                  <span key={v} className={off.includes(v) ? 'line-through text-neutral-300' : ''}>{i > 0 && ', '}{v}</span>
                ))}
              </span>
              <span className={`w-16 text-right text-base font-medium tabular-nums ${total === 0 ? 'text-red-700' : 'text-black'}`}>{total >= 9999 ? '∞' : total}</span>
              <span className="hidden sm:flex w-28 items-center gap-2 text-xs text-neutral-600">
                <span className={`h-2 w-2 !rounded-full ${hidden ? 'bg-neutral-800' : off.length === 0 ? 'bg-emerald-600' : off.length === p.variants.length ? 'bg-neutral-300' : 'bg-amber-500'}`} />
                {hidden ? 'Disembunyikan' : off.length === 0 ? 'Aktif' : off.length === p.variants.length ? 'Mati' : `${off.length} warna mati`}
              </span>
            </button>
          </div>
        ))}
        {list.length === 0 && <p className="py-16 text-center text-sm text-neutral-500">Tidak ada produk di filter ini</p>}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-xs text-neutral-500 tabular-nums">
          <span>Halaman {current} dari {pages}</span>
          <button className={action} disabled={current === 1} onClick={() => setPage(current - 1)}>Sebelumnya</button>
          <button className={action} disabled={current === pages} onClick={() => setPage(current + 1)}>Berikutnya</button>
        </div>
      )}

      {open && accurate !== null && (
        <ProductPanel key={open._id} product={open} stores={stores} storeId={storeId} role={role} accurate={accurate} canToggle={canToggle}
          onClose={() => setOpenId(null)} onPatch={onPatch} setWebOff={setWebOff} onOp={onOp} onDelete={onDelete} />
      )}
      {bulkOpen && <BulkPaste products={products} stores={stores} storeId={storeId} role={role} onPatch={onPatch} onClose={() => setBulkOpen(false)} />}
    </div>
  );
}

type AccItem = { no: string; name: string; sameColor?: boolean };

/** Kode barang Accurate per warna. Warna tanpa kode stoknya tidak tersinkron (tampil habis di web). */
function AccurateCodes({ product, canEdit, onPatch }: { product: Product; canEdit: boolean; onPatch: Props['onPatch'] }) {
  const codes: Record<string, string> = product.rawProductData?.accurateCodes ?? {};
  const [editing, setEditing] = useState<string[]>([]);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [guesses, setGuesses] = useState<Record<string, { list: AccItem[]; guess: boolean }>>({});
  const [items, setItems] = useState<AccItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const missing = unlinkedColors(product.variants, product.rawProductData);
  const names = new Map((items ?? []).map((i) => [i.no, i.name]));

  // Tebakan kode dari sinkron terakhir (sama dengan daftar di Ringkasan).
  useEffect(() => {
    if (!canEdit || !missing.length) return;
    accurateStockApi({ action: 'status' })
      .then((d) => {
        const mine: Record<string, { list: AccItem[]; guess: boolean }> = {};
        for (const u of d.state?.unmatched ?? []) if (u.productId === product._id) mine[u.color] = { list: u.candidates ?? [], guess: Boolean(u.guess) };
        setGuesses(mine);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product._id, canEdit]);

  const loadItems = () => {
    if (items) return;
    setItems([]);
    accurateStockApi({ action: 'items' }).then((d) => setItems(d.items)).catch(() => setItems(null));
  };

  const link = async (color: string, code: string | null) => {
    setBusy(color);
    try {
      await accurateStockApi({ action: 'link', productId: product._id, color, code });
      const fresh = (await getDoc(doc(db, 'products', product._id))).data() ?? {};
      onPatch(product._id, { accurateCodes: fresh.accurateCodes ?? {}, stocks: fresh.stocks ?? {} });
      setEditing((e) => e.filter((c) => c !== color));
      PremiumToast.fire({ icon: 'success', title: code ? `${color} terhubung ke ${code}` : `${color} dilewati` });
    } catch (e) {
      PremiumAlert.fire({ title: 'Gagal', text: e instanceof Error ? e.message : 'Kode belum tersimpan.', icon: 'error' });
    } finally { setBusy(null); }
  };

  return (
    <section>
      <div className="pb-3 border-b border-black/10">
        <h3 className="text-sm font-medium text-black">Kode Accurate</h3>
        <p className="text-xs text-neutral-500 mt-1">Stok tiap warna diambil dari kode barang ini. Cukup dipasang sekali</p>
      </div>
      {product.variants.map((raw) => {
        const v = raw || 'Standard';
        const code = codes[v];
        const open = canEdit && (!code || editing.includes(v));
        const g = guesses[v];
        // Tebakan dengan warna lain tidak diisikan otomatis supaya tidak salah pasang.
        const top = g?.list[0];
        const pick = picks[v] ?? (top && top.sameColor !== false ? top.no : '');
        const options = [...(g?.list ?? []), ...(items ?? []).filter((i) => !g?.list.some((c) => c.no === i.no))];
        const pickName = g?.list.find((c) => c.no === pick)?.name ?? names.get(pick);
        const noColor = Boolean(g?.guess) && !g?.list.some((c) => c.sameColor !== false);
        return (
          <div key={v} className="py-3 border-b border-black/5">
            <div className="flex items-center justify-between gap-3 min-h-6">
              <span className="text-sm text-black">{v}</span>
              {code && !editing.includes(v) ? (
                <span className="flex items-center gap-3 text-xs text-neutral-500">
                  <span className="font-mono">{code === '-' ? 'Dilewati, tidak dijual lewat Accurate' : code}</span>
                  {canEdit && <button onClick={() => setEditing((e) => [...e, v])} className="underline underline-offset-4 hover:text-black">Ubah</button>}
                </span>
              ) : !code ? (
                <span className="text-xs text-amber-700">Belum terhubung</span>
              ) : null}
            </div>
            {open && (
              <div className="mt-2">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input list={`acc-${product._id}-${v}`} value={pick} onFocus={loadItems} disabled={!!busy}
                    onChange={(e) => setPicks((p) => ({ ...p, [v]: e.target.value }))}
                    placeholder="Ketik kode atau nama barang di Accurate" aria-label={`Kode Accurate ${v}`}
                    className="flex-1 min-w-0 h-9 px-3 border border-black/15 focus:border-black outline-none text-sm font-mono" />
                  <datalist id={`acc-${product._id}-${v}`}>
                    {options.map((i) => <option key={i.no} value={i.no}>{i.name}</option>)}
                  </datalist>
                  <div className="flex gap-2">
                    <button onClick={() => link(v, pick.trim())} disabled={!!busy || !pick.trim()} className="h-9 px-3 bg-black text-white text-xs font-medium disabled:opacity-40">
                      {busy === v ? 'Menyimpan' : 'Pasangkan'}
                    </button>
                    <button onClick={() => link(v, null)} disabled={!!busy} title="Warna ini tidak dijual lewat Accurate" className="h-9 px-3 border border-black/15 hover:border-black text-xs font-medium disabled:opacity-40">Lewati</button>
                    {code && <button onClick={() => setEditing((e) => e.filter((c) => c !== v))} disabled={!!busy} className="h-9 px-2 text-xs text-neutral-500 hover:text-black">Batal</button>}
                  </div>
                </div>
                <p className="text-xs text-neutral-500 mt-1 truncate">
                  {pickName ?? (noColor ? 'Warna ini sepertinya belum ada di Accurate. Lewati kalau memang tidak dijual' : items?.length === 0 ? 'Memuat daftar barang Accurate' : '')}
                </p>
              </div>
            )}
          </div>
        );
      })}
      {!canEdit && missing.length > 0 && <p className="pt-3 text-xs text-neutral-500">Minta admin memasangkan kode untuk warna yang belum terhubung</p>}
    </section>
  );
}

function ProductPanel({ product, stores, storeId, role, accurate, canToggle, onClose, onPatch, setWebOff, onOp, onDelete }: {
  product: Product; stores: Store[]; storeId: string; role: string; accurate: boolean; canToggle: boolean; onClose: () => void;
  onPatch: Props['onPatch']; setWebOff: (p: Product, next: string[]) => Promise<void>; onOp: Props['onOp']; onDelete: Props['onDelete'];
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<any[] | null | undefined>(undefined);
  const off = offColors(product.rawProductData);
  const allStores: Store[] = [{ id: 'gudang-utama', name: 'Gudang Utama' }, ...stores.filter((s) => s.id !== 'gudang-utama')];
  // Selain Superadmin hanya melihat dan mengubah stok lokasinya sendiri.
  const shown = role === 'SUPERADMIN' ? allStores : allStores.filter((s) => s.id === storeId);
  const changed = Object.keys(draft).length;
  const allOff = product.variants.every((v) => off.includes(v));

  const close = async () => {
    if (changed) {
      const ok = await PremiumConfirm.fire({ title: 'Buang perubahan?', text: `${changed} angka belum disimpan.`, icon: 'warning', confirmButtonText: 'Buang', cancelButtonText: 'Lanjut isi' });
      if (!ok.isConfirmed) return;
    }
    onClose();
  };

  const toggle = async (next: string[]) => {
    setBusy(true);
    try { await setWebOff(product, next); }
    catch { PremiumAlert.fire({ title: 'Gagal', text: 'Status web belum tersimpan.', icon: 'error' }); }
    finally { setBusy(false); }
  };

  const toggleHidden = async () => {
    const webHidden = !product.rawProductData?.webHidden;
    setBusy(true);
    try {
      await setDoc(doc(db, 'products', product._id), { webHidden }, { merge: true });
      onPatch(product._id, { webHidden });
    } catch { PremiumAlert.fire({ title: 'Gagal', text: 'Status web belum tersimpan.', icon: 'error' }); }
    finally { setBusy(false); }
  };

  const edit = (store: string, color: string, value: string) => {
    const key = JSON.stringify([store, color]);
    const next = { ...draft };
    if (value === '' || Number(value) === qtyOf(product, store, color)) delete next[key];
    else next[key] = value.replace(/\D/g, '');
    setDraft(next);
  };

  const fill = (color: string, value: string) => {
    const next = { ...draft };
    shown.forEach((s) => { next[JSON.stringify([s.id, color])] = value; });
    setDraft(next);
  };

  const askFill = async (color: string) => {
    const typed = window.prompt(`Isi semua lokasi untuk warna ${color} dengan angka:`);
    if (typed !== null && /^\d+$/.test(typed.trim())) fill(color, typed.trim());
  };

  const save = async () => {
    const stocks: Record<string, Record<string, number>> = {};
    for (const [key, value] of Object.entries(draft)) {
      const [store, color] = JSON.parse(key);
      (stocks[store] ??= {})[color] = Number(value);
    }
    setBusy(true);
    try {
      await saveStocks(product._id, stocks);
      onPatch(product._id, { stocks });
      setDraft({});
      PremiumToast.fire({ icon: 'success', title: `${changed} angka stok disimpan` });
    } catch {
      PremiumAlert.fire({ title: 'Gagal', text: 'Stok belum tersimpan.', icon: 'error' });
    } finally { setBusy(false); }
  };

  const loadHistory = async () => {
    setHistory(null);
    try {
      const snap = await getDocs(query(collection(db, 'stock_mutations'), where('productId', '==', product._id),
        where('type', 'in', ['SALE', 'POS_SALE']), orderBy('timestamp', 'desc'), limit(50)));
      setHistory(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    } catch { setHistory([]); }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={close}>
      <aside className="h-full w-full max-w-2xl bg-white flex flex-col shadow-xl" onClick={(e) => e.stopPropagation()} aria-label={product.name}>
        <header className="flex items-start gap-4 p-6 border-b border-black/10">
          <div className="flex-1 min-w-0">
            <h2 className="text-lg font-medium text-black leading-snug">{product.name}</h2>
            <p className="text-xs text-neutral-500 mt-1">{accurate ? 'Stok dari Accurate SIM, hanya bisa dilihat' : 'Ubah angka lalu simpan sekali'}</p>
          </div>
          <button onClick={close} aria-label="Tutup" className="p-1 text-neutral-500 hover:text-black"><X size={18} strokeWidth={1.5} /></button>
        </header>

        <div className="flex-1 overflow-y-auto p-6 space-y-8">
          <section className="flex items-center justify-between gap-4 pb-4 border-b border-black/10">
            <div>
              <h3 className="text-sm font-medium text-black">Tampil di web</h3>
              <p className="text-xs text-neutral-500 mt-1">Matikan untuk menyembunyikan produk dari daftar dan pencarian</p>
            </div>
            <Switch on={!product.rawProductData?.webHidden} disabled={busy || !canToggle} label="Tampil di web" onClick={toggleHidden} />
          </section>

          <section>
            <div className="flex items-center justify-between pb-3 border-b border-black/10">
              <div>
                <h3 className="text-sm font-medium text-black">Dijual di web</h3>
                <p className="text-xs text-neutral-500 mt-1">Dimatikan hanya di web. Stok dan kasir toko tidak berubah</p>
              </div>
              <label className="flex items-center gap-2 text-xs text-neutral-500">Semua warna
                <Switch on={!allOff} disabled={busy || !canToggle} label="Semua warna dijual di web" onClick={() => toggle(allOff ? [] : [...product.variants])} />
              </label>
            </div>
            {product.variants.map((v) => (
              <div key={v} className="flex items-center justify-between h-12 border-b border-black/5">
                <span className={`text-sm ${off.includes(v) ? 'text-neutral-400' : 'text-black'}`}>{v}</span>
                <Switch on={!off.includes(v)} disabled={busy || !canToggle} label={`${v} dijual di web`}
                  onClick={() => toggle(off.includes(v) ? off.filter((c) => c !== v) : [...off, v])} />
              </div>
            ))}
          </section>

          {accurate && <AccurateCodes product={product} canEdit={canToggle} onPatch={onPatch} />}

          <section>
            <h3 className="text-sm font-medium text-black mb-3">Stok per lokasi</h3>
            <div className="overflow-x-auto border border-black/10">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-black/10 text-xs text-neutral-500">
                    <th className="sticky left-0 bg-white text-left font-normal px-3 py-2">Lokasi</th>
                    {product.variants.map((v) => (
                      <th key={v} className="font-normal px-2 py-2 text-right align-bottom min-w-24">
                        {v}
                        {!accurate && shown.length > 1 && <button onClick={() => askFill(v)} className="block ml-auto text-neutral-400 hover:text-black underline underline-offset-2">isi semua</button>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.id} className="border-b last:border-b-0 border-black/5">
                      <th className={`sticky left-0 bg-white text-left font-normal px-3 py-1 whitespace-nowrap ${s.id === storeId ? 'text-black font-medium' : 'text-neutral-600'}`}>{s.name || s.id}</th>
                      {product.variants.map((v) => {
                        const key = JSON.stringify([s.id, v]);
                        const saved = qtyOf(product, s.id, v);
                        return (
                          <td key={v} className="px-2 py-1 text-right tabular-nums">
                            {accurate ? (
                              <span className={`block px-2 py-1 ${saved === 0 ? 'text-neutral-300' : 'text-black'}`}>{saved >= 9999 ? '∞' : saved}</span>
                            ) : (
                              <input inputMode="numeric" aria-label={`Stok ${v} di ${s.name || s.id}`} value={draft[key] ?? String(saved)}
                                onFocus={(e) => e.target.select()} onChange={(e) => edit(s.id, v, e.target.value)}
                                className={`w-20 h-8 px-2 text-right border outline-none focus:border-black ${key in draft ? 'border-black bg-amber-50' : 'border-black/10'}`} />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs">
              {!accurate && <button onClick={() => onOp('TRANSFER', product._id)} className="underline underline-offset-4 text-neutral-600 hover:text-black">Mutasi</button>}
              {!accurate && <button onClick={() => onOp('ADJUSTMENT', product._id)} className="underline underline-offset-4 text-neutral-600 hover:text-black">Koreksi stok</button>}
              <button onClick={loadHistory} className="underline underline-offset-4 text-neutral-600 hover:text-black">Riwayat terjual</button>
              {role === 'SUPERADMIN' && (
                <button onClick={() => onDelete(product._id, product.name)} className="ml-auto flex items-center gap-1 text-neutral-500 hover:text-red-700">
                  <Trash2 size={14} strokeWidth={1.5} />Hapus data stok
                </button>
              )}
            </div>
            {history === null && <p className="text-xs text-neutral-500">Memuat riwayat</p>}
            {history && history.length === 0 && <p className="text-xs text-neutral-500">Belum ada penjualan tercatat</p>}
            {history && history.map((m) => (
              <div key={m.id} className="flex justify-between gap-3 py-2 border-b border-black/5 text-xs">
                <span className="min-w-0 truncate text-black">{m.customerName || 'Guest'} <span className="text-neutral-500">{m.orderId}, {m.variant}{m.sn ? `, SN ${m.sn}` : ''}</span></span>
                <span className="shrink-0 text-neutral-500 tabular-nums">{m.timestamp ? new Date(m.timestamp).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}</span>
              </div>
            ))}
          </section>
        </div>

        {changed > 0 && (
          <footer className="flex items-center justify-between gap-3 p-4 border-t border-black/10">
            <span className="text-xs text-neutral-600 tabular-nums">{changed} angka diubah</span>
            <div className="flex gap-2">
              <button onClick={() => setDraft({})} className="h-10 px-4 text-sm text-neutral-600 hover:text-black">Batalkan</button>
              <button onClick={save} disabled={busy} className="h-10 px-6 bg-black text-white text-sm font-medium disabled:opacity-40">{busy ? 'Menyimpan' : 'Simpan'}</button>
            </div>
          </footer>
        )}
      </aside>
    </div>
  );
}

function BulkPaste({ products, stores, storeId, role, onPatch, onClose }: {
  products: Product[]; stores: Store[]; storeId: string; role: string; onPatch: Props['onPatch']; onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const allStores: Store[] = [{ id: 'gudang-utama', name: 'Gudang Utama' }, ...stores.filter((s) => s.id !== 'gudang-utama')];

  const parsed = text.split('\n').filter((l) => l.trim()).map((line, i) => {
    const [name = '', color = '', store = '', qty = ''] = line.split('\t').map((c) => c.trim());
    const p = products.find((x) => norm(x.name) === norm(name));
    const v = p?.variants.find((x) => norm(x) === norm(color));
    const s = allStores.find((x) => norm(x.name || x.id) === norm(store) || norm(x.id) === norm(store));
    const error = !p ? 'Produk tidak ditemukan' : !v ? 'Warna tidak ada' : !s ? 'Toko tidak ditemukan'
      : role !== 'SUPERADMIN' && s.id !== storeId ? 'Bukan lokasi Anda' : !/^\d+$/.test(qty) ? 'Jumlah harus angka' : '';
    return { i, name, color, store, qty, p, v, s, error };
  });
  const bad = parsed.filter((r) => r.error).length;

  const save = async () => {
    const byProduct: Record<string, Record<string, Record<string, number>>> = {};
    parsed.forEach((r) => { ((byProduct[r.p!._id] ??= {})[r.s!.id] ??= {})[r.v!] = Number(r.qty); });
    setBusy(true);
    try {
      for (const [id, stocks] of Object.entries(byProduct)) {
        await saveStocks(id, stocks);
        onPatch(id, { stocks });
      }
      PremiumToast.fire({ icon: 'success', title: `${parsed.length} baris stok disimpan` });
      onClose();
    } catch {
      PremiumAlert.fire({ title: 'Gagal', text: 'Sebagian baris mungkin belum tersimpan. Aman untuk disimpan ulang.', icon: 'error' });
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30">
      <aside className="h-full w-full max-w-2xl bg-white flex flex-col shadow-xl" aria-label="Isi stok massal">
        <header className="flex items-start gap-4 p-6 border-b border-black/10">
          <div className="flex-1">
            <h2 className="text-lg font-medium text-black">Isi stok massal</h2>
            <p className="text-xs text-neutral-500 mt-1">Salin 4 kolom dari Excel: Produk, Warna, Toko, Jumlah. Jumlah menggantikan stok lama</p>
          </div>
          <button onClick={onClose} aria-label="Tutup" className="p-1 text-neutral-500 hover:text-black"><X size={18} strokeWidth={1.5} /></button>
        </header>
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} aria-label="Tempel data dari Excel"
            placeholder="Tempel di sini" className="w-full border border-black/15 focus:border-black outline-none p-3 text-xs font-mono" />
          {parsed.length > 0 && (
            <table className="w-full text-xs">
              <tbody>
                {parsed.map((r) => (
                  <tr key={r.i} className="border-b border-black/5">
                    <td className="py-2 pr-3 text-black">{r.p?.name || r.name}</td>
                    <td className="py-2 pr-3">{r.v || r.color}</td>
                    <td className="py-2 pr-3">{r.s?.name || r.store}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{!r.error && <span className="text-neutral-400">{qtyOf(r.p!, r.s!.id, r.v!)} → </span>}{r.qty}</td>
                    <td className="py-2 text-red-700">{r.error}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <footer className="flex items-center justify-between gap-3 p-4 border-t border-black/10">
          <span className={`text-xs tabular-nums ${bad ? 'text-red-700' : 'text-neutral-600'}`}>{bad ? `${bad} baris bermasalah, perbaiki dulu` : `${parsed.length} baris siap`}</span>
          <button onClick={save} disabled={busy || bad > 0 || parsed.length === 0} className="h-10 px-6 bg-black text-white text-sm font-medium disabled:opacity-40">{busy ? 'Menyimpan' : 'Simpan'}</button>
        </footer>
      </aside>
    </div>
  );
}
