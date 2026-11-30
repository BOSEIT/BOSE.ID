'use client';

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { getAllTickets } from '@/lib/firestoreSaver';
import { collectResponses, formatMinutes, summarizePendingChats, summarizeResponses, SLA_RESPONSE_MINUTES } from '@/lib/staffResponseKpi';
import {
  PICKUP_WARN_DAYS, summarizeMoney, summarizePickup, weeklyComparison,
} from '@/lib/areaManagerInsights';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ticket = Record<string, any> & { id: string };

const rupiah = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

function Stat({ label, value, note, alert }: { label: string; value: string | number; note: string; alert?: boolean }) {
  return (
    <div className="bg-white p-4 space-y-1 min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-black/45">{label}</p>
      <p className={`text-xl font-bold tabular-nums ${alert ? 'text-rose-600' : 'text-black'}`}>{value}</p>
      <p className="text-xs text-black/50">{note}</p>
    </div>
  );
}

interface Props {
  /** Tiket terbuka (realtime), sudah disaring brand. */
  tickets: Ticket[];
  brand: string;
}

export default function AreaManagerInsights({ tickets, brand }: Props) {
  const [history, setHistory] = useState<Ticket[] | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const pickup = useMemo(() => summarizePickup(tickets), [tickets]);
  const money = useMemo(() => summarizeMoney(tickets), [tickets]);
  const chats = useMemo(() => summarizePendingChats(tickets), [tickets]);

  // Rekap butuh tiket yang sudah ditutup juga, jadi baru dibaca saat diminta (hemat kuota; cache 10 menit).
  const loadRecap = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const all = await getAllTickets();
      setLoadedAt(Date.now());
      setHistory(all.docs.map((d) => ({ ...(d.data as Ticket), id: d.id })));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const recap = useMemo(() => {
    if (!history) return null;
    const byId = new Map(history.map((t) => [t.id, t]));
    tickets.forEach((t) => byId.set(t.id, t));
    const merged = [...byId.values()].filter((t) => !t.mergedIntoTicketId && (brand === 'All' || t.brand === brand));
    const weekly = weeklyComparison(merged, loadedAt);
    const month = new Date(loadedAt + 7 * 3_600_000).toISOString().slice(0, 7);
    const entries = collectResponses(merged, { month });
    const staff = [...new Set(entries.map((e) => e.byEmail))]
      .map((email) => {
        const mine = entries.filter((e) => e.byEmail === email);
        return { email, name: mine[mine.length - 1].byName, stats: summarizeResponses(mine) };
      })
      .sort((a, b) => b.stats.points - a.stats.points);
    return { weekly, staff };
  }, [history, loadedAt, tickets, brand]);

  const rows = recap && [
    { label: 'Tiket masuk', now: recap.weekly.current.masuk, prev: recap.weekly.previous.masuk },
    { label: 'Tiket selesai', now: recap.weekly.current.selesai, prev: recap.weekly.previous.selesai },
    { label: 'Selisih (masuk − selesai)', now: recap.weekly.current.selisih, prev: recap.weekly.previous.selisih },
    { label: 'Rata-rata balas chat', now: formatMinutes(recap.weekly.current.resp.avgMinutes), prev: formatMinutes(recap.weekly.previous.resp.avgMinutes) },
    {
      label: `Dibalas ≤${SLA_RESPONSE_MINUTES} mnt`,
      now: recap.weekly.current.resp.onTimePct === null ? '-' : `${recap.weekly.current.resp.onTimePct}%`,
      prev: recap.weekly.previous.resp.onTimePct === null ? '-' : `${recap.weekly.previous.resp.onTimePct}%`,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-black/10 border border-black/10 rounded-xl overflow-hidden">
        <Stat
          label="Chat menunggu staf"
          value={chats.waiting}
          alert={chats.overdue > 0}
          note={chats.waiting ? `${chats.overdue} lewat ${SLA_RESPONSE_MINUTES} mnt · terlama ${formatMinutes(chats.longestMinutes)} (jam kerja)` : 'Tidak ada yang menunggu'}
        />
        <Stat
          label="Batas ambil 90 hari"
          value={pickup.soon + pickup.overdue}
          alert={pickup.overdue > 0}
          note={`${pickup.soon} sisa ≤${PICKUP_WARN_DAYS} hari · ${pickup.overdue} sudah lewat`}
        />
        <Stat label="Penawaran tunggu ACC" value={rupiah(money.approvalAmount)} note={`${money.approvalCount} tiket terbuka`} />
        <Stat label="Selesai, belum dibayar" value={rupiah(money.unpaidAmount)} note={`${money.unpaidCount} tiket terbuka`} />
      </div>

      <div className="bg-white border border-black/10 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-black">Rekap Mingguan &amp; Respons Chat</h3>
            <p className="text-xs text-black/50">Membaca semua tiket termasuk arsip, jadi hanya dimuat saat diminta.</p>
          </div>
          <button
            type="button"
            onClick={() => void loadRecap()}
            disabled={loading}
            className="h-9 px-3.5 rounded-lg bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {loading && <Loader2 size={13} className="animate-spin" />}
            {history ? 'Muat ulang' : 'Tampilkan rekap'}
          </button>
        </div>

        {failed && <p className="text-xs font-semibold text-rose-600">Gagal memuat rekap. Coba lagi.</p>}

        {recap && rows && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-[10px] uppercase tracking-[0.12em] text-black/45 border-b border-black/10">
                  <th className="text-left py-2 font-semibold">Perbandingan</th>
                  <th className="text-right py-2 font-semibold">7 hari ini</th>
                  <th className="text-right py-2 font-semibold">7 hari sebelumnya</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/6 tabular-nums">
                {rows.map((r) => (
                  <tr key={r.label}>
                    <td className="py-2 text-black/70">{r.label}</td>
                    <td className="py-2 text-right font-bold text-black">{r.now}</td>
                    <td className="py-2 text-right text-black/55">{r.prev}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="w-full text-xs self-start">
              <thead>
                <tr className="text-[10px] uppercase tracking-[0.12em] text-black/45 border-b border-black/10">
                  <th className="text-left py-2 font-semibold">Balas chat bulan ini</th>
                  <th className="text-right py-2 font-semibold">Dijawab</th>
                  <th className="text-right py-2 font-semibold">Rata-rata</th>
                  <th className="text-right py-2 font-semibold">≤{SLA_RESPONSE_MINUTES} mnt</th>
                  <th className="text-right py-2 font-semibold">Poin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/6 tabular-nums">
                {recap.staff.length === 0 ? (
                  <tr><td colSpan={5} className="py-4 text-center text-black/45">Belum ada balasan &quot;Minta Staf&quot; bulan ini.</td></tr>
                ) : (
                  recap.staff.map((s) => (
                    <tr key={s.email}>
                      <td className="py-2 font-semibold text-black">{s.name}</td>
                      <td className="py-2 text-right">{s.stats.count}</td>
                      <td className="py-2 text-right">{formatMinutes(s.stats.avgMinutes)}</td>
                      <td className="py-2 text-right">{s.stats.onTimePct}%</td>
                      <td className="py-2 text-right font-bold">{s.stats.points}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
