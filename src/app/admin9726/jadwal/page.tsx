"use client";

import { useCallback, useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { auth } from '@/lib/firebase';

type Row = {
  id: string; token: string; status: string; type: string; customerName: string; address: string | null;
  preferredDate: string | null; preferredTime: string | null; adminNote: string | null; createdAt: string;
  job: { code: string; status: string; firstDate?: string | null; startTime?: string | null; endTime?: string | null; technicians?: string[] } | null;
};
type DayLoad = { date: string; free: number; total: number; holiday: string | null };

// Sama dengan JOB_TYPES, JOB_STATUS & TIME_PREFERENCES di penawaran (src/lib/schedule.ts).
const TYPES: Record<string, string> = { SURVEY: 'Survey', MEETING: 'Meeting', PASANG: 'Pasang', KOMPLAIN: 'Komplain', SUPERVISI: 'Supervisi / training', SETTING: 'Setting', KIRIM: 'Kirim barang' };
const JOB: Record<string, string> = { TENTATIVE: 'Tentatif', SCHEDULED: 'Terjadwal', CONFIRMED: 'Dikonfirmasi', ONGOING: 'Dikerjakan', PAUSED: 'Ditunda', DONE: 'Selesai', CANCELLED: 'Batal' };
const REQUEST: Record<string, string> = { PENDING: 'Menunggu admin', SCHEDULED: 'Dijadwalkan', REJECTED: 'Ditolak' };
const TIMES = ['Pagi (08:00–12:00)', 'Siang (13:00–17:00)', 'Seharian (08:00–17:00)', 'Malam (18:00–21:00)'];

const primary = 'h-11 px-5 bg-black text-white text-sm font-medium disabled:opacity-30';
const field = 'w-full h-11 border border-neutral-300 px-3 text-base sm:text-sm bg-white outline-none focus:border-black';
const day = (v: string) => new Date(v).toLocaleDateString('id-ID', { weekday: 'short', day: 'numeric', month: 'short' });

async function api<T>(body: Record<string, unknown>): Promise<{ data: T; statusBase: string }> {
  await auth.authStateReady();
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch('/api/jadwal', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!json?.ok) throw new Error(json?.error || 'Gagal terhubung.');
  return json;
}
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function JadwalPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [statusBase, setStatusBase] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    api<Row[]>({ action: 'list' })
      .then((r) => { setRows(r.data); setStatusBase(r.statusBase); setError(''); })
      .catch((e) => { setRows([]); setError(message(e)); });
  }, []);
  useEffect(() => { load(); }, [load]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 pb-28 space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="text-2xl font-semibold tracking-tight">Jadwal teknisi</h1>
          <p className="mt-1 text-sm text-neutral-500">Ajukan survey atau pemasangan. Tanggal dan teknisi ditetapkan admin.</p>
        </div>
        <button className={primary} onClick={() => setAdding(true)}>Ajukan jadwal</button>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!rows ? <p className="text-sm text-neutral-500">Memuat…</p> : rows.length === 0 && !error ? <p className="text-sm text-neutral-500">Belum ada pengajuan.</p> : (
        <ul className="border-t border-neutral-200">
          {rows.map((r) => (
            <li key={r.id} className="border-b border-neutral-200 py-3">
              <a href={`${statusBase}${r.token}`} target="_blank" rel="noreferrer" className="flex items-start gap-3 hover:bg-neutral-50">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{r.customerName} <span className="font-normal text-neutral-500">· {TYPES[r.type] ?? r.type}</span></span>
                  {r.address && <span className="block truncate text-xs text-neutral-500">{r.address}</span>}
                  <span className="block text-xs">
                    {r.job?.firstDate
                      ? `${day(r.job.firstDate)}${r.job.startTime ? `, ${r.job.startTime}–${r.job.endTime}` : ''}${r.job.technicians?.length ? ` · ${r.job.technicians.join(', ')}` : ''}`
                      : r.status === 'REJECTED' ? (r.adminNote ? `Alasan: ${r.adminNote}` : '')
                      : `Usulan ${r.preferredDate ? day(r.preferredDate) : 'tanggal bebas'}${r.preferredTime ? ` · ${r.preferredTime}` : ''}`}
                  </span>
                </span>
                <span className={`shrink-0 text-xs ${r.status === 'REJECTED' ? 'text-red-600' : 'text-neutral-600'}`}>{r.job ? JOB[r.job.status] ?? r.job.status : REQUEST[r.status] ?? r.status}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {adding && <RequestPanel onClose={() => setAdding(false)} onSent={() => { setAdding(false); load(); }} />}
    </div>
  );
}

const empty = { type: '', division: 'CE', requesterPhone: '', customerName: '', customerPhone: '', address: '', preferredDate: '', preferredTime: '', durationDays: 1, techCount: 1, notes: '' };

function Label({ text, children }: { text: string; children: React.ReactNode }) {
  return <label className="block space-y-1"><span className="text-xs text-neutral-500">{text}</span>{children}</label>;
}

function RequestPanel({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [v, setV] = useState(empty);
  const [items, setItems] = useState<{ name: string; qty: number }[]>([]);
  const [load, setLoad] = useState<DayLoad[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof empty>(k: K, value: (typeof empty)[K]) => setV((old) => ({ ...old, [k]: value }));

  useEffect(() => { api<DayLoad[]>({ action: 'load' }).then((r) => setLoad(r.data)).catch(() => {}); }, []);
  const picked = load.find((l) => l.date === v.preferredDate);
  const ready = v.type && v.customerName.trim() && v.customerPhone.trim() && v.address.trim();

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await api<{ ok: boolean; error?: string }>({ action: 'create', input: { ...v, items: items.filter((i) => i.name.trim()).map((i) => ({ ...i, unit: 'unit' })) } });
      if (data.ok) { toast.success('Pengajuan terkirim'); return onSent(); }
      setError(data.error || 'Gagal mengirim.');
    } catch (err) {
      setError(message(err));
    }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
      <form onSubmit={send} className="flex h-full w-full max-w-md flex-col bg-white">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <h2 className="text-lg font-semibold">Ajukan jadwal</h2>
          <button type="button" aria-label="Tutup" className="p-2" onClick={onClose}><X size={18} strokeWidth={1.5} /></button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(TYPES).map(([k, label]) => (
              <button type="button" key={k} aria-pressed={v.type === k} onClick={() => set('type', k)} className={`h-11 border text-sm ${v.type === k ? 'border-black bg-black text-white' : 'border-neutral-300'}`}>{label}</button>
            ))}
          </div>
          <Label text="Divisi speaker"><select className={field} value={v.division} onChange={(e) => set('division', e.target.value)}><option value="CE">CE</option><option value="PRO">PRO</option></select></Label>
          <Label text="Nama customer"><input className={field} value={v.customerName} onChange={(e) => set('customerName', e.target.value)} /></Label>
          <Label text="No. HP customer"><input className={field} inputMode="tel" value={v.customerPhone} onChange={(e) => set('customerPhone', e.target.value)} /></Label>
          <Label text="Alamat lokasi"><textarea rows={2} className={`${field} !h-auto py-2`} value={v.address} onChange={(e) => set('address', e.target.value)} /></Label>
          <Label text="Usulan tanggal (boleh kosong)"><input type="date" className={field} min={load[0]?.date} value={v.preferredDate} onChange={(e) => set('preferredDate', e.target.value)} /></Label>
          {picked && <p className="-mt-2 text-xs text-neutral-500">{picked.holiday ? `Libur ${picked.holiday}` : picked.free === 0 ? 'Teknisi penuh, kemungkinan digeser' : `${picked.free} dari ${picked.total} teknisi masih kosong`}</p>}
          <Label text="Jam"><select className={field} value={v.preferredTime} onChange={(e) => set('preferredTime', e.target.value)}><option value="">Bebas</option>{TIMES.map((t) => <option key={t}>{t}</option>)}</select></Label>
          <div className="grid grid-cols-2 gap-2">
            <Label text="Lama kerja (hari)"><input type="number" min={1} max={30} className={field} value={v.durationDays} onChange={(e) => set('durationDays', Number(e.target.value))} /></Label>
            <Label text="Butuh teknisi (orang)"><input type="number" min={1} max={10} className={field} value={v.techCount} onChange={(e) => set('techCount', Number(e.target.value))} /></Label>
          </div>
          <Label text="No. WhatsApp kamu"><input className={field} inputMode="tel" value={v.requesterPhone} onChange={(e) => set('requesterPhone', e.target.value)} /></Label>
          <Label text="Catatan untuk teknisi"><textarea rows={2} className={`${field} !h-auto py-2`} value={v.notes} onChange={(e) => set('notes', e.target.value)} /></Label>
          <div className="space-y-2">
            <span className="text-xs text-neutral-500">Barang yang dibawa / dikirim</span>
            {items.map((it, i) => (
              <div key={i} className="flex gap-2">
                <input aria-label="Nama barang" placeholder="Nama barang" className={field} value={it.name} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <input aria-label="Jumlah" type="number" min={1} className={`${field} !w-20`} value={it.qty} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) } : x)))} />
                <button type="button" aria-label="Hapus barang" className="p-2" onClick={() => setItems(items.filter((_, j) => j !== i))}><X size={16} strokeWidth={1.5} /></button>
              </div>
            ))}
            <button type="button" className="flex items-center gap-1 text-sm underline underline-offset-4" onClick={() => setItems([...items, { name: '', qty: 1 }])}><Plus size={14} strokeWidth={1.5} />Tambah barang</button>
          </div>
        </div>
        <div className="border-t border-neutral-200 p-4">
          {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
          <button className={`${primary} w-full`} disabled={!ready || busy}>{busy ? 'Mengirim…' : 'Kirim pengajuan'}</button>
        </div>
      </form>
    </div>
  );
}
