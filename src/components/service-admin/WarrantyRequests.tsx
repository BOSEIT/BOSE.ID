"use client";

import { useState, useEffect } from 'react';
import { db, auth } from '@/lib/firebase';
import {
  collection, query, orderBy, getDocs,
  doc, updateDoc, addDoc, serverTimestamp
} from 'firebase/firestore';
import { BadgeCheck, XCircle, ExternalLink, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAdminNav } from '@/components/admin/AdminNavContext';
import { maskEmail, maskName, PII_BLUR_CLASS } from '@/lib/piiMask';

type Registration = {
  id: string;
  sn: string;
  name: string;
  email: string;
  productName: string;
  purchaseDate: string;
  storeName?: string;
  proofUrl?: string;
  status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  createdAt: any;
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  PENDING_REVIEW: { label: 'Menunggu Review', cls: 'bg-amber-100 text-amber-700' },
  APPROVED:       { label: 'Disetujui',       cls: 'bg-green-100 text-green-700' },
  REJECTED:       { label: 'Ditolak',          cls: 'bg-red-100 text-red-700' },
};

export default function WarrantyRequests() {
  const { viewerOnly } = useAdminNav();
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED'>('PENDING_REVIEW');
  const [processing, setProcessing] = useState<string | null>(null);

  const fetchData = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'warranty_registrations'), orderBy('createdAt', 'desc')));
      setRegistrations(snap.docs.map(d => ({ id: d.id, ...d.data() } as Registration)));
    } catch (err: any) {
      console.error('WarrantyRequests fetch error:', err);
      const detail = err?.code || err?.message || 'Unknown error';
      toast.error(`Gagal memuat data warranty: ${detail}`, { duration: 8000 });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchData(); }, []);

  const handleApprove = async (reg: Registration) => {
    if (processing) return;
    setProcessing(reg.id);
    try {
      const purchaseDate = new Date(reg.purchaseDate);
      const warrantyExpiry = new Date(purchaseDate);
      warrantyExpiry.setFullYear(warrantyExpiry.getFullYear() + 1);

      await addDoc(collection(db, 'customer_units'), {
        userId: 'MANUAL_REGISTRATION',
        sn: reg.sn,
        productName: reg.productName,
        orderId: `MANUAL-${reg.id}`,
        createdAt: serverTimestamp(),
        registeredBy: reg.email,
        registrantName: reg.name,
        warrantyExpiry: warrantyExpiry.toISOString(),
      });

      await updateDoc(doc(db, 'warranty_registrations', reg.id), {
        status: 'APPROVED',
        approvedAt: serverTimestamp(),
      });

      fetch('/api/send-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
        body: JSON.stringify({
          type: 'WARRANTY_APPROVED',
          orderData: {
            customerEmail: reg.email,
            customerName: reg.name,
            productName: reg.productName,
            orderId: reg.sn,
          }
        })
      }).catch(e => console.error('Gagal kirim email garansi:', e));

      toast.success(`Garansi ${reg.sn} disetujui dan diaktifkan`);
      setRegistrations(prev => prev.map(r => r.id === reg.id ? { ...r, status: 'APPROVED' } : r));
    } catch (err) {
      console.error(err);
      toast.error('Gagal menyetujui registrasi');
    } finally {
      setProcessing(null);
    }
  };

  const handleReject = async (reg: Registration) => {
    if (processing) return;
    setProcessing(reg.id);
    try {
      await updateDoc(doc(db, 'warranty_registrations', reg.id), {
        status: 'REJECTED',
        rejectedAt: serverTimestamp(),
      });
      toast.success('Registrasi ditolak');
      setRegistrations(prev => prev.map(r => r.id === reg.id ? { ...r, status: 'REJECTED' } : r));
    } catch (err) {
      console.error(err);
      toast.error('Gagal menolak registrasi');
    } finally {
      setProcessing(null);
    }
  };

  const filtered = filter === 'ALL' ? registrations : registrations.filter(r => r.status === filter);
  const pendingCount = registrations.filter(r => r.status === 'PENDING_REVIEW').length;

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-8">
      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-1">
          <h2 className="text-xl font-bold">Garansi</h2>
          {pendingCount > 0 && (
            <span className="bg-amber-100 text-amber-700 text-xs font-bold px-2.5 py-1 rounded-full">
              {pendingCount} pending
            </span>
          )}
        </div>
        <p className="text-xs text-gray-500">Registrasi garansi manual dari produk yang dibeli sebelum sistem diluncurkan.</p>
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2 mb-6 flex-wrap">
        {(['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'ALL'] as const).map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-4 py-2 rounded-xl text-[11px] font-bold uppercase tracking-widest transition-all ${filter === f ? 'bg-[#131317] text-white shadow-md' : 'bg-white text-gray-500 border border-gray-200 hover:border-black hover:text-black'}`}
          >
            {f === 'ALL' ? 'Semua' : STATUS_BADGE[f]?.label}
            {f !== 'ALL' && (
              <span className="ml-1.5 opacity-70">({registrations.filter(r => r.status === f).length})</span>
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center h-40 text-sm font-bold text-gray-400 uppercase tracking-widest">
          Memuat data...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-gray-50 rounded-2xl border border-gray-100 p-12 text-center">
          <CheckCircle2 size={36} className="text-gray-300 mx-auto mb-3" />
          <p className="text-sm font-bold text-gray-400">
            Tidak ada registrasi {filter !== 'ALL' ? STATUS_BADGE[filter]?.label.toLowerCase() : ''}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map(reg => {
            const badge = STATUS_BADGE[reg.status];
            const isPending = reg.status === 'PENDING_REVIEW';
            const isProcessing = processing === reg.id;

            return (
              <div key={reg.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-3 mb-3 flex-wrap">
                      <span className="font-mono font-black text-base text-[#131317]">{reg.sn}</span>
                      <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-widest ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2 text-sm">
                      <div>
                        <span className="text-gray-400 text-[10px] font-bold uppercase tracking-widest block">Produk</span>
                        <span className="font-bold">{reg.productName}</span>
                      </div>
                      <div>
                        <span className="text-gray-400 text-[10px] font-bold uppercase tracking-widest block">Tanggal Beli</span>
                        <span className="font-bold">{new Date(reg.purchaseDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                      </div>
                      <div>
                        <span className="text-gray-400 text-[10px] font-bold uppercase tracking-widest block">Nama</span>
                        <span className={`font-medium ${viewerOnly ? PII_BLUR_CLASS : ''}`}>{viewerOnly ? maskName(reg.name) : reg.name}</span>
                      </div>
                      <div>
                        <span className="text-gray-400 text-[10px] font-bold uppercase tracking-widest block">Email</span>
                        <span className={`font-medium ${viewerOnly ? PII_BLUR_CLASS : ''}`}>{viewerOnly ? maskEmail(reg.email) : reg.email}</span>
                      </div>
                      {reg.storeName && (
                        <div>
                          <span className="text-gray-400 text-[10px] font-bold uppercase tracking-widest block">Toko</span>
                          <span className="font-medium">{reg.storeName}</span>
                        </div>
                      )}
                      <div>
                        <span className="text-gray-400 text-[10px] font-bold uppercase tracking-widest block">Diterima</span>
                        <span className="font-medium text-gray-500">
                          {reg.createdAt?.toDate ? reg.createdAt.toDate().toLocaleDateString('id-ID') : '-'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 shrink-0 min-w-[180px]">
                    {!viewerOnly && reg.proofUrl && (
                      <a
                        href={reg.proofUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center gap-2 px-4 py-2.5 border border-gray-200 rounded-xl text-[11px] font-bold uppercase tracking-widest hover:border-black transition-colors"
                      >
                        <ExternalLink size={13} /> Lihat Bukti Beli
                      </a>
                    )}

                    {!viewerOnly && isPending && (
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleReject(reg)}
                          disabled={isProcessing}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 border border-red-200 text-red-600 rounded-xl text-[11px] font-bold uppercase tracking-widest hover:bg-red-50 transition-colors disabled:opacity-40"
                        >
                          <XCircle size={13} /> Tolak
                        </button>
                        <button
                          onClick={() => handleApprove(reg)}
                          disabled={isProcessing}
                          className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-green-600 text-white rounded-xl text-[11px] font-bold uppercase tracking-widest hover:bg-green-700 transition-colors disabled:opacity-40"
                        >
                          <BadgeCheck size={13} /> {isProcessing ? '...' : 'Setujui'}
                        </button>
                      </div>
                    )}

                    {reg.status === 'APPROVED' && (
                      <div className="flex items-center gap-2 text-green-600 text-[11px] font-bold">
                        <CheckCircle2 size={14} /> Garansi Diaktifkan
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
