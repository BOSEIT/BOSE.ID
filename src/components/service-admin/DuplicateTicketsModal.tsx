"use client";

import { escapeHtml } from '@/lib/escapeHtml';
import { useMemo, useState } from 'react';
import { arrayUnion, doc, writeBatch } from 'firebase/firestore';
import { ArrowLeftRight, Copy, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { db } from '@/lib/firebase';
import { authHeaders } from '@/lib/ticketAccess';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { canMergeTickets, findDuplicatePairs, linkBlockers, mergeBlockers, mergeWarnings, type DuplicatePair } from '@/lib/ticketMerge';

const pairKey = (p: DuplicatePair) => [p.source.id, p.target.id].sort().join('|');

function TicketSide({ title, ticket, onOpen }: { title: string; ticket: any; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-xl p-3 transition cursor-pointer">
      <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">{title}</p>
      <p className="text-xs font-black text-gray-900 mt-1 truncate">{ticket.id}</p>
      <p className="text-[11px] text-gray-600 mt-0.5 truncate">{ticket.productName || '-'}</p>
      <p className="text-[10px] font-bold text-blue-700 mt-1 truncate">{ticket.status}</p>
    </button>
  );
}

export default function DuplicateTicketsModal({ tickets, agent, onClose, onOpenTicket }: {
  tickets: any[];
  agent: any;
  onClose: () => void;
  onOpenTicket: (ticket: any) => void;
}) {
  const [swapped, setSwapped] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const pairs = useMemo(() => findDuplicatePairs(tickets), [tickets]);
  const canMerge = canMergeTickets(agent);

  const merge = async (source: any, target: any, key: string) => {
    const warnings = mergeWarnings(source, target);
    const confirm = await PremiumConfirm.fire({
      title: 'Gabungkan Tiket?',
      html: `Chat dan riwayat <b>${escapeHtml(source.id)}</b> disalin ke <b>${escapeHtml(target.id)}</b>, lalu ${escapeHtml(source.id)} ditutup. PIN utama mengikuti tiket yang sudah dichat customer, dan PIN satunya tetap berlaku. Penggabungan tidak bisa dibatalkan.${warnings.map(w => `<br/><br/><b>Perhatian:</b> ${escapeHtml(w)}`).join('')}`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Ya, Gabungkan',
      cancelButtonText: 'Kembali',
    });
    if (!confirm.isConfirmed) return;
    setBusy(key);
    try {
      const res = await fetch('/api/service/merge-tickets', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ sourceId: source.id, targetId: target.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal menggabungkan tiket.');
      toast.success(`${source.id} digabung ke ${target.id}. PIN utama: ${data.pin}`, { duration: 8000 });
    } catch (error: any) {
      toast.error(error?.message || 'Gagal menggabungkan tiket.', { duration: 8000 });
    } finally {
      setBusy(null);
    }
  };

  const linkPin = async (pair: DuplicatePair, key: string) => {
    const confirm = await PremiumConfirm.fire({
      title: 'Satukan PIN?',
      html: `<b>${escapeHtml(pair.source.id)}</b> dan <b>${escapeHtml(pair.target.id)}</b> tetap jadi 2 tiket, tapi customer cukup memakai 1 PIN. PIN utama mengikuti tiket yang sudah dichat customer, dan PIN satunya tetap berlaku.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Ya, Satukan PIN',
      cancelButtonText: 'Kembali',
    });
    if (!confirm.isConfirmed) return;
    setBusy(key);
    try {
      const res = await fetch('/api/service/link-tickets', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ firstId: pair.source.id, secondId: pair.target.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal menyatukan PIN.');
      toast.success(`PIN disatukan. PIN customer: ${data.pin}`, { duration: 8000 });
    } catch (error: any) {
      toast.error(error?.message || 'Gagal menyatukan PIN.', { duration: 8000 });
    } finally {
      setBusy(null);
    }
  };

  const markNotDuplicate = async (pair: DuplicatePair, key: string) => {
    setBusy(key);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tickets', pair.source.id), { notDuplicateOf: arrayUnion(pair.target.id) });
      batch.update(doc(db, 'tickets', pair.target.id), { notDuplicateOf: arrayUnion(pair.source.id) });
      await batch.commit();
    } catch (error) {
      console.error('Gagal menandai bukan dobel:', error);
      toast.error('Gagal menyimpan. Periksa koneksi lalu coba lagi.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/60 flex items-center justify-center p-3 sm:p-4" onClick={onClose}>
      <div className="bg-white rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-sm font-black uppercase tracking-tight text-gray-900 flex items-center gap-2"><Copy size={15} /> Cek Tiket Dobel</h3>
            <p className="text-[11px] text-gray-500 mt-0.5">Tiket aktif dengan nomor WhatsApp atau email yang sama.</p>
          </div>
          <button aria-label="Tutup" type="button" onClick={onClose} className="w-8 h-8 rounded-xl bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 transition cursor-pointer"><X size={16} /></button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          {pairs.length === 0 && <p className="text-sm text-gray-500 text-center py-10">Tidak ada tiket yang terindikasi dobel.</p>}
          {pairs.map(pair => {
            const key = pairKey(pair);
            const source = swapped[key] ? pair.target : pair.source;
            const target = swapped[key] ? pair.source : pair.target;
            const blockers = mergeBlockers(source, target);
            return (
              <div key={key} className="border border-gray-200 rounded-2xl p-4">
                <div className="flex items-center justify-between gap-3 mb-3">
                  <p className="text-xs font-black text-gray-900 truncate">{target.userName || source.userName || 'Pelanggan'}</p>
                  <span className={`shrink-0 text-[10px] font-black uppercase tracking-widest px-2 py-1 rounded-md ${pair.strong ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
                    {pair.strong ? 'Kemungkinan dobel' : 'Unit berbeda'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <TicketSide title="Digabung & ditutup" ticket={source} onOpen={() => onOpenTicket(source)} />
                  <button aria-label="Tukar arah gabung" type="button" title="Tukar arah gabung" disabled={!canMerge} onClick={() => setSwapped(prev => ({ ...prev, [key]: !prev[key] }))} className="shrink-0 w-8 h-8 rounded-lg border border-gray-200 hover:bg-gray-50 flex items-center justify-center text-gray-500 transition disabled:opacity-40 cursor-pointer">
                    <ArrowLeftRight size={14} />
                  </button>
                  <TicketSide title="Tiket utama" ticket={target} onOpen={() => onOpenTicket(target)} />
                </div>
                {canMerge && (
                  <p className="text-[11px] text-gray-500 mt-3">
                    {pair.strong ? 'Unit sama: gabungkan jadi satu tiket.' : 'Unit memang berbeda: satukan PIN saja, tiketnya tetap terpisah.'}
                  </p>
                )}
                {canMerge && blockers.length > 0 && <p className="text-[11px] font-semibold text-red-600 mt-1">Tidak bisa digabung: {blockers.join(' ')}</p>}
                {canMerge ? (
                  <div className="flex flex-wrap justify-end gap-2 mt-3">
                    <button type="button" disabled={!!busy} onClick={() => markNotDuplicate(pair, key)} className="px-3 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 text-[10px] font-black uppercase tracking-wider transition disabled:opacity-40 cursor-pointer">Bukan Dobel</button>
                    <button type="button" disabled={!!busy || linkBlockers(source, target).length > 0} onClick={() => linkPin(pair, key)} className={`px-3 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition disabled:opacity-40 cursor-pointer ${pair.strong ? 'border border-gray-300 text-gray-700 hover:bg-gray-50' : 'bg-black hover:bg-gray-800 text-white'}`}>Satukan PIN</button>
                    <button type="button" disabled={!!busy || blockers.length > 0} onClick={() => merge(source, target, key)} className={`px-3 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition disabled:opacity-40 cursor-pointer ${pair.strong ? 'bg-black hover:bg-gray-800 text-white' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
                      {busy === key ? 'Memproses...' : 'Gabungkan'}
                    </button>
                  </div>
                ) : (
                  <p className="text-[11px] text-gray-500 mt-3">Penggabungan dilakukan oleh tim Front Desk &amp; CS.</p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
