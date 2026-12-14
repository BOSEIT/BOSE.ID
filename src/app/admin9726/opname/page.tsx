"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Camera, ChevronRight, Download, X } from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { auth } from '@/lib/firebase';

type Company = 'SIM' | 'PAI';
type Category = 'CE' | 'PSD' | 'ALL';
type Item = { no: string; name: string; qty: number; sn: boolean };
type Scan = { id: string; input: string; itemNo: string | null; itemName: string | null; serial: string | null; qty: number; rejectReason: string | null; byName: string; createdAt: string };
type Summary = { id: string; company: Company; category: Category; warehouse: string; status: string; note: string | null; createdBy: string; createdAt: string; finishedAt: string | null; sysTotal: number; scanned: number; anomaly: { hasAnomaly: boolean; summaryText: string | null } };
type Detail = Omit<Summary, 'sysTotal' | 'scanned'> & { items: Item[]; scans: Scan[] };
type SubmitResult = { ok: true; kind: 'serial'; item: Item; serial: string } | { ok: true; kind: 'needQty'; item: Item } | { ok: false; reason: string; transient?: boolean };

const CATEGORY: Record<Category, string> = { CE: 'CE', PSD: 'PRO', ALL: 'CE + PRO' };
const date = (iso: string) => new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const time = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

const primary = 'h-11 px-5 bg-black text-white text-sm font-medium disabled:opacity-30';
const secondary = 'h-11 px-4 border border-neutral-300 text-sm flex items-center justify-center gap-2 hover:border-black disabled:opacity-30';
const field = 'h-11 border border-neutral-300 px-3 text-base sm:text-sm bg-white outline-none focus:border-black';

async function api<T>(body: Record<string, unknown>): Promise<{ data: T; mine?: string | null }> {
  await auth.authStateReady();
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch('/api/opname', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!json?.ok) throw new Error(json?.error || 'Gagal terhubung.');
  return json;
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="flex flex-wrap border-b border-neutral-200">
      {options.map(([v, label]) => (
        <button key={v} onClick={() => onChange(v)} className={`h-10 px-3 text-sm -mb-px border-b-2 ${value === v ? 'border-black text-black' : 'border-transparent text-neutral-500'}`}>{label}</button>
      ))}
    </div>
  );
}

export default function OpnamePage() {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 pb-28">
      {openId ? <Session id={openId} onBack={() => setOpenId(null)} /> : <List onOpen={setOpenId} />}
    </div>
  );
}

function List({ onOpen }: { onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<Summary[] | null>(null);
  const [warehouses, setWarehouses] = useState<Record<Company, string[]>>({ SIM: [], PAI: [] });
  const [company, setCompany] = useState<Company>('SIM');
  const [category, setCategory] = useState<Category>('CE');
  const [warehouse, setWarehouse] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Summary[]>({ action: 'list' }).then((r) => setRows(r.data)).catch((e) => { setRows([]); setError(message(e)); });
    api<Record<Company, string[]>>({ action: 'warehouses' })
      .then((r) => {
        setWarehouses(r.data);
        if (r.mine && r.data.SIM.includes(r.mine)) setWarehouse(r.mine);
      })
      .catch((e) => setError(message(e)));
  }, []);

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await api<{ ok: true; id: string } | { ok: false; error: string }>({ action: 'start', company, warehouse, category });
      if (data.ok) onOpen(data.id);
      else setError(data.error);
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Stock opname</h1>
        <p className="mt-1 text-sm text-neutral-500">Hitung barang fisik, bandingkan dengan Accurate. Koreksi selisih tetap di Accurate.</p>
      </div>

      <section className="border border-neutral-200 p-4 space-y-3">
        <Tabs value={company} onChange={(v) => { setCompany(v); setWarehouse(''); }} options={[['SIM', 'SIM'], ['PAI', 'PAI']]} />
        <div className="grid gap-2 sm:grid-cols-[1fr_140px_auto]">
          <select aria-label="Gudang" className={field} value={warehouse} onChange={(e) => setWarehouse(e.target.value)}>
            <option value="">{warehouses[company].length ? 'Pilih gudang' : 'Memuat gudang…'}</option>
            {warehouses[company].map((w) => <option key={w} value={w}>{w}</option>)}
          </select>
          <select aria-label="Kategori" className={field} value={category} onChange={(e) => setCategory(e.target.value as Category)}>
            {(Object.keys(CATEGORY) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY[c]}</option>)}
          </select>
          <button className={primary} disabled={!warehouse || busy} onClick={start}>{busy ? 'Memuat stok…' : 'Mulai'}</button>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </section>

      <section>
        <h2 className="mb-2 text-sm font-medium">Riwayat</h2>
        {!rows ? <p className="text-sm text-neutral-500">Memuat…</p> : rows.length === 0 ? <p className="text-sm text-neutral-500">Belum ada stock opname.</p> : (
          <ul className="border-t border-neutral-200">
            {rows.map((o) => (
              <li key={o.id} className="border-b border-neutral-200">
                <button onClick={() => onOpen(o.id)} className="flex w-full items-center gap-3 py-3 text-left hover:bg-neutral-50">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{o.warehouse} <span className="font-normal text-neutral-500">· {o.company} · {CATEGORY[o.category]}</span></span>
                    <span className="block text-xs text-neutral-500">{date(o.createdAt)} · {o.createdBy} · sistem {o.sysTotal}, terhitung {o.scanned}</span>
                    {o.anomaly.hasAnomaly && <span className="block text-xs text-red-600">{o.anomaly.summaryText}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-neutral-500">{o.status === 'DONE' ? 'Selesai' : 'Berjalan'}</span>
                  <ChevronRight size={16} strokeWidth={1.5} className="shrink-0 text-neutral-400" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

type View = 'selisih' | 'belum' | 'klop' | 'semua' | 'riwayat';

function Session({ id, onBack }: { id: string; onBack: () => void }) {
  const [opname, setOpname] = useState<Detail | null>(null);
  const [loadError, setLoadError] = useState('');
  const [text, setText] = useState('');
  const [flash, setFlash] = useState<{ ok: boolean; title: string; sub?: string } | null>(null);
  const [qtyItem, setQtyItem] = useState<Item | null>(null);
  const [qty, setQty] = useState('1');
  const [view, setView] = useState<View>('selisih');
  const [search, setSearch] = useState('');
  const [note, setNote] = useState<string | null>(null); // null = belum diubah di layar ini
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    try {
      const { data } = await api<Detail | null>({ action: 'get', id });
      if (!data) return setLoadError('Opname tidak ditemukan.');
      setOpname(data);
      setLoadError('');
    } catch (e) {
      setLoadError(message(e));
    }
  }, [id]);

  const open = opname?.status === 'OPEN';
  // Staf lain bisa scan di sesi yang sama; segarkan berkala selama tab terlihat.
  useEffect(() => {
    reload();
    const t = setInterval(() => { if (!document.hidden) reload(); }, 12000);
    return () => clearInterval(t);
  }, [reload]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (e) {
      toast.error(message(e));
    }
    setBusy(false);
    setTimeout(() => inputRef.current?.focus(), 30);
  };

  const submit = (value: string) => {
    const input = value.trim();
    if (!input) return;
    run(async () => {
      const { data: r } = await api<SubmitResult>({ action: 'submit', id, input });
      setText('');
      if (!r.ok) {
        setFlash({ ok: false, title: r.transient ? 'Accurate sedang sibuk, scan ulang' : 'Ditolak', sub: r.reason });
        navigator.vibrate?.(200);
      } else if (r.kind === 'serial') {
        setFlash({ ok: true, title: r.item.name, sub: `Nomor seri ${r.serial}` });
      } else {
        setQtyItem(r.item);
        setQty('1');
      }
    });
  };

  const pick = (it: Item) => {
    setText('');
    if (it.sn) return setFlash({ ok: false, title: it.name, sub: 'Barang ini pakai nomor seri, scan satu per satu.' });
    setQtyItem(it);
    setQty('1');
  };

  const saveQty = () => {
    if (!qtyItem || !Number(qty)) return;
    run(async () => {
      const { data } = await api<{ ok: boolean; error?: string }>({ action: 'count', id, itemNo: qtyItem.no, qty: Number(qty) });
      setFlash(data.ok ? { ok: true, title: qtyItem.name, sub: `${qty} dihitung` } : { ok: false, title: 'Gagal', sub: data.error });
      setQtyItem(null);
    });
  };

  const rows = useMemo(() => {
    if (!opname) return [];
    const counted = new Map<string, number>();
    for (const s of opname.scans) if (!s.rejectReason && s.itemNo) counted.set(s.itemNo, (counted.get(s.itemNo) ?? 0) + s.qty);
    return opname.items
      .map((it) => ({ ...it, scanned: counted.get(it.no) ?? 0 }))
      .filter((r) => r.qty !== 0 || r.scanned !== 0)
      .map((r) => ({ ...r, diff: r.scanned - r.qty }));
  }, [opname]);

  const back = <button onClick={onBack} className="flex items-center gap-1 text-sm text-neutral-500 hover:text-black"><ArrowLeft size={16} strokeWidth={1.5} />Daftar opname</button>;
  if (!opname) return <div className="space-y-4">{back}<p className="text-sm text-neutral-500">{loadError || 'Memuat…'}</p></div>;

  const sys = rows.reduce((n, r) => n + r.qty, 0);
  const scanned = rows.reduce((n, r) => n + r.scanned, 0);
  const by = {
    selisih: rows.filter((r) => r.diff !== 0),
    belum: rows.filter((r) => r.scanned === 0 && r.qty > 0),
    klop: rows.filter((r) => r.diff === 0),
    semua: rows,
  };
  const q = search.trim().toLowerCase();
  const shown = view === 'riwayat' ? [] : by[view].filter((r) => !q || r.name.toLowerCase().includes(q) || r.no.toLowerCase().includes(q));
  const term = text.trim().toLowerCase();
  const suggestions = term.length >= 2 ? opname.items.filter((i) => i.name.toLowerCase().includes(term) || i.no.toLowerCase().includes(term)).slice(0, 6) : [];

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const rekap = XLSX.utils.aoa_to_sheet([
      ['Stock opname', `Gudang ${opname.warehouse} · Accurate ${opname.company} · ${CATEGORY[opname.category]}`],
      ['Mulai', `${date(opname.createdAt)} oleh ${opname.createdBy}`],
      ['Status', opname.status === 'DONE' ? `Selesai ${opname.finishedAt ? date(opname.finishedAt) : ''}` : 'Masih berjalan'],
      ['Kejanggalan / Status Stok', opname.anomaly.hasAnomaly ? `ADA KEJANGGALAN: ${opname.anomaly.summaryText}` : 'Sesuai sistem Accurate'],
      ['Catatan Opname', opname.note ?? '-'],
      [],
      ['Kode barang', 'Nama barang', 'Pakai nomor seri', 'Qty sistem', 'Qty hasil scan', 'Selisih'],
      ...rows.map((r) => [r.no, r.name, r.sn ? 'Ya' : 'Tidak', r.qty, r.scanned, r.diff]),
      [],
      ['', 'TOTAL', '', sys, scanned, scanned - sys],
    ]);
    rekap['!cols'] = [{ wch: 18 }, { wch: 60 }, { wch: 16 }, { wch: 11 }, { wch: 15 }, { wch: 9 }];
    XLSX.utils.book_append_sheet(wb, rekap, 'Rekap');
    const scans = [...opname.scans].reverse();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Kode barang', 'Nama barang', 'Nomor seri', 'Qty', 'Oleh', 'Waktu'], ...scans.filter((s) => !s.rejectReason).map((s) => [s.itemNo, s.itemName, s.serial ?? '', s.qty, s.byName, new Date(s.createdAt).toLocaleString('id-ID')])]), 'Hasil scan');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Isian / nomor seri', 'Alasan ditolak', 'Barang', 'Oleh', 'Waktu'], ...scans.filter((s) => s.rejectReason).map((s) => [s.input, s.rejectReason, s.itemName ?? '', s.byName, new Date(s.createdAt).toLocaleString('id-ID')])]), 'Ditolak');
    XLSX.writeFile(wb, `Stock_Opname_${opname.company}_${opname.warehouse}_${CATEGORY[opname.category].replace(/\W+/g, '')}_${opname.createdAt.slice(0, 10)}.xlsx`);
  };

  const finish = () => {
    if (!confirm(opname.anomaly.hasAnomaly ? `Ada selisih: ${opname.anomaly.summaryText}. Akan ditandai ke Admin. Selesaikan?` : 'Semua sesuai. Selesaikan opname?')) return;
    run(async () => { await api({ action: 'status', id, done: true, note: note ?? opname.note ?? '' }); });
  };

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-neutral-500">{opname.company} · {CATEGORY[opname.category]} · {date(opname.createdAt)}</p>
          <h1 className="text-2xl font-semibold tracking-tight">Gudang {opname.warehouse}</h1>
        </div>
        <button className={secondary} onClick={exportExcel}><Download size={16} strokeWidth={1.5} />Excel</button>
        {open
          ? <button className={primary} disabled={busy} onClick={finish}>Selesai opname</button>
          : <button className={secondary} disabled={busy} onClick={() => run(async () => { await api({ action: 'status', id, done: false }); })}>Buka lagi</button>}
      </div>
      {loadError && <p className="text-sm text-red-600">{loadError}</p>}

      <div className="grid grid-cols-3 border border-neutral-200">
        {([['Sistem', sys], ['Terhitung', scanned], ['Selisih', scanned - sys]] as const).map(([label, n]) => (
          <div key={label} className="border-r border-neutral-200 p-4 last:border-0">
            <p className="text-xs text-neutral-500">{label}</p>
            <p className={`text-2xl font-semibold tabular-nums ${label === 'Selisih' && n !== 0 ? 'text-red-600' : ''}`}>{label === 'Selisih' && n > 0 ? '+' : ''}{n}</p>
          </div>
        ))}
      </div>

      {open && (
        <section className="space-y-3">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(text); }}>
            <input ref={inputRef} autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-label="Nomor seri atau nama barang"
              className={`${field} min-w-0 flex-1`} placeholder="Scan nomor seri atau cari barang" value={text} onChange={(e) => setText(e.target.value)} />
            <CameraButton onOpen={() => setCamera(true)} />
            <button className={primary} disabled={!text.trim() || busy}>{busy ? 'Cek…' : 'Cek'}</button>
          </form>
          {suggestions.length > 0 && (
            <ul className="border border-neutral-200">
              {suggestions.map((it) => (
                <li key={it.no} className="border-b border-neutral-100 last:border-0">
                  <button onClick={() => pick(it)} className="w-full px-3 py-2 text-left hover:bg-neutral-50">
                    <span className="block text-sm">{it.name}</span>
                    <span className="block text-xs text-neutral-500">{it.no} · sistem {it.qty}{it.sn ? ' · pakai nomor seri' : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {qtyItem && (
            <div className="flex flex-wrap items-center gap-2 border border-black p-3">
              <span className="min-w-0 flex-1 text-sm">{qtyItem.name}</span>
              <input type="number" inputMode="numeric" autoFocus aria-label="Jumlah" className={`${field} w-24 text-right`} value={qty} onChange={(e) => setQty(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveQty()} />
              <button className={primary} disabled={busy || !Number(qty)} onClick={saveQty}>Tambah</button>
              <button aria-label="Batal" className="p-2" onClick={() => setQtyItem(null)}><X size={16} strokeWidth={1.5} /></button>
            </div>
          )}
          {flash && (
            <p role="status" className={`border-l-2 py-1 pl-3 text-sm ${flash.ok ? 'border-black' : 'border-red-600 text-red-600'}`}>
              <span className="block font-medium">{flash.title}</span>{flash.sub}
            </p>
          )}
        </section>
      )}

      <section className="space-y-2">
        <label htmlFor="note" className="text-sm font-medium">Catatan / penjelasan selisih</label>
        <textarea id="note" rows={2} className={`${field} !h-auto w-full py-2`} value={note ?? opname.note ?? ''} onChange={(e) => setNote(e.target.value)} />
        {note !== null && note !== (opname.note ?? '') && (
          <button className={secondary} disabled={busy} onClick={() => run(async () => { await api({ action: 'note', id, note }); toast.success('Catatan disimpan'); })}>Simpan catatan</button>
        )}
      </section>

      <section className="space-y-3">
        <Tabs value={view} onChange={setView} options={[['selisih', `Selisih ${by.selisih.length}`], ['belum', `Belum ${by.belum.length}`], ['klop', `Klop ${by.klop.length}`], ['semua', `Semua ${rows.length}`], ['riwayat', 'Riwayat']]} />
        {view === 'riwayat' ? (
          <ul>
            {opname.scans.length === 0 && <li className="py-8 text-center text-sm text-neutral-500">Belum ada scan.</li>}
            {opname.scans.map((s) => (
              <li key={s.id} className="flex items-start gap-3 border-b border-neutral-100 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{s.itemName ?? s.input}</span>
                  <span className="block text-xs text-neutral-500">{s.serial ?? (s.rejectReason ? s.input : `${s.qty} unit`)} · {s.byName} · {time(s.createdAt)}</span>
                  {s.rejectReason && <span className="block text-xs text-red-600">{s.rejectReason}</span>}
                </span>
                {open && !s.rejectReason && <button aria-label="Batalkan hitungan" className="p-2" onClick={() => run(async () => { await api({ action: 'removeScan', scanId: s.id }); })}><X size={16} strokeWidth={1.5} /></button>}
              </li>
            ))}
          </ul>
        ) : (
          <>
            <input aria-label="Filter barang" className={`${field} w-full`} placeholder="Filter daftar barang" value={search} onChange={(e) => setSearch(e.target.value)} />
            <table className="w-full table-fixed text-sm">
              <thead><tr className="border-b border-neutral-300 text-left text-xs text-neutral-500"><th className="py-2 font-normal">Barang</th><th className="w-14 text-right font-normal">Sistem</th><th className="w-12 text-right font-normal">Scan</th><th className="w-14 text-right font-normal">Selisih</th></tr></thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={4} className="py-8 text-center text-neutral-500">Tidak ada barang.</td></tr>}
                {shown.map((r) => (
                  <tr key={r.no} className="border-b border-neutral-100">
                    <td className="py-2 pr-2">
                      <span className="block break-words">{r.name}</span>
                      <span className="text-xs text-neutral-500">{r.no}{r.sn ? ' · SN' : ''}</span>
                      {open && !r.sn && <button className="ml-2 text-xs underline underline-offset-4" onClick={() => { setQtyItem(r); setQty(r.diff < 0 ? String(-r.diff) : '1'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Hitung</button>}
                    </td>
                    <td className="text-right tabular-nums text-neutral-500">{r.qty}</td>
                    <td className="text-right tabular-nums">{r.scanned}</td>
                    <td className={`text-right tabular-nums ${r.diff ? 'text-red-600' : ''}`}>{r.diff > 0 ? '+' : ''}{r.diff}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <button
        className="text-sm text-red-600 underline underline-offset-4"
        onClick={async () => {
          if (!confirm(`Hapus opname gudang ${opname.warehouse} beserta semua hasil scan?`)) return;
          try { await api({ action: 'delete', id }); onBack(); } catch (e) { toast.error(message(e)); }
        }}
      >Hapus opname ini</button>

      {camera && <CameraScanner onClose={() => setCamera(false)} onCode={(code) => { setCamera(false); submit(code); }} />}
    </div>
  );
}

type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
const detectorCtor = () => (typeof window !== 'undefined' ? (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector : undefined);
const noSubscribe = () => () => {};

/** Tombol kamera hanya muncul di browser yang bisa membaca barcode (Chrome Android, Edge). */
function CameraButton({ onOpen }: { onOpen: () => void }) {
  const supported = useSyncExternalStore(noSubscribe, () => Boolean(detectorCtor()), () => false);
  if (!supported) return null;
  return <button type="button" className={secondary} aria-label="Scan pakai kamera" onClick={onOpen}><Camera size={16} strokeWidth={1.5} /></button>;
}

function CameraScanner({ onClose, onCode }: { onClose: () => void; onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const codeRef = useRef(onCode);
  useEffect(() => { codeRef.current = onCode; });

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    const Ctor = detectorCtor();
    if (!Ctor) return;
    const detector = new Ctor({ formats: ['code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'qr_code', 'data_matrix'] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stop || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        while (!stop) {
          const found = await detector.detect(video.current).catch(() => []);
          if (found[0]?.rawValue) { stop = true; codeRef.current(found[0].rawValue); break; }
          await new Promise((r) => setTimeout(r, 200));
        }
      } catch {
        setError('Kamera tidak bisa dibuka. Izinkan akses kamera, atau ketik manual.');
      }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black p-4">
      <div className="flex items-center justify-between text-white">
        <p className="text-sm">Arahkan kamera ke barcode nomor seri</p>
        <button onClick={onClose} aria-label="Tutup kamera" className="p-2"><X size={20} strokeWidth={1.5} /></button>
      </div>
      <video ref={video} className="mt-4 min-h-0 flex-1 object-cover" playsInline muted />
      {error && <p className="mt-3 text-sm text-white">{error}</p>}
    </div>
  );
}
