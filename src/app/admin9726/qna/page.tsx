"use client";

import { useEffect, useState } from 'react';
import { auth } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';

type QnaItem = { id: string; slug: string; productName: string; question: string; answer: string; status: 'pending' | 'answered'; askerName: string; createdAt: number };

export default function AdminQna() {
  const router = useRouter();
  const [items, setItems] = useState<QnaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'pending' | 'answered' | 'all'>('pending');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const call = async (init?: RequestInit) => {
    const token = await auth.currentUser?.getIdToken();
    return fetch('/api/admin/qna', { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
  };
  const load = async () => {
    setLoading(true);
    const r = await call();
    const d = await r.json().catch(() => ({}));
    if (r.ok) setItems(d.items || []); else PremiumAlert.fire({ title: 'Gagal memuat', text: d.error || 'Tidak bisa memuat Q&A.', icon: 'error' });
    setLoading(false);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => { if (!u) router.push('/admin9726/login'); else load(); });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = async (id: string, action: 'answer' | 'delete', answer?: string) => {
    setBusy(id);
    const r = await call({ method: 'POST', body: JSON.stringify({ action, id, answer }) });
    const d = await r.json().catch(() => ({}));
    setBusy(null);
    if (!r.ok) return PremiumAlert.fire({ title: 'Gagal', text: d.error || 'Tidak berhasil.', icon: 'error' });
    setDrafts((p) => { const n = { ...p }; delete n[id]; return n; });
    load();
  };

  const shown = items.filter((i) => filter === 'all' || i.status === filter);
  const pendingCount = items.filter((i) => i.status === 'pending').length;

  return (
    <div className="p-4 md:p-8 max-w-[1000px] mx-auto">
      <h1 className="text-2xl font-bold text-gray-900">Q&amp;A Produk</h1>
      <p className="text-sm text-gray-500 mt-1">Pertanyaan pelanggan dari halaman produk. Jawaban tampil publik di bawah pertanyaannya.</p>
      <div className="mt-5 flex gap-2">
        {([['pending', `Menunggu (${pendingCount})`], ['answered', 'Dijawab'], ['all', 'Semua']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setFilter(k)} className={`px-4 py-2 rounded-full text-sm font-semibold border ${filter === k ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'}`}>{l}</button>
        ))}
      </div>
      <div className="mt-5 space-y-3">
        {loading ? <p className="text-sm text-gray-400 py-10 text-center">Memuat…</p>
          : shown.length === 0 ? <p className="text-sm text-gray-400 py-10 text-center">Tidak ada pertanyaan.</p>
          : shown.map((q) => (
            <div key={q.id} className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                <a href={`/product/${q.slug}#qna`} target="_blank" rel="noreferrer" className="font-semibold text-gray-800 hover:underline">{q.productName || q.slug}</a>
                <span>{q.askerName || 'Pelanggan'}</span>
                <span>{q.createdAt ? new Date(q.createdAt).toLocaleString('id-ID') : ''}</span>
                <span className={`px-2 py-0.5 rounded-full font-semibold ${q.status === 'pending' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'}`}>{q.status === 'pending' ? 'Menunggu' : 'Dijawab'}</span>
              </div>
              <p className="mt-2 text-sm text-gray-900 whitespace-pre-line"><b>Q.</b> {q.question}</p>
              <textarea value={drafts[q.id] ?? q.answer} onChange={(e) => setDrafts((p) => ({ ...p, [q.id]: e.target.value }))} rows={3} placeholder="Tulis jawaban…"
                className="mt-3 w-full border border-gray-200 rounded-lg p-3 text-sm outline-none focus:border-gray-900" />
              <div className="mt-2 flex gap-2">
                <button disabled={busy === q.id || !(drafts[q.id] ?? q.answer).trim()} onClick={() => act(q.id, 'answer', drafts[q.id] ?? q.answer)}
                  className="px-4 py-2 bg-gray-900 text-white text-sm font-semibold rounded-lg disabled:opacity-40">{q.status === 'answered' ? 'Perbarui jawaban' : 'Kirim jawaban'}</button>
                <button disabled={busy === q.id} onClick={async () => { const ok = await PremiumConfirm.fire({ title: 'Hapus pertanyaan?', text: 'Tidak bisa dikembalikan.', icon: 'warning' }); if (ok?.isConfirmed) act(q.id, 'delete'); }}
                  className="px-4 py-2 border border-red-200 text-red-600 text-sm font-semibold rounded-lg hover:bg-red-50">Hapus</button>
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
