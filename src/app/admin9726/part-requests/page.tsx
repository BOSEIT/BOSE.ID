"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, onSnapshot, query, where, addDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { readWarm, spareparts as sparepartsRef } from '@/lib/firestoreSaver';
import { PackagePlus, Trash2, CheckCircle2, Truck, Clock, PackageX } from 'lucide-react';
import toast from 'react-hot-toast';
import { SearchPickerInput } from '@/components/service-admin/SparepartTagPicker';
import { PremiumConfirm } from '@/lib/premiumAlert';

// Request Sparepart Toko — toko (staf sales/admin cabang) minta kiriman sparepart /
// aksesoris dari gudang pusat, mis. buat dijual atau diganti langsung ke pelanggan di
// toko tanpa tiket servis. Alur: toko request → Warehouse ACC & kirim (stok gudang
// dipotong, lihat ACC Sparepart di Service Center) → toko konfirmasi diterima.

const STATUS_LABEL: Record<string, { label: string; cls: string; Icon: any }> = {
  PENDING: { label: 'Menunggu ACC Warehouse', cls: 'bg-amber-100 text-amber-700', Icon: Clock },
  OUT_OF_STOCK: { label: 'Stok Gudang Kosong', cls: 'bg-red-100 text-red-600', Icon: PackageX },
  SHIPPED: { label: 'Dikirim — Konfirmasi Terima', cls: 'bg-blue-100 text-blue-700', Icon: Truck },
  RECEIVED: { label: 'Diterima Toko', cls: 'bg-green-100 text-green-700', Icon: CheckCircle2 },
};

export default function PartRequestsPage() {
  const [me, setMe] = useState<any>(null);
  const [stores, setStores] = useState<any[]>([]);
  const [spareparts, setSpareparts] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [storeId, setStoreId] = useState('');
  const [items, setItems] = useState<{ sparepartId: string; name: string; qty: number }[]>([]);
  const [search, setSearch] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) return;
      const snap = await getDoc(doc(db, 'users', user.uid));
      const data = snap.data() || {};
      setMe({ uid: user.uid, email: user.email, name: data.fullName || data.firstName || user.email, role: data.role, storeId: data.storeId || '', permissions: data.permissions });
      setStoreId(data.storeId || '');
    });
    getDocs(collection(db, 'stores')).then(s => setStores(s.docs.map(d => ({ id: d.id, ...d.data() })))).catch(() => {});
    readWarm('spareparts', sparepartsRef()).then(s => setSpareparts(s.docs.map(d => ({ id: d.id, ...d.data() })))).catch(() => {});
    return () => unsub();
  }, []);

  const isSuper = me?.role === 'SUPERADMIN';
  const canRequest = me && (me.permissions ? !!me.permissions.partRequest : ['SUPERADMIN', 'ADMIN'].includes(me.role));

  // Staf toko cuma lihat request tokonya sendiri; Superadmin lihat semua.
  useEffect(() => {
    if (!me) return;
    const q = isSuper || !me.storeId
      ? query(collection(db, 'store_part_requests'))
      : query(collection(db, 'store_part_requests'), where('storeId', '==', me.storeId));
    const unsub = onSnapshot(q, snap => {
      const rows = snap.docs.map(d => ({ id: d.id, ...d.data() as any }));
      rows.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
      setRequests(rows.slice(0, 50));
    }, () => {});
    return () => unsub();
  }, [me, isSuper]);

  const submit = async () => {
    if (!storeId) return toast.error('Pilih toko tujuan dulu.');
    if (items.length === 0) return toast.error('Tambahkan minimal 1 sparepart.');
    if (!note.trim()) return toast.error('Isi keperluan request (mis. untuk pelanggan / stok display).');
    setSubmitting(true);
    try {
      await addDoc(collection(db, 'store_part_requests'), {
        storeId,
        storeName: stores.find(s => s.id === storeId)?.name || storeId,
        items,
        note: note.trim(),
        status: 'PENDING',
        requestedByName: me.name,
        requestedByEmail: me.email,
        requestedByUid: me.uid,
        createdAt: serverTimestamp(),
      });
      setItems([]); setNote('');
      toast.success('Request terkirim ke Warehouse.');
    } catch (e: any) {
      toast.error('Gagal mengirim request: ' + (e?.message || ''));
    } finally {
      setSubmitting(false);
    }
  };

  const confirmReceived = async (r: any) => {
    try {
      await updateDoc(doc(db, 'store_part_requests', r.id), { status: 'RECEIVED', receivedAt: serverTimestamp(), receivedByName: me.name, receivedByEmail: me.email });
      toast.success('Kiriman dikonfirmasi diterima.');
    } catch {
      toast.error('Gagal konfirmasi.');
    }
  };

  const cancelRequest = async (r: any) => {
    const res = await PremiumConfirm.fire({ title: 'Batalkan request?', showCancelButton: true, confirmButtonText: 'Batalkan Request', cancelButtonText: 'Kembali' });
    if (!res.isConfirmed) return;
    try { await deleteDoc(doc(db, 'store_part_requests', r.id)); } catch { toast.error('Gagal membatalkan.'); }
  };

  if (me && !canRequest) return <div className="p-10 text-center font-bold text-gray-500">Anda tidak punya akses Request Sparepart Toko.</div>;

  return (
    <div className="p-4 sm:p-8 max-w-5xl mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-black uppercase tracking-tight">Request Sparepart</h1>
        <p className="text-xs text-gray-500 mt-1">Minta kiriman sparepart / aksesoris dari gudang pusat ke toko. Warehouse ACC & kirim, lalu toko konfirmasi diterima.</p>
      </div>

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2">Toko Tujuan</label>
            <select value={storeId} onChange={e => setStoreId(e.target.value)} disabled={!isSuper && !!me?.storeId} className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm font-bold bg-white disabled:bg-gray-50">
              <option value="">— Pilih toko —</option>
              {stores.map(s => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
            </select>
          </div>
          <div>
            <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2">Cari Sparepart</label>
            <SearchPickerInput
              value={search}
              onTextChange={setSearch}
              options={spareparts}
              placeholder="Nama / part number..."
              getLabel={sp => sp.name}
              getSubLabel={sp => [sp.partNumber, sp.brand, sp.unlimitedStock ? 'Unlimited' : `Stok gudang: ${sp.stock ?? 0}`].filter(Boolean).join(' · ')}
              getSearchText={sp => `${sp.name} ${sp.partNumber || ''} ${sp.brand || ''}`}
              onSelect={sp => {
                if (!items.some(i => i.sparepartId === sp.id)) setItems([...items, { sparepartId: sp.id, name: sp.name, qty: 1 }]);
                setSearch('');
              }}
            />
          </div>
        </div>

        {items.length > 0 && (
          <div className="space-y-2">
            {items.map(i => (
              <div key={i.sparepartId} className="flex items-center justify-between gap-3 bg-gray-50 rounded-xl px-4 py-2.5">
                <span className="text-sm font-bold truncate">{i.name}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <input type="number" min={1} value={i.qty} onChange={e => setItems(items.map(x => x.sparepartId === i.sparepartId ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) } : x))} className="w-16 border border-gray-200 rounded-lg px-2 py-1.5 text-xs font-bold text-center bg-white" />
                  <button onClick={() => setItems(items.filter(x => x.sparepartId !== i.sparepartId))} className="text-gray-400 hover:text-red-500 p-1"><Trash2 size={15} /></button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div>
          <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-2">Keperluan</label>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="Mis. ganti ear tips pelanggan / stok aksesoris toko" className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm font-medium" />
        </div>

        <button onClick={submit} disabled={submitting} className="w-full bg-black text-white py-3.5 rounded-xl text-[11px] font-bold uppercase tracking-widest hover:bg-gray-800 disabled:opacity-50 flex items-center justify-center gap-2">
          <PackagePlus size={15} /> {submitting ? 'Mengirim...' : 'Kirim Request ke Warehouse'}
        </button>
      </div>

      <div>
        <h2 className="text-[11px] font-black text-gray-500 uppercase tracking-widest mb-3">Riwayat Request</h2>
        {requests.length === 0 ? (
          <div className="text-center text-xs font-bold text-gray-400 py-10 border border-dashed border-gray-200 rounded-2xl">Belum ada request.</div>
        ) : (
          <div className="bg-white border border-gray-100 rounded-2xl divide-y divide-gray-50">
            {requests.map(r => {
              const st = STATUS_LABEL[r.status] || STATUS_LABEL.PENDING;
              return (
                <div key={r.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5">
                  <div className="min-w-0">
                    <p className="text-xs font-black truncate">{(r.items || []).map((i: any) => `${i.name} x${i.qty}`).join(', ')}</p>
                    <p className="text-[10px] text-gray-400 truncate">{r.storeName} · {r.note} · {r.requestedByName}{r.createdAt?.toDate ? ` · ${r.createdAt.toDate().toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })}` : ''}</p>
                    {r.status === 'OUT_OF_STOCK' && r.outOfStockNote && <p className="text-[10px] text-red-500 mt-0.5">Warehouse: {r.outOfStockNote}</p>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded-md flex items-center gap-1 ${st.cls}`}><st.Icon size={11} /> {st.label}</span>
                    {r.status === 'SHIPPED' && (
                      <button onClick={() => confirmReceived(r)} className="bg-black text-white px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-gray-800">Terima</button>
                    )}
                    {r.status === 'PENDING' && (
                      <button onClick={() => cancelRequest(r)} className="text-gray-400 hover:text-red-500 p-1" title="Batalkan"><Trash2 size={14} /></button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
