"use client";

import { useEffect, useState } from 'react';
import { normalizePhone } from '@/lib/phone';
import { db, auth } from '@/lib/firebase';
import { PremiumAlert, PremiumConfirm, PremiumToast } from '@/lib/premiumAlert';
import { collection, getDocs, doc, getDoc, setDoc, deleteDoc, query, where, updateDoc, writeBatch } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';

import { useRouter } from 'next/navigation';
import { Store, MapPin, Users, Package, Plus, X, AlertTriangle, CheckCircle, ArrowDown, Trash2, TrendingUp, Clock, FileText, Eye, EyeOff, Printer, Wrench, Ban, Edit2 } from 'lucide-react';
import { createClient } from 'next-sanity';
import { BarChart, Bar, XAxis, Tooltip, ResponsiveContainer } from 'recharts';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

export default function AdminStores() {
  const [stores, setStores] = useState<any[]>([]);
  const [staffList, setStaffList] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  
  const [showAddForm, setShowAddForm] = useState(false);
  const [newStore, setNewStore] = useState({ name: '', code: '', type: 'BRANCH', floor: '', address: '', mapsLink: '', waNumber: '', accurateWarehouse: '' });
  const [selectedStore, setSelectedStore] = useState<any>(null);

  // [+] STATE EDIT STORE
  const [editStore, setEditStore] = useState<{
    id: string;
    name: string;
    code: string;
    type: string;
    floor: string;
    address: string;
    mapsLink: string;
    waNumber: string;
    accurateWarehouse: string;
    isServiceCenter: boolean;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  
  // [+] STATE UNTUK BRANCH 360° DASHBOARD
  const [storeTab, setStoreTab] = useState<'INVENTORY' | 'ANALYTICS' | 'SHIFTS'>('INVENTORY');
  const [storeOrders, setStoreOrders] = useState<any[]>([]);
  const [storeShifts, setStoreShifts] = useState<any[]>([]);
  const [isStoreDataLoading, setIsStoreDataLoading] = useState(false);
  const [revealedPins, setRevealedPins] = useState<Set<string>>(new Set());

  const router = useRouter();

  const togglePin = (staffId: string) => setRevealedPins(prev => {
    const next = new Set(prev);
    next.has(staffId) ? next.delete(staffId) : next.add(staffId);
    return next;
  });

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) { router.push('/admin9726/login'); return; }
      const userDoc = await getDoc(doc(db, "users", user.uid));
      if (userDoc.exists() && userDoc.data().role === 'SUPERADMIN') {
        fetchData();
      } else {
        PremiumAlert.fire({ title: 'Akses Ditolak', text: 'Hanya Superadmin yang bisa mengelola daftar cabang.', icon: 'error' });
        router.push('/admin9726');
      }
    });
    return () => unsubscribe();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      const storeSnap = await getDocs(collection(db, "stores"));
      setStores(storeSnap.docs.map(d => ({ id: d.id, ...d.data() })));

      // Samain daftar role dengan Directory & Authorities (/admin9726/staff) — sebelumnya
      // cuma narik ADMIN/SUPERADMIN, jadi TECH & AFTER_SALES yang assigned ke toko nggak
      // pernah kehitung di sini walau muncul di Directory.
      const staffSnap = await getDocs(query(collection(db, "users"), where("role", "in", ["SUPERADMIN", "ADMIN", "AFTER_SALES", "TECH", "CASHIER"])));
      setStaffList(staffSnap.docs.map(d => ({ id: d.id, ...d.data() })));

      const sanityProducts = await sanityClient.fetch(`*[_type == "product"]{ _id, name, variants[]{ colorName } }`);
      const fbProductsSnap = await getDocs(collection(db, "products"));
      const fbStocks = fbProductsSnap.docs.reduce((acc: any, doc) => {
        acc[doc.id] = doc.data().stocks || {};
        return acc;
      }, {});

      const mergedProducts = sanityProducts.map((sp: any) => ({
        id: sp._id,
        name: sp.name,
        variants: sp.variants?.map((v: any) => v.colorName) || ['Standard'],
        stocks: fbStocks[sp._id] || {}
      }));
      setProducts(mergedProducts);
    } catch (error) {
      console.error("Gagal menarik data:", error);
    } finally {
      setLoading(false);
    }
  };

  // [+] FUNGSI TARIK DATA 360° KHUSUS TOKO YANG DIKLIK
  const fetchStoreAnalytics = async (storeId: string) => {
    setIsStoreDataLoading(true);
    try {
      // 1. Tarik Orders Toko Ini
      const qOrders = query(collection(db, "orders"), where("storeId", "==", storeId));
      const snapOrders = await getDocs(qOrders);
      setStoreOrders(snapOrders.docs.map(d => ({ id: d.id, ...d.data() })));

      // 2. Tarik Z-Report / Shift Log Toko Ini
      const qShifts = query(collection(db, "pos_shifts"), where("storeId", "==", storeId));
      const snapShifts = await getDocs(qShifts);
      const shiftsData = snapShifts.docs.map(d => ({ id: d.id, ...d.data() }));
      // Sort manual desc by startTime
      shiftsData.sort((a: any, b: any) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime());
      setStoreShifts(shiftsData);
      
    } catch (error) {
      console.error("Gagal narik analitik toko:", error);
    } finally {
      setIsStoreDataLoading(false);
    }
  };

  const handleAddStore = async () => {
    if (!newStore.name.trim()) {
      PremiumAlert.fire({ title: 'Nama Wajib Diisi', text: 'Masukkan nama toko terlebih dahulu.', icon: 'warning' });
      return;
    }
    const storeId = newStore.name.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    const existing = await getDoc(doc(db, "stores", storeId));
    if (existing.exists()) {
      PremiumAlert.fire({ title: 'ID Sudah Ada', text: `Store ID "${storeId}" sudah terdaftar. Gunakan nama yang berbeda.`, icon: 'warning' });
      return;
    }
    try {
      await setDoc(doc(db, "stores", storeId), {
        name: newStore.name.trim(),
        code: newStore.code.trim().toUpperCase(),
        type: newStore.type,
        floor: newStore.floor.trim(),
        address: newStore.address.trim(),
        mapsLink: newStore.mapsLink.trim(),
        waNumber: newStore.waNumber.trim() ? normalizePhone(newStore.waNumber) : '',
        accurateWarehouse: newStore.accurateWarehouse.trim(),
        createdAt: new Date().toISOString(),
      });

      // Stok toko baru terisi sendiri dari gudang Accurate (isi kode gudangnya di stores/{id}.accurateWarehouse).
      PremiumAlert.fire({ title: 'Toko Ditambahkan!', text: `"${newStore.name}" berhasil didaftarkan. Stoknya akan terisi dari gudang Accurate dengan kode toko yang sama.`, icon: 'success', timer: 2500 });
      setShowAddForm(false);
      setNewStore({ name: '', code: '', type: 'BRANCH', floor: '', address: '', mapsLink: '', waNumber: '', accurateWarehouse: '' });
      fetchData();
    } catch {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal menambahkan toko. Coba lagi.', icon: 'error' });
    }
  };

  const openEditModal = (store: any) => {
    setEditStore({
      id: store.id,
      name: store.name || '',
      code: store.code || '',
      type: store.type || 'BRANCH',
      floor: store.floor || '',
      address: store.address || '',
      mapsLink: store.mapsLink || '',
      waNumber: store.waNumber || '',
      accurateWarehouse: store.accurateWarehouse || '',
      isServiceCenter: Boolean(store.isServiceCenter),
    });
  };

  const handleSaveEditStore = async () => {
    if (!editStore || !editStore.name.trim()) {
      PremiumAlert.fire({ title: 'Nama Wajib Diisi', text: 'Masukkan nama toko terlebih dahulu.', icon: 'warning' });
      return;
    }
    setIsSaving(true);
    try {
      const storeRef = doc(db, "stores", editStore.id);
      const updatedData: any = {
        name: editStore.name.trim(),
        code: editStore.code.trim().toUpperCase(),
        type: editStore.type,
        floor: editStore.floor.trim(),
        address: editStore.address.trim(),
        mapsLink: editStore.mapsLink.trim(),
        waNumber: editStore.waNumber.trim() ? normalizePhone(editStore.waNumber) : '',
        accurateWarehouse: editStore.accurateWarehouse.trim(),
        isServiceCenter: Boolean(editStore.isServiceCenter),
        updatedAt: new Date().toISOString(),
      };

      const batch = writeBatch(db);
      if (updatedData.isServiceCenter) {
        stores.filter(s => s.isServiceCenter && s.id !== editStore.id).forEach(s => {
          batch.update(doc(db, "stores", s.id), { isServiceCenter: false });
        });
      }
      batch.update(storeRef, updatedData);
      await batch.commit();

      PremiumAlert.fire({
        title: 'Toko Berhasil Diupdate!',
        text: `Data "${updatedData.name}" berhasil disimpan.`,
        icon: 'success',
        timer: 2000,
      });

      setStores(prev => prev.map(s => {
        if (s.id === editStore.id) return { ...s, ...updatedData };
        if (updatedData.isServiceCenter && s.isServiceCenter) return { ...s, isServiceCenter: false };
        return s;
      }));

      if (selectedStore && selectedStore.id === editStore.id) {
        setSelectedStore((prev: any) => ({ ...prev, ...updatedData }));
      }

      setEditStore(null);
    } catch (err) {
      console.error("Gagal memperbarui toko:", err);
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal memperbarui data toko. Coba lagi.', icon: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  // Toko Service Center — walk-in ticket yang dibuat DI toko ini langsung masuk
  // antrean teknisi (nggak lewat alur kirim-internal ke pusat), karena bengkel
  // teknisinya memang fisik ada di toko ini. Cuma boleh 1 toko yang berstatus ini,
  // jadi begitu diaktifkan di satu toko, toko lain yang sebelumnya aktif otomatis dimatikan.
  const handleToggleServiceCenter = async (store: any) => {
    const next = !store.isServiceCenter;
    try {
      const batch = writeBatch(db);
      if (next) {
        stores.filter(s => s.isServiceCenter && s.id !== store.id).forEach(s => {
          batch.update(doc(db, "stores", s.id), { isServiceCenter: false });
        });
      }
      batch.update(doc(db, "stores", store.id), { isServiceCenter: next });
      await batch.commit();
      PremiumAlert.fire({ title: next ? 'Diset sebagai Service Center' : 'Status Service Center Dicabut', text: next ? `Walk-in ticket dari "${store.name}" sekarang langsung masuk antrean teknisi.` : `"${store.name}" kembali memakai alur kirim-internal ke pusat.`, icon: 'success', timer: 2500 });
      setSelectedStore((prev: any) => prev && prev.id === store.id ? { ...prev, isServiceCenter: next } : prev);
      fetchData();
    } catch {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengubah status Service Center.', icon: 'error' });
    }
  };

// FUNGSI BARU: HAPUS TOKO
  const handleDeleteStore = async (storeId: string, storeType: string) => {
    if (storeId === 'gudang-utama') {
      return PremiumAlert.fire({ title: 'Akses Ditolak', text: 'Gudang Utama bawaan sistem tidak boleh dihapus.', icon: 'error' });
    }
    
    const result = await PremiumConfirm.fire({
      title: 'Hapus Permanen?',
      text: 'Yakin ingin menghapus toko ini secara permanen? Data staf yang terikat pada toko ini akan kehilangan akses gudang!',
      icon: 'warning',
      confirmButtonText: 'Ya, Hapus Toko'
    });

    if (result.isConfirmed) {
      try {
        await deleteDoc(doc(db, "stores", storeId));
        PremiumAlert.fire({ title: 'Terhapus', text: 'Toko berhasil dihapus dari sistem.', icon: 'success' });
        setSelectedStore(null);
        fetchData();
      } catch (error) {
        PremiumAlert.fire({ title: 'Error', text: 'Gagal menghapus toko.', icon: 'error' });
      }
    }
  };

  const handleStoreSetStock = async (productId: string, variant: string, qty: number, storeId = selectedStore?.id) => {
    if (!storeId) return;
    try {
      const productRef = doc(db, 'products', productId);
      await updateDoc(productRef, {
        [`stocks.${storeId}.${variant}`]: qty,
      });

      setProducts(prev => prev.map(p => {
        if (p.id !== productId) return p;
        const nextStocks = { ...(p.stocks || {}) };
        if (!nextStocks[storeId]) nextStocks[storeId] = {};
        nextStocks[storeId][variant] = qty;
        return { ...p, stocks: nextStocks };
      }));

      PremiumToast.fire({
        icon: 'success',
        title: qty === 0 ? `${variant}: Dimatikan (Habis)` : `${variant}: ${qty} unit`,
      });
    } catch (e) {
      console.error(e);
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengubah stok cabang.', icon: 'error' });
    }
  };

  const getStoreInventoryStats = (storeId: string) => {
    let empty = 0, low = 0, good = 0;
    const inventoryDetails: any[] = [];

    products.forEach(p => {
      p.variants.forEach((variant: string) => {
        const qty = p.stocks[storeId]?.[variant] || 0;
        let status = '';
        
        if (qty === 0) { empty++; status = 'EMPTY'; }
        else if (qty < 5) { low++; status = 'LOW'; }
        else { good++; status = 'GOOD'; }

        inventoryDetails.push({ productId: p.id, productName: p.name, color: variant, qty, status });
      });
    });

    return { empty, low, good, details: inventoryDetails.sort((a, b) => a.qty - b.qty) };
  };

  if (loading) return <div className="p-10 font-bold animate-pulse text-gray-500">Menganalisis jaringan toko...</div>;

  return (
    <div className="pb-20">
      <div className="flex justify-between items-end mb-8">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-tighter flex items-center gap-3">
            <Store size={28} /> Branch Management
          </h1>
          <p className="text-sm text-gray-500 font-medium mt-1">Kelola cabang, penempatan staf, dan kesehatan stok.</p>
        </div>
        <button onClick={() => setShowAddForm(true)} className="bg-black text-white px-6 py-3 rounded-lg font-bold text-xs uppercase tracking-widest hover:bg-gray-800 transition flex items-center gap-2">
          <Plus size={16} /> Setup New Store
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {stores.map(store => {
          const storeStaff = staffList.filter(s => s.storeId === store.id);
          return (
            <div key={store.id} onClick={() => { setSelectedStore(store); setStoreTab('INVENTORY'); fetchStoreAnalytics(store.id); }} className="bg-white border border-gray-200 p-6 rounded-xl shadow-sm hover:shadow-md transition cursor-pointer group flex flex-col justify-between">
              <div>
                <div className="flex justify-between items-start mb-2 gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-black text-lg uppercase tracking-tight group-hover:text-blue-600 transition truncate">{store.name}</h2>
                      {store.code && (
                        <span className="text-[10px] font-mono font-bold bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded shrink-0">
                          {store.code}
                        </span>
                      )}
                    </div>
                    {store.floor && store.floor !== '-' && (
                      <p className="text-[11px] font-bold text-blue-600 uppercase tracking-wider truncate mt-0.5">{store.floor}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(store);
                      }}
                      className="p-1.5 hover:bg-gray-100 text-gray-400 hover:text-black rounded-lg transition"
                      title="Edit Data Toko"
                    >
                      <Edit2 size={14} />
                    </button>
                    <span className={`text-[9px] font-black tracking-widest uppercase px-2 py-1 rounded ${store.type === 'MAIN' ? 'bg-black text-white' : 'bg-gray-100 text-gray-500'}`}>{store.type}</span>
                  </div>
                </div>

                {store.isServiceCenter && (
                  <div className="mb-2">
                    <span className="text-[9px] font-black tracking-widest uppercase px-2 py-0.5 rounded bg-indigo-100 text-indigo-700 inline-flex items-center gap-1"><Wrench size={10}/> Service Center</span>
                  </div>
                )}

                <div className="flex items-start gap-2 text-gray-500 text-xs font-medium mb-4">
                  <MapPin size={14} className="shrink-0 mt-0.5" />
                  <p className="line-clamp-2">{store.address || 'Belum ada alamat'}</p>
                </div>
              </div>

              <div className="pt-4 border-t border-gray-100 flex justify-between items-center text-sm font-bold">
                <div className="flex items-center gap-2 text-indigo-600"><Users size={16} /> {storeStaff.length} Staff</div>
                <div className="text-gray-400 text-[10px] uppercase tracking-widest flex items-center gap-1 group-hover:text-black transition">Manage <ArrowDown size={12} className="-rotate-90"/></div>
              </div>
            </div>
          );
        })}
      </div>

      {showAddForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-lg max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h2 className="text-xl font-black uppercase tracking-tight flex items-center gap-2">
                <Store size={20} /> Create New Branch
              </h2>
              <button onClick={() => setShowAddForm(false)} className="p-2 hover:bg-gray-200 rounded-full transition text-gray-400 hover:text-black">
                <X size={18} />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 flex-1">
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">Store Name <span className="text-red-500">*</span></label>
                <input value={newStore.name} onChange={e => setNewStore({...newStore, name: e.target.value})} placeholder="Misal: Bose Plaza Indonesia" className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-bold text-sm bg-white" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">Kode Cabang</label>
                  <input value={newStore.code} onChange={e => setNewStore({...newStore, code: e.target.value.toUpperCase()})} placeholder="Misal: PI, PIM" maxLength={10} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-mono font-bold text-sm bg-white" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">Tipe Lokasi</label>
                  <select value={newStore.type} onChange={e => setNewStore({...newStore, type: e.target.value})} className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-bold text-sm bg-white cursor-pointer">
                    <option value="BRANCH">Toko Cabang (Retail POS & Pick-Up)</option>
                    <option value="HQ">Toko Utama (HQ & Origin RajaOngkir)</option>
                    <option value="MAIN">Gudang Utama (Pusat Suplai & Delivery)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">Lantai / Unit Mall</label>
                <input value={newStore.floor} onChange={e => setNewStore({...newStore, floor: e.target.value})} placeholder="Misal: Level 3 Unit 12A" className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm bg-white" />
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">Full Address</label>
                <textarea value={newStore.address} onChange={e => setNewStore({...newStore, address: e.target.value})} placeholder="Alamat lengkap toko..." className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm bg-white resize-none" rows={3}></textarea>
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">Google Maps Link</label>
                <input value={newStore.mapsLink} onChange={e => setNewStore({...newStore, mapsLink: e.target.value})} placeholder="https://maps.app.goo.gl/..." className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm text-blue-600 bg-white" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">No. WhatsApp Toko / Sales</label>
                  <input value={newStore.waNumber} onChange={e => setNewStore({...newStore, waNumber: e.target.value.replace(/[^0-9+]/g, '')})} placeholder="0812xxxxxxxx" className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm bg-white" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">Kode Gudang Accurate</label>
                  <input value={newStore.accurateWarehouse} onChange={e => setNewStore({...newStore, accurateWarehouse: e.target.value})} placeholder="Misal: SIM - PIM" className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm bg-white" />
                </div>
              </div>
            </div>
            <div className="p-6 border-t border-gray-100 bg-gray-50 flex gap-3">
              <button onClick={() => setShowAddForm(false)} className="flex-1 border border-gray-300 text-gray-700 py-3 font-bold text-xs uppercase tracking-widest rounded-lg hover:bg-gray-100 transition">Cancel</button>
              <button onClick={handleAddStore} className="flex-1 bg-black text-white py-3 font-bold text-xs uppercase tracking-widest rounded-lg hover:bg-gray-800 transition">Save Store</button>
            </div>
          </div>
        </div>
      )}

      {selectedStore && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-4xl max-h-[90vh] rounded-xl shadow-2xl flex flex-col overflow-hidden">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50 gap-4 flex-wrap">
              <div className="flex-1 min-w-[240px]">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-2xl font-black uppercase tracking-tighter">{selectedStore.name}</h2>
                  {selectedStore.code && (
                    <span className="text-xs font-mono font-black tracking-wider bg-gray-200 text-gray-700 px-2 py-0.5 rounded">
                      {selectedStore.code}
                    </span>
                  )}
                  <span className={`text-[9px] font-black tracking-widest uppercase px-2 py-0.5 rounded ${selectedStore.type === 'MAIN' ? 'bg-black text-white' : 'bg-gray-200 text-gray-600'}`}>
                    {selectedStore.type}
                  </span>
                </div>
                {selectedStore.floor && selectedStore.floor !== '-' && (
                  <p className="text-xs text-blue-600 font-bold uppercase tracking-wider mt-0.5">{selectedStore.floor}</p>
                )}
                <p className="text-xs text-gray-500 font-medium mt-1"><MapPin size={12} className="inline mr-1"/> {selectedStore.address || 'Belum ada alamat'}</p>
                
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  {selectedStore.mapsLink && (
                    <a href={selectedStore.mapsLink} target="_blank" rel="noopener noreferrer" className="text-[10px] bg-blue-100 text-blue-600 px-2.5 py-1 font-bold uppercase tracking-widest rounded hover:bg-blue-200">
                      Open in Maps
                    </a>
                  )}
                  <button
                    onClick={() => openEditModal(selectedStore)}
                    className="text-[10px] bg-green-100 text-green-700 px-2.5 py-1 font-bold uppercase tracking-widest rounded hover:bg-green-200"
                    title="Klik untuk ubah data toko termasuk no WA"
                  >
                    WA: {selectedStore.waNumber || 'Belum diset'}
                  </button>
                  {selectedStore.accurateWarehouse && (
                    <span className="text-[10px] bg-purple-100 text-purple-700 px-2.5 py-1 font-bold uppercase tracking-widest rounded">
                      Gudang Accurate: {selectedStore.accurateWarehouse}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {/* TOMBOL EDIT TOKO */}
                <button
                  onClick={() => openEditModal(selectedStore)}
                  className="bg-black hover:bg-gray-800 text-white px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-widest transition flex items-center gap-1.5 shadow-sm"
                >
                  <Edit2 size={12}/> Edit Data Toko
                </button>
                {/* TOMBOL SERVICE CENTER */}
                <button onClick={() => handleToggleServiceCenter(selectedStore)} className={`px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-widest transition flex items-center gap-1 border ${selectedStore.isServiceCenter ? 'bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-700' : 'text-indigo-600 border-indigo-500 hover:bg-indigo-500 hover:text-white'}`}>
                  <Wrench size={12}/> {selectedStore.isServiceCenter ? 'Service Center Aktif' : 'Set Service Center'}
                </button>
                {/* TOMBOL HAPUS TOKO */}
                <button onClick={() => handleDeleteStore(selectedStore.id, selectedStore.type)} className="text-red-500 hover:text-white hover:bg-red-500 border border-red-500 px-3 py-1.5 rounded text-[10px] font-bold uppercase tracking-widest transition flex items-center gap-1">
                  <Trash2 size={12}/> Hapus
                </button>
                <button onClick={() => setSelectedStore(null)} className="p-2 hover:bg-gray-200 rounded-full transition"><X size={20}/></button>
              </div>
            </div>

{/* TABS MENU 360° DASHBOARD */}
            <div className="flex px-6 border-b border-gray-200 bg-white">
              <button onClick={() => setStoreTab('INVENTORY')} className={`px-6 py-4 text-[11px] font-bold uppercase tracking-widest transition-all ${storeTab === 'INVENTORY' ? 'border-b-2 border-black text-black' : 'text-gray-400 hover:text-black'}`}>Inventory & Staff</button>
              <button onClick={() => setStoreTab('ANALYTICS')} className={`px-6 py-4 text-[11px] font-bold uppercase tracking-widest transition-all ${storeTab === 'ANALYTICS' ? 'border-b-2 border-black text-black' : 'text-gray-400 hover:text-black'}`}>Sales Analytics</button>
              <button onClick={() => setStoreTab('SHIFTS')} className={`px-6 py-4 text-[11px] font-bold uppercase tracking-widest transition-all ${storeTab === 'SHIFTS' ? 'border-b-2 border-black text-black' : 'text-gray-400 hover:text-black'}`}>Z-Report Logs</button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 bg-gray-50/30">
              {isStoreDataLoading ? (
                <div className="flex justify-center items-center h-40 text-gray-400 font-bold uppercase tracking-widest text-xs animate-pulse">Menyelaraskan Data 360°...</div>
              ) : (
                <>
                  {/* TAB 1: INVENTORY & STAFF (YANG LAMA) */}
                  {storeTab === 'INVENTORY' && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                      <div className="md:col-span-1 border-r border-gray-100 pr-6">
                        <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-4 flex items-center gap-2"><Users size={14}/> Assigned Staff</h3>
                        <div className="space-y-3">
                          {staffList.filter(s => s.storeId === selectedStore.id).length === 0 ? (
                            <p className="text-xs text-gray-400 italic">Belum ada staff.</p>
                          ) : (
                            staffList.filter(s => s.storeId === selectedStore.id).map(staff => (
                              <div key={staff.id} className="bg-white shadow-sm p-4 rounded-xl border border-gray-100 relative group hover:border-black transition-colors">
                                
                                <div className="flex justify-between items-start">
                                  <div>
                                    <p className="font-bold text-sm text-[#131317]">{staff.fullName || staff.firstName}</p>
                                    <p className="text-[10px] text-gray-500 font-medium mt-0.5">{staff.email}</p>
                                  </div>
                                  <div className="text-right">
                                    <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1">POS PIN</p>
                                    <div className="flex items-center gap-1 justify-end">
                                      <span className="font-mono font-black text-sm bg-gray-50 border border-gray-200 px-2 py-1 rounded tracking-[0.2em]">
                                        {revealedPins.has(staff.id) ? (staff.posPin || '-----') : '•••••'}
                                      </span>
                                      <button onClick={e => { e.stopPropagation(); togglePin(staff.id); }} className="text-gray-400 hover:text-black transition p-1" title={revealedPins.has(staff.id) ? 'Sembunyikan PIN' : 'Tampilkan PIN'}>
                                        {revealedPins.has(staff.id) ? <EyeOff size={13} /> : <Eye size={13} />}
                                      </button>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex justify-between items-end mt-4 pt-4 border-t border-dashed border-gray-100">
                                  <span className={`inline-block px-2 py-1 text-[9px] font-black uppercase tracking-widest rounded ${staff.isApproved === false ? 'bg-yellow-100 text-yellow-700' : 'bg-blue-100 text-blue-700'}`}>
                                    {staff.isApproved === false ? 'PENDING APPROVAL' : staff.role}
                                  </span>
                                  
                                  <div className="flex gap-2">
                                    {/* [+] TOMBOL RESET PIN UNTUK MANAGEMENT */}
                                    {staff.isApproved !== false && (
                                      <button 
                                        onClick={async () => {
                                          const result = await PremiumConfirm.fire({
                                            title: 'Reset PIN Kasir?',
                                            text: `Sistem akan membuat 5 digit PIN baru secara acak untuk staf ${staff.fullName || staff.firstName}. Lanjutkan?`,
                                            icon: 'warning'
                                          });
                                          if (result.isConfirmed) {
                                            const newPin = Math.floor(10000 + Math.random() * 90000).toString();
                                            try {
                                              await updateDoc(doc(db, "users", staff.id), { posPin: newPin });
                                              fetchData();
                                              PremiumAlert.fire({ 
                                                title: 'PIN Direset', 
                                                html: `PIN kasir untuk <b>${staff.fullName || staff.firstName}</b> berhasil direset.<br><br><span class="text-2xl tracking-[0.5em] font-black bg-gray-100 px-3 py-2 rounded border border-gray-200 mt-4 inline-block">${newPin}</span>`, 
                                                icon: 'success' 
                                              });
                                            } catch (e) {
                                              console.error(e);
                                            }
                                          }
                                        }}
                                        className="text-[9px] bg-white border border-gray-300 text-gray-700 px-3 py-1.5 rounded font-bold uppercase tracking-widest hover:border-black hover:text-black transition"
                                      >
                                        Reset PIN
                                      </button>
                                    )}

                                    {/* TOMBOL APPROVE JIKA STATUS MASIH PENDING */}
                                    {staff.isApproved === false && (
                                      <button 
                                        onClick={async () => {
                                          try {
                                            await updateDoc(doc(db, "users", staff.id), { isApproved: true });
                                            fetchData(); 
                                            PremiumAlert.fire({ title: 'Disetujui', text: 'Akun staf berhasil diaktifkan!', icon: 'success' });
                                          } catch (e) { console.error(e); }
                                        }}
                                        className="text-[9px] bg-black text-white px-3 py-1.5 rounded font-bold uppercase tracking-widest hover:bg-gray-800 transition"
                                      >
                                        Approve
                                      </button>
                                    )}
                                  </div>
                                </div>

                              </div>
                            ))
                          )}
                        </div>
                      </div>

                      <div className="md:col-span-2">
                        <div className="flex justify-between items-center mb-4">
                          <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 flex items-center gap-2"><Package size={14}/> Inventory Health & Quick Stock</h3>
                          <span className="text-[10px] text-gray-400 font-medium">Stok dari gudang Accurate SIM</span>
                        </div>
                        {(() => {
                          const stats = getStoreInventoryStats(selectedStore.id);
                          return (
                            <>
                              <div className="grid grid-cols-3 gap-3 mb-6">
                                <div className="bg-red-50 border border-red-100 p-3 rounded-lg text-center"><p className="text-[10px] font-bold text-red-400 uppercase">Out of Stock</p><p className="text-xl font-black text-red-600">{stats.empty}</p></div>
                                <div className="bg-yellow-50 border border-yellow-100 p-3 rounded-lg text-center"><p className="text-[10px] font-bold text-yellow-500 uppercase">Low Stock</p><p className="text-xl font-black text-yellow-600">{stats.low}</p></div>
                                <div className="bg-green-50 border border-green-100 p-3 rounded-lg text-center"><p className="text-[10px] font-bold text-green-500 uppercase">Good</p><p className="text-xl font-black text-green-600">{stats.good}</p></div>
                              </div>
                              <div className="max-h-[340px] overflow-y-auto border border-gray-100 rounded-lg bg-white">
                                <table className="w-full text-left text-sm">
                                  <thead className="bg-gray-50 sticky top-0">
                                    <tr className="text-[10px] uppercase tracking-widest text-gray-500">
                                      <th className="p-3 font-bold">Product</th>
                                      <th className="p-3 font-bold text-blue-600 border-b-2 border-blue-600">Color Variant</th>
                                      <th className="p-3 font-bold text-center">Status</th>
                                      <th className="p-3 font-bold text-right">Aksi</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {stats.details.map((item, idx) => {
                                      const isOos = item.qty === 0;
                                      return (
                                        <tr key={idx} className="border-t border-gray-100 hover:bg-gray-50 transition-colors">
                                          <td className="p-3 font-bold text-gray-800 truncate max-w-[180px]">{item.productName}</td>
                                          <td className="p-3 text-blue-600 font-bold text-xs uppercase tracking-wider">{item.color}</td>
                                          <td className="p-3 text-center">
                                            {isOos ? (
                                              <span className="bg-red-100 text-red-800 border border-red-200 px-2 py-0.5 rounded text-[10px] font-black inline-flex items-center gap-1">
                                                <Ban size={10}/> Habis
                                              </span>
                                            ) : (
                                              <span className="bg-blue-100 text-blue-800 border border-blue-200 px-2 py-0.5 rounded text-[10px] font-black">
                                                {item.qty} unit
                                              </span>
                                            )}
                                          </td>
                                          <td className="p-3 text-right">
                                            <div className="flex items-center justify-end gap-1.5">
                                              {!isOos && (
                                                <button
                                                  onClick={() => handleStoreSetStock(item.productId, item.color, 0)}
                                                  title="Set Habis (0)"
                                                  className="bg-gray-100 hover:bg-red-500 text-gray-600 hover:text-white px-2 py-1 rounded text-[10px] font-bold transition"
                                                >
                                                  Habis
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
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  )}

                  {/* TAB 2: SALES ANALYTICS (OMZET & LEADERBOARD) */}
                  {storeTab === 'ANALYTICS' && (() => {
                    const validOrders = storeOrders.filter(o => ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status));
                    const totalRev = validOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0);
                    
                    // Kinerja Kasir (Leaderboard)
                    const cashierStats: Record<string, { count: number, rev: number }> = {};
                    validOrders.forEach(o => {
                      const cName = o.cashier || 'System/Web';
                      if (!cashierStats[cName]) cashierStats[cName] = { count: 0, rev: 0 };
                      cashierStats[cName].count += 1;
                      cashierStats[cName].rev += (o.totalAmount || 0);
                    });
                    const leaderboard = Object.keys(cashierStats).map(k => ({ name: k, ...cashierStats[k] })).sort((a,b) => b.rev - a.rev);

                    // Omzet 7 Hari Terakhir
                    const last7Days: Record<string, number> = {};
                    for (let i=6; i>=0; i--) {
                      const d = new Date(); d.setDate(d.getDate() - i);
                      last7Days[d.toLocaleDateString('en-GB', {day:'numeric', month:'short'})] = 0;
                    }
                    validOrders.forEach(o => {
                      const dLabel = new Date(o.createdAt).toLocaleDateString('en-GB', {day:'numeric', month:'short'});
                      if (last7Days[dLabel] !== undefined) last7Days[dLabel] += (o.totalAmount || 0);
                    });
                    const chartData = Object.keys(last7Days).map(k => ({ date: k, Revenue: last7Days[k] }));

                    return (
                      <div className="space-y-6">
                        <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm flex justify-between items-center">
                          <div>
                            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">Total Revenue (All Time)</p>
                            <p className="text-3xl font-black tracking-tighter">Rp {totalRev.toLocaleString('id-ID')}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">Total Orders</p>
                            <p className="text-3xl font-black tracking-tighter">{validOrders.length}</p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                          <div className="lg:col-span-2 bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                            <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-6 flex items-center gap-2"><TrendingUp size={14}/> Revenue Last 7 Days</h3>
                            <div className="h-[200px] w-full">
                              <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={chartData}>
                                  <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10 }} />
                                  {/* [+] FIX TS ERROR: Ubah (val: number) menjadi (val: any) dan pastikan di-convert ke Number */}
                                  <Tooltip cursor={{fill: '#f4f4f5'}} formatter={(val: any) => `Rp ${(Number(val)/1000).toLocaleString('id-ID')}k`} />
                                  <Bar dataKey="Revenue" fill="#131317" radius={[4,4,0,0]} />
                                </BarChart>
                              </ResponsiveContainer>
                            </div>
                          </div>
                          <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
                            <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-4 flex items-center gap-2"><Users size={14}/> Cashier Leaderboard</h3>
                            <div className="space-y-4">
                              {leaderboard.map((c, i) => (
                                <div key={i} className="flex justify-between items-center border-b border-gray-50 pb-2">
                                  <div>
                                    <p className="font-bold text-[13px]">{c.name}</p>
                                    <p className="text-[10px] text-gray-500 font-bold uppercase">{c.count} Orders</p>
                                  </div>
                                  <p className="font-black text-[13px] text-green-700">Rp {(c.rev || 0).toLocaleString('id-ID')}</p>
                                </div>
                              ))}
                              {leaderboard.length === 0 && <p className="text-xs text-gray-400 italic">Belum ada transaksi.</p>}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* TAB 3: Z-REPORT SHIFT LOGS */}
                  {storeTab === 'SHIFTS' && (
                    <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
                      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 bg-gray-50/60">
                        <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">Riwayat Shift — {selectedStore?.name}</p>
                        <button onClick={() => window.print()} className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:text-black border border-gray-200 hover:border-black px-3 py-1.5 rounded-lg transition print:hidden">
                          <Printer size={12} /> Print Z-Report
                        </button>
                      </div>
                      <table className="w-full text-left text-sm">
                        <thead className="bg-gray-50 sticky top-0 border-b border-gray-200">
                          <tr className="text-[10px] uppercase tracking-widest text-gray-500">
                            <th className="p-4 font-bold">Waktu Buka & Tutup</th>
                            <th className="p-4 font-bold">Kasir Penanggung Jawab</th>
                            <th className="p-4 font-bold text-right">Total Transaksi (EDC/QRIS)</th>
                            <th className="p-4 font-bold text-center">Status Sesi</th>
                          </tr>
                        </thead>
                        <tbody>
                          {storeShifts.length === 0 ? (
                            <tr><td colSpan={4} className="p-10 text-center text-gray-400">Belum ada riwayat shift/Z-Report di toko ini.</td></tr>
                          ) : (
                            storeShifts.map((shift, i) => (
                              <tr key={i} className="border-b border-gray-100 hover:bg-gray-50">
                                <td className="p-4">
                                  <p className="font-bold text-[13px]">{new Date(shift.startTime).toLocaleString('id-ID', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'})}</p>
                                  <p className="text-[10px] text-gray-500 uppercase font-bold mt-1">S/D: {shift.endTime ? new Date(shift.endTime).toLocaleString('id-ID', {hour:'2-digit', minute:'2-digit'}) : 'Sedang Berjalan'}</p>
                                </td>
                                <td className="p-4 font-bold text-[#131317] text-[13px]">{shift.cashierName || 'Admin'}</td>
                                <td className="p-4 text-right">
                                  <p className="font-black text-[13px] text-blue-700">Rp {(shift.totalSales || 0).toLocaleString('id-ID')}</p>
                                </td>
                                <td className="p-4 text-center">
                                  <span className={`px-2 py-1 text-[9px] font-black uppercase tracking-widest rounded ${shift.status === 'OPEN' ? 'bg-blue-100 text-blue-700' : 'bg-green-100 text-green-700'}`}>{shift.status}</span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                </>
              )}
            </div>
          </div>
        </div>
      )}

      {editStore && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[70] backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-lg max-h-[90vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50/80">
              <div>
                <h2 className="text-xl font-black uppercase tracking-tight flex items-center gap-2">
                  <Edit2 size={18} /> Edit Data Toko
                </h2>
                <p className="text-[11px] text-gray-500 font-medium mt-0.5">
                  ID Sistem: <span className="font-mono font-bold text-gray-700 bg-gray-200/70 px-1.5 py-0.5 rounded">{editStore.id}</span>
                </p>
              </div>
              <button 
                onClick={() => setEditStore(null)} 
                className="p-2 hover:bg-gray-200 rounded-full transition text-gray-400 hover:text-black"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 flex-1">
              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">
                  Nama Toko / Branch Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={editStore.name}
                  onChange={e => setEditStore({ ...editStore, name: e.target.value })}
                  placeholder="Misal: Bose Pondok Indah Mall"
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-bold text-sm bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">
                    Kode Singkatan
                  </label>
                  <input
                    type="text"
                    value={editStore.code}
                    onChange={e => setEditStore({ ...editStore, code: e.target.value.toUpperCase() })}
                    placeholder="Misal: PIM, PLG"
                    maxLength={10}
                    className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-mono font-bold text-sm bg-white"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">
                    Tipe Lokasi
                  </label>
                  <select
                    value={editStore.type}
                    onChange={e => setEditStore({ ...editStore, type: e.target.value })}
                    className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-bold text-sm bg-white cursor-pointer"
                  >
                    <option value="BRANCH">Toko Cabang (Retail POS & Pick-Up)</option>
                    <option value="HQ">Toko Utama (HQ & Origin Ongkir)</option>
                    <option value="MAIN">Gudang Utama (Pusat Suplai & Delivery)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">
                  Lantai / Unit Lokasi Mall
                </label>
                <input
                  type="text"
                  value={editStore.floor}
                  onChange={e => setEditStore({ ...editStore, floor: e.target.value })}
                  placeholder="Misal: LT 1, South Skywalk No. S 114"
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm bg-white"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">
                  Alamat Lengkap
                </label>
                <textarea
                  value={editStore.address}
                  onChange={e => setEditStore({ ...editStore, address: e.target.value })}
                  placeholder="Alamat lengkap lokasi cabang..."
                  rows={3}
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm bg-white resize-none"
                />
              </div>

              <div>
                <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">
                  Link Google Maps
                </label>
                <input
                  type="url"
                  value={editStore.mapsLink}
                  onChange={e => setEditStore({ ...editStore, mapsLink: e.target.value })}
                  placeholder="https://maps.app.goo.gl/..."
                  className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm text-blue-600 bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">
                    No. WhatsApp Toko / Sales
                  </label>
                  <input
                    type="tel"
                    value={editStore.waNumber}
                    onChange={e => setEditStore({ ...editStore, waNumber: e.target.value.replace(/[^0-9+]/g, '') })}
                    placeholder="0812xxxxxxxx"
                    className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm bg-white"
                  />
                  <p className="text-[9px] text-gray-400 mt-1">Untuk notifikasi WA otomatis</p>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest block mb-1">
                    Kode Gudang Accurate
                  </label>
                  <input
                    type="text"
                    value={editStore.accurateWarehouse}
                    onChange={e => setEditStore({ ...editStore, accurateWarehouse: e.target.value })}
                    placeholder="Misal: SIM - PIM"
                    className="w-full border border-gray-200 rounded-lg px-3.5 py-2.5 outline-none focus:border-black font-medium text-sm bg-white"
                  />
                  <p className="text-[9px] text-gray-400 mt-1">Sinkronisasi stok Accurate</p>
                </div>
              </div>

              {/* Checkbox Service Center */}
              <div className="p-3.5 bg-indigo-50/60 border border-indigo-100 rounded-xl flex items-start gap-3">
                <input
                  type="checkbox"
                  id="editIsServiceCenter"
                  checked={editStore.isServiceCenter}
                  onChange={e => setEditStore({ ...editStore, isServiceCenter: e.target.checked })}
                  className="mt-1 h-4 w-4 rounded text-indigo-600 focus:ring-indigo-500 border-gray-300 cursor-pointer"
                />
                <label htmlFor="editIsServiceCenter" className="cursor-pointer text-xs">
                  <span className="font-bold text-indigo-900 block flex items-center gap-1.5">
                    <Wrench size={12} className="text-indigo-600" /> Jadikan sebagai Service Center Resmi
                  </span>
                  <span className="text-[10px] text-indigo-700/80 block mt-0.5 leading-relaxed">
                    Walk-in ticket di cabang ini akan langsung masuk antrean teknisi (bengkel fisik ada di toko ini).
                  </span>
                </label>
              </div>
            </div>

            <div className="p-6 border-t border-gray-100 bg-gray-50 flex gap-3">
              <button
                type="button"
                onClick={() => setEditStore(null)}
                className="flex-1 border border-gray-300 text-gray-700 py-3 font-bold text-xs uppercase tracking-widest rounded-lg hover:bg-gray-100 transition"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveEditStore}
                disabled={isSaving}
                className="flex-1 bg-black text-white py-3 font-bold text-xs uppercase tracking-widest rounded-lg hover:bg-gray-800 transition disabled:opacity-50"
              >
                {isSaving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}