'use client';

import { useMemo, useState } from 'react';
import { collection, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { Loader2, Search, X } from 'lucide-react';
import { db } from '@/lib/firebase';
import { isCancelledTicket } from '@/lib/serviceBilling';
import { isUnpricedTicket } from '@/lib/ticketHandoff';
import { QUICK_CLOSE_STATUSES, closingBill, quickCloseBlock, quickCloseStatus, type PayMethod } from '@/lib/quickClose';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ticket = Record<string, any> & { id: string };

const MAX_ROWS = 50;
const rupiah = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;
const lastUpdateMs = (t: Ticket) => t.updatedAt?.toMillis?.() || t.createdAt?.toMillis?.() || 0;

interface Props {
  tickets: Ticket[];
  stores: Array<{ id: string; name?: string }>;
  agent: { uid?: string; email?: string; name?: string } | null;
  /** Status yang ditampilkan saat dibuka dari salah satu kolom. */
  initialStatuses?: string[];
  onClose: () => void;
}

export default function QuickCloseModal({ tickets, stores, agent, initialStatuses, onClose }: Props) {
  const [status, setStatus] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [methods, setMethods] = useState<Record<string, PayMethod | undefined>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [openedAt] = useState(() => Date.now());

  const scope = initialStatuses?.length ? initialStatuses : QUICK_CLOSE_STATUSES;
  const candidates = useMemo(
    () =>
      tickets
        .filter((t) => scope.includes(String(t.status)) && !t.mergedIntoTicketId)
        .sort((a, b) => lastUpdateMs(a) - lastUpdateMs(b)),
    [tickets, scope]
  );
  const q = search.trim().toLowerCase();
  const filtered = candidates.filter(
    (t) =>
      (status === 'ALL' || t.status === status) &&
      (!q || [t.id, t.userName, t.guestName, t.productName, t.trackingPin, t.phone].some((v) => String(v || '').toLowerCase().includes(q)))
  );
  const visible = filtered.slice(0, MAX_ROWS);
  // Dihitung ulang dari data realtime: tiket yang berubah otomatis keluar dari pilihan.
  const selected = candidates.filter((t) => picked[t.id] && !quickCloseBlock(t, methods[t.id]));
  const collected = selected.reduce((n, t) => n + closingBill(t).outstanding, 0);

  const pickAllPaid = () =>
    setPicked((prev) => {
      const next = { ...prev };
      visible.forEach((t) => { if (!quickCloseBlock(t) && closingBill(t).outstanding === 0 && !isUnpricedTicket(t)) next[t.id] = true; });
      return next;
    });

  const closeSelected = async () => {
    if (!selected.length || !confirmed || saving) return;
    setSaving(true);
    const actor = agent?.name || agent?.email?.split('@')[0] || 'Staf';
    const actorId = agent?.email || agent?.uid || 'staff';
    let done = 0;
    const failed: string[] = [];
    for (const t of selected) {
      const method = methods[t.id];
      try {
        // Dibaca ulang di dalam transaksi supaya tiket yang baru saja berubah tidak tertimpa.
        await runTransaction(db, async (tx) => {
          const ref = doc(db, 'tickets', t.id);
          const snap = await tx.get(ref);
          const live = snap.data() as Ticket | undefined;
          if (!live || live.status !== t.status || quickCloseBlock(live, method)) throw new Error('changed');
          const bill = closingBill(live);
          const paying = bill.outstanding > 0;
          if (paying && bill.outstanding !== closingBill(t).outstanding) throw new Error('changed');
          const next = quickCloseStatus(live);
          const note = '✅ Perangkat sudah diterima pelanggan. Tiket ini ditutup. Terima kasih!';
          tx.update(ref, {
            status: next,
            closedAt: serverTimestamp(),
            closedByEmail: actorId,
            closedByName: actor,
            closeMethod: 'quick_close',
            statusBeforeClose: live.status,
            updatedAt: serverTimestamp(),
            unreadAdmin: false,
            waitingReply: false,
            needsHumanReply: false,
            humanRequested: false,
            staffWaitSince: null,
            lastMessage: note,
            ...(paying
              ? {
                  paymentConfirmed: true,
                  paymentStatus: 'PAID',
                  paymentMethod: method,
                  paymentConfirmedAmount: bill.total,
                  paymentConfirmedAt: serverTimestamp(),
                  paymentConfirmedBy: { uid: agent?.uid || null, name: actor },
                  ...(isCancelledTicket(live) ? { cancelFeePaid: true } : {}),
                }
              : {}),
          });
          tx.set(doc(collection(db, `tickets/${t.id}/messages`)), {
            text: note, senderId: 'system', senderName: 'System Update', isSystem: true, createdAt: serverTimestamp(),
          });
          tx.set(doc(collection(db, `tickets/${t.id}/logs`)), {
            text: `Ditutup lewat Tutup Tiket oleh ${actor} (dari ${live.status}): unit dikonfirmasi sudah diterima pelanggan.${paying ? ` Pelunasan ${method} ${rupiah(bill.outstanding)} dicatat.` : ''}`,
            createdAt: serverTimestamp(),
          });
        });
        done += 1;
      } catch {
        failed.push(t.id);
      }
    }
    setSaving(false);
    setConfirmed(false);
    setPicked({});
    if (done) toast.success(`${done} tiket ditutup.`);
    if (failed.length) toast.error(`${failed.length} tiket gagal ditutup (data berubah atau koneksi): ${failed.slice(0, 5).join(', ')}`, { duration: 8000 });
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Tutup tiket" className="fixed inset-0 z-[150] bg-black/50 flex items-end md:items-center justify-center md:p-4">
      <div className="bg-white w-full md:max-w-3xl max-h-[92dvh] flex flex-col rounded-t-2xl md:rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-black/10 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-black">Tutup Tiket</h2>
            <p className="text-xs text-black/55">Untuk unit yang sudah diterima customer tapi tiketnya belum ditutup. Paling lama di atas.</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Tutup jendela" className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer">
            <X size={18} />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-black/10 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-black/35" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, PIN, ID, HP, barang..."
              className="w-full h-9 pl-8 pr-3 text-xs rounded-lg border border-black/15 outline-none focus:border-black"
            />
          </div>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Saring status" className="h-9 px-2 rounded-lg border border-black/15 text-xs font-semibold">
            <option value="ALL">Semua status ({candidates.length})</option>
            {scope.map((s) => (
              <option key={s} value={s}>{s} ({candidates.filter((t) => t.status === s).length})</option>
            ))}
          </select>
          <button type="button" onClick={pickAllPaid} className="h-9 px-3 rounded-lg border border-black/15 hover:border-black text-xs font-bold cursor-pointer">
            Pilih semua yang lunas / gratis
          </button>
        </div>

        <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-black/8">
          {visible.length === 0 && <li className="p-10 text-center text-sm text-black/45">Tidak ada tiket.</li>}
          {visible.map((t) => {
            const bill = closingBill(t);
            const block = quickCloseBlock(t, methods[t.id]);
            const days = lastUpdateMs(t) ? Math.floor((openedAt - lastUpdateMs(t)) / 86_400_000) : null;
            const place = stores.find((s) => s.id === t.location)?.name || t.location || 'Pusat';
            const needsMethod = bill.outstanding > 0 && !t.isExchange && t.dokuPayment?.status !== 'PENDING';
            return (
              <li key={t.id} className="px-5 py-3 flex items-start gap-3">
                <input
                  type="checkbox"
                  aria-label={`Pilih ${t.id}`}
                  checked={Boolean(picked[t.id]) && !block}
                  disabled={Boolean(block) || saving}
                  onChange={(e) => setPicked((p) => ({ ...p, [t.id]: e.target.checked }))}
                  className="mt-1 w-4 h-4 accent-black shrink-0 disabled:opacity-30"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-black truncate">
                    {t.userName || t.guestName || 'Pelanggan'} <span className="font-medium text-black/55">· {t.productName || 'Unit'}</span>
                  </p>
                  <p className="text-[11px] text-black/50">
                    <span className="font-mono">{t.id}</span> · {t.status} · {place}{days !== null ? ` · diam ${days} hari` : ''}
                  </p>
                  {block && <p className="text-[11px] font-semibold text-amber-700">{block.reason}</p>}
                  {isUnpricedTicket(t) && <p className="text-[11px] font-semibold text-rose-700">Harga servis belum diisi</p>}
                </div>
                <div className="shrink-0 text-right space-y-1">
                  <p className={`text-xs font-bold tabular-nums ${bill.outstanding > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {bill.outstanding > 0 ? rupiah(bill.outstanding) : bill.total > 0 ? 'Lunas' : 'Gratis'}
                  </p>
                  {needsMethod && (
                    <select
                      aria-label={`Cara bayar ${t.id}`}
                      value={methods[t.id] || ''}
                      disabled={saving}
                      onChange={(e) => {
                        const value = (e.target.value || undefined) as PayMethod | undefined;
                        setMethods((m) => ({ ...m, [t.id]: value }));
                        if (!value) setPicked((p) => ({ ...p, [t.id]: false }));
                        setConfirmed(false);
                      }}
                      className="h-7 px-1.5 rounded-md border border-black/15 text-[11px] font-semibold"
                    >
                      <option value="">Belum dibayar</option>
                      <option value="CASH">Sudah · Cash</option>
                      <option value="TRANSFER">Sudah · Transfer</option>
                    </select>
                  )}
                </div>
              </li>
            );
          })}
          {filtered.length > MAX_ROWS && (
            <li className="px-5 py-3 text-xs text-black/50 text-center">Tampil {MAX_ROWS} dari {filtered.length}. Sisanya lewat pencarian, atau tutup dulu yang ini.</li>
          )}
        </ul>

        <div className="px-5 py-4 border-t border-black/10 space-y-3">
          <label className="flex items-start gap-2 text-xs font-semibold text-black cursor-pointer">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 w-4 h-4 accent-black" />
            Saya sudah pastikan unit yang dipilih sudah diterima customer
            {collected > 0 ? `, dan pembayaran ${rupiah(collected)} sudah masuk` : ''}.
          </label>
          <button
            type="button"
            onClick={() => void closeSelected()}
            disabled={!selected.length || !confirmed || saving}
            className="w-full h-11 rounded-xl bg-black text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-35 cursor-pointer"
          >
            {saving && <Loader2 size={15} className="animate-spin" />}
            Tutup {selected.length} tiket
          </button>
        </div>
      </div>
    </div>
  );
}
