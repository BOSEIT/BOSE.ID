"use client";

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { onAuthStateChanged } from 'firebase/auth';
import { ArrowUpRight, Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { auth } from '@/lib/firebase';
import { FLOW, STATUS_LABEL, type Action, type Replacement, type Status } from '@/lib/replacement';

type Item = Replacement & { actions: Action[] };
type Data = { enabled: boolean; items: Item[]; canSetEmail: boolean; warehouseEmails: string[] | null };

async function api(init?: Record<string, unknown>) {
  const res = await fetch('/api/admin/replacement', {
    method: init ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` },
    body: init ? JSON.stringify(init) : undefined,
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!data.ok) throw new Error(data.error || 'Gagal.');
  return data;
}

const waktu = (ms: number) => new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const tanggal = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const needsMe = (r: Item) => r.actions.some((a) => a === 'verify' || a === 'approve' || a === 'ship' || a === 'receive');
const warrantyText = (w: Replacement['warranty']) =>
  !w ? 'Garansi belum dicek' : w.status === 'ACTIVE' ? `Masih garansi s.d. ${tanggal(w.until!)}` : w.status === 'EXPIRED' ? 'Garansi sudah lewat' : 'SN tidak ketemu di Accurate';

const input = 'w-full h-11 px-3 rounded-xl border border-black/20 focus:border-black outline-none text-[16px] md:text-[14px] font-medium bg-white';
const btn = 'min-h-[44px] px-5 rounded-full text-[13px] font-bold border border-black disabled:opacity-40 cursor-pointer disabled:cursor-default';
const solid = `${btn} bg-black text-white hover:bg-neutral-800`;
const ghost = `${btn} bg-white text-black hover:bg-black/5`;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="block mb-1.5 text-[12px] font-bold text-neutral-600">{label}</span>{children}</label>;
}

function Drawer({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] bg-black/40" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="absolute right-0 top-0 h-dvh w-full sm:w-[520px] bg-white flex flex-col shadow-2xl animate-in slide-in-from-right duration-200">
        <div className="shrink-0 flex items-start justify-between gap-3 px-5 py-4 border-b-2 border-black">
          <div className="min-w-0">
            <h2 className="text-[20px] font-extrabold tracking-tight">{title}</h2>
            {subtitle && <p className="text-[13px] text-neutral-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="w-10 h-10 shrink-0 rounded-full border border-black/15 hover:border-black flex items-center justify-center cursor-pointer"><X size={17} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 pb-[calc(2rem+env(safe-area-inset-bottom))]">{children}</div>
      </aside>
    </div>
  );
}

function CreateForm({ prefill, onDone }: { prefill: Record<string, string>; onDone: (id: string) => void }) {
  const [f, setF] = useState({ customerName: prefill.nama || '', customerPhone: prefill.hp || '', product: prefill.produk || '', oldSerial: (prefill.sn || '').toUpperCase(), complaint: '', deliverTo: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const r = await api({ action: 'create', ...f, ticketId: prefill.ticket || null }); toast.success(`${r.id} diajukan`); onDone(r.id); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {prefill.ticket && <p className="text-[12px] font-semibold text-neutral-500">Dari tiket #{prefill.ticket}</p>}
      <Field label="Nama customer"><input className={input} value={f.customerName} onChange={set('customerName')} required autoFocus /></Field>
      <Field label="No. WhatsApp"><input className={input} value={f.customerPhone} onChange={set('customerPhone')} inputMode="tel" /></Field>
      <Field label="Produk & warna"><input className={input} value={f.product} onChange={set('product')} required /></Field>
      <Field label="Nomor seri unit lama"><input className={`${input} font-mono`} value={f.oldSerial} onChange={(e) => setF({ ...f, oldSerial: e.target.value.toUpperCase() })} required /></Field>
      <Field label="Keluhan / alasan minta ganti"><textarea className={`${input} h-24 py-2`} value={f.complaint} onChange={set('complaint')} required /></Field>
      <Field label="Unit pengganti dikirim ke (toko / alamat)"><input className={input} value={f.deliverTo} onChange={set('deliverTo')} required /></Field>
      {error && <p role="alert" className="text-[13px] font-semibold text-red-700">{error}</p>}
      <button type="submit" disabled={busy} className={`${solid} w-full`}>{busy ? 'Mengirim…' : 'Ajukan ganti unit'}</button>
      <p className="text-[12px] text-neutral-500">Urutannya: verifikasi teknisi, lalu ACC, baru diproses gudang.</p>
    </form>
  );
}

function ActionPanel({ item, onDone }: { item: Item; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [verdict, setVerdict] = useState('');
  const [ship, setShip] = useState({ dipNumber: item.dipNumber, doNumber: '', replacementSerial: '', driver: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const can = (a: Action) => item.actions.includes(a);

  const run = async (action: Action, extra: Record<string, unknown> = {}) => {
    setBusy(true); setError('');
    try {
      const r = await api({ action, id: item.id, note, ...extra });
      if (r.warning) toast(r.warning, { duration: 8000 }); else toast.success('Tersimpan');
      setNote('');
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };

  if (!item.actions.length) return null;
  return (
    <section className="mt-6 pt-5 border-t-2 border-black space-y-3">
      {can('verify') && (
        <>
          <h3 className="text-[14px] font-extrabold">Verifikasi teknisi</h3>
          <div className="grid grid-cols-2 gap-2">
            {[['RUSAK', 'Unit rusak'], ['TIDAK_RUSAK', 'Tidak rusak']].map(([v, l]) => (
              <button key={v} type="button" aria-pressed={verdict === v} onClick={() => setVerdict(v)} className={verdict === v ? solid : ghost}>{l}</button>
            ))}
          </div>
        </>
      )}
      {can('ship') && (
        <>
          <h3 className="text-[14px] font-extrabold">Proses gudang</h3>
          <Field label="Nomor DIP"><input className={input} value={ship.dipNumber} onChange={(e) => setShip({ ...ship, dipNumber: e.target.value.toUpperCase() })} /></Field>
          {can('set_dip') && <button type="button" disabled={busy || !ship.dipNumber || ship.dipNumber === item.dipNumber} onClick={() => run('set_dip', ship)} className={ghost}>Simpan nomor DIP saja</button>}
          <Field label="Nomor DO"><input className={input} value={ship.doNumber} onChange={(e) => setShip({ ...ship, doNumber: e.target.value.toUpperCase() })} /></Field>
          <Field label="Nomor seri unit pengganti"><input className={`${input} font-mono`} value={ship.replacementSerial} onChange={(e) => setShip({ ...ship, replacementSerial: e.target.value.toUpperCase() })} /></Field>
          <Field label="Driver / kurir"><input className={input} value={ship.driver} onChange={(e) => setShip({ ...ship, driver: e.target.value })} /></Field>
          <button type="button" disabled={busy} onClick={() => run('ship', ship)} className={`${solid} w-full`}>Tandai dikirim</button>
        </>
      )}
      {(can('verify') || can('approve') || can('reject') || can('cancel')) && (
        <Field label={can('verify') ? 'Catatan pemeriksaan (wajib)' : 'Catatan (wajib untuk tolak / batal)'}>
          <textarea className={`${input} h-20 py-2`} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      )}
      {error && <p role="alert" className="text-[13px] font-semibold text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {can('verify') && <button type="button" disabled={busy || !verdict} onClick={() => run('verify', { verdict })} className={`${solid} flex-1`}>Kirim hasil verifikasi</button>}
        {can('approve') && <button type="button" disabled={busy} onClick={() => run('approve')} className={`${solid} flex-1`}>Setujui</button>}
        {can('reject') && <button type="button" disabled={busy} onClick={() => run('reject')} className={ghost}>Tolak</button>}
        {can('cancel') && <button type="button" disabled={busy} onClick={() => run('cancel')} className={ghost}>Batalkan pengajuan</button>}
        {can('receive') && <button type="button" disabled={busy} onClick={() => run('receive')} className={`${solid} flex-1`}>Barang sudah diterima</button>}
      </div>
    </section>
  );
}

function Detail({ item, onDone }: { item: Item; onDone: () => void }) {
  const step = FLOW.indexOf(item.status);
  const rows: [string, string][] = [
    ['Customer', `${item.customerName}${item.customerPhone ? ` · ${item.customerPhone}` : ''}`], ['Produk', item.product], ['SN unit lama', item.oldSerial],
    ['Keluhan', item.complaint], ['Kirim ke', item.deliverTo], ['Garansi', warrantyText(item.warranty)],
    ['Verifikasi', item.verification ? `${item.verification.verdict === 'RUSAK' ? 'Rusak' : 'Tidak rusak'} · ${item.verification.name}: ${item.verification.note}` : 'Belum'],
    ['ACC', item.approval ? `${item.approval.name}${item.approval.note ? `: ${item.approval.note}` : ''}` : item.status === 'REJECTED' ? 'Ditolak' : 'Belum'],
    ['No. DIP', item.dipNumber], ['No. DO', item.doNumber], ['SN pengganti', item.replacementSerial], ['Driver', item.driver], ['Alasan', item.closeReason],
  ];
  return (
    <>
      {step >= 0 && (
        <div className="grid grid-cols-5 gap-1 mb-5">
          {['Verifikasi', 'ACC', 'Gudang', 'Dikirim', 'Selesai'].map((l, i) => (
            <div key={l}>
              <div className={`h-1 ${i <= step ? 'bg-black' : 'bg-black/10'}`} />
              <p className={`mt-1 text-[11px] ${i === step ? 'font-extrabold' : 'text-neutral-400 font-semibold'}`}>{l}</p>
            </div>
          ))}
        </div>
      )}
      <dl className="grid grid-cols-[104px_1fr] gap-y-2 text-[13px]">
        {rows.filter(([, v]) => v).map(([k, v]) => (<div key={k} className="contents"><dt className="text-neutral-500">{k}</dt><dd className="font-semibold break-words">{v}</dd></div>))}
      </dl>
      {item.ticketId && <p className="mt-3 text-[12px] text-neutral-500">Tiket servis #{item.ticketId}</p>}
      {item.mail?.lastError && <p className="mt-3 text-[12px] font-semibold text-amber-800">Email: {item.mail.lastError}</p>}
      {item.status === 'APPROVAL' && !item.actions.includes('approve') && <p className="mt-3 text-[12px] text-neutral-500">ACC dilakukan staf berhak ACC yang bukan pengaju dan bukan verifikator.</p>}
      <ActionPanel key={`${item.id}-${item.status}`} item={item} onDone={onDone} />
      <section className="mt-6 pt-4 border-t border-black/10">
        <h3 className="text-[12px] font-extrabold uppercase tracking-[0.12em] text-neutral-400 mb-2">Riwayat</h3>
        {[...item.history].reverse().map((h, i) => (
          <div key={i} className="py-2 border-b border-black/5 text-[13px]">
            <p className="font-bold">{h.action}</p>
            <p className="text-neutral-500">{h.by} · {waktu(h.at)}{h.note ? ` · ${h.note}` : ''}</p>
          </div>
        ))}
      </section>
    </>
  );
}

const TABS = [
  { id: 'me', label: 'Perlu aksi saya', match: needsMe },
  { id: 'open', label: 'Berjalan', match: (r: Item) => !['DONE', 'REJECTED', 'CANCELLED'].includes(r.status) },
  { id: 'done', label: 'Selesai & ditolak', match: (r: Item) => ['DONE', 'REJECTED', 'CANCELLED'].includes(r.status as Status) },
] as const;

function GantiUnit() {
  const params = useSearchParams();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'me' | 'open' | 'done' | null>(null);
  const [openId, setOpenId] = useState<string | null>(params.get('id'));
  const [creating, setCreating] = useState(params.get('ajukan') === '1');
  const [emails, setEmails] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setData(await api()); setError(''); window.dispatchEvent(new Event('admin:replacement-changed')); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => onAuthStateChanged(auth, (u) => { if (u) load(); }), [load]);

  const items = data?.items ?? [];
  const active = tab ?? (items.some(needsMe) ? 'me' : 'open');
  const list = items.filter(TABS.find((t) => t.id === active)!.match);
  const current = items.find((r) => r.id === openId);

  return (
    <div className="max-w-[1100px] mx-auto px-5 md:px-8 pt-6 md:pt-10 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[34px] md:text-[52px] leading-[1.05] font-bold tracking-[-0.04em]">Ganti unit baru</h1>
        <div className="flex gap-2">
          {data?.canSetEmail && <button type="button" onClick={() => setEmails((data.warehouseEmails ?? []).join(', '))} className={ghost}>Email gudang</button>}
          {data?.enabled && <button type="button" onClick={() => setCreating(true)} className={`${solid} inline-flex items-center gap-1.5`}><Plus size={15} /> Ajukan</button>}
        </div>
      </div>
      {data?.canSetEmail && (
        <div className="mt-5 flex items-center justify-between gap-4 rounded-2xl border border-black/15 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[14px] font-extrabold">Alur di aplikasi: {data.enabled ? 'AKTIF' : 'MATI'}</p>
            <p className="text-[12.5px] text-neutral-500">{data.enabled ? 'Tim bisa mengajukan, dan email dikirim otomatis.' : 'Tim masih pakai cara manual. Tidak ada pengajuan atau email dari aplikasi.'}</p>
          </div>
          <button type="button" role="switch" aria-checked={data.enabled} aria-label="Aktifkan alur ganti unit"
            onClick={async () => {
              const next = !data.enabled;
              if (!window.confirm(next ? 'Nyalakan alur ganti unit untuk tim? Pastikan email gudang & hak akses sudah diatur.' : 'Matikan alur ganti unit? Pengajuan yang sedang berjalan berhenti sampai dinyalakan lagi.')) return;
              try { await api({ action: 'set_enabled', enabled: next }); toast.success(next ? 'Alur dinyalakan' : 'Alur dimatikan'); load(); }
              catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
            }}
            className={`relative shrink-0 w-14 h-8 rounded-full border border-black transition-colors cursor-pointer ${data.enabled ? 'bg-black' : 'bg-white'}`}>
            <span className={`absolute top-[3px] w-6 h-6 rounded-full transition-all ${data.enabled ? 'left-[27px] bg-white' : 'left-[3px] bg-black'}`} />
          </button>
        </div>
      )}
      {data && !data.enabled && !data.canSetEmail && <p className="mt-4 text-[14px] font-semibold">Alur ganti unit di aplikasi belum diaktifkan. Untuk sekarang pakai cara manual.</p>}
      {data?.canSetEmail && !data.warehouseEmails?.length && (
        <p className="mt-3 text-[13px] font-semibold text-amber-800">Email gudang belum diatur — permintaan yang disetujui belum terkirim ke gudang.</p>
      )}

      <div role="tablist" className="mt-6 flex gap-6 overflow-x-auto border-b-2 border-black">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={active === t.id} type="button" onClick={() => setTab(t.id)}
            className={`shrink-0 pb-3 -mb-[2px] border-b-[3px] text-[14px] font-bold cursor-pointer ${active === t.id ? 'border-black text-black' : 'border-transparent text-neutral-400'}`}>
            {t.label} {data ? items.filter(t.match).length : ''}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="py-6 text-[14px] font-semibold text-red-700">{error} <button type="button" onClick={load} className="underline cursor-pointer">Coba lagi</button></p>}
      {!data && !error && <p className="py-10 text-[14px] text-neutral-500">Memuat…</p>}
      {data && !list.length && <p className="py-10 text-[14px] text-neutral-500">{active === 'me' ? 'Tidak ada yang menunggu aksi kamu.' : 'Belum ada pengajuan.'}</p>}
      {list.map((r) => (
        <button key={r.id} type="button" onClick={() => setOpenId(r.id)} className="w-full text-left flex items-center gap-4 py-4 border-b border-black/10 hover:border-black cursor-pointer">
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] md:text-[18px] font-bold">{r.customerName} <span className="text-[12px] font-semibold text-neutral-400">{r.id}</span></span>
            <span className="block text-[13px] font-semibold truncate">{r.product} · <span className="font-mono">{r.oldSerial}</span></span>
            <span className="block text-[13px] text-neutral-500 truncate">“{r.complaint}” · {r.requestedBy.name} · {waktu(r.createdAt)}</span>
          </span>
          <span className={`hidden sm:inline-block shrink-0 px-3 py-1.5 rounded-full text-[12px] font-bold border ${needsMe(r) ? 'bg-black text-white border-black' : 'border-black/20'}`}>{STATUS_LABEL[r.status]}</span>
          <ArrowUpRight size={18} className="shrink-0" />
        </button>
      ))}

      {creating && data?.enabled && (
        <Drawer title="Ajukan ganti unit" onClose={() => setCreating(false)}>
          <CreateForm prefill={params.get('ajukan') === '1' ? Object.fromEntries(params) : {}} onDone={async (id) => { setCreating(false); await load(); setOpenId(id); }} />
        </Drawer>
      )}
      {current && !(creating && data?.enabled) && (
        <Drawer title={current.id} subtitle={STATUS_LABEL[current.status]} onClose={() => setOpenId(null)}>
          <Detail item={current} onDone={load} />
        </Drawer>
      )}
      {emails !== null && (
        <Drawer title="Email gudang" subtitle="Penerima permintaan yang sudah disetujui" onClose={() => setEmails(null)}>
          <form className="space-y-3" onSubmit={async (e) => {
            e.preventDefault();
            try { await api({ action: 'save_email', emails }); toast.success('Email gudang disimpan'); setEmails(null); load(); }
            catch (err) { toast.error(err instanceof Error ? err.message : String(err)); }
          }}>
            <Field label="Alamat email (pisahkan dengan koma)"><textarea className={`${input} h-24 py-2`} value={emails} onChange={(e) => setEmails(e.target.value)} autoFocus /></Field>
            <button type="submit" className={`${solid} w-full`}>Simpan</button>
          </form>
        </Drawer>
      )}
    </div>
  );
}

export default function GantiUnitPage() {
  return <Suspense fallback={null}><GantiUnit /></Suspense>;
}
