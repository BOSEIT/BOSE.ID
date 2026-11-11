"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { collection, getDocs, doc, setDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { Tag, Plus, Trash2, X, Ticket, Smartphone, Store, Globe, Percent, ToggleLeft, ToggleRight, Calendar, Truck, Users, Hash, Pencil } from 'lucide-react';

const EMPTY_FORM = {
  code: '',
  discountType: 'percentage' as 'percentage' | 'fixed',
  discountValue: 0,
  minPurchase: 0,
  maxDiscount: 0,
  usageLimit: 100,
  usageLimitPerUser: 1,
  applicableTo: 'BOTH' as 'ONLINE' | 'OFFLINE' | 'BOTH',
  targetTier: 'ALL' as 'ALL' | 'SILVER' | 'PLATINUM',
  storeIds: [] as string[],   // empty = semua toko
  freeShipping: false,
  expiryDate: '',
  isActive: true,
  welcomeCoupon: false,
  welcomeValidDays: 30,
};

export default function AdminPromos() {
  const [promos, setPromos] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });

  const router = useRouter();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) { router.push('/admin9726/login'); return; }
      fetchAll();
    });
    return () => unsubscribe();
  }, []);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [promoSnap, storeSnap] = await Promise.all([
        getDocs(collection(db, 'promos')),
        getDocs(collection(db, 'stores')),
      ]);
      setPromos(promoSnap.docs.map(d => ({ id: d.id, ...d.data() })));
      setStores(storeSnap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM });
    setShowAddModal(true);
  };

  const openEdit = (promo: any) => {
    setEditingId(promo.id);
    setForm({
      code: promo.code,
      discountType: promo.discountType,
      discountValue: promo.discountValue,
      minPurchase: promo.minPurchase || 0,
      maxDiscount: promo.maxDiscount || 0,
      usageLimit: promo.usageLimit,
      usageLimitPerUser: promo.usageLimitPerUser || 1,
      applicableTo: promo.applicableTo,
      targetTier: promo.targetTier || 'ALL',
      storeIds: promo.storeIds || [],
      freeShipping: promo.freeShipping || false,
      expiryDate: promo.expiryDate || '',
      isActive: promo.isActive,
      welcomeCoupon: promo.welcomeCoupon || false,
      welcomeValidDays: promo.welcomeValidDays || 30,
    });
    setShowAddModal(true);
  };

  const generateRandomCode = (prefix: string) => {
    const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
    setForm(f => ({ ...f, code: `${prefix}-${rand}` }));
  };

  const toggleStore = (storeId: string) => {
    setForm(f => ({
      ...f,
      storeIds: f.storeIds.includes(storeId)
        ? f.storeIds.filter(id => id !== storeId)
        : [...f.storeIds, storeId],
    }));
  };

  const handleSavePromo = async () => {
    if (!form.code.trim() || form.discountValue <= 0) {
      return PremiumAlert.fire({ title: 'Form Tidak Lengkap', text: 'Kode dan nilai diskon wajib diisi.', icon: 'warning' });
    }
    setSaving(true);
    const finalCode = form.code.toUpperCase().trim();
    const payload = {
      code: finalCode,
      discountType: form.discountType,
      discountValue: Number(form.discountValue),
      minPurchase: Number(form.minPurchase),
      maxDiscount: Number(form.maxDiscount),
      usageLimit: Number(form.usageLimit),
      usageLimitPerUser: Number(form.usageLimitPerUser) || 1,
      applicableTo: form.applicableTo,
      targetTier: form.targetTier,
      storeIds: form.storeIds,
      freeShipping: form.freeShipping,
      expiryDate: form.expiryDate || null,
      isActive: form.isActive,
      welcomeCoupon: form.welcomeCoupon,
      welcomeValidDays: Number(form.welcomeValidDays) || 30,
    };
    try {
      if (editingId) {
        // Edit: pakai updateDoc supaya usedCount tidak di-reset
        await updateDoc(doc(db, 'promos', editingId), payload);
        PremiumAlert.fire({ title: 'Diperbarui!', text: 'Voucher berhasil diperbarui.', icon: 'success', timer: 2000 });
      } else {
        // Create: pakai setDoc dengan usedCount: 0 dan createdAt
        await setDoc(doc(db, 'promos', finalCode), { ...payload, usedCount: 0, createdAt: new Date().toISOString() });
        PremiumAlert.fire({ title: 'Published!', text: 'Voucher campaign berhasil diterbitkan.', icon: 'success', timer: 2000 });
      }
      setShowAddModal(false);
      setEditingId(null);
      setForm({ ...EMPTY_FORM });
      fetchAll();
    } catch (err) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal menyimpan promo.', icon: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (promo: any) => {
    try {
      await updateDoc(doc(db, 'promos', promo.id), { isActive: !promo.isActive });
      setPromos(prev => prev.map(p => p.id === promo.id ? { ...p, isActive: !p.isActive } : p));
    } catch {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengubah status.', icon: 'error' });
    }
  };

  const handleDeletePromo = async (id: string) => {
    const result = await PremiumConfirm.fire({ title: 'Hapus Voucher?', text: 'Hapus kode promo ini secara permanen?', icon: 'warning', confirmButtonText: 'Ya, Hapus' });
    if (result.isConfirmed) {
      try {
        await deleteDoc(doc(db, 'promos', id));
        fetchAll();
        PremiumAlert.fire({ title: 'Terhapus', icon: 'success', timer: 1500 });
      } catch {
        PremiumAlert.fire({ title: 'Error', text: 'Gagal menghapus voucher.', icon: 'error' });
      }
    }
  };

  const isExpired = (p: any) => p.expiryDate && new Date(p.expiryDate) < new Date();

  if (loading) return <div className="p-10 font-bold animate-pulse text-gray-500">Sinkronisasi Engine Promo...</div>;

  return (
    <div className="pb-20">
      <div className="flex justify-between items-end mb-8">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-tighter flex items-center gap-3">
            <Ticket size={28} /> Voucher Campaign
          </h1>
          <p className="text-sm text-gray-500 font-medium mt-1">Atur kode promo, kuota, channel (online/offline/toko tertentu), dan tanggal berlaku.</p>
        </div>
        <button onClick={openCreate} className="bg-black text-white px-6 py-3 rounded-lg font-bold text-xs uppercase tracking-widest hover:bg-gray-800 transition flex items-center gap-2 shadow-sm">
          <Plus size={16} /> Create Voucher
        </button>
      </div>

      {/* TABEL VOUCHER */}
      <div className="bg-white/80 backdrop-blur-xl border border-white/50 rounded-[24px] shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[900px]">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200 text-[11px] uppercase tracking-widest text-gray-500">
              <th className="p-4 font-bold">Promo Code</th>
              <th className="p-4 font-bold">Diskon</th>
              <th className="p-4 font-bold">Rules</th>
              <th className="p-4 font-bold">Channel & Toko</th>
              <th className="p-4 font-bold text-center">Quota</th>
              <th className="p-4 font-bold text-center">Expired</th>
              <th className="p-4 font-bold text-center">Status</th>
              <th className="p-4 font-bold text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="text-sm font-medium">
            {promos.length === 0 ? (
              <tr><td colSpan={8} className="p-10 text-center text-gray-400">Belum ada campaign promo aktif.</td></tr>
            ) : (
              promos.map(p => (
                <tr key={p.id} className={`border-b border-gray-100 transition ${!p.isActive || isExpired(p) ? 'bg-gray-50/60 opacity-60' : 'hover:bg-gray-50/50'}`}>
                  <td className="p-4">
                    <span className="font-mono font-black text-sm bg-gray-100 border px-3 py-1 rounded text-[#131317] tracking-wider">{p.code}</span>
                    {p.welcomeCoupon && <span className="ml-2 inline-flex items-center bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded text-[9px] font-black uppercase">Kupon Welcome</span>}
                    {p.freeShipping && <span className="ml-2 inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded text-[9px] font-black uppercase"><Truck size={9}/> Free Ongkir</span>}
                  </td>
                  <td className="p-4">
                    <p className="font-black text-[#131317]">
                      {p.discountType === 'percentage' ? `${p.discountValue}%` : `Rp ${Number(p.discountValue).toLocaleString('id-ID')}`}
                    </p>
                    <p className="text-[10px] text-gray-400 uppercase font-bold tracking-widest mt-0.5">{p.discountType}</p>
                  </td>
                  <td className="p-4 text-xs text-gray-600 leading-relaxed space-y-0.5">
                    <p>Min: <strong className="text-black">Rp {Number(p.minPurchase || 0).toLocaleString('id-ID')}</strong></p>
                    {p.discountType === 'percentage' && p.maxDiscount > 0 && <p>Maks: <strong className="text-black">Rp {Number(p.maxDiscount).toLocaleString('id-ID')}</strong></p>}
                    {p.targetTier && p.targetTier !== 'ALL' && <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${p.targetTier === 'PLATINUM' ? 'bg-black text-[#d4af37]' : 'bg-gray-200 text-gray-700'}`}>{p.targetTier} only</span>}
                  </td>
                  <td className="p-4 space-y-1">
                    {p.applicableTo === 'ONLINE'  && <span className="flex items-center gap-1 bg-blue-50 text-blue-700 px-2 py-0.5 rounded text-[9px] font-bold uppercase w-max"><Smartphone size={9}/> Web Only</span>}
                    {p.applicableTo === 'OFFLINE' && <span className="flex items-center gap-1 bg-amber-50 text-amber-700 px-2 py-0.5 rounded text-[9px] font-bold uppercase w-max"><Store size={9}/> Store Only</span>}
                    {p.applicableTo === 'BOTH'    && <span className="flex items-center gap-1 bg-purple-50 text-purple-700 px-2 py-0.5 rounded text-[9px] font-bold uppercase w-max"><Globe size={9}/> Universal</span>}
                    {p.storeIds && p.storeIds.length > 0
                      ? p.storeIds.map((sid: string) => <span key={sid} className="block text-[9px] text-gray-500 font-bold">{stores.find(s => s.id === sid)?.name || sid}</span>)
                      : <span className="text-[9px] text-gray-400">Semua toko</span>
                    }
                  </td>
                  <td className="p-4 text-center">
                    <span className={`font-bold ${p.usedCount >= p.usageLimit ? 'text-red-500' : 'text-black'}`}>{p.usedCount || 0}</span>
                    <span className="text-gray-400"> / {p.usageLimit}</span>
                    {p.usageLimitPerUser > 0 && <p className="text-[9px] text-gray-400 mt-0.5">max {p.usageLimitPerUser}x/user</p>}
                  </td>
                  <td className="p-4 text-center">
                    {p.expiryDate
                      ? <span className={`text-[10px] font-bold ${isExpired(p) ? 'text-red-500' : 'text-gray-600'}`}>{new Date(p.expiryDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                      : <span className="text-[10px] text-gray-400">No expiry</span>
                    }
                  </td>
                  <td className="p-4 text-center">
                    <button onClick={() => handleToggleActive(p)} title={p.isActive ? 'Nonaktifkan' : 'Aktifkan'}>
                      {p.isActive && !isExpired(p)
                        ? <ToggleRight size={28} className="text-green-500 hover:text-green-700 transition"/>
                        : <ToggleLeft size={28} className="text-gray-300 hover:text-gray-500 transition"/>
                      }
                    </button>
                  </td>
                  <td className="p-4 text-right flex items-center justify-end gap-1">
                    <button onClick={() => openEdit(p)} className="text-gray-400 hover:text-blue-500 transition p-2" title="Edit"><Pencil size={15}/></button>
                    <button onClick={() => handleDeletePromo(p.id)} className="text-gray-400 hover:text-red-500 transition p-2" title="Hapus"><Trash2 size={16}/></button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* MODAL TAMBAH VOUCHER */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-2xl shadow-2xl overflow-y-auto max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center border-b px-8 py-5 shrink-0">
              <h2 className="text-lg font-black uppercase tracking-tighter flex items-center gap-2">
                <Tag size={18}/> {editingId ? 'Edit Voucher' : 'Create Voucher Campaign'}
              </h2>
              <button onClick={() => { setShowAddModal(false); setEditingId(null); setForm({ ...EMPTY_FORM }); }} className="text-gray-400 hover:text-black"><X size={20}/></button>
            </div>

            <div className="flex-1 overflow-y-auto px-8 py-6 space-y-5 text-sm">

              {/* KODE */}
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest flex justify-between">
                  Voucher Code
                  <span className="text-blue-600 font-bold cursor-pointer hover:underline normal-case" onClick={() => generateRandomCode('BOSE')}>⚡ Generate Acak</span>
                </label>
                <input value={form.code} onChange={e => !editingId && setForm(f => ({ ...f, code: e.target.value.toUpperCase() }))} readOnly={!!editingId} placeholder="BOSEVIP77 / STORE-XYZ" className={`w-full border p-2.5 rounded-xl text-sm font-black mt-1 uppercase focus:outline-none focus:border-black ${editingId ? 'bg-gray-50 text-gray-400 cursor-not-allowed' : ''}`} />
              </div>

              {/* TIPE & NILAI DISKON */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Tipe Diskon</label>
                  <select value={form.discountType} onChange={e => setForm(f => ({ ...f, discountType: e.target.value as any, discountValue: 0, maxDiscount: 0 }))} className="w-full border p-2.5 rounded-xl text-sm font-bold bg-white mt-1 focus:outline-none focus:border-black">
                    <option value="percentage">Persentase (%)</option>
                    <option value="fixed">Potongan Tetap (Rp)</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Nilai Diskon</label>
                  <input type="number" value={form.discountValue || ''} onChange={e => setForm(f => ({ ...f, discountValue: Number(e.target.value) }))} className="w-full border p-2.5 rounded-xl text-sm font-black mt-1 focus:outline-none focus:border-black" />
                </div>
              </div>

              {/* MIN & MAX */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Min. Belanja (Rp)</label>
                  <input type="number" value={form.minPurchase || ''} onChange={e => setForm(f => ({ ...f, minPurchase: Number(e.target.value) }))} className="w-full border p-2.5 rounded-xl text-sm font-black mt-1 focus:outline-none focus:border-black" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Max Potongan (Rp)</label>
                  <input type="number" disabled={form.discountType === 'fixed'} value={form.maxDiscount || ''} onChange={e => setForm(f => ({ ...f, maxDiscount: Number(e.target.value) }))} placeholder="0 = Unlimited" className="w-full border p-2.5 rounded-xl text-sm font-black mt-1 disabled:bg-gray-50 focus:outline-none focus:border-black" />
                </div>
              </div>

              {/* KUOTA */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest flex items-center gap-1"><Hash size={10}/> Total Kuota Pakai</label>
                  <input type="number" min="1" value={form.usageLimit} onChange={e => setForm(f => ({ ...f, usageLimit: Number(e.target.value) || 1 }))} className="w-full border p-2.5 rounded-xl text-sm font-black mt-1 focus:outline-none focus:border-black" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest flex items-center gap-1"><Users size={10}/> Maks. per User</label>
                  <input type="number" min="1" value={form.usageLimitPerUser} onChange={e => setForm(f => ({ ...f, usageLimitPerUser: Number(e.target.value) || 1 }))} className="w-full border p-2.5 rounded-xl text-sm font-black mt-1 focus:outline-none focus:border-black" />
                </div>
              </div>

              {/* EXPIRY DATE */}
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest flex items-center gap-1"><Calendar size={10}/> Tanggal Expired (Opsional)</label>
                <input type="date" value={form.expiryDate} onChange={e => setForm(f => ({ ...f, expiryDate: e.target.value }))} className="w-full border p-2.5 rounded-xl text-sm font-bold mt-1 focus:outline-none focus:border-black" />
              </div>

              {/* CHANNEL */}
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Kanal Validasi</label>
                <div className="grid grid-cols-3 gap-2 mt-1.5">
                  {[
                    { val: 'BOTH', label: 'Universal', icon: Globe, color: 'border-purple-400 bg-purple-50 text-purple-700' },
                    { val: 'ONLINE', label: 'Web Only', icon: Smartphone, color: 'border-blue-400 bg-blue-50 text-blue-700' },
                    { val: 'OFFLINE', label: 'Store Only', icon: Store, color: 'border-amber-400 bg-amber-50 text-amber-700' },
                  ].map(({ val, label, icon: Icon, color }) => (
                    <label key={val} className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border-2 cursor-pointer transition ${form.applicableTo === val ? color : 'border-gray-200 hover:border-gray-300'}`}>
                      <input type="radio" name="channel" value={val} checked={form.applicableTo === val} onChange={() => setForm(f => ({ ...f, applicableTo: val as any }))} className="sr-only"/>
                      <Icon size={16}/>
                      <span className="text-[10px] font-black uppercase tracking-widest">{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* PER TOKO */}
              <div>
                <label className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest flex items-center gap-1"><Store size={10}/> Batasi ke Toko Tertentu (Opsional)</label>
                <p className="text-[9px] text-gray-400 mt-0.5 mb-2">Kosong = berlaku di semua toko. Centang satu atau lebih untuk membatasi.</p>
                <div className="grid grid-cols-2 gap-2">
                  {stores.map(store => (
                    <label key={store.id} className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer transition ${form.storeIds.includes(store.id) ? 'border-indigo-400 bg-indigo-50' : 'border-gray-200 hover:border-gray-300'}`}>
                      <input type="checkbox" checked={form.storeIds.includes(store.id)} onChange={() => toggleStore(store.id)} className="accent-indigo-600 w-3.5 h-3.5 shrink-0"/>
                      <span className="text-[11px] font-bold text-gray-700">{store.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* TARGET TIER */}
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Eksklusivitas Member</label>
                <select value={form.targetTier} onChange={e => setForm(f => ({ ...f, targetTier: e.target.value as any }))} className="w-full border p-2.5 rounded-xl text-sm font-bold bg-white mt-1 focus:outline-none focus:border-black">
                  <option value="ALL">Semua Pengguna & Guest</option>
                  <option value="SILVER">Minimal Silver Member</option>
                  <option value="PLATINUM">Khusus Platinum Elite</option>
                </select>
              </div>

              {/* KUPON SELAMAT DATANG */}
              <label className={`flex items-start gap-3 p-3 rounded-xl border-2 cursor-pointer transition ${form.welcomeCoupon ? 'border-indigo-400 bg-indigo-50' : 'border-gray-200'}`}>
                <input type="checkbox" checked={form.welcomeCoupon} onChange={() => setForm(f => ({ ...f, welcomeCoupon: !f.welcomeCoupon }))} className="accent-indigo-600 w-4 h-4 mt-0.5"/>
                <span className="flex-1">
                  <span className={`block text-[11px] font-bold uppercase tracking-widest ${form.welcomeCoupon ? 'text-indigo-800' : 'text-gray-500'}`}>Kupon selamat datang</span>
                  <span className="block text-[11px] text-gray-500 mt-1">Otomatis masuk ke akun baru (dibuat ≤14 hari terakhir) saat promo ini aktif. Hanya pemilik kupon yang bisa memakainya.</span>
                  {form.welcomeCoupon && (
                    <span className="flex items-center gap-2 mt-2 text-[11px] text-gray-600">Berlaku
                      <input type="number" min={1} value={form.welcomeValidDays} onChange={(e) => setForm(f => ({ ...f, welcomeValidDays: Number(e.target.value) }))} className="w-16 border border-gray-300 rounded px-2 py-1 text-[12px]"/> hari sejak diterima
                    </span>
                  )}
                </span>
              </label>

              {/* EXTRAS */}
              <div className="flex gap-3">
                <label className={`flex-1 flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition ${form.freeShipping ? 'border-emerald-400 bg-emerald-50' : 'border-gray-200'}`}>
                  <input type="checkbox" checked={form.freeShipping} onChange={() => setForm(f => ({ ...f, freeShipping: !f.freeShipping }))} className="accent-emerald-600 w-4 h-4"/>
                  <Truck size={14} className={form.freeShipping ? 'text-emerald-600' : 'text-gray-400'}/>
                  <span className={`text-[11px] font-bold uppercase tracking-widest ${form.freeShipping ? 'text-emerald-800' : 'text-gray-500'}`}>Free Ongkir</span>
                </label>
                <label className={`flex-1 flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition ${form.isActive ? 'border-green-400 bg-green-50' : 'border-gray-200'}`}>
                  <input type="checkbox" checked={form.isActive} onChange={() => setForm(f => ({ ...f, isActive: !f.isActive }))} className="accent-green-600 w-4 h-4"/>
                  <Percent size={14} className={form.isActive ? 'text-green-600' : 'text-gray-400'}/>
                  <span className={`text-[11px] font-bold uppercase tracking-widest ${form.isActive ? 'text-green-800' : 'text-gray-500'}`}>{form.isActive ? 'Aktif' : 'Draft'}</span>
                </label>
              </div>
            </div>

            <div className="px-8 pb-8 shrink-0">
              <button onClick={handleSavePromo} disabled={saving} className="w-full bg-black text-white py-4 font-bold text-xs uppercase tracking-widest rounded-xl hover:bg-gray-800 disabled:bg-gray-300 transition shadow-md">
                {saving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Publish Campaign'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
