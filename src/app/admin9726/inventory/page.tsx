"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import React, { useEffect, useState } from 'react';
import { PremiumAlert, PremiumConfirm, PremiumToast } from '@/lib/premiumAlert';
import Swal from 'sweetalert2';
import { db, auth } from '@/lib/firebase';
import { doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, writeBatch, collection, query, where, orderBy, limit } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { createClient } from 'next-sanity';
import { Package, Save, RefreshCw, Search, ArrowRightLeft, X, ArrowRight, ChevronDown, ChevronUp, FileText, AlertTriangle, Truck, PackageX, CheckCircle, LayoutDashboard, Bell, Send, Trash2, Wrench, Ban, Edit2, Globe, Check } from 'lucide-react';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

type StockOpType = 'TRANSFER' | 'ADJUSTMENT' | 'INTERNAL_SERVICE';

export default function AdminInventory() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [products, setProducts] = useState<any[]>([]);
  const [storesList, setStoresList] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [userRole, setUserRole] = useState('ADMIN');
  const [userName, setUserName] = useState('');
  const [viewingStoreId, setViewingStoreId] = useState('');
  const [stockInputs, setStockInputs] = useState<Record<string, number>>({});
  const [activeTab, setActiveTab] = useState<'DASHBOARD' | 'STOCK' | 'MOVEMENTS' | 'RMA' | 'ALERTS'>('DASHBOARD');

  // UNIFIED STOCK OP MODAL
  const [stockOp, setStockOp] = useState<{ open: boolean; type: StockOpType }>({ open: false, type: 'TRANSFER' });
  const [stockOpForm, setStockOpForm] = useState({
    productId: '', variant: '', qty: 0,
    toStoreId: '',
    adjustType: 'DEDUCT', reason: 'Barang Rusak / Cacat',
    sn: '', issue: '',
  });

  const openStockOp = (type: StockOpType, prefill?: Partial<typeof stockOpForm>) => {
    setStockOpForm({ productId: '', variant: '', qty: 0, toStoreId: '', adjustType: 'DEDUCT', reason: 'Barang Rusak / Cacat', sn: '', issue: '', ...prefill });
    setStockOp({ open: true, type });
  };
  const closeStockOp = () => { setStockOp(prev => ({ ...prev, open: false })); };

  // ALERTS
  const [alertGroups, setAlertGroups] = useState<any[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertExpanded, setAlertExpanded] = useState<Record<string, boolean>>({});
  const [alertBlasting, setAlertBlasting] = useState<Record<string, boolean>>({});
  const [alertBlastResults, setAlertBlastResults] = useState<Record<string, string>>({});
  const [alertFilter, setAlertFilter] = useState<'all' | 'pending' | 'notified'>('all');

  // MOVEMENTS
  const [mutationLogs, setMutationLogs] = useState<any[]>([]);
  const [selectedMutLog, setSelectedMutLog] = useState<any | null>(null);


  // STOCK filter / pagination
  const [stockFilter, setStockFilter] = useState<'ALL' | 'CRITICAL' | 'LOW'>('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // SALES HISTORY
  const [salesHistoryPid, setSalesHistoryPid] = useState<string | null>(null);
  const [salesHistoryData, setSalesHistoryData] = useState<Record<string, any[]>>({});

  // RMA
  const [rmaList, setRmaList] = useState<any[]>([]);

  const router = useRouter();

  // COMPUTED
  const totalAssets = products.reduce((sum, p) => {
    let q = 0;
    p.variants.forEach((v: string) => {
      const s = stockInputs[`${p._id}___${v}`] || 0;
      if (s < 9999) q += s;
    });
    return sum + (q * (p.price || 0));
  }, 0);

  const lowStockCount = products.reduce((count, p) => {
    let n = 0;
    p.variants.forEach((v: string) => { const s = stockInputs[`${p._id}___${v}`] || 0; if (s > 0 && s <= 5) n++; });
    return count + n;
  }, 0);

  const emptyStockCount = products.reduce((count, p) => {
    let n = 0;
    p.variants.forEach((v: string) => { if ((stockInputs[`${p._id}___${v}`] || 0) === 0) n++; });
    return count + n;
  }, 0);


  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin9726/login');
      else fetchData(user.uid);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => { if (activeTab === 'MOVEMENTS' && viewingStoreId) fetchMutationLogs(); }, [activeTab, viewingStoreId]);
  useEffect(() => { if (activeTab === 'RMA' && viewingStoreId) fetchRMAList(); }, [activeTab, viewingStoreId]);
  useEffect(() => { if (activeTab === 'ALERTS') fetchAlertGroups(); }, [activeTab]);
  useEffect(() => { setCurrentPage(1); }, [searchTerm]);

  const fetchData = async (uid: string) => {
    setLoading(true);
    try {
      const storeSnap = await getDocs(collection(db, 'stores'));
      setStoresList(storeSnap.docs.map(d => ({ id: d.id, ...d.data() })));

      const userDoc = await getDoc(doc(db, 'users', uid));
      const userData = userDoc.data();
      const currentStoreId = userData?.storeId || 'gudang-utama';
      const role = userData?.role || 'ADMIN';
      setUserRole(role);
      setViewingStoreId(currentStoreId);
      setUserName(userData?.fullName || 'Unknown Admin');

      const sanityProducts = await sanityClient.fetch(`
        *[_type == "product"] | order(name asc) {
          _id, name, price, "imageUrl": images[0].asset->url,
          variants[] { colorName }
        }
      `);

      const fbProductsSnap = await getDocs(collection(db, 'products'));
      const fbProductData = fbProductsSnap.docs.reduce((acc: any, document) => {
        acc[document.id] = document.data();
        return acc;
      }, {});

      const mergedData = [];
      const initialInputs: Record<string, number> = {};

      for (const sp of sanityProducts) {
        const variants = sp.variants && sp.variants.length > 0 ? sp.variants.map((v: any) => v.colorName) : ['Standard'];
        const rawProductData = fbProductData[sp._id] || {};
        const currentStoreStocks = rawProductData.stocks?.[currentStoreId] || {};
        variants.forEach((variantName: string) => {
          initialInputs[`${sp._id}___${variantName}`] = currentStoreStocks[variantName] || 0;
        });
        mergedData.push({ ...sp, variants, rawProductData });
      }

      setProducts(mergedData);
      setStockInputs(initialInputs);
    } catch (error) {
      console.error('Gagal menarik data:', error);
    } finally {
      setLoading(false);
    }
  };

  const switchToStore = (newStoreId: string) => {
    setViewingStoreId(newStoreId);
    const newInputs: Record<string, number> = {};
    products.forEach(p => {
      const storeStocks = p.rawProductData?.stocks?.[newStoreId] || {};
      p.variants.forEach((v: string) => { newInputs[`${p._id}___${v}`] = storeStocks[v] || 0; });
    });
    setStockInputs(newInputs);
  };

  const fetchMutationLogs = async () => {
    if (!viewingStoreId) return;
    try {
      const [snapFrom, snapTo] = await Promise.all([
        getDocs(query(collection(db, 'stock_mutations'), where('fromStore', '==', viewingStoreId), orderBy('timestamp', 'desc'), limit(50))),
        getDocs(query(collection(db, 'stock_mutations'), where('toStore', '==', viewingStoreId), orderBy('timestamp', 'desc'), limit(50))),
      ]);
      const seen = new Set<string>();
      const logs = [...snapFrom.docs, ...snapTo.docs]
        .filter(d => { if (seen.has(d.id)) return false; seen.add(d.id); return true; })
        .map(d => ({ id: d.id, ...d.data() }))
        .sort((a: any, b: any) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0))
        .slice(0, 50);
      setMutationLogs(logs);
    } catch (error) { console.error('Gagal ambil log mutasi', error); }
  };


  const fetchRMAList = async () => {
    try {
      const snap = await getDocs(query(collection(db, 'rma_requests'), where('requestingStore', '==', viewingStoreId)));
      setRmaList(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a: any, b: any) => (b.createdAt || '').localeCompare(a.createdAt || '')));
    } catch { /* silent */ }
  };

  const fetchAlertGroups = async () => {
    setAlertsLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'stock_alerts'), orderBy('createdAt', 'desc'), limit(500)));
      const docs: any[] = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
      const map: Record<string, any> = {};
      docs.forEach(d => {
        const key = `${d.productId}__${d.color || 'Standard'}`;
        if (!map[key]) map[key] = { key, productId: d.productId, productName: d.productName, productSlug: d.productSlug || '', color: d.color || 'Standard', alerts: [], notifiedCount: 0 };
        map[key].alerts.push(d);
        if (d.notified) map[key].notifiedCount++;
      });
      setAlertGroups(Object.values(map).sort((a: any, b: any) => b.alerts.length - a.alerts.length));
    } catch (e) { console.error('Gagal load stock alerts:', e); }
    finally { setAlertsLoading(false); }
  };

  const handleStockOp = async () => {
    const { type } = stockOp;
    const f = stockOpForm;

    if (type === 'TRANSFER') {
      if (!f.productId || !f.variant || !f.toStoreId || f.qty <= 0)
        return PremiumAlert.fire({ title: 'Data Tidak Lengkap', text: 'Mohon lengkapi semua form mutasi dan pastikan qty lebih dari 0!', icon: 'warning' });

      setSaving(true);
      try {
        const productRef = doc(db, 'products', f.productId);
        const productSnap = await getDoc(productRef);
        const currentData = productSnap.exists() ? productSnap.data() : { stocks: {} };
        const stockFrom = currentData.stocks?.[viewingStoreId]?.[f.variant] || 0;

        if (stockFrom < f.qty) {
          setSaving(false);
          return PremiumAlert.fire({ title: 'Stok Kurang', text: `Stok di lokasi ini tidak cukup! Sisa stok: ${stockFrom}`, icon: 'error' });
        }

        const stockTo = currentData.stocks?.[f.toStoreId]?.[f.variant] || 0;
        await updateDoc(productRef, {
          [`stocks.${viewingStoreId}.${f.variant}`]: stockFrom - f.qty,
          [`stocks.${f.toStoreId}.${f.variant}`]: stockTo + f.qty,
        });

        const productName = products.find(p => p._id === f.productId)?.name || 'Unknown Item';
        await addDoc(collection(db, 'stock_mutations'), {
          type: 'TRANSFER', productId: f.productId, productName, variant: f.variant,
          fromStore: viewingStoreId, toStore: f.toStoreId, qty: f.qty,
          adminUid: auth.currentUser!.uid, adminName: userName, timestamp: new Date().toISOString(),
        });

        PremiumAlert.fire({ title: 'Mutasi Berhasil', text: `Berhasil mentransfer ${f.qty} unit ke cabang tujuan!`, icon: 'success' });
        closeStockOp();
        fetchData(auth.currentUser!.uid);
        if (activeTab === 'MOVEMENTS') fetchMutationLogs();
      } catch {
        PremiumAlert.fire({ title: 'Gagal', text: 'Gagal melakukan mutasi stok.', icon: 'error' });
      } finally { setSaving(false); }

    } else if (type === 'ADJUSTMENT') {
      if (!f.productId || !f.variant || f.qty <= 0)
        return PremiumAlert.fire({ title: 'Data Tidak Lengkap', text: 'Pilih barang, varian, dan masukkan jumlah yang valid (minimal 1)!', icon: 'warning' });

      setSaving(true);
      try {
        const productRef = doc(db, 'products', f.productId);
        const productSnap = await getDoc(productRef);
        const currentData = productSnap.exists() ? productSnap.data() : { stocks: {} };
        const currentStock = currentData.stocks?.[viewingStoreId]?.[f.variant] || 0;

        if (f.adjustType === 'DEDUCT' && currentStock < f.qty) {
          setSaving(false);
          return PremiumAlert.fire({ title: 'Stok Tidak Cukup', text: `Tidak bisa memotong stok. Sisa stok di sistem: ${currentStock}`, icon: 'error' });
        }

        const finalStock = f.adjustType === 'DEDUCT' ? currentStock - f.qty : currentStock + f.qty;
        await updateDoc(productRef, { [`stocks.${viewingStoreId}.${f.variant}`]: finalStock });

        const productName = products.find(p => p._id === f.productId)?.name || 'Unknown Item';
        await addDoc(collection(db, 'stock_mutations'), {
          productId: f.productId, productName, variant: f.variant,
          fromStore: viewingStoreId, toStore: 'SYSTEM_ADJUSTMENT',
          qty: f.qty, type: f.adjustType, reason: f.reason,
          adminUid: auth.currentUser!.uid, adminName: userName, timestamp: new Date().toISOString(),
        });

        PremiumAlert.fire({ title: 'Berhasil', text: `Stok berhasil disesuaikan. Alasan: ${f.reason}`, icon: 'success' });
        closeStockOp();
        fetchData(auth.currentUser!.uid);
        if (activeTab === 'MOVEMENTS') fetchMutationLogs();
      } catch {
        PremiumAlert.fire({ title: 'Gagal', text: 'Terjadi kesalahan saat menyesuaikan stok.', icon: 'error' });
      } finally { setSaving(false); }

    } else if (type === 'INTERNAL_SERVICE') {
      if (!f.productId || !f.variant || !f.sn.trim() || !f.issue.trim())
        return PremiumAlert.fire({ title: 'Data Tidak Lengkap', text: 'Pilih barang, varian, isi SN dan keluhan kerusakannya!', icon: 'warning' });

      setSaving(true);
      try {
        const productRef = doc(db, 'products', f.productId);
        const productSnap = await getDoc(productRef);
        const currentData = productSnap.exists() ? productSnap.data() : { stocks: {} };
        const currentStock = currentData.stocks?.[viewingStoreId]?.[f.variant] || 0;

        if (currentStock < 1) {
          setSaving(false);
          return PremiumAlert.fire({ title: 'Stok Tidak Ada', text: 'Nggak ada stok unit ini di lokasi sekarang buat diajukan servis.', icon: 'error' });
        }

        const productName = products.find(p => p._id === f.productId)?.name || 'Unknown Item';

        // Unit keluar dari stok jual selama diservis — nanti otomatis balik +1 kalau
        // teknisi nge-verdict REPAIRED (TechKanban.tsx handleInternalRepairVerdict),
        // atau tetap berkurang selamanya kalau WRITTEN_OFF.
        await updateDoc(productRef, { [`stocks.${viewingStoreId}.${f.variant}`]: currentStock - 1 });

        const today = new Date();
        const dateString = `${String(today.getDate()).padStart(2, '0')}${String(today.getMonth() + 1).padStart(2, '0')}${today.getFullYear()}`;
        const suffix = String(Math.floor(1000 + Math.random() * 9000));
        const ticketId = `SVC-INT-${dateString}-${suffix}`;

        await setDoc(doc(db, 'tickets', ticketId), {
          ticketType: 'INTERNAL_STOCK_REPAIR',
          snReference: { productId: f.productId, storeId: viewingStoreId, variant: f.variant, sn: f.sn.trim() },
          productName,
          brand: 'Bose',
          issueSummary: f.issue.trim(),
          status: 'In Queue',
          techQueuedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          unreadAdmin: false,
          unreadCustomer: false,
          totalCost: 0,
        });
        await addDoc(collection(db, `tickets/${ticketId}/logs`), {
          text: `${userName} mengajukan servis internal dari Inventory untuk SN ${f.sn.trim()} (stok berkurang 1 sementara diproses).`,
          createdAt: new Date().toISOString(),
        });

        await addDoc(collection(db, 'stock_mutations'), {
          type: 'INTERNAL_SERVICE', productId: f.productId, productName, variant: f.variant,
          fromStore: viewingStoreId, toStore: 'SERVICE_CENTER', qty: 1, sn: f.sn.trim(), ticketId,
          adminUid: auth.currentUser!.uid, adminName: userName, timestamp: new Date().toISOString(),
        });

        PremiumAlert.fire({ title: 'Tiket Servis Dibuat', html: `Tiket <b>${ticketId}</b> masuk ke antrean teknisi.<br>Stok varian ini berkurang 1 sementara diproses.`, icon: 'success' });
        closeStockOp();
        fetchData(auth.currentUser!.uid);
        if (activeTab === 'MOVEMENTS') fetchMutationLogs();
      } catch (e) {
        console.error(e);
        PremiumAlert.fire({ title: 'Gagal', text: 'Terjadi kesalahan saat membuat tiket servis internal.', icon: 'error' });
      } finally { setSaving(false); }
    }
  };


  const handleCompleteRMA = async (rmaDoc: any) => {
    const result = await PremiumConfirm.fire({
      title: 'Konfirmasi RMA Selesai?',
      html: `Bose Corp sudah konfirmasi terima <b>${rmaDoc.items.length} unit</b>?<br>Stok terkait akan <b>dikurangi dari inventory</b>.`,
      icon: 'warning', confirmButtonText: 'Ya, Selesaikan RMA',
    });
    if (!result.isConfirmed) return;
    try {
      const grouped: Record<string, { productId: string; variant: string; sns: string[]; productName: string }> = {};
      for (const item of rmaDoc.items) {
        const key = `${item.productId}___${item.variant}`;
        if (!grouped[key]) grouped[key] = { productId: item.productId, variant: item.variant, sns: [], productName: item.productName || '' };
        grouped[key].sns.push(item.sn);
      }
      for (const group of Object.values(grouped)) {
        const productRef = doc(db, 'products', group.productId);
        const productSnap = await getDoc(productRef);
        if (productSnap.exists()) {
          const currentStock = productSnap.data()?.stocks?.[viewingStoreId]?.[group.variant] || 0;
          await updateDoc(productRef, { [`stocks.${viewingStoreId}.${group.variant}`]: Math.max(0, currentStock - group.sns.length) });
          await addDoc(collection(db, 'stock_mutations'), {
            productId: group.productId, productName: group.productName, variant: group.variant,
            fromStore: viewingStoreId, toStore: 'BOSE_CORP_RMA',
            qty: group.sns.length, type: 'RMA_SHIPPED', rmaId: rmaDoc.rmaId,
            adminUid: auth.currentUser?.uid || '', adminName: userName, timestamp: new Date().toISOString(),
          });
        }
      }
      await updateDoc(doc(db, 'rma_requests', rmaDoc.id), { status: 'COMPLETED', completedAt: new Date().toISOString() });
      PremiumAlert.fire({ title: 'RMA Selesai', text: 'Unit telah dihapus dari inventory.', icon: 'success' });
      fetchData(auth.currentUser!.uid);
      fetchRMAList();
    } catch { PremiumAlert.fire({ title: 'Gagal', text: 'Gagal menyelesaikan RMA.', icon: 'error' }); }
  };

  const handleUpdateRMAStatus = async (rmaDoc: any, newStatus: 'SHIPPED' | 'RECEIVED_BY_BOSE') => {
    await updateDoc(doc(db, 'rma_requests', rmaDoc.id), { status: newStatus });
    fetchRMAList();
  };

  const handleDeleteProduct = async (productId: string, productName: string) => {
    const result = await PremiumConfirm.fire({
      title: 'Hapus Data Inventory?',
      text: `Semua data stok "${productName}" di Firestore akan dihapus permanen. Produk tetap ada di Sanity. Yakin?`,
      icon: 'warning', confirmButtonText: 'Ya, Hapus', cancelButtonText: 'Batal',
    });
    if (!result.isConfirmed) return;
    try {
      await deleteDoc(doc(db, 'products', productId));
      setProducts(prev => prev.map(p => p._id === productId ? { ...p, rawProductData: {} } : p));
      setStockInputs(prev => {
        const updated = { ...prev };
        Object.keys(updated).forEach(k => { if (k.startsWith(`${productId}___`)) updated[k] = 0; });
        return updated;
      });
      PremiumAlert.fire({ title: 'Berhasil', text: `Data inventory "${productName}" telah dihapus.`, icon: 'success' });
    } catch { PremiumAlert.fire({ title: 'Gagal', text: 'Terjadi kesalahan saat menghapus data.', icon: 'error' }); }
  };

  const fetchSalesHistory = async (productId: string) => {
    if (salesHistoryPid === productId) { setSalesHistoryPid(null); return; }
    setSalesHistoryPid(productId);
    if (salesHistoryData[productId]) return;
    try {
      const snap = await getDocs(query(
        collection(db, 'stock_mutations'),
        where('productId', '==', productId),
        where('type', 'in', ['SALE', 'POS_SALE']),
        orderBy('timestamp', 'desc'), limit(50)
      ));
      setSalesHistoryData(prev => ({ ...prev, [productId]: snap.docs.map(d => ({ id: d.id, ...d.data() })) }));
    } catch { setSalesHistoryData(prev => ({ ...prev, [productId]: [] })); }
  };

  const handleAlertBlast = async (group: any) => {
    const pending = group.alerts.filter((a: any) => !a.notified);
    if (!pending.length) return;
    setAlertBlasting(prev => ({ ...prev, [group.key]: true }));
    try {
      const res = await fetch('/api/send-stock-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
        body: JSON.stringify({ emails: pending.map((a: any) => a.email), productName: group.productName, productSlug: group.productSlug, color: group.color }),
      });
      const data = await res.json();
      if (res.ok) {
        const batch = writeBatch(db);
        pending.forEach((a: any) => batch.update(doc(db, 'stock_alerts', a.id), { notified: true }));
        await batch.commit();
        setAlertBlastResults(prev => ({ ...prev, [group.key]: `✅ Terkirim ke ${data.sent} email${data.failed ? `, ${data.failed} gagal` : ''}` }));
        fetchAlertGroups();
      } else { setAlertBlastResults(prev => ({ ...prev, [group.key]: '❌ Gagal kirim email' })); }
    } catch { setAlertBlastResults(prev => ({ ...prev, [group.key]: '❌ Error koneksi' })); }
    finally { setAlertBlasting(prev => ({ ...prev, [group.key]: false })); }
  };

  const handleAlertDeleteGroup = async (group: any) => {
    if (!confirm(`Hapus semua ${group.alerts.length} alert untuk ${group.productName}?`)) return;
    const batch = writeBatch(db);
    group.alerts.forEach((a: any) => batch.delete(doc(db, 'stock_alerts', a.id)));
    await batch.commit();
    fetchAlertGroups();
  };

  // QUICK STOCK & UNLIMITED MANAGEMENT
  const handleSetVariantStock = async (productId: string, variant: string, qty: number, targetStoreId = viewingStoreId) => {
    const prod = products.find(p => p._id === productId);
    try {
      const productRef = doc(db, 'products', productId);
      await updateDoc(productRef, {
        [`stocks.${targetStoreId}.${variant}`]: qty,
      });

      setStockInputs(prev => ({
        ...prev,
        [`${productId}___${variant}`]: qty,
      }));

      setProducts(prev => prev.map(p => {
        if (p._id !== productId) return p;
        const nextStocks = { ...(p.rawProductData?.stocks || {}) };
        if (!nextStocks[targetStoreId]) nextStocks[targetStoreId] = {};
        nextStocks[targetStoreId][variant] = qty;
        return {
          ...p,
          rawProductData: {
            ...p.rawProductData,
            stocks: nextStocks,
          }
        };
      }));

      PremiumToast.fire({
        icon: 'success',
        title: qty === 0 
          ? `Varian ${variant} dimatikan (Habis)` 
          : `Stok ${variant} diupdate ke ${qty} unit`,
      });
    } catch (e) {
      console.error('Gagal update stok varian:', e);
      PremiumAlert.fire({ title: 'Gagal', text: 'Terjadi kesalahan saat mengupdate stok varian.', icon: 'error' });
    }
  };

  const handleSetProductAllVariants = async (productId: string, qty: number, targetStoreId = viewingStoreId) => {
    const prod = products.find(p => p._id === productId);
    if (!prod) return;
    const isHabis = qty === 0;
    const statusText = isHabis ? 'Habis (Semua Dinonaktifkan)' : `${qty} unit`;

    const storeName = (storesList.find(s => s.id === targetStoreId)?.name || targetStoreId).toUpperCase();
    const result = await PremiumConfirm.fire({
      title: isHabis ? 'Matikan Semua Varian (Habis)?' : `Set Semua Varian ke ${qty}?`,
      text: `Semua varian "${prod.name}" di cabang "${storeName}" akan diset ke ${statusText}.`,
      icon: isHabis ? 'warning' : 'question',
      confirmButtonText: 'Ya, Lanjutkan',
      cancelButtonText: 'Batal',
    });
    if (!result.isConfirmed) return;

    try {
      const productRef = doc(db, 'products', productId);
      const updates: Record<string, number> = {};
      prod.variants.forEach((v: string) => {
        updates[`stocks.${targetStoreId}.${v}`] = qty;
      });
      await updateDoc(productRef, updates);

      setStockInputs(prev => {
        const next = { ...prev };
        prod.variants.forEach((v: string) => {
          next[`${productId}___${v}`] = qty;
        });
        return next;
      });

      setProducts(prev => prev.map(p => {
        if (p._id !== productId) return p;
        const nextStocks = { ...(p.rawProductData?.stocks || {}) };
        if (!nextStocks[targetStoreId]) nextStocks[targetStoreId] = {};
        prod.variants.forEach((v: string) => {
          nextStocks[targetStoreId][v] = qty;
        });
        return {
          ...p,
          rawProductData: { ...p.rawProductData, stocks: nextStocks }
        };
      }));

      PremiumToast.fire({
        icon: 'success',
        title: `Semua varian "${prod.name}" diset ke ${statusText}`,
      });
    } catch (e) {
      console.error(e);
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal memperbarui varian produk.', icon: 'error' });
    }
  };

  const handleApplyVariantToAllStores = async (productId: string, variant: string, qty: number) => {
    const prod = products.find(p => p._id === productId);
    const isHabis = qty === 0;
    const statusText = isHabis ? 'Habis (0)' : `${qty} unit`;

    const result = await PremiumConfirm.fire({
      title: 'Terapkan ke SEMUA Toko?',
      html: `Varian <b>${prod?.name || ''} (${variant})</b> akan diset ke <b>${statusText}</b> di <b>SELURUH CABANG</b> (${storesList.length} toko). Lanjutkan?`,
      icon: 'warning',
      confirmButtonText: 'Ya, Terapkan ke Semua Cabang',
      cancelButtonText: 'Batal',
    });
    if (!result.isConfirmed) return;

    setSaving(true);
    try {
      const productRef = doc(db, 'products', productId);
      const updates: Record<string, number> = {};
      storesList.forEach(s => {
        updates[`stocks.${s.id}.${variant}`] = qty;
      });
      updates[`stocks.gudang-utama.${variant}`] = qty;

      await updateDoc(productRef, updates);
      await fetchData(auth.currentUser!.uid);

      PremiumAlert.fire({
        title: 'Berhasil!',
        text: `Varian "${variant}" berhasil diset ke ${statusText} di seluruh cabang.`,
        icon: 'success',
      });
    } catch (e) {
      console.error(e);
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal menerapkan ke seluruh cabang.', icon: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handlePromptCustomStock = async (productId: string, variant: string, currentStock: number) => {
    const prod = products.find(p => p._id === productId);
    const storeName = storesList.find(s => s.id === viewingStoreId)?.name || viewingStoreId.replace(/-/g, ' ').toUpperCase();
    const { value: newStockStr } = await Swal.fire({
      title: 'Edit Jumlah Stok Fisik',
      html: `<p class="text-xs text-gray-500 mb-2"><b>${prod?.name}</b> — <i>${variant}</i><br>Cabang: <b>${storeName}</b></p>`,
      input: 'number',
      inputValue: currentStock >= 9999 ? '' : currentStock,
      inputPlaceholder: 'Masukkan angka stok fisik...',
      showCancelButton: true,
      confirmButtonText: 'Simpan',
      cancelButtonText: 'Batal',
      inputValidator: (val) => {
        if (val === '' || isNaN(Number(val)) || Number(val) < 0) {
          return 'Masukkan jumlah stok yang valid (minimal 0)!';
        }
        return null;
      }
    });

    if (newStockStr !== undefined && newStockStr !== null) {
      const parsed = parseInt(newStockStr, 10);
      if (!isNaN(parsed) && parsed >= 0) {
        await handleSetVariantStock(productId, variant, parsed);
      }
    }
  };

  // FILTERED / PAGINATED PRODUCTS
  const filteredProducts = products.filter(p => p.name.toLowerCase().includes(searchTerm.toLowerCase()));
  const stockFilteredProducts = filteredProducts.filter(p => {
    if (stockFilter === 'ALL') return true;
    return p.variants.some((v: string) => {
      const s = stockInputs[`${p._id}___${v}`] || 0;
      return stockFilter === 'CRITICAL' ? s === 0 : s > 0 && s <= 5;
    });
  });

  const COLOR_SWATCHES: Record<string, string> = {
    'Black': '#111111', 'Arctic White': '#eef2f5', 'White': '#f0f0f0', 'White Smoke': '#e2e2e2',
    'Blue Dusk': '#3d5c8a', 'Sandstone': '#c4a882', 'Alpine Sage': '#7b9e7b',
    'Petal Pink': '#f2a0b5', 'Twilight Blue': '#4e6f99', 'Citrus Yellow': '#f0c020',
    'Desert Gold': '#c49a3c', 'Deep Plum': '#4a1940', 'Midnight Violet': '#2c1a4e',
    'Moonlight Grey': '#9a9a9a', 'Cypress Green': '#4a7c59', 'Chilled Lilac': '#b59fd4',
    'Stone Blue': '#5577a0', 'Moonstone': '#a8c0d4', 'Moonstone Blue': '#5c90b0',
    'Driftwood Sand': '#cca87a', 'Sunset Iridescent': '#e8704a', 'Diamond 60th Edition': '#a8c8e0',
  };

  if (loading) return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4">
      <div className="w-10 h-10 border-[3px] border-gray-200 border-t-black rounded-full animate-spin" />
      <p className="text-sm font-bold text-gray-400 uppercase tracking-widest animate-pulse">Menyelaraskan Data Gudang...</p>
    </div>
  );

  const opVariants = products.find(p => p._id === stockOpForm.productId)?.variants || [];

  return (
    <div className="pb-24 min-h-screen" style={{ background: 'linear-gradient(135deg, #f8fafc 0%, #ffffff 50%, #f1f5f9 100%)' }}>

      {/* HEADER */}
      <div className="mb-8 flex flex-col md:flex-row justify-between items-start md:items-center gap-5 pt-2">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <div className="w-9 h-9 bg-black rounded-xl flex items-center justify-center shadow-lg">
              <Package size={18} className="text-white" />
            </div>
            <h1 className="text-2xl font-black tracking-tight text-[#0f0f13]">Inventory Control</h1>
          </div>
          <p className="text-[12px] text-gray-400 font-semibold ml-12">
            Lokasi aktif: <span className="text-black font-black uppercase tracking-wider">{viewingStoreId.replace(/-/g, ' ')}</span>
          </p>
        </div>
        {userRole === 'SUPERADMIN' && (
          <div className="flex items-center gap-3 bg-white/70 backdrop-blur-xl border border-white/80 rounded-2xl px-4 py-2.5 shadow-[0_2px_20px_rgba(0,0,0,0.06)]">
            <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest whitespace-nowrap">Lokasi</span>
            <select value={viewingStoreId} onChange={(e) => switchToStore(e.target.value)}
              className="text-sm font-black bg-transparent outline-none cursor-pointer text-black pr-2">
              <option value="gudang-utama">Gudang Utama</option>
              {storesList.map(s => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* TAB NAVIGATION */}
      <div className="bg-white/70 backdrop-blur-xl border border-white/80 rounded-2xl p-1.5 mb-7 flex gap-1 overflow-x-auto shadow-[0_2px_20px_rgba(0,0,0,0.05)]">
        {([
          { key: 'DASHBOARD', label: 'Dashboard',     icon: LayoutDashboard },
          { key: 'STOCK',     label: 'Stock',          icon: Package },
          { key: 'MOVEMENTS', label: 'Mutations',      icon: ArrowRightLeft },
          { key: 'RMA',       label: 'RMA Return',     icon: PackageX },
          { key: 'ALERTS',    label: 'Stock Alerts',   icon: Bell },
        ] as const).map(tab => (
          <button key={tab.key} onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-[11px] font-black uppercase tracking-widest whitespace-nowrap transition-all ${
              activeTab === tab.key ? 'bg-[#0f0f13] text-white shadow-lg' : 'text-gray-400 hover:text-black hover:bg-white/60'
            }`}>
            <tab.icon size={13} />
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB DESCRIPTION */}
      {(() => {
        const tabInfo: Record<string, { title: string; desc: string }> = {
          DASHBOARD: { title: 'Dashboard', desc: 'Ringkasan KPI stok: valuasi aset, produk hampir habis, dan shortcut ke aksi utama.' },
          STOCK:     { title: 'Stock', desc: 'Lihat stok per produk & varian. Gunakan tombol operasi di atas untuk Inbound, Transfer, atau Adjustment.' },
          MOVEMENTS: { title: 'Mutations', desc: 'Log setiap pergerakan stok: transfer antar toko, penjualan, retur, dan penyesuaian opname.' },
          RMA:       { title: 'RMA Return', desc: 'Proses pengembalian unit rusak ke Bose Corp. Track status pengiriman RMA.' },
          ALERTS:    { title: 'Stock Alerts', desc: 'Pelanggan yang mendaftar "Notify Me" saat stok kosong. Klik "Blast" untuk kirim email sekaligus.' },
        };
        const info = tabInfo[activeTab];
        return info ? (
          <div className="mb-5 px-5 py-3.5 bg-blue-50 border border-blue-100 rounded-2xl flex items-start gap-3">
            <div className="w-1.5 h-1.5 rounded-full bg-blue-400 mt-1.5 shrink-0" />
            <p className="text-[12px] text-blue-700 leading-relaxed"><span className="font-black">{info.title}:</span> {info.desc}</p>
          </div>
        ) : null;
      })()}

      {/* ── DASHBOARD ─────────────────────────────────── */}
      {activeTab === 'DASHBOARD' && (
        <div className="animate-in fade-in duration-300 space-y-6">
          {/* Valuation hero */}
          <div className="relative overflow-hidden rounded-3xl p-8 text-white shadow-2xl"
            style={{ background: 'linear-gradient(135deg, #0f0f13 0%, #1e293b 60%, #0f172a 100%)' }}>
            <div className="absolute -top-16 -right-16 w-64 h-64 bg-white/5 rounded-full blur-3xl" />
            <div className="absolute -bottom-10 -left-10 w-48 h-48 bg-blue-500/10 rounded-full blur-3xl" />
            <p className="text-[11px] font-black uppercase tracking-[0.2em] text-slate-400 mb-3">Total Warehouse Valuation</p>
            <p className="text-5xl font-black tracking-tighter mb-1">
              Rp <span className="text-white">{totalAssets.toLocaleString('id-ID')}</span>
            </p>
            <p className="text-slate-400 text-xs font-medium mt-3">Estimasi nilai aset · Harga Jual × Stok Fisik · Lokasi: <span className="text-white font-bold uppercase">{viewingStoreId.replace(/-/g, ' ')}</span></p>
            <div className="mt-6 pt-5 border-t border-white/10 grid grid-cols-2 gap-4">
              <div>
                <p className="text-slate-400 text-[10px] uppercase tracking-widest font-bold">Total SKU</p>
                <p className="text-2xl font-black mt-1">{products.reduce((acc, p) => acc + p.variants.length, 0)}</p>
              </div>
              <div>
                <p className="text-slate-400 text-[10px] uppercase tracking-widest font-bold">Total Unit</p>
                <p className="text-2xl font-black mt-1">{Object.values(stockInputs).reduce((a: number, b) => a + (b as number), 0)}</p>
              </div>
            </div>
          </div>

          {/* Alert KPI cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white/80 backdrop-blur-xl border border-amber-100/80 rounded-2xl p-6 shadow-[0_4px_30px_rgba(0,0,0,0.04)] relative overflow-hidden">
              <div className="absolute top-0 right-0 w-24 h-24 bg-amber-400/10 rounded-full blur-2xl" />
              <div className="flex items-start justify-between mb-4">
                <div className="w-10 h-10 bg-amber-50 border border-amber-200/80 rounded-xl flex items-center justify-center"><Package size={18} className="text-amber-500" /></div>
                <span className="text-[10px] bg-amber-100 text-amber-700 px-2.5 py-1 rounded-full font-black uppercase tracking-widest">⚠ Warning</span>
              </div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Low Stock Variants</p>
              <p className="text-4xl font-black text-amber-500 tracking-tighter">{lowStockCount}</p>
              <p className="text-xs text-gray-400 mt-2 font-medium">SKU dengan stok ≤ 5 unit</p>
            </div>
            <div className="bg-white/80 backdrop-blur-xl border border-red-100/80 rounded-2xl p-6 shadow-[0_4px_30px_rgba(0,0,0,0.04)] relative overflow-hidden">
              <div className="absolute top-0 right-0 w-24 h-24 bg-red-400/10 rounded-full blur-2xl" />
              <div className="flex items-start justify-between mb-4">
                <div className="w-10 h-10 bg-red-50 border border-red-200/80 rounded-xl flex items-center justify-center"><AlertTriangle size={18} className="text-red-500" /></div>
                <span className="text-[10px] bg-red-100 text-red-700 px-2.5 py-1 rounded-full font-black uppercase tracking-widest">Critical</span>
              </div>
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">Out of Stock</p>
              <p className="text-4xl font-black text-red-500 tracking-tighter">{emptyStockCount}</p>
              <p className="text-xs text-gray-400 mt-2 font-medium">SKU yang stoknya habis</p>
            </div>
          </div>

          {/* Low stock breakdown */}
          {lowStockCount > 0 && (() => {
            const lowItems: { name: string; variant: string; qty: number }[] = [];
            products.forEach(p => {
              p.variants.forEach((v: string) => {
                const qty = stockInputs[`${p._id}___${v}`] || 0;
                if (qty > 0 && qty <= 5) lowItems.push({ name: p.name, variant: v, qty });
              });
            });
            return (
              <div className="bg-white/80 backdrop-blur-xl border border-black/[0.06] rounded-2xl overflow-hidden shadow-[0_2px_16px_rgba(0,0,0,0.04)]">
                <div className="px-5 py-4 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-2 h-2 rounded-full bg-amber-400 shadow-sm shadow-amber-300" />
                    <span className="text-[11px] font-black uppercase tracking-widest text-[#0f0f13]">Stok Menipis</span>
                  </div>
                  <span className="text-[10px] font-black text-gray-400 bg-gray-100 px-2.5 py-1 rounded-full">{lowItems.length} SKU</span>
                </div>
                <div className="divide-y divide-black/[0.04] max-h-64 overflow-y-auto">
                  {lowItems.map((item, i) => {
                    const isCritical = item.qty <= 1;
                    const isUrgent = item.qty <= 3;
                    return (
                      <div key={i} className="flex items-center gap-0 hover:bg-black/[0.015] transition-colors">
                        <div className={`w-0.5 self-stretch shrink-0 ${isCritical ? 'bg-red-400' : isUrgent ? 'bg-orange-400' : 'bg-amber-300'}`} />
                        <div className="flex items-center justify-between flex-1 px-5 py-3">
                          <div className="min-w-0">
                            <p className="text-[13px] font-black text-[#0f0f13] truncate leading-tight">{item.name}</p>
                            <p className="text-[10px] text-gray-400 font-semibold mt-0.5 truncate">{item.variant}</p>
                          </div>
                          <div className={`shrink-0 ml-4 w-10 h-10 rounded-2xl flex flex-col items-center justify-center ${isCritical ? 'bg-red-50' : isUrgent ? 'bg-orange-50' : 'bg-amber-50'}`}>
                            <span className={`text-base font-black leading-none ${isCritical ? 'text-red-600' : isUrgent ? 'text-orange-500' : 'text-amber-600'}`}>{item.qty}</span>
                            <span className={`text-[8px] font-black uppercase tracking-wide leading-none mt-0.5 ${isCritical ? 'text-red-400' : isUrgent ? 'text-orange-400' : 'text-amber-400'}`}>unit</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="px-5 py-3 border-t border-black/[0.04]">
                  <button onClick={() => setActiveTab('STOCK')} className="text-[10px] font-black uppercase tracking-widest text-gray-400 hover:text-black transition-colors flex items-center gap-1.5">
                    Kelola Stok <ArrowRight size={10} />
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Quick-action shortcuts */}
          <div className="grid grid-cols-2 gap-3">
            <button onClick={() => setActiveTab('STOCK')}
              className="flex flex-col items-center gap-2 bg-white/70 backdrop-blur-xl border border-white/80 rounded-2xl p-5 hover:border-black/20 hover:bg-white hover:shadow-md transition-all group">
              <Package size={20} className="text-slate-400 group-hover:text-black transition-colors" />
              <span className="text-[10px] font-black uppercase tracking-widest text-gray-400 group-hover:text-black transition-colors text-center">Stock Overview</span>
            </button>
            <button onClick={() => setActiveTab('RMA')}
              className="flex flex-col items-center gap-2 bg-red-50/70 backdrop-blur-xl border border-red-100 rounded-2xl p-5 hover:bg-red-50 hover:border-red-200 hover:shadow-md transition-all group">
              <PackageX size={20} className="text-red-400 group-hover:text-red-600 transition-colors" />
              <span className="text-[10px] font-black uppercase tracking-widest text-red-400 group-hover:text-red-600 transition-colors text-center">RMA Return</span>
            </button>
          </div>
        </div>
      )}

      {/* ── STOCK TAB ─────────────────────────────────── */}
      {activeTab === 'STOCK' && (
        <div className="animate-in fade-in duration-300 space-y-5">

          {/* Stock operation command bar */}
          <div className="rounded-2xl overflow-hidden shadow-xl" style={{ background: 'linear-gradient(135deg, #0f0f13 0%, #1e293b 100%)' }}>
            <div className="flex items-center gap-1 p-2">
              <button onClick={() => openStockOp('TRANSFER')}
                className="flex-1 flex items-center gap-3 px-5 py-3.5 rounded-xl hover:bg-white/10 transition-all group text-white">
                <div className="w-9 h-9 bg-blue-500/20 border border-blue-500/30 rounded-xl flex items-center justify-center group-hover:bg-blue-500/30 transition-colors">
                  <ArrowRightLeft size={16} className="text-blue-400" />
                </div>
                <div className="text-left">
                  <p className="text-[9px] text-white/40 uppercase tracking-[0.15em] font-black">Antar Cabang</p>
                  <p className="text-[12px] font-black">Mutasi Stok</p>
                </div>
              </button>
              <div className="w-px h-10 bg-white/10" />
              <button onClick={() => openStockOp('ADJUSTMENT')}
                className="flex-1 flex items-center gap-3 px-5 py-3.5 rounded-xl hover:bg-white/10 transition-all group text-white">
                <div className="w-9 h-9 bg-slate-500/20 border border-slate-500/30 rounded-xl flex items-center justify-center group-hover:bg-slate-500/30 transition-colors">
                  <Save size={16} className="text-slate-300" />
                </div>
                <div className="text-left">
                  <p className="text-[9px] text-white/40 uppercase tracking-[0.15em] font-black">Koreksi Fisik</p>
                  <p className="text-[12px] font-black">Stock Opname</p>
                </div>
              </button>
              <div className="w-px h-10 bg-white/10" />
              <button onClick={() => openStockOp('INTERNAL_SERVICE')}
                className="flex-1 flex items-center gap-3 px-5 py-3.5 rounded-xl hover:bg-white/10 transition-all group text-white">
                <div className="w-9 h-9 bg-red-500/20 border border-red-500/30 rounded-xl flex items-center justify-center group-hover:bg-red-500/30 transition-colors">
                  <Wrench size={16} className="text-red-400" />
                </div>
                <div className="text-left">
                  <p className="text-[9px] text-white/40 uppercase tracking-[0.15em] font-black">Unit Rusak</p>
                  <p className="text-[12px] font-black">Servis Internal</p>
                </div>
              </button>
              <div className="w-px h-10 bg-white/10" />
              <button onClick={() => fetchData(auth.currentUser!.uid)}
                className="w-12 h-12 flex items-center justify-center rounded-xl text-white/30 hover:text-white hover:bg-white/10 transition-all">
                <RefreshCw size={16} />
              </button>
            </div>
          </div>

          {/* Sumber stok */}
          <div className="bg-white/70 backdrop-blur-xl border border-white/80 rounded-2xl p-4 shadow-[0_2px_12px_rgba(0,0,0,0.05)] flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
              <RefreshCw className="text-blue-500" size={18} />
            </div>
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-[#0f0f13]">
                Stok cabang: <span className="underline">{storesList.find(s => s.id === viewingStoreId)?.name || viewingStoreId.replace(/-/g, ' ').toUpperCase()}</span>
              </p>
              <p className="text-[11px] text-gray-500 font-medium">
                Stok mengikuti gudang Accurate SIM dan disinkron otomatis (±20 menit). Ubah stok di Accurate — perubahan manual di sini akan tertimpa saat sinkron berikutnya.
              </p>
            </div>
          </div>

          {/* Stats bar */}
          {(() => {
            const totalUnits = Object.values(stockInputs).reduce((a: number, b) => a + (b as number), 0);
            const criticalProducts = filteredProducts.filter(p => p.variants.some((v: string) => (stockInputs[`${p._id}___${v}`] || 0) === 0)).length;
            const lowProducts = filteredProducts.filter(p => !p.variants.some((v: string) => (stockInputs[`${p._id}___${v}`] || 0) === 0) && p.variants.some((v: string) => { const s = stockInputs[`${p._id}___${v}`] || 0; return s > 0 && s <= 5; })).length;
            const okProducts = filteredProducts.length - criticalProducts - lowProducts;
            return (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {[
                  { label: 'Total Unit', value: totalUnits.toLocaleString('id'), sub: `${filteredProducts.length} produk`, color: 'bg-[#0f0f13] text-white border-transparent' },
                  { label: 'Menipis', value: lowProducts, sub: '≤ 5 unit/varian', color: 'bg-amber-50 text-amber-800 border-amber-200/80' },
                  { label: 'Habis (OOS)', value: criticalProducts, sub: '0 unit (dinonaktifkan)', color: 'bg-red-50 text-red-800 border-red-200/80' },
                ].map(s => (
                  <div key={s.label} className={`${s.color} border rounded-2xl px-4 py-3.5`}>
                    <p className="text-[10px] font-black uppercase tracking-widest opacity-60">{s.label}</p>
                    <p className="text-2xl font-black mt-0.5 leading-none">{s.value}</p>
                    <p className="text-[10px] mt-1 opacity-50 font-semibold">{s.sub}</p>
                  </div>
                ))}
              </div>
            );
          })()}

          {/* Search + Filter */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3.5 top-3 text-gray-300" size={15} />
              <EnterSearchInput placeholder="Cari produk ↵" value={searchTerm} onSearch={(term) => setSearchTerm(term)}
                className="w-full pl-10 pr-4 py-2.5 bg-white/80 backdrop-blur-xl border border-white/80 rounded-xl text-sm font-semibold outline-none focus:border-black/20 transition-all shadow-[0_2px_12px_rgba(0,0,0,0.05)] placeholder:text-gray-300" />
            </div>
            <div className="flex gap-2 flex-wrap">
              {([['ALL', 'Semua'], ['LOW', 'Menipis'], ['CRITICAL', 'Habis']] as const).map(([key, label]) => (
                <button key={key} onClick={() => setStockFilter(key)}
                  className={`px-4 py-2 rounded-xl text-[11px] font-black uppercase tracking-widest transition-all border ${
                    stockFilter === key
                      ? key === 'CRITICAL' ? 'bg-red-600 border-red-600 text-white shadow-lg'
                        : key === 'LOW' ? 'bg-amber-500 border-amber-500 text-white shadow-lg'
                        : 'bg-[#0f0f13] border-[#0f0f13] text-white shadow-lg'
                      : 'bg-white/70 border-white/80 text-gray-500 hover:border-black/20 hover:text-black'
                  }`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Product Cards */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {stockFilteredProducts.map(p => {
              const variantData = p.variants.map((v: string) => {
                const stockKey = `${p._id}___${v}`;
                return { name: v, stock: stockInputs[stockKey] || 0, stockKey };
              });
              const totalStock = variantData.reduce((s: number, v: any) => s + v.stock, 0);
              const hasCritical = variantData.some((v: any) => v.stock === 0);
              const hasLow = !hasCritical && variantData.some((v: any) => v.stock > 0 && v.stock <= 5);

              return (
                <div key={p._id} className={`bg-white/70 backdrop-blur-xl border rounded-3xl shadow-[0_4px_24px_rgba(0,0,0,0.06)] overflow-hidden transition-all ${hasCritical ? 'border-red-200/80' : hasLow ? 'border-amber-200/80' : 'border-white/80'}`}>
                  <div className="p-5 flex items-center gap-4">
                    <div className="w-14 h-14 rounded-2xl bg-gray-50 border border-black/5 flex items-center justify-center shrink-0 overflow-hidden">
                      {p.imageUrl
                        ? <img src={p.imageUrl} alt={p.name} className="w-12 h-12 object-contain mix-blend-multiply" />
                        : <Package size={22} className="text-gray-300" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-black text-[#0f0f13] text-sm leading-tight truncate">{p.name}</p>
                      <p className="text-[11px] text-gray-400 mt-0.5">{variantData.length} varian · {viewingStoreId.replace(/-/g, ' ').toUpperCase()}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="flex flex-col gap-1 items-end">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleSetProductAllVariants(p._id, 0)}
                            title="Matikan semua varian produk ini (Set Habis)"
                            className="px-2 py-1 bg-red-50 hover:bg-red-600 text-red-700 hover:text-white border border-red-200 rounded-lg text-[9px] font-black uppercase tracking-wider transition-all shadow-2xs"
                          >
                            Matikan Semua
                          </button>
                        </div>
                        <div className={`px-3 py-1.5 rounded-xl border text-center ${
                          hasCritical 
                            ? 'bg-red-50 border-red-200 text-red-700' 
                            : hasLow 
                            ? 'bg-amber-50 border-amber-200 text-amber-700' 
                            : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        }`}>
                          <p className="text-sm font-black leading-none flex items-center justify-center gap-1">
                            {totalStock}
                          </p>
                          <p className="text-[8px] font-black uppercase tracking-widest opacity-60 mt-0.5">Status</p>
                        </div>
                      </div>
                      {userRole === 'SUPERADMIN' && (
                        <button onClick={() => handleDeleteProduct(p._id, p.name)}
                          className="p-2 rounded-xl border border-red-200/80 bg-red-50 text-red-500 hover:bg-red-100 hover:text-red-700 transition-all self-center">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Stock health bar */}
                  {(() => {
                    const okCount = variantData.filter((v: any) => v.stock > 5).length;
                    const lowCount = variantData.filter((v: any) => v.stock > 0 && v.stock <= 5).length;
                    const critCount = variantData.filter((v: any) => v.stock === 0).length;
                    const total = variantData.length;
                    return (
                      <div className="px-5 pb-3 flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden flex">
                          <div className="bg-emerald-400 h-full transition-all" style={{ width: `${(okCount / total) * 100}%` }} />
                          <div className="bg-amber-400 h-full transition-all" style={{ width: `${(lowCount / total) * 100}%` }} />
                          <div className="bg-red-400 h-full transition-all" style={{ width: `${(critCount / total) * 100}%` }} />
                        </div>
                        <p className="text-[9px] font-black text-gray-400 shrink-0">{okCount}OK · {lowCount}↓ · {critCount}✕</p>
                      </div>
                    );
                  })()}

                  {/* Variant pills with Quick Controls */}
                  <div className="px-5 pb-5 flex flex-wrap gap-2.5">
                    {variantData.map((v: any) => {
                      const swatch = COLOR_SWATCHES[v.name];
                      const isLight = swatch && ['#f0f0f0', '#e2e2e2', '#eef2f5', '#a8c8e0', '#a8c0d4'].includes(swatch);
                      const isOos = v.stock === 0;

                      return (
                        <div key={v.name} className={`flex items-center gap-2 p-2 px-3 rounded-2xl border transition-all ${
                          isOos 
                            ? 'bg-red-50/80 border-red-200 text-red-900 shadow-xs' 
                            : v.stock <= 5 
                            ? 'bg-amber-50/80 border-amber-200 text-amber-900 shadow-xs' 
                            : 'bg-slate-50 border-slate-200 text-slate-800'
                        }`}>
                          {swatch && <span className="shrink-0 w-3.5 h-3.5 rounded-full border border-black/10 shadow-xs" style={{ background: swatch, outline: isLight ? '1px solid #d1d5db' : 'none' }} />}
                          <span className="font-black text-xs truncate max-w-[110px]">{v.name}</span>
                          
                          {/* Status Badge */}
                          <div className="shrink-0 flex items-center gap-1">
                            {isOos ? (
                              <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-red-600 text-white shadow-xs">
                                Habis (0)
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-lg text-[10px] font-black bg-white/90 border border-black/10 text-slate-800 shadow-xs">
                                {v.stock} unit
                              </span>
                            )}
                          </div>

                          {/* Action Buttons */}
                          <div className="flex items-center gap-1 ml-1 border-l border-black/10 pl-1.5">
                            {!isOos && (
                              <button
                                onClick={() => handleSetVariantStock(p._id, v.name, 0)}
                                title="Set Habis (0)"
                                className="px-1.5 py-1 rounded-lg text-[9px] font-bold bg-gray-100 hover:bg-red-500 text-gray-600 hover:text-white transition-all"
                              >
                                Habis
                              </button>
                            )}

                            <button
                              onClick={() => handlePromptCustomStock(p._id, v.name, v.stock)}
                              title="Edit jumlah fisik manual"
                              className="p-1 rounded-lg text-gray-400 hover:text-black hover:bg-black/5 transition-colors"
                            >
                              <Edit2 size={11} />
                            </button>

                            {userRole === 'SUPERADMIN' && (
                              <button
                                onClick={() => handleApplyVariantToAllStores(p._id, v.name, v.stock)}
                                title="Terapkan status varian ini ke SEMUA toko"
                                className="p-1 rounded-lg text-indigo-400 hover:text-indigo-700 hover:bg-indigo-50 transition-colors"
                              >
                                <Globe size={11} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Riwayat penjualan */}
                  <div className="px-5 pb-4 border-t border-black/[0.04] pt-3 flex items-center justify-between">
                    <button onClick={() => fetchSalesHistory(p._id)}
                      className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-[#0f0f13] transition-colors">
                      <FileText size={11} />
                      {salesHistoryPid === p._id ? 'Tutup Riwayat' : 'Riwayat Terjual'}
                    </button>
                  </div>

                  {salesHistoryPid === p._id && (
                    <div className="border-t border-black/[0.06] bg-slate-50/70 p-5 animate-in fade-in duration-150">
                      <p className="text-[9px] font-black uppercase tracking-[0.18em] text-gray-400 mb-3">Riwayat Penjualan — {p.name}</p>
                      {!salesHistoryData[p._id] ? (
                        <p className="text-xs text-gray-400 animate-pulse">Memuat...</p>
                      ) : salesHistoryData[p._id].length === 0 ? (
                        <p className="text-xs text-gray-400 italic">Belum ada penjualan tercatat.</p>
                      ) : (
                        <div className="space-y-2 max-h-64 overflow-y-auto">
                          {salesHistoryData[p._id].map((m: any) => (
                            <div key={m.id} className="bg-white border border-black/[0.06] rounded-2xl px-4 py-3 flex items-center gap-4">
                              <div className="flex-1 min-w-0">
                                <p className="text-[11px] font-black text-[#0f0f13] truncate">{m.customerName || 'Guest'}</p>
                                <p className="text-[10px] text-gray-400 font-medium mt-0.5">{m.orderId} · {m.variant}</p>
                              </div>
                              {m.sn && <span className="font-mono text-[10px] font-bold text-slate-500 bg-slate-50 border border-black/[0.06] px-2 py-0.5 rounded-lg shrink-0">{m.sn}</span>}
                              <div className="text-right shrink-0">
                                <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">{m.orderType || 'ONLINE'}</p>
                                <p className="text-[9px] text-gray-400 mt-0.5">{m.timestamp ? new Date(m.timestamp).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {stockFilteredProducts.length === 0 && (
            <div className="text-center py-20 text-gray-300">
              <Package size={40} className="mx-auto mb-3 opacity-40" />
              <p className="font-semibold text-sm">Tidak ada produk ditemukan.</p>
            </div>
          )}

        </div>
      )}

      {/* ── MOVEMENTS ─────────────────────────────────── */}
      {activeTab === 'MOVEMENTS' && (
        <div className="animate-in fade-in duration-300 space-y-5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-gray-400 font-bold">50 entri terbaru</p>
            <button onClick={fetchMutationLogs}
              className="flex items-center gap-2 text-[11px] font-black text-gray-400 hover:text-black transition-colors uppercase tracking-widest">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          <div className="bg-white/70 backdrop-blur-xl border border-white/80 rounded-3xl shadow-[0_8px_40px_rgba(0,0,0,0.06)] overflow-hidden">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-black/[0.05] text-[10px] uppercase tracking-[0.15em] text-gray-400">
                  <th className="px-5 py-4 font-black">Waktu</th>
                  <th className="px-5 py-4 font-black">Item & Varian</th>
                  <th className="px-5 py-4 font-black">Rute Mutasi</th>
                  <th className="px-5 py-4 font-black text-center">Qty</th>
                  <th className="px-5 py-4 font-black">Eksekutor</th>
                </tr>
              </thead>
              <tbody>
                {mutationLogs.length === 0 ? (
                  <tr><td colSpan={5} className="py-16 text-center text-gray-300 font-semibold text-sm">Belum ada riwayat mutasi stok.</td></tr>
                ) : (
                  mutationLogs.map(log => {
                    const typeColor: Record<string, string> = {
                      SALE: 'bg-slate-800 text-white', INBOUND: 'bg-emerald-100 text-emerald-700',
                      RETURN: 'bg-blue-100 text-blue-700', CANCELLATION_RESTORE: 'bg-blue-100 text-blue-700',
                      DEDUCT: 'bg-red-100 text-red-700', ADD: 'bg-green-100 text-green-700',
                      SENT_TO_SERVICE: 'bg-amber-100 text-amber-700', RMA_SHIPPED: 'bg-gray-100 text-gray-600',
                      TRANSFER: 'bg-purple-100 text-purple-700', POS_SALE: 'bg-slate-800 text-white',
                    };
                    return (
                      <tr key={log.id} onClick={() => setSelectedMutLog(log)}
                        className="border-b border-black/[0.04] hover:bg-black/[0.02] transition-colors cursor-pointer">
                        <td className="px-5 py-3.5">
                          <p className="text-[11px] font-bold text-gray-500">{new Date(log.timestamp).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</p>
                          {log.type && <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-1 rounded-lg mt-1 inline-block ${typeColor[log.type] || 'bg-gray-100 text-gray-500'}`}>{log.type.replace(/_/g, ' ')}</span>}
                        </td>
                        <td className="px-5 py-3.5">
                          <p className="font-bold text-[#0f0f13] text-sm leading-tight line-clamp-1">{log.productName}</p>
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">{log.variant}</p>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest">
                            <span className="bg-slate-50 border border-black/[0.08] text-slate-600 px-2.5 py-1 rounded-xl max-w-[90px] truncate">{log.fromStore?.replace(/-/g, ' ') || '—'}</span>
                            <ArrowRight size={11} className="text-gray-300 shrink-0" />
                            <span className="bg-[#0f0f13] text-white px-2.5 py-1 rounded-xl max-w-[90px] truncate">{log.toStore?.replace(/-/g, ' ')}</span>
                          </div>
                        </td>
                        <td className="p-4 text-center font-black text-[15px]">{log.qty}</td>
                        <td className="p-4 text-xs font-bold">{log.adminName}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── RMA ─────────────────────────────────────── */}
      {activeTab === 'RMA' && (
        <div className="animate-in fade-in duration-300 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white/70 backdrop-blur-xl border border-white/80 rounded-3xl p-6 shadow-[0_4px_24px_rgba(0,0,0,0.05)]">
            <div>
              <div className="flex items-center gap-2.5 mb-1">
                <div className="w-8 h-8 bg-red-50 border border-red-100 rounded-xl flex items-center justify-center"><Truck size={15} className="text-red-500" /></div>
                <h2 className="font-black text-[#0f0f13] tracking-tight">RMA Return — Bose Corporation</h2>
              </div>
              <p className="text-xs text-gray-400 font-medium ml-10">Unit WRITTEN_OFF dikirim kembali ke Bose Corp untuk klaim garansi atau penggantian.</p>
            </div>
          </div>
          <div className="bg-white/70 backdrop-blur-xl border border-white/80 rounded-3xl shadow-[0_8px_40px_rgba(0,0,0,0.06)] overflow-hidden">
            <div className="px-6 py-4 border-b border-black/[0.05] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-6 h-6 bg-[#0f0f13] rounded-lg flex items-center justify-center"><PackageX size={12} className="text-white" /></div>
                <p className="font-black text-sm uppercase tracking-widest text-[#0f0f13]">Riwayat RMA Request</p>
              </div>
              <button onClick={fetchRMAList} className="w-7 h-7 rounded-xl bg-slate-50 hover:bg-slate-100 flex items-center justify-center transition-colors text-gray-400 hover:text-black"><RefreshCw size={14} /></button>
            </div>
            {rmaList.length === 0 ? (
              <p className="py-10 text-center text-sm text-gray-300 font-medium">Belum ada RMA request dari cabang ini.</p>
            ) : (
              <div className="divide-y divide-black/[0.04]">
                {rmaList.map((rma: any) => {
                  const rmaStatusMap: Record<string, { label: string; bg: string; text: string }> = {
                    COMPLETED:        { label: 'Selesai',       bg: 'bg-emerald-50 border border-emerald-100', text: 'text-emerald-700' },
                    RECEIVED_BY_BOSE: { label: 'Diterima Bose', bg: 'bg-blue-50 border border-blue-100',     text: 'text-blue-700' },
                    SHIPPED:          { label: 'Terkirim',      bg: 'bg-amber-50 border border-amber-100',   text: 'text-amber-700' },
                    DRAFT:            { label: 'Draft',         bg: 'bg-slate-100 border border-black/[0.06]', text: 'text-slate-500' },
                  };
                  const rs = rmaStatusMap[rma.status] || rmaStatusMap.DRAFT;
                  return (
                    <div key={rma.id} className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-black/[0.015] transition-colors">
                      <div>
                        <p className="font-black text-sm text-[#0f0f13] tracking-tight">{rma.rmaId}</p>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">{rma.items?.length || 0} unit · {new Date(rma.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                        {rma.trackingNumber && <p className="text-[11px] font-bold text-blue-600 mt-1 font-mono">Resi: {rma.trackingNumber}</p>}
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className={`text-[9px] font-black uppercase tracking-[0.15em] px-2.5 py-1 rounded-lg ${rs.bg} ${rs.text}`}>{rs.label}</span>
                        {rma.status === 'DRAFT' && (
                          <button onClick={() => handleUpdateRMAStatus(rma, 'SHIPPED')} className="text-[10px] font-black bg-amber-50 border border-amber-200 text-amber-700 px-3 py-1.5 rounded-xl hover:bg-amber-100 transition uppercase tracking-widest">Tandai Terkirim</button>
                        )}
                        {rma.status === 'SHIPPED' && (
                          <button onClick={() => handleUpdateRMAStatus(rma, 'RECEIVED_BY_BOSE')} className="text-[10px] font-black bg-blue-50 border border-blue-200 text-blue-700 px-3 py-1.5 rounded-xl hover:bg-blue-100 transition uppercase tracking-widest">Diterima Bose Corp</button>
                        )}
                        {rma.status === 'RECEIVED_BY_BOSE' && (
                          <button onClick={() => handleCompleteRMA(rma)} className="text-[10px] font-black bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-1.5 rounded-xl hover:bg-emerald-100 transition uppercase tracking-widest">Selesaikan & Hapus Stok</button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── ALERTS ─────────────────────────────────── */}
      {activeTab === 'ALERTS' && (
        <div className="animate-in fade-in duration-300 space-y-4">
          <div className="grid grid-cols-3 gap-4 mb-6">
            {[
              { label: 'Produk Dipantau', val: alertGroups.length },
              { label: 'Total Subscriber', val: alertGroups.reduce((s, g) => s + g.alerts.length, 0) },
              { label: 'Belum Dinotifikasi', val: alertGroups.reduce((s, g) => s + (g.alerts.length - g.notifiedCount), 0), warn: true },
            ].map(kpi => (
              <div key={kpi.label} className={`rounded-2xl p-5 border shadow-sm ${kpi.warn && kpi.val > 0 ? 'bg-amber-50 border-amber-200' : 'bg-white border-gray-100'}`}>
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">{kpi.label}</p>
                <p className={`text-3xl font-black ${kpi.warn && kpi.val > 0 ? 'text-amber-600' : ''}`}>{kpi.val}</p>
              </div>
            ))}
          </div>
          <div className="flex gap-2 mb-4">
            {(['all', 'pending', 'notified'] as const).map(f => (
              <button key={f} onClick={() => setAlertFilter(f)}
                className={`px-4 py-2 rounded-xl text-[11px] font-black uppercase tracking-widest transition-colors ${alertFilter === f ? 'bg-[#131317] text-white' : 'bg-white border border-gray-200 text-gray-500 hover:border-gray-400'}`}>
                {f === 'all' ? 'Semua' : f === 'pending' ? 'Belum Notif' : 'Sudah Notif'}
              </button>
            ))}
            <button onClick={fetchAlertGroups} className="ml-auto flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 rounded-xl text-[11px] font-bold hover:border-gray-400 transition-colors">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          {alertsLoading ? (
            <div className="text-center py-20 text-gray-400 font-bold animate-pulse">Memuat data...</div>
          ) : alertGroups.filter(g => {
            const p = g.alerts.length - g.notifiedCount;
            if (alertFilter === 'pending') return p > 0;
            if (alertFilter === 'notified') return g.notifiedCount > 0 && p === 0;
            return true;
          }).length === 0 ? (
            <div className="text-center py-20"><Bell size={40} className="text-gray-200 mx-auto mb-4" /><p className="text-gray-400 font-bold">Tidak ada stock alert</p></div>
          ) : (
            alertGroups.filter(g => {
              const p = g.alerts.length - g.notifiedCount;
              if (alertFilter === 'pending') return p > 0;
              if (alertFilter === 'notified') return g.notifiedCount > 0 && p === 0;
              return true;
            }).map(group => {
              const pendingCount = group.alerts.length - group.notifiedCount;
              const isExp = alertExpanded[group.key];
              return (
                <div key={group.key} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                  <div className="p-5 flex items-center gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-black text-[15px]">{group.productName}</p>
                        {group.color !== 'Standard' && <span className="px-2 py-0.5 bg-gray-100 text-[10px] font-bold text-gray-500 rounded-full">{group.color}</span>}
                        {pendingCount === 0 && <span className="px-2 py-0.5 bg-green-50 text-green-600 text-[10px] font-bold rounded-full flex items-center gap-1"><CheckCircle size={10} /> Semua sudah notif</span>}
                      </div>
                      <div className="flex items-center gap-4 mt-1">
                        <span className="text-[12px] text-gray-500">{group.alerts.length} subscriber</span>
                        {pendingCount > 0 && <span className="text-[12px] text-amber-600 font-bold">{pendingCount} belum dinotifikasi</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {pendingCount > 0 && (
                        <button onClick={() => handleAlertBlast(group)} disabled={alertBlasting[group.key]}
                          className="flex items-center gap-2 px-4 py-2 bg-[#131317] text-white rounded-xl text-[11px] font-black uppercase tracking-widest hover:bg-black transition-colors disabled:opacity-50">
                          {alertBlasting[group.key] ? <RefreshCw size={13} className="animate-spin" /> : <Send size={13} />}
                          Blast ({pendingCount})
                        </button>
                      )}
                      <button onClick={() => handleAlertDeleteGroup(group)} className="p-2 text-gray-300 hover:text-red-500 transition-colors rounded-xl hover:bg-red-50"><Trash2 size={16} /></button>
                      <button onClick={() => setAlertExpanded(prev => ({ ...prev, [group.key]: !isExp }))} className="p-2 text-gray-400 hover:text-black transition-colors rounded-xl hover:bg-gray-50">
                        {isExp ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </button>
                    </div>
                  </div>
                  {alertBlastResults[group.key] && (
                    <div className="mx-5 mb-4 px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-[12px] font-bold text-gray-700">{alertBlastResults[group.key]}</div>
                  )}
                  {isExp && (
                    <div className="border-t border-gray-100">
                      <div className="px-5 py-3 bg-gray-50 grid grid-cols-3 gap-4 text-[10px] font-black uppercase tracking-widest text-gray-400">
                        <span>Email</span><span>Tanggal</span><span>Status</span>
                      </div>
                      {group.alerts.map((alert: any) => (
                        <div key={alert.id} className="px-5 py-3 grid grid-cols-3 gap-4 border-t border-gray-50 items-center">
                          <span className="text-[13px] font-medium text-gray-700 truncate">{alert.email}</span>
                          <span className="text-[12px] text-gray-400">{alert.createdAt?.toDate ? alert.createdAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</span>
                          <div className="flex items-center gap-2">
                            {alert.notified
                              ? <span className="px-2 py-0.5 bg-green-50 text-green-600 text-[10px] font-bold rounded-full">Terkirim</span>
                              : <span className="px-2 py-0.5 bg-amber-50 text-amber-600 text-[10px] font-bold rounded-full">Pending</span>}
                            <button onClick={async () => { await deleteDoc(doc(db, 'stock_alerts', alert.id)); fetchAlertGroups(); }} className="text-gray-200 hover:text-red-400 transition-colors"><Trash2 size={13} /></button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* MUTATION DETAIL PANEL */}
      {selectedMutLog && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" onClick={() => setSelectedMutLog(null)}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
          <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-md mx-4 mb-4 sm:mb-0 p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <span className={`text-[9px] font-black uppercase tracking-widest px-2.5 py-1 rounded-lg inline-block ${{
                  SALE: 'bg-slate-800 text-white', INBOUND: 'bg-emerald-100 text-emerald-700',
                  RETURN: 'bg-blue-100 text-blue-700', CANCELLATION_RESTORE: 'bg-blue-100 text-blue-700',
                  DEDUCT: 'bg-red-100 text-red-700', ADD: 'bg-green-100 text-green-700',
                  SENT_TO_SERVICE: 'bg-amber-100 text-amber-700', RMA_SHIPPED: 'bg-gray-100 text-gray-600',
                  TRANSFER: 'bg-purple-100 text-purple-700', POS_SALE: 'bg-slate-800 text-white',
                }[selectedMutLog.type as string] || 'bg-gray-100 text-gray-500'}`}>{selectedMutLog.type?.replace(/_/g, ' ')}</span>
                <p className="font-black text-[#0f0f13] text-base mt-2 leading-tight">{selectedMutLog.productName}</p>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{selectedMutLog.variant}</p>
              </div>
              <button onClick={() => setSelectedMutLog(null)} className="text-gray-300 hover:text-gray-600 text-xl font-bold leading-none mt-1">✕</button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="bg-gray-50 rounded-2xl p-3">
                <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-1">Waktu</p>
                <p className="font-bold text-[#0f0f13] text-xs">{new Date(selectedMutLog.timestamp).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</p>
              </div>
              <div className="bg-gray-50 rounded-2xl p-3">
                <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-1">Qty</p>
                <p className="font-black text-[#0f0f13] text-xl">{selectedMutLog.qty}</p>
              </div>
              <div className="bg-gray-50 rounded-2xl p-3 col-span-2">
                <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Rute Mutasi</p>
                <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest">
                  <span className="bg-white border border-black/10 text-slate-600 px-2.5 py-1 rounded-xl truncate max-w-[120px]">{selectedMutLog.fromStore?.replace(/-/g, ' ') || '—'}</span>
                  <ArrowRight size={11} className="text-gray-300 shrink-0" />
                  <span className="bg-[#0f0f13] text-white px-2.5 py-1 rounded-xl truncate max-w-[120px]">{selectedMutLog.toStore?.replace(/-/g, ' ') || '—'}</span>
                </div>
              </div>
              {selectedMutLog.orderId && (
                <div className="bg-gray-50 rounded-2xl p-3 col-span-2">
                  <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-1">Order ID</p>
                  <p className="font-black text-[#0f0f13] text-sm font-mono">{selectedMutLog.orderId}</p>
                </div>
              )}
              {selectedMutLog.customerName && (
                <div className="bg-gray-50 rounded-2xl p-3 col-span-2">
                  <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-1">Customer</p>
                  <p className="font-bold text-[#0f0f13] text-sm">{selectedMutLog.customerName}</p>
                  {selectedMutLog.orderType && <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mt-0.5">{selectedMutLog.orderType}</p>}
                </div>
              )}
              {selectedMutLog.reason && (
                <div className="bg-amber-50 border border-amber-100 rounded-2xl p-3 col-span-2">
                  <p className="text-[9px] font-black text-amber-500 uppercase tracking-widest mb-1">Alasan Penyesuaian</p>
                  <p className="font-bold text-amber-800 text-sm">{selectedMutLog.reason}</p>
                </div>
              )}
              {selectedMutLog.rmaId && (
                <div className="bg-gray-50 rounded-2xl p-3 col-span-2">
                  <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-1">RMA ID</p>
                  <p className="font-black text-[#0f0f13] text-sm font-mono">{selectedMutLog.rmaId}</p>
                </div>
              )}
              <div className="bg-gray-50 rounded-2xl p-3 col-span-2">
                <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-1">Eksekutor</p>
                <p className="font-bold text-[#0f0f13] text-sm">{selectedMutLog.adminName || '—'}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── UNIFIED STOCK OPERATION MODAL ─────────────── */}
      {stockOp.open && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-md flex items-center justify-center z-50 p-4">
          <div className="bg-white/95 backdrop-blur-xl w-full max-w-md rounded-3xl shadow-[0_32px_80px_rgba(0,0,0,0.2)] border border-white/80 overflow-hidden max-h-[92vh] flex flex-col">

            {/* Modal header with type switcher */}
            <div className="px-7 py-5 border-b border-black/[0.06] flex-shrink-0">
              <div className="flex items-center justify-between mb-4">
                <span className="font-black text-[#0f0f13] tracking-tight">Stock Operation</span>
                <button onClick={closeStockOp} className="w-7 h-7 rounded-xl bg-slate-50 hover:bg-red-50 hover:text-red-500 flex items-center justify-center transition-colors"><X size={15} /></button>
              </div>
              <div className="flex gap-1 p-1 bg-slate-100/80 rounded-xl">
                {([
                  { type: 'TRANSFER' as StockOpType, label: 'Transfer', color: 'blue' },
                  { type: 'ADJUSTMENT' as StockOpType, label: 'Opname', color: 'slate' },
                  { type: 'INTERNAL_SERVICE' as StockOpType, label: 'Servis Internal', color: 'red' },
                ]).map(opt => (
                  <button key={opt.type}
                    onClick={() => setStockOp(prev => ({ ...prev, type: opt.type }))}
                    className={`flex-1 py-2 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all ${
                      stockOp.type === opt.type
                        ? opt.color === 'emerald' ? 'bg-emerald-600 text-white shadow-md'
                          : opt.color === 'blue' ? 'bg-blue-600 text-white shadow-md'
                          : opt.color === 'red' ? 'bg-red-600 text-white shadow-md'
                          : 'bg-[#0f0f13] text-white shadow-md'
                        : 'text-slate-500 hover:text-slate-700'
                    }`}>
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="px-7 py-6 space-y-4 overflow-y-auto flex-1">

              {/* Shared: Product + Variant */}
              <div>
                <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.15em] mb-1.5 block">Produk</label>
                <select value={stockOpForm.productId}
                  onChange={e => setStockOpForm({ ...stockOpForm, productId: e.target.value, variant: '' })}
                  className="w-full bg-slate-50/80 border border-black/[0.08] rounded-xl px-4 py-2.5 text-sm font-bold outline-none focus:border-black/25 focus:bg-white transition-all cursor-pointer">
                  <option value="">— Pilih Barang —</option>
                  {products.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                </select>
              </div>
              {stockOpForm.productId && (
                <div>
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.15em] mb-1.5 block">Varian Warna</label>
                  <select value={stockOpForm.variant}
                    onChange={e => setStockOpForm({ ...stockOpForm, variant: e.target.value })}
                    className="w-full bg-slate-50/80 border border-black/[0.08] rounded-xl px-4 py-2.5 text-sm font-bold outline-none focus:border-black/25 focus:bg-white transition-all cursor-pointer">
                    <option value="">— Pilih Warna —</option>
                    {opVariants.map((v: string) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
              )}

              {/* TRANSFER-specific fields */}
              {stockOp.type === 'TRANSFER' && (
                <div>
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.15em] mb-1.5 block">Cabang Tujuan</label>
                  <select value={stockOpForm.toStoreId}
                    onChange={e => setStockOpForm({ ...stockOpForm, toStoreId: e.target.value })}
                    className="w-full bg-slate-50/80 border border-black/[0.08] rounded-xl px-4 py-2.5 text-sm font-bold outline-none focus:border-black/25 focus:bg-white transition-all cursor-pointer">
                    <option value="">— Pilih Cabang —</option>
                    {storesList.filter(s => s.id !== viewingStoreId).map(store => (
                      <option key={store.id} value={store.id}>{store.name} ({store.type})</option>
                    ))}
                  </select>
                </div>
              )}

              {/* ADJUSTMENT-specific fields */}
              {stockOp.type === 'ADJUSTMENT' && (
                <div>
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.15em] mb-2 block">Jenis Aksi</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[{ val: 'DEDUCT', label: '(-) Kurangi', color: 'red' }, { val: 'ADD', label: '(+) Tambah', color: 'emerald' }].map(opt => (
                      <button key={opt.val} onClick={() => setStockOpForm({ ...stockOpForm, adjustType: opt.val, reason: opt.val === 'ADD' ? 'Stok Awal / Pengisian Baru' : 'Barang Rusak / Cacat' })}
                        className={`py-2.5 rounded-xl font-black text-[11px] uppercase tracking-widest border transition-all ${stockOpForm.adjustType === opt.val ? (opt.color === 'red' ? 'bg-red-600 text-white border-red-600' : 'bg-emerald-600 text-white border-emerald-600') : 'bg-slate-50 text-slate-500 border-black/[0.08] hover:bg-slate-100'}`}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* INTERNAL_SERVICE-specific fields */}
              {stockOp.type === 'INTERNAL_SERVICE' && (
                <>
                  <div>
                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.15em] mb-1.5 block">Serial Number (SN)</label>
                    <input type="text" value={stockOpForm.sn}
                      onChange={e => setStockOpForm({ ...stockOpForm, sn: e.target.value.toUpperCase() })}
                      placeholder="SN unit yang rusak"
                      className="w-full bg-slate-50/80 border border-black/[0.08] rounded-xl px-4 py-2.5 text-sm font-black font-mono uppercase tracking-widest outline-none focus:border-black/25 focus:bg-white transition-all" />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.15em] mb-1.5 block">Keluhan / Kerusakan</label>
                    <textarea rows={3} value={stockOpForm.issue}
                      onChange={e => setStockOpForm({ ...stockOpForm, issue: e.target.value })}
                      placeholder="Deskripsikan kerusakan unit ini..."
                      className="w-full bg-slate-50/80 border border-black/[0.08] rounded-xl px-4 py-2.5 text-sm font-medium outline-none focus:border-black/25 focus:bg-white transition-all resize-none" />
                  </div>
                  <p className="text-[10px] text-gray-400 leading-relaxed">1 unit varian ini akan dipotong dari stok sekarang, dan tiket masuk ke antrean teknisi (Papan Kerja Teknisi). Stok otomatis balik kalau hasilnya REPAIRED.</p>
                </>
              )}

              {/* Shared: Qty (nggak relevan buat Servis Internal — selalu 1 unit by SN) */}
              {stockOp.type !== 'INTERNAL_SERVICE' && (
                <div className={stockOp.type === 'ADJUSTMENT' ? 'grid grid-cols-2 gap-3' : ''}>
                  <div>
                    <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.15em] mb-1.5 block">Jumlah Unit (Qty)</label>
                    <input type="number" min="1" value={stockOpForm.qty}
                      onChange={e => setStockOpForm({ ...stockOpForm, qty: parseInt(e.target.value) || 0 })}
                      className="w-full bg-slate-50/80 border border-black/[0.08] rounded-xl px-4 py-2.5 text-sm font-black outline-none focus:border-black/25 focus:bg-white transition-all" />
                  </div>
                  {stockOp.type === 'ADJUSTMENT' && (
                    <div>
                      <label className="text-[10px] font-black text-gray-400 uppercase tracking-[0.15em] mb-1.5 block">Alasan</label>
                      <select value={stockOpForm.reason}
                        onChange={e => setStockOpForm({ ...stockOpForm, reason: e.target.value })}
                        className="w-full bg-slate-50/80 border border-black/[0.08] rounded-xl px-4 py-2.5 text-sm font-bold outline-none focus:border-black/25 focus:bg-white transition-all cursor-pointer text-xs">
                        {stockOpForm.adjustType === 'DEDUCT'
                          ? (<><option value="Barang Rusak / Cacat">Rusak / Cacat</option><option value="Barang Hilang (Selisih Opname)">Hilang (Opname)</option><option value="Dialihkan jadi Unit Display">Unit Display</option></>)
                          : (<><option value="Stok Awal / Pengisian Baru">Stok Awal / Pengisian Baru</option><option value="Kelebihan Hitung (Opname)">Lebih Hitung</option><option value="Barang Hilang Ditemukan">Ditemukan Kembali</option><option value="Retur / Barang Kembali">Retur / Barang Kembali</option></>)}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-7 py-5 border-t border-black/[0.06] flex-shrink-0">
              <button onClick={handleStockOp} disabled={saving}
                className={`w-full text-white py-3.5 rounded-2xl font-black text-[11px] uppercase tracking-widest hover:-translate-y-0.5 transition-all shadow-lg disabled:opacity-40 disabled:translate-y-0 ${
                  stockOp.type === 'TRANSFER' ? 'bg-blue-600 hover:bg-blue-700'
                  : stockOp.type === 'INTERNAL_SERVICE' ? 'bg-red-600 hover:bg-red-700'
                  : stockOpForm.adjustType === 'DEDUCT' ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
                }`}>
                {saving ? 'Memproses...'
                  : stockOp.type === 'TRANSFER' ? 'Kirim ke Cabang Tujuan'
                  : stockOp.type === 'INTERNAL_SERVICE' ? 'Ajukan Servis & Potong Stok'
                  : stockOpForm.adjustType === 'DEDUCT' ? 'Kurangi & Catat Stok'
                  : 'Tambah & Pulihkan Stok'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
