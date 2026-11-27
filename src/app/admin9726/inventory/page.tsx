"use client";

import AdminPageTitle from '@/components/admin/AdminPageTitle';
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
    <div className="max-w-[1360px] mx-auto pb-24">

      {/* HEADER */}
      <div className="mb-7 flex flex-col md:flex-row justify-between items-start md:items-end gap-5">
        <AdminPageTitle
          eyebrow="Sales · Stok Toko"
          title="Inventory"
          desc={<>Lokasi aktif: <span className="text-black font-semibold uppercase">{viewingStoreId.replace(/-/g, ' ')}</span></>}
        />
        {userRole === 'SUPERADMIN' && (
          <div className="flex items-center gap-2.5 flex-wrap">
            <label className="flex items-center gap-2.5 h-10 px-3.5 bg-white border border-black/15 text-xs">
              <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] whitespace-nowrap">Lokasi</span>
              <select value={viewingStoreId} onChange={(e) => switchToStore(e.target.value)}
                className="text-xs font-semibold bg-transparent outline-none cursor-pointer text-black pr-1">
                <option value="gudang-utama">Gudang Utama</option>
                {storesList.map(s => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
              </select>
            </label>
            <button onClick={() => openStockOp('TRANSFER')} className="h-10 px-4 bg-white border border-black/15 hover:border-black text-xs font-semibold transition-colors">
              Transfer
            </button>
            <button onClick={() => openStockOp('ADJUSTMENT')} className="h-10 px-4 bg-black text-white hover:bg-neutral-800 text-xs font-semibold transition-colors">
              + Penyesuaian
            </button>
          </div>
        )}
      </div>

      {/* TAB NAVIGATION — Underline Editorial */}
      <div className="border-b border-black/10 mb-7 flex gap-7 overflow-x-auto">
        {([
          { key: 'DASHBOARD', label: 'Dashboard',     icon: LayoutDashboard },
          { key: 'STOCK',     label: 'Stock',          icon: Package },
          { key: 'MOVEMENTS', label: 'Mutations',      icon: ArrowRightLeft },
          { key: 'RMA',       label: 'RMA Return',     icon: PackageX },
          { key: 'ALERTS',    label: 'Stock Alerts',   icon: Bell },
        ] as const).map(tab => (
          <button key={tab.key} onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-2 pb-3 text-xs whitespace-nowrap border-b-2 -mb-px transition-colors cursor-pointer ${
              activeTab === tab.key
                ? 'border-black text-black font-semibold'
                : 'border-transparent text-neutral-400 hover:text-black font-medium'
            }`}>
            <tab.icon size={13} />
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── DASHBOARD ─────────────────────────────────── */}
      {activeTab === 'DASHBOARD' && (
        <div className="animate-in fade-in duration-300 space-y-6">
          {/* Valuation + KPI Strip */}
          <div className="grid grid-cols-1 lg:grid-cols-12 border border-black/10 bg-white">
            <div className="lg:col-span-6 p-6 md:p-8 lg:border-r max-lg:border-b border-black/10">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-neutral-400 mb-3">Estimasi Valuasi Aset</p>
              <p className="text-3xl md:text-5xl font-bold tracking-[-0.03em] tabular-nums text-black">
                Rp {totalAssets.toLocaleString('id-ID')}
              </p>
              <p className="text-neutral-500 text-xs mt-3">
                Harga Jual × Stok Fisik · Lokasi: <span className="text-black font-semibold uppercase">{viewingStoreId.replace(/-/g, ' ')}</span>
              </p>
            </div>
            <div className="lg:col-span-6 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-black/10">
              <div className="p-6 flex flex-col justify-between">
                <p className="text-neutral-400 text-[10px] uppercase tracking-[0.14em] font-bold">Total SKU</p>
                <p className="text-2xl md:text-3xl font-bold tabular-nums mt-3">{products.reduce((acc, p) => acc + p.variants.length, 0)}</p>
              </div>
              <div className="p-6 flex flex-col justify-between">
                <p className="text-neutral-400 text-[10px] uppercase tracking-[0.14em] font-bold">Total Unit</p>
                <p className="text-2xl md:text-3xl font-bold tabular-nums mt-3">{Object.values(stockInputs).reduce((a: number, b) => a + (b as number), 0)}</p>
              </div>
              <div className="p-6 flex flex-col justify-between">
                <p className="text-amber-600 text-[10px] uppercase tracking-[0.14em] font-bold">Menipis (≤5)</p>
                <p className="text-2xl md:text-3xl font-bold tabular-nums mt-3 text-amber-600">{lowStockCount}</p>
              </div>
              <div className="p-6 flex flex-col justify-between">
                <p className="text-red-600 text-[10px] uppercase tracking-[0.14em] font-bold">Habis (0)</p>
                <p className="text-2xl md:text-3xl font-bold tabular-nums mt-3 text-red-600">{emptyStockCount}</p>
              </div>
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
              <div className="bg-white border border-black/10 overflow-hidden">
                <div className="px-6 py-4 border-b border-black/10 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-black">Stok Menipis (≤ 5 unit)</span>
                  <span className="text-xs font-semibold text-neutral-500 tabular-nums">{lowItems.length} SKU</span>
                </div>
                <div className="divide-y divide-black/10 max-h-72 overflow-y-auto">
                  {lowItems.map((item, i) => {
                    const isCritical = item.qty <= 1;
                    return (
                      <div key={i} className="flex items-center justify-between px-6 py-3.5 hover:bg-neutral-50 transition-colors">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-black truncate">{item.name}</p>
                          <p className="text-xs text-neutral-500 truncate">{item.variant}</p>
                        </div>
                        <span className={`shrink-0 ml-4 text-xs font-bold tabular-nums ${isCritical ? 'text-red-600' : 'text-amber-600'}`}>
                          ● {item.qty} unit
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="px-6 py-3 border-t border-black/10">
                  <button onClick={() => setActiveTab('STOCK')} className="text-xs font-semibold text-black hover:underline underline-offset-4 flex items-center gap-1.5">
                    Kelola semua stok <ArrowRight size={12} />
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Quick-action shortcuts */}
          <div className="grid grid-cols-2 border border-black/10 bg-white divide-x divide-black/10">
            <button onClick={() => setActiveTab('STOCK')}
              className="flex items-center justify-between p-5 hover:bg-neutral-50 transition-colors text-left group">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Operasional</p>
                <p className="text-sm font-semibold text-black mt-1">Buka Daftar Stok</p>
              </div>
              <Package size={18} className="text-neutral-400 group-hover:text-black transition-colors" />
            </button>
            <button onClick={() => setActiveTab('RMA')}
              className="flex items-center justify-between p-5 hover:bg-neutral-50 transition-colors text-left group">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Bose Corp</p>
                <p className="text-sm font-semibold text-black mt-1">RMA Return</p>
              </div>
              <PackageX size={18} className="text-neutral-400 group-hover:text-black transition-colors" />
            </button>
          </div>
        </div>
      )}

      {/* ── STOCK TAB ─────────────────────────────────── */}
      {activeTab === 'STOCK' && (
        <div className="animate-in fade-in duration-300 space-y-6">

          {/* Stock operation command bar */}
          <div className="bg-black text-white grid grid-cols-1 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/15">
            <button onClick={() => openStockOp('TRANSFER')}
              className="flex items-center gap-3 px-5 py-4 hover:bg-white/10 transition-colors text-left">
              <ArrowRightLeft size={16} className="text-white/70 shrink-0" />
              <div>
                <p className="text-[10px] text-white/50 uppercase tracking-[0.14em] font-semibold">Antar Cabang</p>
                <p className="text-xs font-semibold mt-0.5">Mutasi Stok</p>
              </div>
            </button>
            <button onClick={() => openStockOp('ADJUSTMENT')}
              className="flex items-center gap-3 px-5 py-4 hover:bg-white/10 transition-colors text-left">
              <Save size={16} className="text-white/70 shrink-0" />
              <div>
                <p className="text-[10px] text-white/50 uppercase tracking-[0.14em] font-semibold">Koreksi Fisik</p>
                <p className="text-xs font-semibold mt-0.5">Stock Opname</p>
              </div>
            </button>
            <button onClick={() => openStockOp('INTERNAL_SERVICE')}
              className="flex items-center gap-3 px-5 py-4 hover:bg-white/10 transition-colors text-left">
              <Wrench size={16} className="text-white/70 shrink-0" />
              <div>
                <p className="text-[10px] text-white/50 uppercase tracking-[0.14em] font-semibold">Unit Rusak</p>
                <p className="text-xs font-semibold mt-0.5">Servis Internal</p>
              </div>
            </button>
            <button onClick={() => fetchData(auth.currentUser!.uid)}
              className="flex items-center justify-between px-5 py-4 hover:bg-white/10 transition-colors text-left">
              <div>
                <p className="text-[10px] text-white/50 uppercase tracking-[0.14em] font-semibold">Sinkronisasi</p>
                <p className="text-xs font-semibold mt-0.5">Refresh Data</p>
              </div>
              <RefreshCw size={15} className="text-white/70 shrink-0" />
            </button>
          </div>

          <p className="text-xs text-neutral-500 border-l-2 border-black pl-3 py-0.5">
            Cabang <strong className="text-black uppercase">{storesList.find(s => s.id === viewingStoreId)?.name || viewingStoreId.replace(/-/g, ' ')}</strong> — stok mengikuti gudang Accurate SIM (sinkron otomatis ±20 menit).
          </p>

          {/* Stats bar */}
          {(() => {
            const totalUnits = Object.values(stockInputs).reduce((a: number, b) => a + (b as number), 0);
            const criticalProducts = filteredProducts.filter(p => p.variants.some((v: string) => (stockInputs[`${p._id}___${v}`] || 0) === 0)).length;
            const lowProducts = filteredProducts.filter(p => !p.variants.some((v: string) => (stockInputs[`${p._id}___${v}`] || 0) === 0) && p.variants.some((v: string) => { const s = stockInputs[`${p._id}___${v}`] || 0; return s > 0 && s <= 5; })).length;
            return (
              <div className="grid grid-cols-3 border border-black/10 bg-white divide-x divide-black/10">
                <div className="p-5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Total Unit</p>
                  <p className="text-2xl font-bold tabular-nums mt-1.5">{totalUnits.toLocaleString('id')}</p>
                  <p className="text-[11px] text-neutral-400 mt-0.5">{filteredProducts.length} produk</p>
                </div>
                <div className="p-5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-600">Menipis</p>
                  <p className="text-2xl font-bold tabular-nums mt-1.5">{lowProducts}</p>
                  <p className="text-[11px] text-neutral-400 mt-0.5">≤ 5 unit/varian</p>
                </div>
                <div className="p-5">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-red-600">Habis (OOS)</p>
                  <p className="text-2xl font-bold tabular-nums mt-1.5">{criticalProducts}</p>
                  <p className="text-[11px] text-neutral-400 mt-0.5">0 unit</p>
                </div>
              </div>
            );
          })()}

          {/* Search + Filter */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <label className="flex items-center gap-2.5 flex-1 max-w-md h-10 border-b border-black/20 focus-within:border-black">
              <Search className="text-neutral-400 shrink-0" size={15} />
              <EnterSearchInput placeholder="Cari produk ↵" value={searchTerm} onSearch={(term) => setSearchTerm(term)}
                className="w-full bg-transparent text-sm outline-none placeholder:text-neutral-400" />
            </label>
            <div className="flex items-center border border-black/15 bg-white divide-x divide-black/15 w-fit">
              {([['ALL', 'Semua'], ['LOW', 'Menipis'], ['CRITICAL', 'Habis']] as const).map(([key, label]) => (
                <button key={key} onClick={() => setStockFilter(key)}
                  className={`px-4 h-9 text-xs font-semibold transition-colors ${
                    stockFilter === key ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'
                  }`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Product Grid */}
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
                <div key={p._id} className="bg-white border border-black/10 overflow-hidden">
                  <div className="p-5 flex items-center gap-4">
                    <div className="w-14 h-14 bg-neutral-50 border border-black/10 flex items-center justify-center shrink-0 overflow-hidden">
                      {p.imageUrl
                        ? <img src={p.imageUrl} alt={p.name} className="w-12 h-12 object-contain mix-blend-multiply" />
                        : <Package size={20} className="text-neutral-300" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-black text-sm leading-tight truncate">{p.name}</p>
                      <p className="text-xs text-neutral-400 mt-1 tabular-nums">
                        {variantData.length} varian · Total <strong className="text-black">{totalStock}</strong> unit
                        {hasCritical ? <span className="text-red-600 ml-2 font-semibold">● Ada yg habis</span> : hasLow ? <span className="text-amber-600 ml-2 font-semibold">● Menipis</span> : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleSetProductAllVariants(p._id, 0)}
                        title="Matikan semua varian produk ini (Set Habis)"
                        className="px-2.5 py-1.5 border border-black/15 hover:border-red-600 hover:text-red-600 text-[11px] font-semibold transition-colors"
                      >
                        Set Habis
                      </button>
                      {userRole === 'SUPERADMIN' && (
                        <button onClick={() => handleDeleteProduct(p._id, p.name)}
                          className="p-2 border border-black/15 text-neutral-400 hover:text-red-600 hover:border-red-600 transition-colors">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Variant rows */}
                  <div className="px-5 pb-4 flex flex-wrap gap-2">
                    {variantData.map((v: any) => {
                      const swatch = COLOR_SWATCHES[v.name];
                      const isLight = swatch && ['#f0f0f0', '#e2e2e2', '#eef2f5', '#a8c8e0', '#a8c0d4'].includes(swatch);
                      const isOos = v.stock === 0;

                      return (
                        <div key={v.name} className={`flex items-center gap-2 px-3 py-2 border text-xs ${
                          isOos ? 'border-red-200 bg-red-50/40' : v.stock <= 5 ? 'border-amber-200 bg-amber-50/40' : 'border-black/10 bg-neutral-50/60'
                        }`}>
                          {swatch && <span className="shrink-0 w-3 h-3 rounded-full border border-black/15" style={{ background: swatch, outline: isLight ? '1px solid #d1d5db' : 'none' }} />}
                          <span className="font-semibold truncate max-w-[115px]">{v.name}</span>
                          <span className={`font-bold tabular-nums ${isOos ? 'text-red-600' : v.stock <= 5 ? 'text-amber-600' : 'text-black'}`}>
                            {isOos ? 'Habis' : v.stock}
                          </span>
                          <div className="flex items-center gap-1 ml-1 pl-1.5 border-l border-black/10">
                            {!isOos && (
                              <button onClick={() => handleSetVariantStock(p._id, v.name, 0)} title="Set Habis (0)"
                                className="text-[10px] font-semibold text-neutral-400 hover:text-red-600 px-1">0</button>
                            )}
                            <button onClick={() => handlePromptCustomStock(p._id, v.name, v.stock)} title="Edit jumlah fisik manual"
                              className="p-1 text-neutral-400 hover:text-black"><Edit2 size={11} /></button>
                            {userRole === 'SUPERADMIN' && (
                              <button onClick={() => handleApplyVariantToAllStores(p._id, v.name, v.stock)} title="Terapkan ke SEMUA toko"
                                className="p-1 text-neutral-400 hover:text-black"><Globe size={11} /></button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Riwayat penjualan */}
                  <div className="px-5 py-3 border-t border-black/10 flex items-center justify-between">
                    <button onClick={() => fetchSalesHistory(p._id)}
                      className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500 hover:text-black transition-colors">
                      <FileText size={12} />
                      {salesHistoryPid === p._id ? 'Tutup Riwayat' : 'Riwayat Terjual'}
                    </button>
                  </div>

                  {salesHistoryPid === p._id && (
                    <div className="border-t border-black/10 bg-neutral-50 p-5">
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 mb-3">Riwayat Penjualan — {p.name}</p>
                      {!salesHistoryData[p._id] ? (
                        <p className="text-xs text-neutral-400">Memuat...</p>
                      ) : salesHistoryData[p._id].length === 0 ? (
                        <p className="text-xs text-neutral-400">Belum ada penjualan tercatat.</p>
                      ) : (
                        <div className="divide-y divide-black/10 border border-black/10 bg-white max-h-64 overflow-y-auto">
                          {salesHistoryData[p._id].map((m: any) => (
                            <div key={m.id} className="px-4 py-3 flex items-center gap-4">
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-semibold text-black truncate">{m.customerName || 'Guest'}</p>
                                <p className="text-[11px] text-neutral-400 mt-0.5">{m.orderId} · {m.variant}</p>
                              </div>
                              {m.sn && <span className="font-mono text-[11px] text-neutral-600 border border-black/10 px-2 py-0.5 shrink-0">{m.sn}</span>}
                              <div className="text-right shrink-0">
                                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-neutral-400">{m.orderType || 'ONLINE'}</p>
                                <p className="text-[11px] text-neutral-500 tabular-nums mt-0.5">{m.timestamp ? new Date(m.timestamp).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}</p>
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
            <div className="text-center py-20 text-neutral-400 border border-black/10 bg-white">
              <Package size={32} className="mx-auto mb-3 opacity-40" />
              <p className="text-sm">Tidak ada produk ditemukan.</p>
            </div>
          )}

        </div>
      )}

      {/* ── MOVEMENTS ─────────────────────────────────── */}
      {activeTab === 'MOVEMENTS' && (
        <div className="animate-in fade-in duration-300 space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-neutral-400">50 entri mutasi terbaru</p>
            <button onClick={fetchMutationLogs}
              className="flex items-center gap-1.5 text-xs font-semibold text-neutral-500 hover:text-black transition-colors">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          <div className="bg-white border border-black/10 overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse min-w-[700px]">
              <thead>
                <tr className="border-b border-black/10 text-[11px] uppercase tracking-[0.14em] text-neutral-400">
                  <th className="px-5 py-3.5 font-semibold">Waktu &amp; Jenis</th>
                  <th className="px-5 py-3.5 font-semibold">Item &amp; Varian</th>
                  <th className="px-5 py-3.5 font-semibold">Rute Mutasi</th>
                  <th className="px-5 py-3.5 font-semibold text-right">Qty</th>
                  <th className="px-5 py-3.5 font-semibold">Eksekutor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/10">
                {mutationLogs.length === 0 ? (
                  <tr><td colSpan={5} className="py-16 text-center text-neutral-400 text-sm">Belum ada riwayat mutasi stok.</td></tr>
                ) : (
                  mutationLogs.map(log => (
                    <tr key={log.id} onClick={() => setSelectedMutLog(log)}
                      className="hover:bg-neutral-50 transition-colors cursor-pointer">
                      <td className="px-5 py-3.5">
                        <p className="text-xs text-neutral-500 tabular-nums">{new Date(log.timestamp).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</p>
                        {log.type && <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-black mt-0.5 inline-block">{log.type.replace(/_/g, ' ')}</span>}
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-black text-sm line-clamp-1">{log.productName}</p>
                        <p className="text-xs text-neutral-400 mt-0.5">{log.variant}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-neutral-500 uppercase truncate max-w-[110px]">{log.fromStore?.replace(/-/g, ' ') || '—'}</span>
                          <ArrowRight size={12} className="text-neutral-300 shrink-0" />
                          <span className="font-semibold text-black uppercase truncate max-w-[110px]">{log.toStore?.replace(/-/g, ' ')}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right font-bold tabular-nums">{log.qty}</td>
                      <td className="px-5 py-3.5 text-xs font-medium text-neutral-700">{log.adminName}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── RMA ─────────────────────────────────────── */}
      {activeTab === 'RMA' && (
        <div className="animate-in fade-in duration-300 space-y-5">
          <div className="bg-white border border-black/10 p-6 flex items-center justify-between gap-4">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Bose Corporation</p>
              <h2 className="text-lg font-bold tracking-tight mt-0.5">RMA Return</h2>
              <p className="text-xs text-neutral-500 mt-0.5">Unit WRITTEN_OFF dikirim kembali ke Bose Corp untuk klaim garansi atau penggantian.</p>
            </div>
            <button onClick={fetchRMAList} className="h-9 px-3.5 border border-black/15 hover:border-black text-xs font-semibold flex items-center gap-1.5 transition-colors">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          <div className="bg-white border border-black/10 overflow-hidden">
            {rmaList.length === 0 ? (
              <p className="py-12 text-center text-sm text-neutral-400">Belum ada RMA request dari cabang ini.</p>
            ) : (
              <div className="divide-y divide-black/10">
                {rmaList.map((rma: any) => {
                  const rmaStatusMap: Record<string, string> = {
                    COMPLETED: 'Selesai', RECEIVED_BY_BOSE: 'Diterima Bose', SHIPPED: 'Terkirim', DRAFT: 'Draft',
                  };
                  return (
                    <div key={rma.id} className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-neutral-50 transition-colors">
                      <div>
                        <p className="font-mono font-bold text-sm text-black">{rma.rmaId}</p>
                        <p className="text-xs text-neutral-500 mt-0.5 tabular-nums">{rma.items?.length || 0} unit · {new Date(rma.createdAt).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                        {rma.trackingNumber && <p className="text-xs font-mono text-black mt-1">Resi: {rma.trackingNumber}</p>}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs font-semibold text-neutral-600">{rmaStatusMap[rma.status] || 'Draft'}</span>
                        {rma.status === 'DRAFT' && (
                          <button onClick={() => handleUpdateRMAStatus(rma, 'SHIPPED')} className="px-3.5 py-1.5 border border-black/15 hover:border-black text-xs font-semibold">Tandai Terkirim</button>
                        )}
                        {rma.status === 'SHIPPED' && (
                          <button onClick={() => handleUpdateRMAStatus(rma, 'RECEIVED_BY_BOSE')} className="px-3.5 py-1.5 border border-black/15 hover:border-black text-xs font-semibold">Diterima Bose Corp</button>
                        )}
                        {rma.status === 'RECEIVED_BY_BOSE' && (
                          <button onClick={() => handleCompleteRMA(rma)} className="px-3.5 py-1.5 bg-black text-white text-xs font-semibold">Selesaikan &amp; Hapus Stok</button>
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
        <div className="animate-in fade-in duration-300 space-y-5">
          <div className="grid grid-cols-3 border border-black/10 bg-white divide-x divide-black/10">
            {[
              { label: 'Produk Dipantau', val: alertGroups.length },
              { label: 'Total Subscriber', val: alertGroups.reduce((s, g) => s + g.alerts.length, 0) },
              { label: 'Belum Dinotifikasi', val: alertGroups.reduce((s, g) => s + (g.alerts.length - g.notifiedCount), 0), warn: true },
            ].map(kpi => (
              <div key={kpi.label} className="p-5">
                <p className={`text-[10px] font-bold uppercase tracking-[0.14em] mb-1 ${kpi.warn && kpi.val > 0 ? 'text-amber-600' : 'text-neutral-400'}`}>{kpi.label}</p>
                <p className="text-3xl font-bold tabular-nums">{kpi.val}</p>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="flex border border-black/15 bg-white divide-x divide-black/15">
              {(['all', 'pending', 'notified'] as const).map(f => (
                <button key={f} onClick={() => setAlertFilter(f)}
                  className={`px-4 h-9 text-xs font-semibold transition-colors ${alertFilter === f ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'}`}>
                  {f === 'all' ? 'Semua' : f === 'pending' ? 'Belum Notif' : 'Sudah Notif'}
                </button>
              ))}
            </div>
            <button onClick={fetchAlertGroups} className="flex items-center gap-2 px-4 h-9 bg-white border border-black/15 hover:border-black text-xs font-semibold transition-colors">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          {alertsLoading ? (
            <div className="text-center py-16 text-neutral-400 text-sm border border-black/10 bg-white">Memuat data...</div>
          ) : alertGroups.filter(g => {
            const p = g.alerts.length - g.notifiedCount;
            if (alertFilter === 'pending') return p > 0;
            if (alertFilter === 'notified') return g.notifiedCount > 0 && p === 0;
            return true;
          }).length === 0 ? (
            <div className="text-center py-16 border border-black/10 bg-white"><Bell size={32} className="text-neutral-300 mx-auto mb-3" /><p className="text-neutral-400 text-sm">Tidak ada stock alert</p></div>
          ) : (
            <div className="border border-black/10 bg-white divide-y divide-black/10">
              {alertGroups.filter(g => {
                const p = g.alerts.length - g.notifiedCount;
                if (alertFilter === 'pending') return p > 0;
                if (alertFilter === 'notified') return g.notifiedCount > 0 && p === 0;
                return true;
              }).map(group => {
                const pendingCount = group.alerts.length - group.notifiedCount;
                const isExp = alertExpanded[group.key];
                return (
                  <div key={group.key}>
                    <div className="p-5 flex items-center gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-sm text-black">{group.productName}</p>
                          {group.color !== 'Standard' && <span className="px-2 py-0.5 border border-black/10 text-[11px] text-neutral-500">{group.color}</span>}
                          {pendingCount === 0 && <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1"><CheckCircle size={12} /> Selesai notif</span>}
                        </div>
                        <div className="flex items-center gap-4 mt-1 text-xs">
                          <span className="text-neutral-500 tabular-nums">{group.alerts.length} subscriber</span>
                          {pendingCount > 0 && <span className="text-amber-600 font-semibold tabular-nums">{pendingCount} belum dinotifikasi</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {pendingCount > 0 && (
                          <button onClick={() => handleAlertBlast(group)} disabled={alertBlasting[group.key]}
                            className="flex items-center gap-2 px-4 h-9 bg-black text-white text-xs font-semibold hover:bg-neutral-800 transition-colors disabled:opacity-50">
                            {alertBlasting[group.key] ? <RefreshCw size={13} className="animate-spin" /> : <Send size={13} />}
                            Blast ({pendingCount})
                          </button>
                        )}
                        <button onClick={() => handleAlertDeleteGroup(group)} className="p-2 text-neutral-400 hover:text-red-600 transition-colors"><Trash2 size={15} /></button>
                        <button onClick={() => setAlertExpanded(prev => ({ ...prev, [group.key]: !isExp }))} className="p-2 text-neutral-400 hover:text-black transition-colors">
                          {isExp ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                        </button>
                      </div>
                    </div>
                    {alertBlastResults[group.key] && (
                      <div className="mx-5 mb-4 px-4 py-2 bg-neutral-50 border border-black/10 text-xs font-semibold text-black">{alertBlastResults[group.key]}</div>
                    )}
                    {isExp && (
                      <div className="border-t border-black/10 bg-neutral-50/50">
                        <div className="px-5 py-2.5 grid grid-cols-3 gap-4 text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 border-b border-black/10">
                          <span>Email</span><span>Tanggal</span><span>Status</span>
                        </div>
                        {group.alerts.map((alert: any) => (
                          <div key={alert.id} className="px-5 py-3 grid grid-cols-3 gap-4 border-b last:border-b-0 border-black/10 items-center">
                            <span className="text-xs font-medium text-black truncate">{alert.email}</span>
                            <span className="text-xs text-neutral-500 tabular-nums">{alert.createdAt?.toDate ? alert.createdAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</span>
                            <div className="flex items-center gap-2">
                              {alert.notified
                                ? <span className="text-xs text-emerald-700 font-semibold">● Terkirim</span>
                                : <span className="text-xs text-amber-600 font-semibold">● Pending</span>}
                              <button onClick={async () => { await deleteDoc(doc(db, 'stock_alerts', alert.id)); fetchAlertGroups(); }} className="text-neutral-300 hover:text-red-600 transition-colors"><Trash2 size={13} /></button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MUTATION DETAIL PANEL */}
      {selectedMutLog && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50" onClick={() => setSelectedMutLog(null)}>
          <div className="relative bg-white border border-black/15 w-full max-w-md mx-4 mb-4 sm:mb-0 p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between pb-4 border-b border-black/10">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">{selectedMutLog.type?.replace(/_/g, ' ')}</span>
                <p className="font-bold text-black text-base mt-1 leading-tight">{selectedMutLog.productName}</p>
                <p className="text-xs text-neutral-500 mt-0.5">{selectedMutLog.variant}</p>
              </div>
              <button onClick={() => setSelectedMutLog(null)} className="text-neutral-400 hover:text-black text-lg leading-none">✕</button>
            </div>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">Waktu</p>
                <p className="font-medium text-black text-xs tabular-nums">{new Date(selectedMutLog.timestamp).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">Qty</p>
                <p className="font-bold text-black text-lg tabular-nums">{selectedMutLog.qty}</p>
              </div>
              <div className="col-span-2 pt-3 border-t border-black/10">
                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">Rute Mutasi</p>
                <div className="flex items-center gap-2 text-xs font-semibold uppercase">
                  <span className="text-neutral-500">{selectedMutLog.fromStore?.replace(/-/g, ' ') || '—'}</span>
                  <ArrowRight size={12} className="text-neutral-400" />
                  <span className="text-black">{selectedMutLog.toStore?.replace(/-/g, ' ') || '—'}</span>
                </div>
              </div>
              {selectedMutLog.orderId && (
                <div className="col-span-2">
                  <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">Order ID</p>
                  <p className="font-mono font-semibold text-black text-xs">{selectedMutLog.orderId}</p>
                </div>
              )}
              {selectedMutLog.customerName && (
                <div className="col-span-2">
                  <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">Customer</p>
                  <p className="font-semibold text-black text-xs">{selectedMutLog.customerName}</p>
                </div>
              )}
              {selectedMutLog.reason && (
                <div className="col-span-2">
                  <p className="text-[10px] font-bold text-amber-600 uppercase tracking-[0.14em] mb-1">Alasan Penyesuaian</p>
                  <p className="font-medium text-black text-xs">{selectedMutLog.reason}</p>
                </div>
              )}
              {selectedMutLog.rmaId && (
                <div className="col-span-2">
                  <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">RMA ID</p>
                  <p className="font-mono font-semibold text-black text-xs">{selectedMutLog.rmaId}</p>
                </div>
              )}
              <div className="col-span-2 pt-3 border-t border-black/10">
                <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">Eksekutor</p>
                <p className="font-semibold text-black text-xs">{selectedMutLog.adminName || '—'}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── UNIFIED STOCK OPERATION MODAL ─────────────── */}
      {stockOp.open && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-md border border-black/15 overflow-hidden max-h-[92vh] flex flex-col">

            <div className="px-6 py-5 border-b border-black/10 shrink-0">
              <div className="flex items-center justify-between mb-4">
                <span className="font-bold text-base tracking-tight text-black">Operasi Stok</span>
                <button onClick={closeStockOp} className="text-neutral-400 hover:text-black"><X size={16} /></button>
              </div>
              <div className="grid grid-cols-3 border border-black/15 divide-x divide-black/15">
                {([
                  { type: 'TRANSFER' as StockOpType, label: 'Transfer' },
                  { type: 'ADJUSTMENT' as StockOpType, label: 'Opname' },
                  { type: 'INTERNAL_SERVICE' as StockOpType, label: 'Servis' },
                ]).map(opt => (
                  <button key={opt.type}
                    onClick={() => setStockOp(prev => ({ ...prev, type: opt.type }))}
                    className={`py-2 text-xs font-semibold transition-colors ${
                      stockOp.type === opt.type ? 'bg-black text-white' : 'text-neutral-500 hover:text-black'
                    }`}>
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="px-6 py-5 space-y-4 overflow-y-auto flex-1">
              <div>
                <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1.5 block">Produk</label>
                <select value={stockOpForm.productId}
                  onChange={e => setStockOpForm({ ...stockOpForm, productId: e.target.value, variant: '' })}
                  className="w-full bg-white border border-black/15 px-3 py-2.5 text-sm font-medium outline-none focus:border-black cursor-pointer">
                  <option value="">— Pilih Barang —</option>
                  {products.map(p => <option key={p._id} value={p._id}>{p.name}</option>)}
                </select>
              </div>
              {stockOpForm.productId && (
                <div>
                  <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1.5 block">Varian Warna</label>
                  <select value={stockOpForm.variant}
                    onChange={e => setStockOpForm({ ...stockOpForm, variant: e.target.value })}
                    className="w-full bg-white border border-black/15 px-3 py-2.5 text-sm font-medium outline-none focus:border-black cursor-pointer">
                    <option value="">— Pilih Warna —</option>
                    {opVariants.map((v: string) => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
              )}

              {stockOp.type === 'TRANSFER' && (
                <div>
                  <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1.5 block">Cabang Tujuan</label>
                  <select value={stockOpForm.toStoreId}
                    onChange={e => setStockOpForm({ ...stockOpForm, toStoreId: e.target.value })}
                    className="w-full bg-white border border-black/15 px-3 py-2.5 text-sm font-medium outline-none focus:border-black cursor-pointer">
                    <option value="">— Pilih Cabang —</option>
                    {storesList.filter(s => s.id !== viewingStoreId).map(store => (
                      <option key={store.id} value={store.id}>{store.name} ({store.type})</option>
                    ))}
                  </select>
                </div>
              )}

              {stockOp.type === 'ADJUSTMENT' && (
                <div>
                  <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-2 block">Jenis Aksi</label>
                  <div className="grid grid-cols-2 border border-black/15 divide-x divide-black/15">
                    {[{ val: 'DEDUCT', label: '(-) Kurangi' }, { val: 'ADD', label: '(+) Tambah' }].map(opt => (
                      <button key={opt.val} onClick={() => setStockOpForm({ ...stockOpForm, adjustType: opt.val, reason: opt.val === 'ADD' ? 'Stok Awal / Pengisian Baru' : 'Barang Rusak / Cacat' })}
                        className={`py-2.5 font-semibold text-xs transition-colors ${stockOpForm.adjustType === opt.val ? 'bg-black text-white' : 'bg-white text-neutral-500 hover:text-black'}`}>
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {stockOp.type === 'INTERNAL_SERVICE' && (
                <>
                  <div>
                    <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1.5 block">Serial Number (SN)</label>
                    <input type="text" value={stockOpForm.sn}
                      onChange={e => setStockOpForm({ ...stockOpForm, sn: e.target.value.toUpperCase() })}
                      placeholder="SN unit yang rusak"
                      className="w-full bg-white border border-black/15 px-3 py-2.5 text-sm font-mono uppercase tracking-wider outline-none focus:border-black" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1.5 block">Keluhan / Kerusakan</label>
                    <textarea rows={3} value={stockOpForm.issue}
                      onChange={e => setStockOpForm({ ...stockOpForm, issue: e.target.value })}
                      placeholder="Deskripsikan kerusakan unit ini..."
                      className="w-full bg-white border border-black/15 px-3 py-2.5 text-sm outline-none focus:border-black resize-none" />
                  </div>
                  <p className="text-xs text-neutral-500 leading-relaxed">1 unit dipotong dari stok sekarang dan masuk antrean teknisi. Stok otomatis kembali jika hasilnya REPAIRED.</p>
                </>
              )}

              {stockOp.type !== 'INTERNAL_SERVICE' && (
                <div className={stockOp.type === 'ADJUSTMENT' ? 'grid grid-cols-2 gap-3' : ''}>
                  <div>
                    <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1.5 block">Jumlah Unit (Qty)</label>
                    <input type="number" min="1" value={stockOpForm.qty}
                      onChange={e => setStockOpForm({ ...stockOpForm, qty: parseInt(e.target.value) || 0 })}
                      className="w-full bg-white border border-black/15 px-3 py-2.5 text-sm font-semibold tabular-nums outline-none focus:border-black" />
                  </div>
                  {stockOp.type === 'ADJUSTMENT' && (
                    <div>
                      <label className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1.5 block">Alasan</label>
                      <select value={stockOpForm.reason}
                        onChange={e => setStockOpForm({ ...stockOpForm, reason: e.target.value })}
                        className="w-full bg-white border border-black/15 px-3 py-2.5 text-xs font-medium outline-none focus:border-black cursor-pointer">
                        {stockOpForm.adjustType === 'DEDUCT'
                          ? (<><option value="Barang Rusak / Cacat">Rusak / Cacat</option><option value="Barang Hilang (Selisih Opname)">Hilang (Opname)</option><option value="Dialihkan jadi Unit Display">Unit Display</option></>)
                          : (<><option value="Stok Awal / Pengisian Baru">Stok Awal / Pengisian Baru</option><option value="Kelebihan Hitung (Opname)">Lebih Hitung</option><option value="Barang Hilang Ditemukan">Ditemukan Kembali</option><option value="Retur / Barang Kembali">Retur / Barang Kembali</option></>)}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-black/10 shrink-0">
              <button onClick={handleStockOp} disabled={saving}
                className="w-full bg-black hover:bg-neutral-800 text-white py-3 text-xs font-semibold transition-colors disabled:opacity-40">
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
