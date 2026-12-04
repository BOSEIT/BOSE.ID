'use client';

import { auth } from '@/lib/firebase';

export type Feedback = { id: string; ticketId: string; rating: number | null; comment: string; isComplaint: boolean; state: string; customerName: string; productName: string; store: string; technician: string; at: number };

export default function ServiceFeedbackList({ items, canEdit, onChange }: { items: Feedback[]; canEdit: boolean; onChange: (id: string, state: string) => void }) {
  const rated = items.filter(i => i.rating !== null);
  const review = async (id: string, state: 'valid' | 'ditolak') => {
    const res = await fetch('/api/service/feedback', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` }, body: JSON.stringify({ id, state }) });
    if (res.ok) onChange(id, state);
  };
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-4">
      <p className="text-sm font-semibold text-black">Masukan pelanggan bulan ini</p>
      <p className="text-xs text-gray-500 mb-3">
        {rated.length ? `Rata-rata ${(rated.reduce((s, i) => s + (i.rating || 0), 0) / rated.length).toFixed(1)} dari ${rated.length} penilaian` : 'Belum ada penilaian'} · 1–2 bintang dan keluhan masuk komplain; hanya yang ditandai valid dihitung KPI
      </p>
      <div className="space-y-2 max-h-80 overflow-y-auto">
        {items.map(i => (
          <div key={i.id} className={`rounded-xl border p-3 text-xs ${i.isComplaint ? 'border-rose-200 bg-rose-50/60' : i.rating === 3 ? 'border-amber-200 bg-amber-50/60' : 'border-gray-200'}`}>
            <div className="flex justify-between gap-2">
              <p className="font-semibold text-black">{i.rating ? `${'★'.repeat(i.rating)}${'☆'.repeat(5 - i.rating)}` : 'Keluhan'} · {i.customerName}</p>
              <p className="text-gray-500 shrink-0">{i.at ? new Date(i.at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) : ''}</p>
            </div>
            <p className="text-gray-500">#{i.ticketId} · {i.productName} · {i.store}{i.technician ? ` · ${i.technician}` : ''}</p>
            {i.comment && <p className="mt-1 text-gray-800">{i.comment}</p>}
            {i.isComplaint && (
              <div className="flex gap-2 items-center mt-2">
                <span className="font-semibold text-gray-700">{i.state === 'baru' ? 'Belum ditinjau' : i.state === 'valid' ? 'Valid' : 'Ditolak'}</span>
                {canEdit && <>
                  <button type="button" onClick={() => review(i.id, 'valid')} className="h-7 px-3 rounded-full border border-gray-300 bg-white font-semibold">Valid</button>
                  <button type="button" onClick={() => review(i.id, 'ditolak')} className="h-7 px-3 rounded-full border border-gray-300 bg-white">Tolak</button>
                </>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
