'use client';

import { useState } from 'react';
import { auth } from '@/lib/firebase';
import { RATEABLE_STATUSES } from '@/lib/serviceFeedback';

// Kartu penilaian di ruang servis pelanggan.
export default function ServiceFeedbackCard({ ticket, pin }: { ticket: { id: string; status: string; customerRating?: number }; pin: string }) {
  const canRate = RATEABLE_STATUSES.includes(ticket.status) && !ticket.customerRating;
  const [open, setOpen] = useState(false);
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState('');

  if (state === 'sent') return <p className="px-4 py-2 text-center text-xs font-semibold text-emerald-700">Terima kasih, masukan Anda sudah kami terima.</p>;

  const send = async () => {
    setState('busy');
    setError('');
    const token = await auth.currentUser?.getIdToken().catch(() => '');
    const res = await fetch('/api/service/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ticketId: ticket.id, pin, comment, ...(canRate ? { rating: stars } : {}) }),
    }).catch(() => null);
    if (res?.ok) { setState('sent'); return; }
    setError((await res?.json().catch(() => null))?.error || 'Gagal mengirim, coba lagi.');
    setState('idle');
  };

  if (!canRate && !open) {
    return <button type="button" onClick={() => setOpen(true)} className="block mx-auto py-1.5 text-xs text-gray-500 underline underline-offset-2">Ada keluhan? Sampaikan di sini</button>;
  }
  return (
    <div className="mx-3 my-2 rounded-2xl border border-gray-200 bg-white p-3 space-y-2">
      <p className="text-sm font-semibold text-gray-900">{canRate ? 'Bagaimana servis kami?' : 'Tulis keluhan Anda'}</p>
      {canRate && (
        <div className="flex gap-1" role="radiogroup" aria-label="Penilaian bintang">
          {[1, 2, 3, 4, 5].map(n => (
            <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} bintang`} onClick={() => setStars(n)} className={`text-3xl leading-none ${n <= stars ? 'text-amber-400' : 'text-gray-300'}`}>★</button>
          ))}
        </div>
      )}
      {(!canRate || stars > 0) && (
        <textarea value={comment} onChange={e => setComment(e.target.value)} rows={2} placeholder={canRate ? 'Komentar (boleh kosong)' : 'Ceritakan masalahnya'} className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-blue-500" />
      )}
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="flex gap-3 items-center">
        <button type="button" onClick={send} disabled={state === 'busy' || (canRate ? !stars : comment.trim().length < 5)} className="h-9 px-4 rounded-full bg-blue-600 text-white text-xs font-semibold disabled:opacity-40">{state === 'busy' ? 'Mengirim...' : 'Kirim'}</button>
        {!canRate && <button type="button" onClick={() => setOpen(false)} className="text-xs text-gray-500">Batal</button>}
      </div>
    </div>
  );
}
