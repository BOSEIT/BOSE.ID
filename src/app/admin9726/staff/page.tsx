"use client";

import { useEffect, useState } from 'react';
import { db } from '@/lib/firebase';
import { collection, getDocs, doc, updateDoc, query, where } from 'firebase/firestore';
import {
  ShieldCheck, CheckCircle, Clock, X, Users, Store, Package,
  Wrench, ShoppingCart, LayoutDashboard, ChevronDown, ChevronUp, Edit2, XCircle
} from 'lucide-react';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';

const ROLES = [
  { value: 'SUPERADMIN', label: 'Super Admin', color: 'bg-black text-white', desc: 'Akses penuh ke semua modul dan semua toko.' },
  { value: 'ADMIN',      label: 'Admin Cabang', color: 'bg-blue-600 text-white', desc: 'Inventory cabang, POS, orders, dan ticket manager (front desk CS).' },
  { value: 'AFTER_SALES',label: 'Customer Service', color: 'bg-purple-600 text-white', desc: 'Service center: Dispatcher Center & Master Dashboard. Tidak bisa akses inventory atau POS.' },
  { value: 'TECH',       label: 'Teknisi', color: 'bg-cyan-600 text-white', desc: 'Hanya bisa akses Workspace Teknisi & My Performance. Tidak bisa lihat data pelanggan.' },
  { value: 'CASHIER',    label: 'Kasir', color: 'bg-amber-600 text-white', desc: 'Hanya akses modul POS (Point of Sale). Tidak bisa melihat laporan atau inventory.' },
];

const ACCESS_MATRIX: Record<string, { inventory: string; pos: string; orders: string; service: string; tech: string; branch: string }> = {
  SUPERADMIN:  { inventory: 'Semua toko', pos: '✅', orders: '✅', service: 'Full (Dispatcher + Arsip)', tech: '✅ (Workspace)', branch: '✅' },
  ADMIN:       { inventory: 'Cabang sendiri', pos: '✅', orders: '✅', service: 'Ticket Manager (Dispatcher)', tech: '❌', branch: '✅' },
  AFTER_SALES: { inventory: '❌', pos: '❌', orders: '❌', service: 'Full (Dispatcher + Arsip)', tech: '❌', branch: '❌' },
  TECH:        { inventory: '❌', pos: '❌', orders: '❌', service: '❌', tech: '✅ (Workspace + Performa)', branch: '❌' },
  CASHIER:     { inventory: '❌', pos: '✅', orders: '❌', service: '❌', tech: '❌', branch: '❌' },
};

const roleOf = (r: string) => ROLES.find(x => x.value === r);

export default function AdminDirectory() {
  const [staff, setStaff]         = useState<any[]>([]);
  const [stores, setStores]        = useState<any[]>([]);
  const [loading, setLoading]      = useState(true);
  const [showMatrix, setShowMatrix] = useState(false);

  const [editModal, setEditModal]  = useState<{ open: boolean; user: any | null }>({ open: false, user: null });
  const [editForm, setEditForm]    = useState({ role: '', storeId: '', isApproved: true, isSupervisor: false });
  const [saving, setSaving]        = useState(false);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [staffSnap, storeSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), where('role', 'in', ['SUPERADMIN', 'ADMIN', 'AFTER_SALES', 'TECH', 'CASHIER']))),
        getDocs(collection(db, 'stores')),
      ]);
      setStaff(staffSnap.docs.map(d => ({ id: d.id, ...d.data() })));
      setStores(storeSnap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) {
      console.error('Gagal memuat direktori:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAll(); }, []);

  const openEdit = (user: any) => {
    setEditForm({ role: user.role || 'ADMIN', storeId: user.storeId || '', isApproved: user.isApproved !== false, isSupervisor: !!user.isSupervisor });
    setEditModal({ open: true, user });
  };

  const handleSave = async () => {
    if (!editModal.user) return;
    setSaving(true);
    try {
      await updateDoc(doc(db, 'users', editModal.user.id), {
        role: editForm.role,
        storeId: editForm.storeId,
        isApproved: editForm.isApproved,
        // Cuma relevan buat role TECH — teknisi yang double sebagai supervisor.
        // Tiket yang dia ambil & kerjain tetap normal (nggak diubah alurnya sama
        // sekali), cuma di Team Performance skornya dialihin ke teknisi reguler
        // yang tiketnya paling sedikit, biar nggak ganggu perbandingan kinerja tim.
        isSupervisor: editForm.role === 'TECH' ? editForm.isSupervisor : false,
      });
      await PremiumAlert.fire({ title: 'Tersimpan', text: 'Otoritas akun berhasil diperbarui.', icon: 'success' });
      setEditModal({ open: false, user: null });
      fetchAll();
    } catch {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal menyimpan perubahan.', icon: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async (userId: string, name: string) => {
    const result = await PremiumConfirm.fire({ title: 'Cabut Akses?', text: `Akun ${name} tidak akan bisa login.`, icon: 'warning', confirmButtonText: 'Ya, Cabut' });
    if (result.isConfirmed) {
      await updateDoc(doc(db, 'users', userId), { isApproved: false });
      fetchAll();
    }
  };

  const handleApprove = async (userId: string, name: string) => {
    const result = await PremiumConfirm.fire({ title: 'Setujui Akses?', text: `Berikan akses sistem ke ${name}?`, icon: 'question', confirmButtonText: 'Ya, Setujui' });
    if (result.isConfirmed) {
      await updateDoc(doc(db, 'users', userId), { isApproved: true });
      fetchAll();
    }
  };

  const pending = staff.filter(s => s.isApproved === false);
  const active  = staff.filter(s => s.isApproved !== false);

  if (loading) return (
    <div className="p-10 flex items-center gap-2 text-gray-500 font-bold animate-pulse">
      <ShieldCheck size={18} className="animate-pulse"/> Memuat direktori...
    </div>
  );

  return (
    <div className="pb-20 space-y-8">

      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-tighter flex items-center gap-3">
            <ShieldCheck size={28} /> Directory & Authorities
          </h1>
          <p className="text-sm text-gray-500 font-medium mt-1">
            {staff.length} akun staf terdaftar — {pending.length} menunggu persetujuan
          </p>
        </div>
      </div>

      {/* ROLE ACCESS MATRIX (collapsible) */}
      <div className="border border-gray-200 rounded-2xl overflow-hidden bg-white">
        <button
          onClick={() => setShowMatrix(v => !v)}
          className="w-full flex items-center justify-between px-6 py-4 hover:bg-gray-50 transition"
        >
          <div className="flex items-center gap-3">
            <LayoutDashboard size={18} className="text-gray-500"/>
            <span className="font-black text-sm uppercase tracking-widest text-gray-700">Matriks Hak Akses per Role</span>
          </div>
          {showMatrix ? <ChevronUp size={16} className="text-gray-400"/> : <ChevronDown size={16} className="text-gray-400"/>}
        </button>

        {showMatrix && (
          <div className="border-t border-gray-100 overflow-x-auto">
            <table className="w-full text-left text-[11px]">
              <thead>
                <tr className="bg-gray-50 text-[10px] uppercase tracking-widest text-gray-400">
                  <th className="px-5 py-3 font-bold">Role</th>
                  <th className="px-4 py-3 font-bold"><Package size={12} className="inline mr-1"/>Inventory</th>
                  <th className="px-4 py-3 font-bold"><ShoppingCart size={12} className="inline mr-1"/>POS Kasir</th>
                  <th className="px-4 py-3 font-bold"><LayoutDashboard size={12} className="inline mr-1"/>Orders</th>
                  <th className="px-4 py-3 font-bold"><Users size={12} className="inline mr-1"/>Service Center (CS)</th>
                  <th className="px-4 py-3 font-bold"><Wrench size={12} className="inline mr-1"/>Tech Workspace</th>
                  <th className="px-4 py-3 font-bold"><Store size={12} className="inline mr-1"/>Branch Mgmt</th>
                </tr>
              </thead>
              <tbody>
                {ROLES.map(r => {
                  const a = ACCESS_MATRIX[r.value];
                  return (
                    <tr key={r.value} className="border-t border-gray-50 hover:bg-gray-50/50">
                      <td className="px-5 py-3">
                        <span className={`px-2.5 py-1 rounded text-[10px] font-black tracking-widest uppercase ${r.color}`}>{r.label}</span>
                      </td>
                      <td className="px-4 py-3 text-gray-600 font-medium">{a.inventory}</td>
                      <td className="px-4 py-3 text-gray-600 font-medium">{a.pos}</td>
                      <td className="px-4 py-3 text-gray-600 font-medium">{a.orders}</td>
                      <td className="px-4 py-3 text-gray-600 font-medium">{a.service}</td>
                      <td className="px-4 py-3 text-gray-600 font-medium">{a.tech}</td>
                      <td className="px-4 py-3 text-gray-600 font-medium">{a.branch}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="px-5 pb-4 pt-2">
              <p className="text-[10px] text-gray-400 font-medium">
                * CS / After Sales = melihat Dispatcher Center & Master Dashboard di Service Center. Tidak melihat Tech Workspace.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* PENDING APPROVALS */}
      {pending.length > 0 && (
        <div className="border border-amber-200 bg-amber-50 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-amber-100 flex items-center gap-2">
            <Clock size={16} className="text-amber-600"/>
            <span className="font-black text-sm uppercase tracking-widest text-amber-700">Menunggu Persetujuan ({pending.length})</span>
          </div>
          <div className="divide-y divide-amber-100">
            {pending.map(s => (
              <div key={s.id} className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-sm text-gray-900">{s.fullName || s.email}</p>
                  <p className="text-xs text-gray-500">{s.email}</p>
                  <span className={`mt-1 inline-block px-2 py-0.5 rounded text-[9px] font-black tracking-widest uppercase ${roleOf(s.role)?.color || 'bg-gray-200 text-gray-600'}`}>
                    {roleOf(s.role)?.label || s.role}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => openEdit(s)} className="border border-gray-300 px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-gray-100 transition flex items-center gap-1">
                    <Edit2 size={11}/> Edit Role
                  </button>
                  <button onClick={() => handleApprove(s.id, s.fullName)} className="bg-green-600 text-white px-4 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-green-700 transition flex items-center gap-1">
                    <CheckCircle size={11}/> Setujui
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ACTIVE STAFF TABLE */}
      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-2">
          <Users size={16} className="text-gray-500"/>
          <span className="font-black text-sm uppercase tracking-widest text-gray-700">Akun Aktif ({active.length})</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-100 text-[10px] uppercase tracking-widest text-gray-400">
                <th className="px-5 py-3 font-bold">Nama & Email</th>
                <th className="px-4 py-3 font-bold">Role</th>
                <th className="px-4 py-3 font-bold">Tampilan yang Dilihat</th>
                <th className="px-4 py-3 font-bold">Toko / Lokasi</th>
                <th className="px-4 py-3 font-bold">Status</th>
                <th className="px-4 py-3 font-bold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {active.map(s => {
                const r = roleOf(s.role);
                const viewLabel =
                  s.role === 'SUPERADMIN'  ? 'Semua modul' :
                  s.role === 'ADMIN'        ? 'Inventory, POS, Orders, CS Dispatcher' :
                  s.role === 'AFTER_SALES'  ? 'Service Center — Dispatcher & Dashboard' :
                  s.role === 'TECH'         ? 'Tech Workspace & My Performance' :
                  s.role === 'CASHIER'      ? 'POS saja' : '—';
                const storeName = stores.find(st => st.id === s.storeId)?.name || s.storeId || 'Tidak diset';
                return (
                  <tr key={s.id} className="hover:bg-gray-50/70 transition">
                    <td className="px-5 py-4">
                      <p className="font-bold text-sm text-gray-900">{s.fullName || '—'}</p>
                      <p className="text-xs text-gray-400">{s.email}</p>
                    </td>
                    <td className="px-4 py-4">
                      <span className={`px-2.5 py-1 rounded text-[9px] font-black tracking-widest uppercase ${r?.color || 'bg-gray-100 text-gray-600'}`}>
                        {r?.label || s.role}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <p className="text-xs text-gray-600 font-medium">{viewLabel}</p>
                    </td>
                    <td className="px-4 py-4">
                      <span className="bg-gray-100 border border-gray-200 px-2 py-1 rounded text-[10px] font-bold uppercase tracking-widest text-gray-600">
                        {storeName}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <span className="flex items-center gap-1 text-green-600 text-[10px] font-bold uppercase tracking-widest">
                        <CheckCircle size={12}/> Aktif
                      </span>
                    </td>
                    <td className="px-4 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => openEdit(s)}
                          className="border border-gray-200 px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-gray-100 transition flex items-center gap-1 text-gray-600"
                        >
                          <Edit2 size={11}/> Edit Otoritas
                        </button>
                        {s.role !== 'SUPERADMIN' && (
                          <button
                            onClick={() => handleRevoke(s.id, s.fullName)}
                            className="border border-red-100 px-3 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-red-50 transition flex items-center gap-1 text-red-500"
                          >
                            <XCircle size={11}/> Cabut
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* EDIT MODAL */}
      {editModal.open && editModal.user && (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full shadow-2xl overflow-hidden">
            <div className="px-8 pt-8 pb-6 border-b border-gray-100">
              <div className="flex justify-between items-start">
                <div>
                  <h2 className="text-xl font-black uppercase tracking-widest text-black">Edit Otoritas</h2>
                  <p className="text-sm text-gray-500 mt-1">{editModal.user.fullName || editModal.user.email}</p>
                </div>
                <button onClick={() => setEditModal({ open: false, user: null })} className="text-gray-400 hover:text-black transition">
                  <X size={20}/>
                </button>
              </div>
            </div>

            <div className="px-8 py-6 space-y-5">
              {/* Role */}
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block mb-2">Role / Jabatan</label>
                <div className="space-y-2">
                  {ROLES.map(r => (
                    <label key={r.value} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${editForm.role === r.value ? 'border-black bg-gray-50' : 'border-gray-200 hover:border-gray-300'}`}>
                      <input
                        type="radio"
                        name="role"
                        value={r.value}
                        checked={editForm.role === r.value}
                        onChange={e => setEditForm({ ...editForm, role: e.target.value })}
                        className="mt-0.5 accent-black shrink-0"
                      />
                      <div>
                        <span className={`px-2 py-0.5 rounded text-[9px] font-black tracking-widest uppercase ${r.color}`}>{r.label}</span>
                        <p className="text-[10px] text-gray-500 mt-1 leading-relaxed">{r.desc}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* Supervisor — cuma buat role TECH */}
              {editForm.role === 'TECH' && (
                <div className="flex items-center justify-between p-3 rounded-xl border border-gray-200">
                  <div>
                    <p className="text-[10px] font-bold text-gray-600 uppercase tracking-widest">Supervisor</p>
                    <p className="text-[10px] text-gray-400 mt-0.5 leading-relaxed">Tiket yang diambil tetap normal, tapi skor di Team Performance dialihkan ke teknisi reguler dengan tiket paling sedikit.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditForm({ ...editForm, isSupervisor: !editForm.isSupervisor })}
                    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ml-3 ${editForm.isSupervisor ? 'bg-black' : 'bg-gray-200'}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${editForm.isSupervisor ? 'translate-x-5' : ''}`}/>
                  </button>
                </div>
              )}

              {/* Toko */}
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block mb-2">Toko / Lokasi Assigned</label>
                <select
                  value={editForm.storeId}
                  onChange={e => setEditForm({ ...editForm, storeId: e.target.value })}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm font-bold bg-white focus:outline-none focus:border-black transition"
                >
                  <option value="">— Tidak diset —</option>
                  <option value="gudang-utama">Gudang Utama</option>
                  {stores.map(st => (
                    <option key={st.id} value={st.id}>{st.name || st.id}</option>
                  ))}
                </select>
              </div>

              {/* Status */}
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block mb-2">Status Akses</label>
                <div className="flex gap-3">
                  <label className={`flex-1 flex items-center justify-center gap-2 p-3 rounded-xl border cursor-pointer transition ${editForm.isApproved ? 'border-green-400 bg-green-50' : 'border-gray-200'}`}>
                    <input type="radio" name="approved" checked={editForm.isApproved} onChange={() => setEditForm({ ...editForm, isApproved: true })} className="accent-green-600"/>
                    <span className="text-[10px] font-bold uppercase tracking-widest text-green-700">Aktif</span>
                  </label>
                  <label className={`flex-1 flex items-center justify-center gap-2 p-3 rounded-xl border cursor-pointer transition ${!editForm.isApproved ? 'border-red-400 bg-red-50' : 'border-gray-200'}`}>
                    <input type="radio" name="approved" checked={!editForm.isApproved} onChange={() => setEditForm({ ...editForm, isApproved: false })} className="accent-red-600"/>
                    <span className="text-[10px] font-bold uppercase tracking-widest text-red-600">Diblokir</span>
                  </label>
                </div>
              </div>
            </div>

            <div className="px-8 pb-8 flex gap-3">
              <button onClick={() => setEditModal({ open: false, user: null })} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">
                Batal
              </button>
              <button onClick={handleSave} disabled={saving} className="flex-1 py-3.5 bg-black text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-800 transition disabled:opacity-50">
                {saving ? 'Menyimpan...' : 'Simpan Otoritas'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
