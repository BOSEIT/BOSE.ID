"use client";

import { escapeHtml } from '@/lib/escapeHtml';
import AdminPageTitle from '@/components/admin/AdminPageTitle';
import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useEffect, useState, useMemo, useRef } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, query, orderBy, getDocs, doc, updateDoc, getDoc, where, addDoc, increment, limit, onSnapshot, startAfter, runTransaction } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { Search, Truck, CheckCircle, Clock, XCircle, PackageCheck, Filter, ChevronLeft, ChevronRight, Download, Mail, RefreshCcw, MapPin, ChevronDown, ShieldCheck, History } from 'lucide-react';
import { baseProductId } from '@/lib/productKey';
import { maskAddress, maskEmail, maskName, maskPhone, PII_BLUR_CLASS } from '@/lib/piiMask';

const HISTORY_STATUSES = ["COMPLETED", "CANCELLED", "RETURNED", "REFUNDED", "EXPIRED"];
const HISTORY_PAGE_SIZE = 20;
const HISTORY_BATCH = 500;
const HISTORY_CAP = 5000;

// yyyy-mm-dd menurut jam lokal (toISOString() itu UTC → order jam 00–07 WIB salah hari)
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgoYmd = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const looksLikeOrderId = (t: string) => /^(BOSE-|WEB-|POS-)/.test(t.trim().toUpperCase());

function FilterDropdown({ id, label, options, selected, onToggle, openId, setOpenId }: {
  id: string; label: string; options: { value: string; label: string }[]; selected: string[];
  onToggle: (v: string) => void; openId: string | null; setOpenId: (v: string | null) => void;
}) {
  return (
    <div className="relative">
      <button
        onClick={() => setOpenId(openId === id ? null : id)}
        className={`flex items-center gap-1.5 px-3 h-8 text-xs font-semibold border transition-colors ${
          selected.length > 0 ? 'bg-black text-white border-black' : 'bg-white text-neutral-600 border-black/15 hover:border-black'
        }`}
      >
        {label}
        {selected.length > 0 && <span className="tabular-nums">({selected.length})</span>}
        <ChevronDown size={12} className={`transition-transform duration-200 ${openId === id ? 'rotate-180' : ''}`} />
      </button>
      {openId === id && (
        <div className="absolute top-full left-0 mt-1 z-50 bg-white border border-black/15 shadow-lg p-1.5 min-w-[165px]">
          {options.map(({ value, label: optLabel }) => (
            <label key={value} onClick={() => onToggle(value)} className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-neutral-50 transition-colors">
              <div className={`w-3.5 h-3.5 border flex items-center justify-center shrink-0 ${selected.includes(value) ? 'bg-black border-black' : 'border-neutral-300'}`}>
                {selected.includes(value) && <span className="text-white text-[9px] leading-none font-bold">✓</span>}
              </div>
              <span className="text-xs font-medium text-neutral-700">{optLabel}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminOrders() {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  
  const [storesList, setStoresList] = useState<any[]>([]);
  
  const [trackingNumber, setTrackingNumber] = useState('');
  const [courierName, setCourierName] = useState('jne'); // Dropdown ekspedisi
  const [cancelReason, setCancelReason] = useState('');

  // STATE UNTUK REKONSILIASI PEMBAYARAN MANUAL (order kecancel/expired padahal lunas di Midtrans)
  const [reconcileReason, setReconcileReason] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const [auditLog, setAuditLog] = useState<any[]>([]);
  const [loadingAuditLog, setLoadingAuditLog] = useState(false);

  // STATE BARU UNTUK PROSES SCAN SN & QC
  const [processStep, setProcessStep] = useState<'IDLE' | 'SCAN_SN' | 'QC_CHECK' | 'INPUT_RESI'>('IDLE');
  const [scannedSNs, setScannedSNs] = useState<Record<string, string[]>>({});
  const [isDent, setIsDent] = useState(false);
  const [dentNotes, setDentNotes] = useState('');
  const [replacementSN, setReplacementSN] = useState('');
  
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;
  const [isLive, setIsLive] = useState(false); // [+] Poin 5: State Live Mode

  const [userRole, setUserRole] = useState('');
  const [userStoreId, setUserStoreId] = useState('');
  const [viewerOnly, setViewerOnly] = useState(false);
  const [selectedStores, setSelectedStores] = useState<string[]>([]);
  const [selectedRoutings, setSelectedRoutings] = useState<string[]>([]);

  // --- TAB & HISTORY STATE ---
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'HISTORY'>('ACTIVE');
  const [historyOrders, setHistoryOrders] = useState<any[]>([]);
  const [historyTruncated, setHistoryTruncated] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historySearchTerm, setHistorySearchTerm] = useState('');
  const [historyDateFrom, setHistoryDateFrom] = useState(() => daysAgoYmd(30));
  const [historyDateTo, setHistoryDateTo] = useState(() => ymd(new Date()));
  const [historyStatuses, setHistoryStatuses] = useState<string[]>([]);
  const [historyTypes, setHistoryTypes] = useState<string[]>([]);
  const [historyRoutings, setHistoryRoutings] = useState<string[]>([]);
  const [historyStores, setHistoryStores] = useState<string[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const historyReqRef = useRef(0);
  const historyFilterBarRef = useRef<HTMLDivElement>(null);

  const toggleFilter = (arr: string[], val: string): string[] =>
    arr.includes(val) ? arr.filter(v => v !== val) : [...arr, val];

  const unsubscribeOrdersRef = useRef<(() => void) | null>(null);
  const filterBarRef = useRef<HTMLDivElement>(null);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  const router = useRouter();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin9726/login');
      else fetchOrders();
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const t = e.target as Node;
      const inside = [filterBarRef.current, historyFilterBarRef.current].some(el => el && el.contains(t));
      if (!inside) setOpenDropdown(null);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      // Di browser yang beneran baru, query Firestore pertama abis login bisa nembak
      // sebelum token auth fresh ke-attach penuh ke koneksinya — diam-diam gagal,
      // halaman ini (landing page abis login buat non-superadmin) nongol kosong.
      await currentUser.getIdToken();

      const storeSnap = await getDocs(collection(db, "stores"));
      setStoresList(storeSnap.docs.map(d => ({ id: d.id, ...d.data() })));

      const userDoc = await getDoc(doc(db, "users", currentUser.uid));
      const userData = userDoc.data();

      setUserRole(userData?.role || '');
      setUserStoreId(userData?.storeId || '');
      setViewerOnly(Boolean(userData?.permissions?.viewerOnly));

      // [+] Cek Config Live Mode
      const configDoc = await getDoc(doc(db, "settings", "global_config"));
      if (configDoc.exists()) setIsLive(configDoc.data().isLive || false);

      const isSearchingSpecificOrder = searchTerm.trim().toUpperCase().startsWith('BOSE-') || searchTerm.trim().toUpperCase().startsWith('WEB-') || searchTerm.trim().toUpperCase().startsWith('POS-');
      // Hanya fetch pesanan aktif (PENDING/PAID/SHIPPED) → hemat Firebase reads drastis
      const q = isSearchingSpecificOrder
        ? query(collection(db, "orders"), where("orderId", "==", searchTerm.trim().toUpperCase()))
        : query(collection(db, "orders"), where("status", "in", ["PENDING", "PAID", "SHIPPED"]), orderBy("createdAt", "desc"), limit(100));

      // Unsubscribe listener lama sebelum buat yang baru
      if (unsubscribeOrdersRef.current) unsubscribeOrdersRef.current();

      const unsub = onSnapshot(q, (snapshot) => {
        const data = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        setOrders(data);
        setLoading(false);

        // Auto-expire di background untuk pesanan PENDING yang sudah lewat 2 hari (48 jam)
        const now = Date.now();
        const twoDaysMs = 48 * 60 * 60 * 1000;
        snapshot.docs.forEach(async (docSnap) => {
          const o = docSnap.data();
          if (o.status === 'PENDING') {
            const createdTime = o.createdAt ? new Date(o.createdAt).getTime() : 0;
            if (createdTime > 0 && (now - createdTime) > twoDaysMs) {
              try {
                await updateDoc(doc(db, "orders", docSnap.id), {
                  status: 'EXPIRED',
                  cancelReason: 'Kedaluwarsa otomatis (tidak menyelesaikan pembayaran dalam 2 hari)',
                  expiredAt: new Date().toISOString(),
                  autoExpired: true
                });
              } catch (err) {
                console.error("Gagal auto-expire order:", err);
              }
            }
          }
        });
      }, (error) => {
        console.error("Gagal mengambil data pesanan:", error);
        setLoading(false);
      });

      unsubscribeOrdersRef.current = unsub;
    } catch (error) {
      console.error("Gagal mengambil data pesanan:", error);
      setLoading(false);
    }
  };

  // Cleanup listener saat component unmount
  useEffect(() => {
    return () => { if (unsubscribeOrdersRef.current) unsubscribeOrdersRef.current(); };
  }, []);

  // Riwayat: ambil SEMUA order di rentang tanggal (server-side, per 500) supaya angka total
  // & filter & export mencakup seluruh data, bukan cuma yang sempat dimuat. Tampilan dipaginasi di client.
  const fetchHistory = async () => {
    const reqId = ++historyReqRef.current;
    setLoadingHistory(true);
    try {
      const term = historySearchTerm.trim().toUpperCase();
      const docs: any[] = [];
      let truncated = false;

      if (looksLikeOrderId(term)) {
        const snap = await getDocs(query(collection(db, "orders"), where("orderId", "==", term)));
        snap.docs.forEach(d => docs.push({ id: d.id, ...d.data() }));
      } else {
        const cons: any[] = [];
        if (userRole === 'ADMIN' && userStoreId) cons.push(where("storeId", "==", userStoreId));
        cons.push(where("status", "in", HISTORY_STATUSES));
        if (historyDateFrom) cons.push(where("createdAt", ">=", new Date(`${historyDateFrom}T00:00:00`).toISOString()));
        if (historyDateTo) cons.push(where("createdAt", "<=", new Date(`${historyDateTo}T23:59:59.999`).toISOString()));
        cons.push(orderBy("createdAt", "desc"));

        let cursor: any = null;
        while (true) {
          const snap = await getDocs(query(collection(db, "orders"), ...cons, ...(cursor ? [startAfter(cursor)] : []), limit(HISTORY_BATCH)));
          snap.docs.forEach(d => docs.push({ id: d.id, ...d.data() }));
          if (snap.docs.length < HISTORY_BATCH) break;
          if (docs.length >= HISTORY_CAP) { truncated = true; break; }
          cursor = snap.docs[snap.docs.length - 1];
        }
      }

      if (reqId !== historyReqRef.current) return; // ada fetch yang lebih baru
      setHistoryOrders(docs);
      setHistoryTruncated(truncated);
      setHistoryLoaded(true);
    } catch (err) {
      console.error("Gagal memuat riwayat pesanan:", err);
    } finally {
      if (reqId === historyReqRef.current) setLoadingHistory(false);
    }
  };

  // [+] FUNGSI FILTER TANGGAL CEPAT
  const handleQuickDate = (days: number) => {
    if (days === 0) {
      setDateFrom(''); setDateTo('');
      return;
    }
    const today = new Date();
    const past = new Date();
    past.setDate(today.getDate() - days);
    
    setDateTo(today.toISOString().split('T')[0]);
    setDateFrom(past.toISOString().split('T')[0]);
  };

  const filteredOrders = useMemo(() => {
    const now = Date.now();
    const twoDaysMs = 48 * 60 * 60 * 1000;

    return orders.filter(o => {
      // Sembunyikan pesanan PENDING yang sudah lewat 2 hari (48 jam) — otomatis dianggap kedaluwarsa/tidak selesai bayar
      if (o.status === 'PENDING') {
        const createdTime = o.createdAt ? new Date(o.createdAt).getTime() : 0;
        if (createdTime > 0 && (now - createdTime) > twoDaysMs) {
          return false;
        }
      }

      const matchStatus = selectedStatuses.length === 0 || selectedStatuses.includes(o.status);
      // Checkout tidak set field type, jadi online orders type-nya undefined — normalkan ke 'ONLINE'
      const orderType = o.type || 'ONLINE';
      const matchType = selectedTypes.length === 0 || selectedTypes.includes(orderType);
      const lowerSearch = searchTerm.toLowerCase();
      const matchSearch = o.orderId?.toLowerCase().includes(lowerSearch) ||
                          o.customerName?.toLowerCase().includes(lowerSearch);

      // createdAt rusak (bukan string ISO) jangan sampai toISOString() melempar dan mematikan seluruh halaman
      const created = new Date(o.createdAt);
      const orderDate = Number.isNaN(created.getTime()) ? '' : created.toISOString().split('T')[0];
      const matchDateFrom = dateFrom ? orderDate >= dateFrom : true;
      const matchDateTo = dateTo ? orderDate <= dateTo : true;

      // [+] Filter visibilitas order berdasarkan routing & role
      let matchStore = true;
      if (viewerOnly) {
        matchStore = selectedStores.length === 0 || selectedStores.includes(o.storeId);
      } else if (userRole === 'ADMIN') {
        if (o.type !== 'OFFLINE_POS' && o.address?.street !== 'AMBIL DI TOKO') {
          // Order online: tampil ke semua toko jika belum di-route; jika sudah (isRouted atau storeId terisi), hanya toko tujuan
          const sudahDiroute = o.isRouted || !!o.storeId;
          matchStore = !sudahDiroute || o.storeId === userStoreId;
        } else {
          // OFFLINE_POS & In-Store Pickup: tetap berdasarkan storeId
          matchStore = o.storeId === userStoreId;
        }
      } else {
        // SUPERADMIN / akses tinggi: filter per toko (multi-select, kosong = semua)
        matchStore = selectedStores.length === 0 || selectedStores.includes(o.storeId);
      }

      // [+] Filter routing status
      const isRoutable = o.type !== 'OFFLINE_POS' && o.address?.street !== 'AMBIL DI TOKO';
      const sudahDiroute = o.isRouted || !!o.storeId;
      const matchRouting = selectedRoutings.length === 0
        || (selectedRoutings.includes('ROUTED') && isRoutable && sudahDiroute)
        || (selectedRoutings.includes('UNROUTED') && isRoutable && !sudahDiroute);

      return matchStatus && matchType && matchSearch && matchDateFrom && matchDateTo && matchStore && matchRouting;
    });
  }, [orders, selectedStatuses, selectedTypes, searchTerm, dateFrom, dateTo, userRole, userStoreId, selectedStores, selectedRoutings]);

  const orderStats = useMemo(() => {
    const byStatus = (s: string) => filteredOrders.filter(o => o.status === s).length;
    // Order PENDING belum dibayar tidak dihitung sebagai unrouted
    const unrouted = filteredOrders.filter(o =>
      o.status !== 'PENDING' && o.type !== 'OFFLINE_POS' && o.address?.street !== 'AMBIL DI TOKO' && !(o.isRouted || !!o.storeId)
    ).length;
    return {
      total: filteredOrders.length,
      revenue: filteredOrders.reduce((sum, o) => sum + (o.totalAmount || 0), 0),
      pending: byStatus('PENDING'),
      paid: byStatus('PAID'),
      shipped: byStatus('SHIPPED'),
      completed: byStatus('COMPLETED'),
      cancelled: byStatus('CANCELLED'),
      unrouted,
    };
  }, [filteredOrders]);

  // Filter history di client (rentang tanggal sudah ditangani query server)
  const filteredHistoryOrders = useMemo(() => {
    const lowerSearch = historySearchTerm.toLowerCase();
    return historyOrders.filter(o => {
      const matchSearch = !historySearchTerm ||
        o.orderId?.toLowerCase().includes(lowerSearch) ||
        o.customerName?.toLowerCase().includes(lowerSearch);
      const matchStatus = historyStatuses.length === 0 || historyStatuses.includes(o.status);
      const matchType = historyTypes.length === 0 || historyTypes.includes(o.type || 'ONLINE');
      const matchStore = historyStores.length === 0 || historyStores.includes(o.storeId);
      const isRoutable = o.type !== 'OFFLINE_POS' && o.address?.street !== 'AMBIL DI TOKO';
      const sudahDiroute = o.isRouted || !!o.storeId;
      const matchRouting = historyRoutings.length === 0
        || (historyRoutings.includes('ROUTED') && isRoutable && sudahDiroute)
        || (historyRoutings.includes('UNROUTED') && isRoutable && !sudahDiroute);
      return matchSearch && matchStatus && matchType && matchStore && matchRouting;
    });
  }, [historyOrders, historySearchTerm, historyStatuses, historyTypes, historyStores, historyRoutings]);

  const historyStats = useMemo(() => {
    const done = filteredHistoryOrders.filter(o => o.status === 'COMPLETED');
    return {
      total: filteredHistoryOrders.length,
      revenue: done.reduce((sum, o) => sum + (o.totalAmount || 0), 0),
      delivered: done.length,
      cancelled: filteredHistoryOrders.filter(o => o.status === 'CANCELLED').length,
      other: filteredHistoryOrders.filter(o => ['EXPIRED', 'RETURNED', 'REFUNDED'].includes(o.status)).length,
    };
  }, [filteredHistoryOrders]);

  const historyTotalPages = Math.max(1, Math.ceil(filteredHistoryOrders.length / HISTORY_PAGE_SIZE));
  const historyFirst = (historyPage - 1) * HISTORY_PAGE_SIZE;
  const currentHistoryOrders = filteredHistoryOrders.slice(historyFirst, historyFirst + HISTORY_PAGE_SIZE);

  useEffect(() => { setHistoryPage(1); }, [filteredHistoryOrders]);

  // [+] TRIGGER PENCARIAN SERVER-SIDE JIKA USER MENGETIK ORDER ID
  useEffect(() => {
    const isSpecificOrder = searchTerm.trim().toUpperCase().startsWith('BOSE-') || searchTerm.trim().toUpperCase().startsWith('WEB-') || searchTerm.trim().toUpperCase().startsWith('POS-');
    if (isSpecificOrder || searchTerm === '') {
      fetchOrders();
    }
    setCurrentPage(1);
  }, [searchTerm, dateFrom, dateTo]);

  // Re-fetch history saat tanggal berubah
  useEffect(() => {
    if (activeTab === 'HISTORY' && userRole) fetchHistory();
  }, [historyDateFrom, historyDateTo]);

  // Re-fetch history saat historySearchTerm berupa Order ID spesifik (atau dikosongkan lagi)
  useEffect(() => {
    if (activeTab === 'HISTORY' && userRole && (looksLikeOrderId(historySearchTerm) || historySearchTerm === '')) {
      fetchHistory();
    }
  }, [historySearchTerm]);

  // Muat riwayat rekonsiliasi manual tiap kali detail order dibuka
  useEffect(() => {
    setReconcileReason('');
    if (!selectedOrder?.orderId) {
      setAuditLog([]);
      return;
    }
    setLoadingAuditLog(true);
    (async () => {
      try {
        const token = await auth.currentUser?.getIdToken();
        const res = await fetch(`/api/admin/orders/reconcile-payment?orderId=${encodeURIComponent(selectedOrder.orderId)}`, {
          headers: { 'Authorization': `Bearer ${token ?? ''}` }
        });
        const data = await res.json();
        setAuditLog(res.ok ? (data.logs || []) : []);
      } catch (e) {
        console.error('Gagal memuat riwayat rekonsiliasi:', e);
        setAuditLog([]);
      } finally {
        setLoadingAuditLog(false);
      }
    })();
  }, [selectedOrder?.orderId]);

  const handleReconcilePayment = async () => {
    if (!selectedOrder) return;
    if (!reconcileReason.trim()) {
      return PremiumAlert.fire({ title: 'Alasan Kosong', text: 'Mohon isi alasan/konteks rekonsiliasi (mis. "Kartu ditolak, retry sukses via QRIS").', icon: 'warning' });
    }
    const confirm = await PremiumConfirm.fire({
      title: 'Verifikasi ke Midtrans?',
      html: `Sistem akan cek status transaksi <b>${escapeHtml(selectedOrder.orderId)}</b> langsung ke Midtrans. Kalau memang terbukti lunas, status order akan diubah otomatis (stok/poin/voucher diproses seperti pembayaran normal) dan tercatat di log.`,
      icon: 'question',
      confirmButtonText: 'Ya, Cek & Rekonsiliasi'
    });
    if (!confirm.isConfirmed) return;

    setReconciling(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/admin/orders/reconcile-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token ?? ''}` },
        body: JSON.stringify({ orderId: selectedOrder.orderId, reason: reconcileReason.trim() })
      });
      const data = await res.json();
      if (!res.ok) {
        await PremiumAlert.fire({
          title: 'Belum Bisa Direkonsiliasi',
          text: data.error || 'Gagal memverifikasi ke Midtrans.',
          icon: 'error'
        });
        return;
      }
      await PremiumAlert.fire({
        title: 'Berhasil Direkonsiliasi',
        text: `Order sekarang berstatus ${data.newStatus} (terverifikasi lunas via Midtrans: ${data.midtransTransactionStatus}).`,
        icon: 'success',
        timer: 3000
      });
      setSelectedOrder(null);
      setReconcileReason('');
    } catch (e) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Terjadi kesalahan saat memproses rekonsiliasi.', icon: 'error' });
    } finally {
      setReconciling(false);
    }
  };

  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentOrders = filteredOrders.slice(indexOfFirstItem, indexOfLastItem);
  const totalPages = Math.ceil(filteredOrders.length / itemsPerPage);

  const updateOrderStatus = async (orderId: string, newStatus: string) => {
    try {
      const updateData: any = { status: newStatus };
      
      // Simpan resi & kurir saat status SHIPPED (paket diserahkan ke kurir)
      if (newStatus === 'SHIPPED') {
        if (!trackingNumber.trim()) return PremiumAlert.fire({ title: 'Resi Kosong', text: 'Mohon masukkan nomor resi terlebih dahulu!', icon: 'warning' });
        updateData.trackingNumber = trackingNumber;
        updateData.courier = courierName;
      }
      if (newStatus === 'CANCELLED') {
        if (!cancelReason.trim()) return PremiumAlert.fire({ title: 'Alasan Kosong', text: 'Mohon isi alasan pembatalan!', icon: 'warning' });
        updateData.cancelReason = cancelReason;
      }
      if (newStatus === 'EXPIRED') {
        updateData.cancelReason = cancelReason.trim() || 'Kedaluwarsa (pembayaran tidak diselesaikan dalam 2 hari)';
        updateData.expiredAt = new Date().toISOString();
      }

      if (newStatus === 'SHIPPED' || newStatus === 'COMPLETED') {
        updateData.scannedSNs = scannedSNs;
        // Write SNs back into items array so invoice/receipt can read them
        updateData.items = (selectedOrder.items || []).map((item: any) => ({
          ...item,
          serialNumbers: scannedSNs[item.id]?.filter(Boolean) || item.serialNumbers || [],
        }));
      }

      // [+] Poin 1: PENGAKTIFAN GARANSI OTOMATIS SAAT DELIVERED (1 TAHUN)
      if (newStatus === 'COMPLETED') {
        const oneYearFromNow = new Date();
        oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);
        updateData.warrantyExpiry = oneYearFromNow.toISOString();
      }

      await updateDoc(doc(db, "orders", orderId), updateData);

      // Faktur Penjualan Accurate dibuat server dari data order (non-blocking; disapu ulang kalau gagal).
      if (newStatus === 'SHIPPED' || newStatus === 'COMPLETED') {
        auth.currentUser?.getIdToken().then(token => fetch('/api/accurate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ orderId: selectedOrder.orderId }),
        })).catch((e) => console.warn('[Accurate] Gagal memicu faktur (akan dicoba ulang otomatis):', e));
      }

      // [+] FIX: AUTO-REGISTER KE "MY DEVICES" KUSTOMER SAAT ORDER SELESAI
      if (newStatus === 'COMPLETED' && selectedOrder.customerEmail) {
        try {
          // Cari akun kustomer berdasarkan email di pesanan
          const qUser = query(collection(db, "users"), where("email", "==", selectedOrder.customerEmail.toLowerCase()));
          const userSnap = await getDocs(qUser);
          
          if (!userSnap.empty) {
            const customerUid = userSnap.docs[0].id;
            
            // Loop semua barang di dalam pesanan tersebut
            let productIdx = 1; // [+] FIX: Tambahkan penanda urutan produk
            for (const item of selectedOrder.items) {
              const finalSns = scannedSNs[item.id] || selectedOrder.scannedSNs?.[item.id] || [];
              const qty = item.quantity || 1;

              for (let i = 0; i < qty; i++) {
                // Gunakan SN asli, atau buatkan SN dummy khusus jika tidak ada
                // [+] FIX: Tambahkan "P1, P2, dll" agar SN dummy tidak bentrok antar produk
                const snValue = finalSns[i] || `NO-SN-${orderId.slice(-6)}-P${productIdx}-U${i+1}`;
                
                // Cek agar tidak terjadi duplikasi jika admin klik selesai 2x
                const checkQ = query(collection(db, "customer_units"), where("userId", "==", customerUid), where("sn", "==", snValue), where("orderId", "==", orderId));
                const checkSnap = await getDocs(checkQ);
                
                if (checkSnap.empty) {
                  await addDoc(collection(db, "customer_units"), {
                    userId: customerUid,
                    productName: item.name,
                    sn: snValue,
                    orderId: selectedOrder.orderId, // [+] FIX: Tarik kode PAI-/POS- dari nota, BUKAN id acak database
                    createdAt: new Date() // Simpan tanggal masuknya aset
                  });
                }
              }
              productIdx++; // [+] FIX: Naikkan nomor urut produk
            }
          }
        } catch (e) {
          console.error("Gagal mendaftarkan unit ke My Devices:", e);
        }
      }

      // [+] ENGINE RMA & DENT HANDLING DENGAN INTERNAL NOTES
      // CANCELLED sengaja TIDAK direstock di sini — /api/webhook/midtrans (dipanggil
      // beberapa baris di bawah buat kirim email pembatalan) sudah nge-restore stok
      // sendiri, dan itu ngecek status SEBELUMNYA di server (bukan cache lokal) buat
      // mastiin cuma order yang beneran udah lunas yang di-restock. Kalau restock
      // juga dijalanin di sini, order yang udah lunas bakal ke-restock DUA KALI.
      if (newStatus === 'RETURNED' || isDent) {
        const storeTarget = selectedOrder.storeId || 'gudang-utama';

        for (const item of selectedOrder.items) {
          const productDocId = baseProductId(item);
          const productRef = doc(db, "products", productDocId);
          
          if (isDent) {
            const failedSn = scannedSNs[item.id]?.[0] || 'UNKNOWN_SN';
            const variantKey = item.color || 'Standard';
            // Net effect: +1 unit rusak kembali ke stok, -1 unit pengganti keluar → net 0
            // Tapi kedua log harus tercatat terpisah untuk audit trail
            await updateDoc(productRef, {
              [`stocks.${storeTarget}.${variantKey}`]: increment(1),
            });
            await addDoc(collection(db, "stock_mutations"), {
              productId: productDocId,
              productName: item.name,
              variant: variantKey,
              fromStore: 'CUSTOMER_UNBOXING',
              toStore: storeTarget,
              qty: 1,
              type: 'ADD',
              reason: `UNIT DENT/RUSAK DIKEMBALIKAN: ${dentNotes} (SN Rusak: ${failedSn})`,
              adminUid: auth.currentUser!.uid,
              adminName: 'Sistem QC Store',
              timestamp: new Date().toISOString()
            });
            // Kurangi stok untuk unit pengganti yang diberikan ke kustomer
            await updateDoc(productRef, {
              [`stocks.${storeTarget}.${variantKey}`]: increment(-1),
            });
            await addDoc(collection(db, "stock_mutations"), {
              productId: productDocId,
              productName: item.name,
              variant: variantKey,
              fromStore: storeTarget,
              toStore: 'CUSTOMER_REPLACEMENT',
              qty: 1,
              type: 'DEDUCT',
              reason: `UNIT PENGGANTI DIKIRIM KE KUSTOMER: SN Baru ${replacementSN} (mengganti SN Rusak: ${failedSn})`,
              adminUid: auth.currentUser!.uid,
              adminName: 'Sistem QC Store',
              timestamp: new Date().toISOString()
            });

            // Update data pesanan agar menyimpan rekaman pergantian SN baru
            await updateDoc(doc(db, "orders", orderId), {
              [`replacementHistory`]: {
                failedSerialNumber: failedSn,
                activeSerialNumber: replacementSN,
                reason: dentNotes,
                timestamp: new Date().toISOString()
              }
            });
          } else {
            // Pemulihan unit retur (RETURNED) — jalur normal (CANCELLED) direstock lewat webhook, bukan di sini
            await updateDoc(productRef, {
              [`stocks.${storeTarget}.${item.color || 'Standard'}`]: increment(item.quantity)
            });
            
            await addDoc(collection(db, "stock_mutations"), {
              productId: productDocId,
              productName: item.name,
              variant: item.color || 'Standard',
              fromStore: newStatus === 'RETURNED' ? 'CUSTOMER_RMA' : 'SYSTEM_CANCEL',
              toStore: storeTarget,
              qty: item.quantity,
              type: 'ADD',
              reason: newStatus === 'RETURNED' ? 'RMA - Retur Kustomer' : `Batal: ${cancelReason || 'Sistem'}`,
              adminUid: auth.currentUser!.uid,
              adminName: 'Sistem RMA',
              timestamp: new Date().toISOString()
            });
          }
        }
      }
      
      // CANCELLED juga memicu restore stok/poin + email pembatalan lewat endpoint ini.
      // SHIPPED tidak lagi lewat sini — emailnya sudah dikirim oleh /api/send-notification
      // di bawah, dulu ada 2 email SHIPPED terkirim dobel karena keduanya jalan.
      if (newStatus === 'CANCELLED' || newStatus === 'EXPIRED') {
        await fetch('/api/webhook/midtrans', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`
          },
          body: JSON.stringify({ orderId: selectedOrder.orderId, action: newStatus, reason: updateData.cancelReason || cancelReason, trackingNumber: trackingNumber, courier: courierName })
        }).catch(e => console.error('Gagal sync webhook:', e));
      }

      // Kirim email notifikasi ke customer saat status berubah ke status kritis
      const notifTypes: Record<string, string> = {
        PAID: 'PROCESSING',
        SHIPPED: 'SHIPPED',
        COMPLETED: 'COMPLETED'
      };
      if (notifTypes[newStatus] && selectedOrder.customerEmail) {
        fetch('/api/send-notification', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`
          },
          body: JSON.stringify({
            type: notifTypes[newStatus],
            orderData: {
              orderId: selectedOrder.orderId,
              customerEmail: selectedOrder.customerEmail,
              customerName: selectedOrder.customerName,
              items: selectedOrder.items,
              totalAmount: selectedOrder.totalAmount,
              trackingNumber: newStatus === 'SHIPPED' ? trackingNumber : selectedOrder.trackingNumber,
              courier: newStatus === 'SHIPPED' ? courierName : selectedOrder.courier
            }
          })
        }).catch(e => console.error('Gagal kirim notif email:', e));
      }

      // Review request email saat order COMPLETED (sekali saja, cek flag reviewEmailSent)
      if (newStatus === 'COMPLETED' && selectedOrder.customerEmail && !selectedOrder.reviewEmailSent) {
        // Set flag DULU sebelum kirim email — mencegah duplikasi kalau request gagal
        await updateDoc(doc(db, 'orders', orderId), { reviewEmailSent: true });
        const firstItem = selectedOrder.items?.[0];
        fetch('/api/send-notification', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`
          },
          body: JSON.stringify({
            type: 'REVIEW_REQUEST',
            orderData: {
              orderId: selectedOrder.orderId,
              customerEmail: selectedOrder.customerEmail,
              customerName: selectedOrder.customerName,
              productName: firstItem?.name,
              productSlug: firstItem?.slug || firstItem?.id,
            }
          })
        }).catch(e => console.error('Gagal kirim review request email:', e));
      }

      PremiumAlert.fire({ title: 'Sukses', text: `Status pesanan berhasil diubah menjadi ${newStatus}`, icon: 'success', timer: 2000 });
      setSelectedOrder(null);
      setTrackingNumber('');
      setCancelReason('');
    } catch (error) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal memperbarui status order.', icon: 'error' });
    }
  };

  const handleReleaseOrder = async (orderId: string) => {
    if (userRole !== 'SUPERADMIN') {
      PremiumAlert.fire({ title: 'Akses Ditolak', text: 'Hanya Management Pusat yang bisa memindahkan order.', icon: 'error' });
      return;
    }
    const result = await PremiumConfirm.fire({
      title: 'Lepas Order?',
      html: 'Order akan dikembalikan ke pool dan bisa diklaim toko lain.',
      icon: 'question',
      confirmButtonText: 'Ya, Lepas'
    });
    if (result.isConfirmed) {
      try {
        await updateDoc(doc(db, "orders", orderId), { storeId: '', isRouted: false });
        PremiumAlert.fire({ title: 'Dilepas', text: 'Order dikembalikan ke pool, toko lain bisa klaim.', icon: 'success' });
        setSelectedOrder(null);
      } catch (error) {
        PremiumAlert.fire({ title: 'Gagal', text: 'Gagal melepas order.', icon: 'error' });
      }
    }
  };

  const handleAssignStore = async (orderId: string, newStoreId: string, force = false) => {
    if (userRole !== 'SUPERADMIN') {
      PremiumAlert.fire({ title: 'Akses Ditolak', text: 'Hanya Management Pusat yang bisa mengambil/memindahkan order.', icon: 'error' });
      return;
    }
    if (!newStoreId) return;
    const result = await PremiumConfirm.fire({
      title: force ? 'Pindahkan ke Cabang Lain?' : 'Pindahkan Cabang?',
      html: 'Yakin ingin memindahkan orderan ini ke cabang yang dipilih?<br>Admin cabang tersebut akan mengambil alih proses pengiriman.',
      icon: 'question',
      confirmButtonText: 'Ya, Pindahkan',
    });
    if (!result.isConfirmed) return;
    try {
      await runTransaction(db, async (tx) => {
        const orderRef = doc(db, "orders", orderId);
        const snap = await tx.get(orderRef);
        const data = snap.data();
        if (!force && (data?.isRouted || data?.storeId)) throw new Error('ALREADY_CLAIMED');
        tx.update(orderRef, { storeId: newStoreId, isRouted: true });
      });
      PremiumAlert.fire({ title: 'Dialihkan', text: 'Orderan berhasil dialihkan ke cabang baru!', icon: 'success' });
      setSelectedOrder(null);
    } catch (error: any) {
      if (error.message === 'ALREADY_CLAIMED') {
        PremiumAlert.fire({ title: 'Sudah Diklaim', text: 'Order ini sudah diambil oleh cabang lain. Refresh halaman untuk melihat status terbaru.', icon: 'warning' });
      } else {
        PremiumAlert.fire({ title: 'Gagal', text: 'Gagal memindahkan orderan.', icon: 'error' });
      }
    }
  };

  // SN validation against Firestore registry removed — SN is recorded here and sent to Accurate when shipped.
  const handleRecordSN = () => {
    setProcessStep(selectedOrder.address?.street === 'AMBIL DI TOKO' ? 'QC_CHECK' : 'INPUT_RESI');
  };

  // [+] Poin 4: EXPORT KE EXCEL/CSV (Pemisahan Harga, Ongkir, dan Pajak) — list = hasil filter tab yang aktif
  const handleExportCSV = (list: any[] = filteredOrders, label = 'Aktif') => {
    if (viewerOnly) return;
    if (list.length === 0) {
      PremiumAlert.fire({ title: 'Tidak Ada Data', text: 'Tidak ada order untuk diexport dengan filter ini.', icon: 'info' });
      return;
    }
    const headers = ["Order ID", "Tanggal", "Tipe Penjualan", "Nama Kustomer", "Email", "No. HP", "Harga Total Barang (Rp)", "Ongkos Kirim (Rp)", "Pajak PPN (Rp)", "Total Pembayaran (Rp)", "Status", "Toko Pemroses", "Item", "Kurir", "No. Resi"];
    const csvRows = list.map(o => {
      const ongkir = o.shippingCost || 0;
      const pajak = o.taxAmount || 0;
      const totalBarang = (o.totalAmount || 0) - ongkir - pajak;
      const storeName = o.storeId ? (storesList.find(st => st.id === o.storeId)?.name || o.storeId) : "Gudang Utama";
      const itemsText = (o.items || []).map((i: any) => `${i.quantity}x ${i.name}${i.color ? ` (${i.color})` : ''}`).join('; ');
      return [
        csvCell(o.orderId),
        csvCell(new Date(o.createdAt).toLocaleDateString('id-ID')),
        csvCell(o.type === 'OFFLINE_POS' ? 'POS Store' : 'Website Online'),
        csvCell(o.customerName),
        csvCell(o.customerEmail),
        `'${o.address?.phone || "-"}'`,
        totalBarang,
        ongkir,
        pajak,
        o.totalAmount ?? 0,
        csvCell(o.status),
        csvCell(storeName),
        csvCell(itemsText),
        csvCell(o.courier || ''),
        csvCell(o.trackingNumber || ''),
      ];
    });

    // BOM supaya Excel membaca UTF-8 (nama berhuruf non-ASCII tidak rusak)
    const csvContent = '\uFEFF' + [headers.map(csvCell).join(","), ...csvRows.map(r => r.join(","))].join("\r\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Laporan_Penjualan_PAI_${label}_${ymd(new Date())}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // [+] FUNGSI RESEND EMAIL KE KUSTOMER
  const handleResendEmail = async () => {
    const result = await PremiumConfirm.fire({
      title: 'Kirim Ulang Resi?',
      text: `Kirim ulang email struk lunas ke ${selectedOrder.customerEmail}?`,
      icon: 'question',
      confirmButtonText: 'Ya, Kirim'
    });
    
    if (!result.isConfirmed) return;

    try {
      const res = await fetch('/api/send-receipt', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`,
        },
        body: JSON.stringify({ orderData: selectedOrder }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      PremiumAlert.fire({ title: 'Terkirim', text: 'Email berhasil dikirim ulang ke kustomer!', icon: 'success' });
    } catch (e) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengirim ulang email. Cek koneksi atau coba lagi.', icon: 'error' });
    }
  };

  const getStatusBadge = (status: string) => {
    const dot = (color: string, label: string) => (
      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${color}`}>
        <span>●</span> {label}
      </span>
    );
    switch (status) {
      case 'PAID': return dot('text-black', 'Paid');
      case 'SHIPPED': return dot('text-blue-700', 'Shipped');
      case 'COMPLETED': return dot('text-emerald-700', 'Delivered');
      case 'PENDING': return dot('text-amber-600', 'Pending');
      case 'CANCELLED': return dot('text-red-600', 'Cancelled');
      case 'EXPIRED': return dot('text-neutral-400', 'Expired');
      case 'RETURNED': return dot('text-amber-700', 'Returned');
      case 'REFUNDED': return dot('text-neutral-600', 'Refunded');
      default: return dot('text-neutral-600', status);
    }
  };

  if (loading) return <div className="max-w-[1360px] mx-auto py-16 text-sm text-neutral-400">Memuat data pesanan…</div>;

  return (
    <div className="max-w-[1360px] mx-auto pb-20">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-7 gap-4">
        <AdminPageTitle eyebrow="Sales · Jualan" title="Order Web" desc="Kelola pesanan masuk, routing cabang, dan pengiriman." />
        {!viewerOnly && (
          <button
            onClick={() => activeTab === 'ACTIVE' ? handleExportCSV(filteredOrders, 'Aktif') : handleExportCSV(filteredHistoryOrders, 'Riwayat')}
            className="h-10 px-4 bg-white border border-black/15 hover:border-black text-black text-xs font-semibold transition-colors flex items-center gap-2 shrink-0"
          >
            <Download size={14} /> Export CSV{activeTab === 'HISTORY' ? ` (${filteredHistoryOrders.length})` : ''}
          </button>
        )}
      </div>

      {/* TAB SWITCHER — Underline Editorial */}
      <div className="flex gap-7 mb-6 border-b border-black/10">
        <button
          onClick={() => setActiveTab('ACTIVE')}
          className={`pb-3 text-xs flex items-center gap-2 border-b-2 -mb-px transition-colors cursor-pointer ${
            activeTab === 'ACTIVE' ? 'border-black text-black font-semibold' : 'border-transparent text-neutral-400 hover:text-black font-medium'
          }`}
        >
          Pesanan Aktif
          <span className="text-[11px] text-neutral-400 tabular-nums">({filteredOrders.length})</span>
        </button>
        <button
          onClick={() => {
            setActiveTab('HISTORY');
            if (!historyLoaded && userRole) fetchHistory();
          }}
          className={`pb-3 text-xs border-b-2 -mb-px transition-colors cursor-pointer ${
            activeTab === 'HISTORY' ? 'border-black text-black font-semibold' : 'border-transparent text-neutral-400 hover:text-black font-medium'
          }`}
        >
          Riwayat &amp; Arsip
        </button>
      </div>

      {activeTab === 'ACTIVE' && (<>
      {/* UNIFIED FILTER BAR */}
      <div ref={filterBarRef} className="bg-white border border-black/10 mb-6 overflow-visible">
        <div className="px-5 py-3.5 border-b border-black/10 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
          <label className="relative flex items-center gap-2.5 flex-1 max-w-md h-9 border-b border-black/15 focus-within:border-black">
            <Search className="text-neutral-400 shrink-0" size={14} />
            <EnterSearchInput
              placeholder="Cari Order ID atau Nama Customer ↵"
              value={searchTerm}
              onSearch={(term) => setSearchTerm(term)}
              className="w-full bg-transparent text-sm outline-none placeholder:text-neutral-400"
            />
          </label>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <div className="flex border border-black/15 divide-x divide-black/15 h-9">
              {[
                { label: 'Semua', fn: () => handleQuickDate(0) },
                { label: '7H', fn: () => handleQuickDate(7) },
                { label: '30H', fn: () => handleQuickDate(30) },
              ].map(({ label, fn }) => (
                <button key={label} onClick={fn} className="px-3 text-xs font-semibold text-neutral-600 hover:bg-neutral-50 transition-colors">{label}</button>
              ))}
            </div>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-9 border border-black/15 px-3 text-xs font-medium outline-none focus:border-black bg-white cursor-pointer" />
            <span className="text-neutral-300">–</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-9 border border-black/15 px-3 text-xs font-medium outline-none focus:border-black bg-white cursor-pointer" />
          </div>
        </div>

        {/* Row 2: Dropdown Filters */}
        <div className="px-5 py-2.5 flex items-center gap-2 flex-wrap">
          {/* Status */}
          <div className="relative">
            <button
              onClick={() => setOpenDropdown(prev => prev === 'status' ? null : 'status')}
              className={`flex items-center gap-1.5 px-3 h-8 text-xs font-semibold border transition-colors ${
                selectedStatuses.length > 0 ? 'bg-black text-white border-black' : 'bg-white text-neutral-600 border-black/15 hover:border-black'
              }`}
            >
              Status
              {selectedStatuses.length > 0 && <span className="tabular-nums">({selectedStatuses.length})</span>}
              <ChevronDown size={12} className={`transition-transform duration-200 ${openDropdown === 'status' ? 'rotate-180' : ''}`} />
            </button>
            {openDropdown === 'status' && (
              <div className="absolute top-full left-0 mt-1 z-50 bg-white border border-black/15 shadow-lg p-1.5 min-w-[160px]">
                {[
                  { value: 'PENDING', label: 'Pending' },
                  { value: 'PAID', label: 'Paid' },
                  { value: 'SHIPPED', label: 'Shipped' },
                  { value: 'COMPLETED', label: 'Delivered' },
                  { value: 'CANCELLED', label: 'Cancelled' },
                  { value: 'EXPIRED', label: 'Expired' },
                  { value: 'RETURNED', label: 'Returned' },
                  { value: 'REFUNDED', label: 'Refunded' },
                ].map(({ value, label }) => (
                  <label key={value} onClick={() => { setSelectedStatuses(prev => toggleFilter(prev, value)); setCurrentPage(1); }} className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-neutral-50 transition-colors">
                    <div className={`w-3.5 h-3.5 border flex items-center justify-center shrink-0 ${selectedStatuses.includes(value) ? 'bg-black border-black' : 'border-neutral-300'}`}>
                      {selectedStatuses.includes(value) && <span className="text-white text-[9px] leading-none font-bold">✓</span>}
                    </div>
                    <span className="text-xs font-medium text-neutral-700">{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Tipe Order */}
          <div className="relative">
            <button
              onClick={() => setOpenDropdown(prev => prev === 'type' ? null : 'type')}
              className={`flex items-center gap-1.5 px-3 h-8 text-xs font-semibold border transition-colors ${
                selectedTypes.length > 0 ? 'bg-black text-white border-black' : 'bg-white text-neutral-600 border-black/15 hover:border-black'
              }`}
            >
              Tipe Order
              {selectedTypes.length > 0 && <span className="tabular-nums">({selectedTypes.length})</span>}
              <ChevronDown size={12} className={`transition-transform duration-200 ${openDropdown === 'type' ? 'rotate-180' : ''}`} />
            </button>
            {openDropdown === 'type' && (
              <div className="absolute top-full left-0 mt-1 z-50 bg-white border border-black/15 shadow-lg p-1.5 min-w-[165px]">
                {[
                  { value: 'ONLINE', label: 'Online Delivery' },
                  { value: 'OFFLINE_POS', label: 'POS / Walk-in' },
                ].map(({ value, label }) => (
                  <label key={value} onClick={() => { setSelectedTypes(prev => toggleFilter(prev, value)); setCurrentPage(1); }} className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-neutral-50 transition-colors">
                    <div className={`w-3.5 h-3.5 border flex items-center justify-center shrink-0 ${selectedTypes.includes(value) ? 'bg-black border-black' : 'border-neutral-300'}`}>
                      {selectedTypes.includes(value) && <span className="text-white text-[9px] leading-none font-bold">✓</span>}
                    </div>
                    <span className="text-xs font-medium text-neutral-700">{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Routing */}
          <div className="relative">
            <button
              onClick={() => setOpenDropdown(prev => prev === 'routing' ? null : 'routing')}
              className={`flex items-center gap-1.5 px-3 h-8 text-xs font-semibold border transition-colors ${
                selectedRoutings.length > 0 ? 'bg-black text-white border-black' : 'bg-white text-neutral-600 border-black/15 hover:border-black'
              }`}
            >
              Routing
              {selectedRoutings.length > 0 && <span className="tabular-nums">({selectedRoutings.length})</span>}
              <ChevronDown size={12} className={`transition-transform duration-200 ${openDropdown === 'routing' ? 'rotate-180' : ''}`} />
            </button>
            {openDropdown === 'routing' && (
              <div className="absolute top-full left-0 mt-1 z-50 bg-white border border-black/15 shadow-lg p-1.5 min-w-[165px]">
                {[
                  { value: 'UNROUTED', label: 'Belum Diroute' },
                  { value: 'ROUTED', label: 'Sudah Diroute' },
                ].map(({ value, label }) => (
                  <label key={value} onClick={() => { setSelectedRoutings(prev => toggleFilter(prev, value)); setCurrentPage(1); }} className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-neutral-50 transition-colors">
                    <div className={`w-3.5 h-3.5 border flex items-center justify-center shrink-0 ${selectedRoutings.includes(value) ? 'bg-black border-black' : 'border-neutral-300'}`}>
                      {selectedRoutings.includes(value) && <span className="text-white text-[9px] leading-none font-bold">✓</span>}
                    </div>
                    <span className="text-xs font-medium text-neutral-700">{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Filter Toko (SUPERADMIN only) */}
          {userRole !== 'ADMIN' && storesList.length > 0 && (
            <div className="relative">
              <button
                onClick={() => setOpenDropdown(prev => prev === 'store' ? null : 'store')}
                className={`flex items-center gap-1.5 px-3 h-8 text-xs font-semibold border transition-colors ${
                  selectedStores.length > 0 ? 'bg-black text-white border-black' : 'bg-white text-neutral-600 border-black/15 hover:border-black'
                }`}
              >
                Toko
                {selectedStores.length > 0 && <span className="tabular-nums">({selectedStores.length})</span>}
                <ChevronDown size={12} className={`transition-transform duration-200 ${openDropdown === 'store' ? 'rotate-180' : ''}`} />
              </button>
              {openDropdown === 'store' && (
                <div className="absolute top-full left-0 mt-1 z-50 bg-white border border-black/15 shadow-lg p-1.5 min-w-[180px]">
                  {storesList.map(store => (
                    <label key={store.id} onClick={() => { setSelectedStores(prev => toggleFilter(prev, store.id)); setCurrentPage(1); }} className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-neutral-50 transition-colors">
                      <div className={`w-3.5 h-3.5 border flex items-center justify-center shrink-0 ${selectedStores.includes(store.id) ? 'bg-black border-black' : 'border-neutral-300'}`}>
                        {selectedStores.includes(store.id) && <span className="text-white text-[9px] leading-none font-bold">✓</span>}
                      </div>
                      <span className="text-xs font-medium text-neutral-700">{store.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {(selectedStatuses.length > 0 || selectedTypes.length > 0 || selectedRoutings.length > 0 || selectedStores.length > 0) && (
            <button
              onClick={() => { setSelectedStatuses([]); setSelectedTypes([]); setSelectedRoutings([]); setSelectedStores([]); setCurrentPage(1); }}
              className="px-3 h-8 text-xs font-semibold text-red-600 hover:underline underline-offset-4"
            >
              Reset Filter
            </button>
          )}
        </div>
      </div>

      {/* STATS STRIP — Editorial Hairline Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 border border-black/10 bg-white divide-y sm:divide-y-0 sm:divide-x divide-black/10 mb-6">
        {[
          { label: 'Total Order', value: orderStats.total, color: 'text-black' },
          { label: 'Revenue', value: `Rp ${orderStats.revenue.toLocaleString('id-ID')}`, color: 'text-black' },
          { label: 'Pending', value: orderStats.pending, color: 'text-amber-600' },
          { label: 'Paid', value: orderStats.paid, color: 'text-black' },
          { label: 'Shipped', value: orderStats.shipped, color: 'text-black' },
          { label: 'Delivered', value: orderStats.completed, color: 'text-emerald-700' },
          { label: 'Belum Route', value: orderStats.unrouted, color: 'text-amber-600' },
        ].map(stat => (
          <div key={stat.label} className="p-4">
            <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">{stat.label}</p>
            <p className={`text-base lg:text-lg font-bold tabular-nums truncate ${stat.color}`}>{stat.value}</p>
          </div>
        ))}
      </div>

      {/* TABLE */}
      <div className="bg-white border border-black/10 overflow-x-auto mb-8">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/10">
          <span className="text-xs font-medium text-neutral-500 flex items-center gap-2 tabular-nums"><Filter size={13} /> {filteredOrders.length} orders</span>
          <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse inline-block" /> Live
          </span>
        </div>
        <table className="w-full text-left border-collapse min-w-[780px]">
          <thead>
            <tr className="border-b border-black/10 text-[11px] uppercase tracking-[0.14em] text-neutral-400">
              <th className="px-5 py-3.5 font-semibold">Order</th>
              <th className="px-5 py-3.5 font-semibold">Customer</th>
              <th className="px-5 py-3.5 font-semibold">Items</th>
              <th className="px-5 py-3.5 font-semibold text-right">Total</th>
              <th className="px-5 py-3.5 font-semibold">Status &amp; Routing</th>
              <th className="px-5 py-3.5 font-semibold text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="text-sm divide-y divide-black/10">
            {currentOrders.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-neutral-400">Tidak ada transaksi yang sesuai dengan filter.</td>
              </tr>
            ) : (
              currentOrders.map((order) => (
                <tr key={order.id} className="hover:bg-neutral-50 transition-colors">
                  <td className="px-5 py-4 align-top">
                    <p className="font-mono font-bold text-xs text-black">{order.orderId}</p>
                    <p className="text-xs text-neutral-400 mt-0.5 tabular-nums">
                      {new Date(order.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </p>
                    <span className="mt-1.5 inline-block text-[10px] font-bold uppercase tracking-[0.12em] text-neutral-500 border border-black/10 px-1.5 py-0.5">
                      {order.type === 'OFFLINE_POS' ? 'POS' : order.address?.street === 'AMBIL DI TOKO' ? 'Pickup' : 'Online'}
                    </span>
                  </td>

                  <td className="px-5 py-4 max-w-[190px] align-top">
                    <p className={`font-semibold text-xs text-black truncate ${viewerOnly ? PII_BLUR_CLASS : ''}`}>
                      {viewerOnly ? maskName(order.customerName) : (order.customerName || 'Guest')}
                    </p>
                    <p className={`text-xs text-neutral-400 mt-0.5 truncate ${viewerOnly ? PII_BLUR_CLASS : ''}`}>
                      {viewerOnly ? maskEmail(order.customerEmail) : (order.customerEmail || '—')}
                    </p>
                    <p className={`text-xs text-neutral-600 mt-1 truncate ${viewerOnly ? PII_BLUR_CLASS : ''}`}>
                      {viewerOnly ? '••••••' : (order.address?.city || '—')}
                    </p>
                  </td>

                  <td className="px-5 py-4 max-w-[200px] align-top">
                    {order.items?.slice(0, 2).map((item: any, i: number) => (
                      <p key={i} className="text-xs text-neutral-700 truncate leading-snug" title={`${item.name} - ${item.color}`}>
                        <span className="font-semibold text-black tabular-nums">{item.quantity}×</span> {item.name}
                      </p>
                    ))}
                    {(order.items?.length || 0) > 2 && (
                      <p className="text-xs text-neutral-400 mt-0.5">+{order.items.length - 2} lainnya</p>
                    )}
                  </td>

                  <td className="px-5 py-4 whitespace-nowrap text-right align-top">
                    <p className="font-bold text-xs text-black tabular-nums">Rp {order.totalAmount?.toLocaleString('id-ID')}</p>
                    <p className="text-[11px] text-neutral-400 mt-0.5 uppercase tabular-nums">
                      {order.type === 'OFFLINE_POS' || order.address?.street === 'AMBIL DI TOKO'
                        ? 'In-Store'
                        : order.courier ? `${order.courier.toUpperCase()} · Rp ${(order.shippingCost || 0).toLocaleString('id-ID')}`
                        : `Ongkir Rp ${(order.shippingCost || 0).toLocaleString('id-ID')}`}
                    </p>
                  </td>

                  <td className="px-5 py-4 align-top">
                    <div className="flex flex-col gap-1">
                      {getStatusBadge(order.status)}
                      {!!order.storeId ? (
                        <span
                          title={storesList.find(s => s.id === order.storeId)?.name || order.storeId}
                          className="inline-flex items-center gap-1 text-[11px] text-neutral-500 max-w-[150px] truncate"
                        >
                          <MapPin size={10} className="shrink-0" />
                          <span className="truncate">{storesList.find(s => s.id === order.storeId)?.name || order.storeId}</span>
                        </span>
                      ) : order.status === 'PENDING' ? (
                        <span className="text-[11px] text-neutral-400">Menunggu bayar</span>
                      ) : (
                        <span className="text-[11px] text-amber-600 font-medium">Belum di-route</span>
                      )}
                    </div>
                  </td>

                  <td className="px-5 py-4 text-right align-top">
                    <button
                      onClick={() => { setSelectedOrder(order); setProcessStep('IDLE'); setScannedSNs({}); setIsDent(false); }}
                      className={`text-xs font-semibold border px-3.5 py-1.5 transition-colors ${
                        ['PAID', 'PENDING', 'SHIPPED'].includes(order.status)
                          ? 'bg-black text-white border-black hover:bg-neutral-800'
                          : 'bg-white text-black border-black/15 hover:border-black'
                      }`}
                    >
                      {!viewerOnly && ['PAID', 'PENDING', 'SHIPPED'].includes(order.status) ? 'Proses' : 'Lihat'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-black/10 px-5 py-4 bg-white">
            <p className="text-xs text-neutral-500 tabular-nums">
              Menampilkan <strong className="text-black">{indexOfFirstItem + 1}–{Math.min(indexOfLastItem, filteredOrders.length)}</strong> dari <strong className="text-black">{filteredOrders.length}</strong> pesanan
            </p>
            <div className="flex items-center gap-1.5">
              <button 
                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))} 
                disabled={currentPage === 1}
                className="p-2 border border-black/15 bg-white hover:border-black disabled:opacity-40 transition-colors"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="px-3.5 py-1.5 border border-black/15 text-xs font-semibold tabular-nums">
                {currentPage} / {totalPages}
              </span>
              <button 
                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))} 
                disabled={currentPage === totalPages}
                className="p-2 border border-black/15 bg-white hover:border-black disabled:opacity-40 transition-colors"
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
      </>)}

      {/* ============================================================
          HISTORY TAB — paginated getDocs, no realtime listener
      ============================================================ */}
      {activeTab === 'HISTORY' && (<>

        {/* History Filter Bar */}
        <div ref={historyFilterBarRef} className="bg-white border border-black/10 mb-6 overflow-visible">
          <div className="px-5 py-3.5 border-b border-black/10 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
            <label className="relative flex items-center gap-2.5 flex-1 max-w-md h-9 border-b border-black/15 focus-within:border-black">
              <Search className="text-neutral-400 shrink-0" size={14} />
              <EnterSearchInput
                placeholder="Cari Order ID atau Nama Customer ↵"
                value={historySearchTerm}
                onSearch={(term) => setHistorySearchTerm(term)}
                className="w-full bg-transparent text-sm outline-none placeholder:text-neutral-400"
              />
            </label>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <div className="flex border border-black/15 divide-x divide-black/15 h-9">
                {[
                  { label: 'Semua', fn: () => { setHistoryDateFrom(''); setHistoryDateTo(''); } },
                  { label: 'Bulan Ini', fn: () => { const t = new Date(); setHistoryDateFrom(ymd(new Date(t.getFullYear(), t.getMonth(), 1))); setHistoryDateTo(ymd(t)); } },
                  { label: '30H', fn: () => { setHistoryDateFrom(daysAgoYmd(30)); setHistoryDateTo(ymd(new Date())); } },
                  { label: '90H', fn: () => { setHistoryDateFrom(daysAgoYmd(90)); setHistoryDateTo(ymd(new Date())); } },
                ].map(({ label, fn }) => (
                  <button key={label} onClick={fn} className="px-3 text-xs font-semibold text-neutral-600 hover:bg-neutral-50 transition-colors">{label}</button>
                ))}
              </div>
              <input type="date" value={historyDateFrom} onChange={(e) => setHistoryDateFrom(e.target.value)} className="h-9 border border-black/15 px-3 text-xs font-medium outline-none focus:border-black bg-white cursor-pointer" />
              <span className="text-neutral-300">–</span>
              <input type="date" value={historyDateTo} onChange={(e) => setHistoryDateTo(e.target.value)} className="h-9 border border-black/15 px-3 text-xs font-medium outline-none focus:border-black bg-white cursor-pointer" />
              <button
                onClick={() => fetchHistory()}
                disabled={loadingHistory}
                className="h-9 px-4 bg-black text-white text-xs font-semibold hover:bg-neutral-800 transition-colors disabled:opacity-50 flex items-center gap-2"
              >
                <RefreshCcw size={12} className={loadingHistory ? 'animate-spin' : ''} /> Refresh
              </button>
            </div>
          </div>

          <div className="px-5 py-2.5 flex items-center gap-2 flex-wrap">
            <FilterDropdown
              id="h-status" label="Status" openId={openDropdown} setOpenId={setOpenDropdown}
              selected={historyStatuses} onToggle={(v) => setHistoryStatuses(prev => toggleFilter(prev, v))}
              options={[
                { value: 'COMPLETED', label: 'Delivered' },
                { value: 'CANCELLED', label: 'Cancelled' },
                { value: 'EXPIRED', label: 'Expired' },
                { value: 'RETURNED', label: 'Returned' },
                { value: 'REFUNDED', label: 'Refunded' },
              ]}
            />
            <FilterDropdown
              id="h-type" label="Tipe Order" openId={openDropdown} setOpenId={setOpenDropdown}
              selected={historyTypes} onToggle={(v) => setHistoryTypes(prev => toggleFilter(prev, v))}
              options={[
                { value: 'ONLINE', label: 'Online Delivery' },
                { value: 'OFFLINE_POS', label: 'POS / Walk-in' },
              ]}
            />
            <FilterDropdown
              id="h-routing" label="Routing" openId={openDropdown} setOpenId={setOpenDropdown}
              selected={historyRoutings} onToggle={(v) => setHistoryRoutings(prev => toggleFilter(prev, v))}
              options={[
                { value: 'UNROUTED', label: 'Belum Diroute' },
                { value: 'ROUTED', label: 'Sudah Diroute' },
              ]}
            />
            {userRole !== 'ADMIN' && storesList.length > 0 && (
              <FilterDropdown
                id="h-store" label="Toko" openId={openDropdown} setOpenId={setOpenDropdown}
                selected={historyStores} onToggle={(v) => setHistoryStores(prev => toggleFilter(prev, v))}
                options={storesList.map(st => ({ value: st.id, label: st.name || st.id }))}
              />
            )}
            {(historyStatuses.length > 0 || historyTypes.length > 0 || historyRoutings.length > 0 || historyStores.length > 0) && (
              <button
                onClick={() => { setHistoryStatuses([]); setHistoryTypes([]); setHistoryRoutings([]); setHistoryStores([]); }}
                className="px-3 h-8 text-xs font-semibold text-red-600 hover:underline underline-offset-4"
              >
                Reset Filter
              </button>
            )}
          </div>
        </div>

        {/* History Stats — dihitung dari SEMUA hasil filter, bukan hanya halaman yang tampil */}
        <div className="grid grid-cols-2 sm:grid-cols-5 border border-black/10 bg-white divide-y sm:divide-y-0 sm:divide-x divide-black/10 mb-3">
          {[
            { label: 'Total Riwayat', value: historyStats.total, color: 'text-black' },
            { label: 'Revenue Selesai', value: `Rp ${historyStats.revenue.toLocaleString('id-ID')}`, color: 'text-black' },
            { label: 'Delivered', value: historyStats.delivered, color: 'text-emerald-700' },
            { label: 'Dibatalkan', value: historyStats.cancelled, color: 'text-red-600' },
            { label: 'Expired / Retur', value: historyStats.other, color: 'text-neutral-600' },
          ].map(stat => (
            <div key={stat.label} className="p-4">
              <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.14em] mb-1">{stat.label}</p>
              <p className={`text-lg font-bold tabular-nums truncate ${stat.color}`}>{stat.value}</p>
            </div>
          ))}
        </div>
        {historyTruncated && (
          <p className="mb-3 text-xs font-medium text-amber-700">
            Dibatasi {HISTORY_CAP.toLocaleString('id-ID')} order terbaru. Persempit rentang tanggal supaya angka total & export lengkap.
          </p>
        )}
        <div className="mb-3" />

        {/* History Table */}
        <div className="bg-white border border-black/10 overflow-x-auto mb-8">
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-black/10">
            <span className="text-xs font-medium text-neutral-500 flex items-center gap-2 tabular-nums"><Filter size={13} /> {filteredHistoryOrders.length} riwayat</span>
            {loadingHistory && <span className="text-xs text-neutral-400">Memuat semua data di rentang ini...</span>}
          </div>
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-black/10 text-[11px] uppercase tracking-[0.14em] text-neutral-400">
                <th className="px-5 py-3.5 font-semibold">Order</th>
                <th className="px-5 py-3.5 font-semibold">Customer</th>
                <th className="px-5 py-3.5 font-semibold">Items</th>
                <th className="px-5 py-3.5 font-semibold text-right">Total</th>
                <th className="px-5 py-3.5 font-semibold">Status</th>
                <th className="px-5 py-3.5 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="text-sm divide-y divide-black/10">
              {currentHistoryOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-neutral-400">
                    {loadingHistory ? 'Memuat riwayat pesanan...' : 'Tidak ada riwayat yang sesuai filter.'}
                  </td>
                </tr>
              ) : (
                currentHistoryOrders.map((order) => (
                  <tr key={order.id} className="hover:bg-neutral-50 transition-colors">
                    <td className="px-5 py-4 align-top">
                      <p className="font-mono font-bold text-xs text-black">{order.orderId}</p>
                      <p className="text-xs text-neutral-400 mt-0.5 tabular-nums">
                        {new Date(order.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </p>
                      <span className="mt-1.5 inline-block text-[10px] font-bold uppercase tracking-[0.12em] text-neutral-500 border border-black/10 px-1.5 py-0.5">
                        {order.type === 'OFFLINE_POS' ? 'POS' : order.address?.street === 'AMBIL DI TOKO' ? 'Pickup' : 'Online'}
                      </span>
                    </td>
                    <td className="px-5 py-4 max-w-[190px] align-top">
                      <p className={`font-semibold text-xs text-black truncate ${viewerOnly ? PII_BLUR_CLASS : ''}`}>
                        {viewerOnly ? maskName(order.customerName) : (order.customerName || 'Guest')}
                      </p>
                      <p className={`text-xs text-neutral-400 mt-0.5 truncate ${viewerOnly ? PII_BLUR_CLASS : ''}`}>
                        {viewerOnly ? maskEmail(order.customerEmail) : (order.customerEmail || '—')}
                      </p>
                    </td>
                    <td className="px-5 py-4 max-w-[200px] align-top">
                      {order.items?.slice(0, 2).map((item: any, i: number) => (
                        <p key={i} className="text-xs text-neutral-700 truncate leading-snug">
                          <span className="font-semibold text-black tabular-nums">{item.quantity}×</span> {item.name}
                        </p>
                      ))}
                      {(order.items?.length || 0) > 2 && (
                        <p className="text-xs text-neutral-400 mt-0.5">+{order.items.length - 2} lainnya</p>
                      )}
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap text-right align-top">
                      <p className="font-bold text-xs text-black tabular-nums">Rp {order.totalAmount?.toLocaleString('id-ID')}</p>
                    </td>
                    <td className="px-5 py-4 align-top">
                      <div className="flex flex-col gap-1">
                        {getStatusBadge(order.status)}
                        {!!order.storeId && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-neutral-500 max-w-[150px] truncate">
                            <MapPin size={10} className="shrink-0" />
                            <span className="truncate">{storesList.find(st => st.id === order.storeId)?.name || order.storeId}</span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-4 text-right align-top">
                      <button
                        onClick={() => { setSelectedOrder(order); setProcessStep('IDLE'); setScannedSNs({}); setIsDent(false); }}
                        className="text-xs font-semibold border px-3.5 py-1.5 bg-white text-black border-black/15 hover:border-black transition-colors"
                      >
                        Lihat
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {filteredHistoryOrders.length > HISTORY_PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-black/10 px-5 py-4 bg-white">
              <p className="text-xs text-neutral-500 tabular-nums">
                Menampilkan <strong className="text-black">{historyFirst + 1}–{Math.min(historyFirst + HISTORY_PAGE_SIZE, filteredHistoryOrders.length)}</strong> dari <strong className="text-black">{filteredHistoryOrders.length}</strong> riwayat
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setHistoryPage(prev => Math.max(prev - 1, 1))}
                  disabled={historyPage === 1}
                  className="p-2 border border-black/15 bg-white hover:border-black disabled:opacity-40 transition-colors"
                >
                  <ChevronLeft size={15} />
                </button>
                <span className="px-3.5 py-1.5 border border-black/15 text-xs font-semibold tabular-nums">
                  {historyPage} / {historyTotalPages}
                </span>
                <button
                  onClick={() => setHistoryPage(prev => Math.min(prev + 1, historyTotalPages))}
                  disabled={historyPage === historyTotalPages}
                  className="p-2 border border-black/15 bg-white hover:border-black disabled:opacity-40 transition-colors"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      </>)}

      {/* MODAL MANAGE ORDER */}
      {selectedOrder && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white w-full max-w-3xl border border-black/15 flex flex-col max-h-[92vh] overflow-hidden">

            <div className="px-7 pt-6 pb-5 border-b border-black/10 flex items-start justify-between">
              <div>
                <div className="flex items-center gap-3 mb-1.5">
                  {getStatusBadge(selectedOrder.status)}
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400 border border-black/10 px-2 py-0.5">
                    {selectedOrder.type === 'OFFLINE_POS' ? 'POS Walk-in' : selectedOrder.address?.street === 'AMBIL DI TOKO' ? 'In-Store Pickup' : 'Online Delivery'}
                  </span>
                </div>
                <h2 className="text-2xl font-bold tracking-tight font-mono text-black">{selectedOrder.orderId}</h2>
                <p className="text-xs text-neutral-500 mt-1 tabular-nums">
                  {new Date(selectedOrder.createdAt).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  {' · '}
                  {new Date(selectedOrder.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
              <button
                onClick={() => { setSelectedOrder(null); setCancelReason(''); setTrackingNumber(''); }}
                className="text-neutral-400 hover:text-black text-lg leading-none p-1 shrink-0"
              >✕</button>
            </div>

            {/* BODY */}
            <div className="overflow-y-auto flex-1 grid grid-cols-1 md:grid-cols-[1.15fr_1fr]">

              {/* KOLOM KIRI: Info Pelanggan & Item */}
              <div className="p-8 border-r border-gray-100">

                {/* Destination */}
                <div className="mb-7">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-3">
                    {selectedOrder.address?.street === 'AMBIL DI TOKO' ? 'Pickup oleh' : 'Dikirim ke'}
                  </p>
                  <p className={`font-black text-[15px] text-[#131317] ${viewerOnly ? PII_BLUR_CLASS : ''}`}>
                    {viewerOnly ? maskName(selectedOrder.customerName) : selectedOrder.customerName}
                  </p>
                  {selectedOrder.address?.street === 'AMBIL DI TOKO' ? (
                    <div className="mt-2 space-y-1">
                      <p className="text-[13px] text-gray-600 font-medium">Toko: <span className="font-bold text-gray-800">{selectedOrder.address?.city}</span></p>
                      <p className={`text-[13px] text-gray-600 font-medium ${viewerOnly ? PII_BLUR_CLASS : ''}`}>
                        HP: {viewerOnly ? maskPhone(selectedOrder.address?.phone) : selectedOrder.address?.phone}
                      </p>
                      {!viewerOnly && selectedOrder.address?.mapsUrl && (
                        <div className="mt-3">
                          <a href={selectedOrder.address.mapsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 bg-white border border-blue-200 px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-widest text-blue-700 hover:bg-blue-50 transition-colors shadow-sm">
                            <MapPin size={12} /> Buka Arah Maps
                          </a>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-2">
                      {viewerOnly ? (
                        <p className={`text-[13px] text-gray-600 leading-relaxed ${PII_BLUR_CLASS}`}>
                          {maskAddress(selectedOrder.address?.street)}<br />
                          ••••••, •••••<br />
                          {maskPhone(selectedOrder.address?.phone)}
                        </p>
                      ) : (
                        <p className="text-[13px] text-gray-600 leading-relaxed">
                          {selectedOrder.address?.street}<br />
                          {selectedOrder.address?.city}, {selectedOrder.address?.zip}<br />
                          {selectedOrder.address?.phone}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Items */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Items Ordered</p>
                    {selectedOrder.status === 'COMPLETED' && selectedOrder.warrantyExpiry && (
                      <span className="text-[9px] font-black uppercase tracking-widest bg-amber-50 text-amber-600 border border-amber-200 px-2 py-0.5 rounded-lg flex items-center gap-1">
                        <CheckCircle size={9} /> Garansi s.d {new Date(selectedOrder.warrantyExpiry).toLocaleDateString('id-ID')}
                      </span>
                    )}
                  </div>
                  <div className="space-y-4">
                    {selectedOrder.items?.map((item: any, idx: number) => {
                      const productSns = selectedOrder.scannedSNs?.[item.id] || [];
                      const failData = selectedOrder.replacementHistory;
                      const isReplaced = failData && failData.activeSerialNumber && productSns.includes(failData.activeSerialNumber);
                      return (
                        <div key={idx} className="flex gap-3">
                          <div className="w-12 h-12 bg-gray-50 border border-gray-100 rounded-xl p-1 shrink-0">
                            <img src={item.image} className="w-full h-full object-contain mix-blend-multiply" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-[13px] line-clamp-2 leading-snug text-[#131317]">{item.name}</p>
                            <div className="flex justify-between items-center mt-0.5">
                              <p className="text-gray-400 text-[11px] uppercase tracking-wide">{item.color || 'Standard'}</p>
                              <p className="font-black text-[12px] text-gray-700">{item.quantity}×</p>
                            </div>
                            {productSns.length > 0 && (
                              <div className="mt-2 bg-blue-50 border border-blue-100 p-2 rounded-lg">
                                <p className="text-[9px] font-bold text-blue-400 uppercase tracking-widest mb-1">SN Garansi:</p>
                                <div className="flex flex-wrap gap-1">
                                  {productSns.map((sn: string, sIdx: number) => (
                                    <span key={sIdx} className="text-[10px] font-mono font-black text-blue-900 bg-white border border-blue-200 px-1.5 py-0.5 rounded">{sn}</span>
                                  ))}
                                </div>
                                {isReplaced && (
                                  <p className="text-[9px] text-red-500 mt-1 italic font-medium leading-tight">
                                    *Unit direplace (SN Baru). SN Lama: {failData.failedSerialNumber}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Total */}
                  <div className="mt-6 pt-4 border-t border-gray-100 flex justify-between items-center">
                    <span className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Total Pembayaran</span>
                    <span className="font-black text-[17px] text-[#131317]">Rp {(selectedOrder.totalAmount || 0).toLocaleString('id-ID')}</span>
                  </div>
                </div>
              </div>

              {/* KOLOM KANAN: Actions */}
              <div className="p-6 flex flex-col gap-5 overflow-y-auto">
                {viewerOnly ? (
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
                      <p className="font-bold uppercase tracking-wider">Mode Viewer (Read-Only)</p>
                      <p>Data pelanggan disamarkan dan seluruh aksi proses pesanan, ubah status, maupun cetak label dinonaktifkan.</p>
                    </div>
                    <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4 text-xs space-y-2">
                      <div className="flex justify-between">
                        <span className="text-gray-500">Status Pesanan</span>
                        <span className="font-bold text-gray-900">{selectedOrder.status}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Tipe</span>
                        <span className="font-semibold text-gray-800">{selectedOrder.type || 'ONLINE'}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-gray-500">Total</span>
                        <span className="font-bold text-gray-900">Rp {(selectedOrder.totalAmount || 0).toLocaleString('id-ID')}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                <>

                {/* Print Actions */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => window.open(`/invoice/${selectedOrder.orderId}`, '_blank')}
                    className="flex items-center justify-center gap-1.5 bg-white text-gray-700 border border-gray-200 px-3 py-2.5 text-[10px] font-bold uppercase tracking-widest hover:border-gray-400 hover:bg-gray-50 transition-all rounded-xl shadow-sm"
                  >
                    Print Invoice
                  </button>
                  <button
                    onClick={() => {
                      const printWindow = window.open('', '_blank');
                      printWindow?.document.write(`
                        <html>
                          <head>
                            <title>Shipping Label - ${escapeHtml(selectedOrder.orderId)}</title>
                            <style>
                              body { font-family: Arial, sans-serif; padding: 20px; color: #000; }
                              .label-box { border: 2px solid #000; padding: 20px; width: 400px; border-radius: 8px; }
                              .header { border-bottom: 2px solid #000; padding-bottom: 10px; margin-bottom: 15px; font-weight: 900; font-size: 24px; text-transform: uppercase; }
                              .title { font-size: 10px; color: #666; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 2px; font-weight: bold; }
                              .text { font-size: 14px; font-weight: bold; margin-bottom: 15px; line-height: 1.4; }
                              .items { margin-top: 20px; border-top: 1px dashed #000; padding-top: 15px; }
                              .item-row { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 8px; font-weight: bold; }
                            </style>
                          </head>
                          <body>
                            <div class="label-box">
                              <div class="header">BOSE INDONESIA</div>
                              <div class="title">ORDER ID</div>
                              <div class="text">${escapeHtml(selectedOrder.orderId)}</div>
                              <div class="title">PENERIMA (DELIVER TO)</div>
                              <div class="text">${escapeHtml(selectedOrder.customerName)}<br/>${escapeHtml(selectedOrder.address?.phone || '-')}<br/>${escapeHtml(selectedOrder.address?.street)}<br/>${escapeHtml(selectedOrder.address?.city)}, ${escapeHtml(selectedOrder.address?.zip)}</div>
                              <div class="items">
                                <div class="title" style="margin-bottom: 10px;">ISI PAKET (ITEMS)</div>
                                ${selectedOrder.items?.map((item: any) => `
                                  <div class="item-row">
                                    <span>${escapeHtml(item.quantity)}x ${escapeHtml(item.name)} (${escapeHtml(item.color || 'Std')})</span>
                                  </div>
                                `).join('')}
                              </div>
                            </div>
                            <script>
                              window.onload = () => { window.print(); setTimeout(() => window.close(), 500); }
                            </script>
                          </body>
                        </html>
                      `);
                    }}
                    className="flex items-center justify-center gap-1.5 bg-[#131317] text-white px-3 py-2.5 text-[10px] font-bold uppercase tracking-widest hover:bg-black transition-all rounded-xl shadow-sm"
                  >
                    Print Label
                  </button>
                </div>

                {/* Status & Store Info */}
                <div className="bg-gray-50 rounded-2xl p-4 flex flex-col gap-3 border border-gray-100">
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-1.5">Status</p>
                      {getStatusBadge(selectedOrder.status)}
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-1">Assigned Store</p>
                      <span className="font-black text-[11px] uppercase bg-white border border-gray-200 px-2.5 py-1 rounded-lg text-gray-800">
                        {selectedOrder.storeId
                          ? (storesList.find(s => s.id === selectedOrder.storeId)?.name || selectedOrder.storeId)
                          : 'Pool / Unassigned'}
                      </span>
                    </div>
                  </div>

                  {/* [+] TAMPILKAN METODE PEMBAYARAN MIDTRANS JIKA SUDAH LUNAS */}
                  {selectedOrder.status !== 'PENDING' && selectedOrder.paymentMethod && (
                    <div className="flex justify-between items-center border-t border-gray-200 pt-3">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Metode Bayar</span>
                      <span className="font-mono font-black text-[11px] text-gray-800 bg-white px-2 py-0.5 border border-gray-200 rounded-lg uppercase">
                        {selectedOrder.paymentMethod.replace('_', ' ')}
                      </span>
                    </div>
                  )}
                </div>

                {/* Resend Email */}
                {['PAID', 'SHIPPED', 'COMPLETED'].includes(selectedOrder.status) && (
                  <button
                    onClick={handleResendEmail}
                    className="w-full flex justify-center items-center gap-2 bg-white text-blue-700 border border-blue-200 px-3 py-2.5 text-[10px] font-bold uppercase tracking-widest hover:bg-blue-50 transition-all rounded-xl"
                  >
                    <Mail size={13} /> Resend E-Receipt
                  </button>
                )}

                {/* [+] INFO & AKSI KHUSUS PESANAN PENDING (BELUM DIBAYAR) */}
                {selectedOrder.status === 'PENDING' && (
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <Clock size={16} className="text-amber-700 shrink-0" />
                      <span className="text-[11px] font-black uppercase tracking-wider text-amber-900">Menunggu Pembayaran Kustomer</span>
                    </div>
                    <p className="text-[12px] text-amber-800 leading-relaxed font-medium">
                      Pesanan ini belum diselesaikan pembayarannya di Midtrans. Batas waktu pembayaran maksimal 2 hari (48 jam). Setelah 2 hari, sistem otomatis memindahkannya ke Riwayat Kedaluwarsa.
                    </p>
                    <div className="pt-1 flex gap-2">
                      <button
                        onClick={async () => {
                          const res = await PremiumConfirm.fire({
                            title: 'Tandai Kedaluwarsa?',
                            text: 'Pesanan ini belum dibayar kustomer. Tandai sebagai EXPIRED dan pindahkan ke Riwayat?',
                            icon: 'warning',
                            confirmButtonText: 'Ya, Set Expired'
                          });
                          if (res.isConfirmed) {
                            updateOrderStatus(selectedOrder.id, 'EXPIRED');
                          }
                        }}
                        className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10px] uppercase tracking-widest py-2 px-3.5 rounded-xl transition-colors flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <Clock size={13} /> Set Kedaluwarsa Sekarang
                      </button>
                    </div>
                  </div>
                )}

                {/* 4. ROUTE TO BRANCH — cuma Management Pusat (SUPERADMIN) yang boleh klaim/pindahkan order. */}
                {/* Staff Retail (ADMIN) cuma bisa proses order yang sudah di-assign ke tokonya, gak bisa ambil/pindah sendiri. */}
                {auth.currentUser && selectedOrder.status === 'PAID' && selectedOrder.type !== 'OFFLINE_POS' && selectedOrder.address?.street !== 'AMBIL DI TOKO' && (
                  userRole === 'SUPERADMIN' ? (
                    <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl flex flex-col gap-2">
                      <label className="text-[10px] font-bold uppercase tracking-widest text-amber-800">Route to Branch</label>
                      <div className="flex gap-2">
                        <select
                          id="storeSelector"
                          className="flex-1 text-[12px] font-bold outline-none border border-amber-300 rounded-xl px-3 py-2 bg-white"
                        >
                          <option value="">-- Pilih Cabang --</option>
                          {storesList.map(store => (
                            <option key={store.id} value={store.id}>{store.name}</option>
                          ))}
                        </select>
                        <button
                          onClick={() => {
                            const selectEl = document.getElementById('storeSelector') as HTMLSelectElement;
                            handleAssignStore(selectedOrder.id, selectEl.value, true);
                          }}
                          className="bg-amber-500 text-white font-bold text-[10px] px-4 py-2 rounded-xl uppercase tracking-widest hover:bg-amber-600 transition"
                        >
                          Assign
                        </button>
                      </div>
                      <p className="text-[9px] text-amber-700 leading-tight font-medium">Pindahkan pesanan ke cabang yang lebih dekat dengan kustomer.</p>
                      {selectedOrder.storeId && (
                        <button
                          onClick={() => handleReleaseOrder(selectedOrder.id)}
                          className="w-full bg-white border border-gray-300 text-gray-600 font-bold text-[10px] py-2 rounded-xl uppercase tracking-widest hover:bg-gray-100 transition"
                        >
                          Lepas ke Pool
                        </button>
                      )}
                    </div>
                  ) : !(selectedOrder.isRouted || !!selectedOrder.storeId) ? (
                    <div className="bg-gray-50 border border-gray-200 p-4 rounded-2xl flex items-center gap-2">
                      <Clock size={13} className="text-gray-500 shrink-0" />
                      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-600">Menunggu di-assign oleh Management Pusat</p>
                    </div>
                  ) : null
                )}

                <div className="border-t border-gray-100" />

                {/* === AREA PROSES ORDER === */}
                {selectedOrder.status === 'PAID' && processStep === 'IDLE' && (
                  <button
                    onClick={() => {
                      if (selectedOrder.type === 'OFFLINE_POS') setProcessStep('QC_CHECK');
                      else setProcessStep('SCAN_SN');
                    }}
                    className="w-full bg-[#131317] text-white py-4 rounded-2xl font-bold uppercase tracking-widest text-[11px] hover:bg-black transition shadow-sm"
                  >
                    {selectedOrder.type === 'OFFLINE_POS' ? 'Kustomer Selesai Bayar (Sesi Unboxing)' : selectedOrder.address?.street === 'AMBIL DI TOKO' ? 'Kustomer Tiba (Mulai Scan SN Paket)' : 'Proses Kirim (Mulai Scan SN Produk)'}
                  </button>
                )}

                {/* FLOW 1: INPUT SN */}
                {processStep === 'SCAN_SN' && (
                  <div className="bg-white border border-gray-200 p-5 rounded-2xl shadow-inner">
                    <h3 className="text-[11px] font-black uppercase tracking-widest text-blue-600 mb-3">Langkah 1: Input Serial Number</h3>
                    {selectedOrder.items.map((item: any, i: number) => {
                      const qty = item.quantity || 1;
                      return (
                        <div key={i} className="mb-4 bg-gray-50 p-3 rounded-xl border border-gray-100">
                          <label className="text-[10px] font-black text-gray-700 uppercase block mb-2">
                            {item.name} ({item.color || 'Standard'}) — {qty} Unit
                          </label>
                          {Array.from({ length: qty }).map((_, unitIdx) => (
                            <input
                              key={unitIdx}
                              type="text"
                              autoFocus={i === 0 && unitIdx === 0}
                              placeholder={`Unit ${unitIdx + 1} — Scan SN barcode...`}
                              className="w-full bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-xs font-mono focus:border-black outline-none uppercase tracking-wider mb-2"
                              value={scannedSNs[item.id]?.[unitIdx] || ''}
                              onChange={(e) => setScannedSNs((prev: any) => {
                                const existing = prev[item.id] ? [...prev[item.id]] : Array(qty).fill('');
                                existing[unitIdx] = e.target.value.toUpperCase();
                                return { ...prev, [item.id]: existing };
                              })}
                            />
                          ))}
                        </div>
                      );
                    })}
                    <button
                      disabled={selectedOrder.items.some((item: any) => {
                        const qty = item.quantity || 1;
                        const snList = scannedSNs[item.id] || [];
                        return snList.length < qty || snList.some((sn: string) => !sn.trim());
                      })}
                      onClick={handleRecordSN}
                      className="w-full bg-blue-600 text-white py-3 rounded-xl font-bold text-[10px] uppercase tracking-widest hover:bg-blue-700 disabled:opacity-40 transition-all"
                    >
                      Catat SN & Lanjut
                    </button>
                  </div>
                )}

                {/* FLOW 2A: QC CHECK */}
                {processStep === 'QC_CHECK' && (
                  <div className="bg-amber-50/70 border border-amber-200 p-5 rounded-2xl animate-in fade-in">
                    <h3 className="text-[11px] font-black uppercase tracking-widest text-amber-800 mb-1">Langkah 2: Sesi Unboxing Kustomer</h3>
                    <p className="text-[11px] text-amber-700 mb-4 font-medium leading-relaxed">Berikan barang ke kustomer untuk di-unboxing di depan kasir. Periksa kesempurnaan fisik unit.</p>
                    {!isDent ? (
                      <div className="flex gap-3">
                        <button onClick={() => updateOrderStatus(selectedOrder.id, 'COMPLETED')} className="flex-1 bg-emerald-600 text-white py-3 rounded-xl font-bold uppercase text-[10px] tracking-widest hover:bg-emerald-700 transition">Kondisi Baik (Delivered)</button>
                        <button onClick={() => setIsDent(true)} className="flex-1 bg-white border border-red-300 text-red-600 py-3 rounded-xl font-bold uppercase text-[10px] tracking-widest hover:bg-red-50 transition">Ada Dent / Cacat</button>
                      </div>
                    ) : (
                      <div className="mt-4 border-t border-amber-300 pt-4 space-y-4 animate-in slide-in-from-top-2 duration-300">
                        <div>
                          <label className="text-[10px] font-black text-red-600 uppercase tracking-widest block">Catatan Kerusakan</label>
                          <textarea
                            value={dentNotes}
                            onChange={e => setDentNotes(e.target.value)}
                            placeholder="Contoh: Ada goresan halus di sisi kanan earcup..."
                            className="w-full bg-white border border-red-300 rounded-xl px-3 py-2 text-xs mt-1 focus:border-red-500 outline-none font-medium"
                            rows={2}
                          />
                        </div>
                        <div className="bg-blue-50 border border-blue-200 p-3 rounded-xl">
                          <label className="text-[10px] font-black text-blue-700 uppercase tracking-widest block mb-1">Scan SN Pengganti</label>
                          <input
                            value={replacementSN}
                            onChange={e => setReplacementSN(e.target.value.toUpperCase())}
                            placeholder="Scan barcode box baru..."
                            className="w-full bg-white border border-blue-300 rounded-lg px-3 py-2 text-xs font-mono focus:border-blue-500 outline-none uppercase tracking-widest font-bold"
                          />
                          <p className="text-[9px] text-blue-500 mt-1">SN lama otomatis masuk inventory sebagai unit DENT.</p>
                        </div>
                        <button
                          disabled={!dentNotes.trim() || !replacementSN.trim()}
                          onClick={() => updateOrderStatus(selectedOrder.id, 'COMPLETED')}
                          className="w-full bg-red-600 text-white py-3 rounded-xl font-bold uppercase tracking-widest hover:bg-red-700 text-[10px] disabled:opacity-40"
                        >
                          Proses Retur & Selesaikan Penyerahan Unit Baru
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* FLOW 2B: INPUT RESI */}
                {processStep === 'INPUT_RESI' && (
                  <div className="bg-blue-50 border border-blue-200 p-5 rounded-2xl animate-in fade-in shadow-inner">
                    <h3 className="text-[11px] font-black uppercase tracking-widest mb-4 text-blue-800 border-b border-blue-200 pb-2">Langkah 2: Assign Logistik & Dropoff</h3>
                    <div className="mb-4">
                      <label className="text-[10px] font-black text-blue-800 uppercase tracking-widest">Pilih Ekspedisi</label>
                      <select value={courierName} onChange={e => setCourierName(e.target.value)} className="w-full bg-white border border-blue-300 rounded-xl px-3 py-2.5 text-xs mt-1 focus:border-black outline-none cursor-pointer font-bold uppercase tracking-wider">
                        <option value="jne">JNE (Jalur Nugraha Ekakurir)</option>
                        <option value="jnt">J&T Express</option>
                        <option value="sicepat">SiCepat Ekspres</option>
                      </select>
                    </div>
                    <div className="mb-6">
                      <label className="text-[10px] font-black text-blue-800 uppercase tracking-widest">Nomor AWB / Resi</label>
                      <input
                        value={trackingNumber}
                        onChange={e => setTrackingNumber(e.target.value)}
                        placeholder="Input nomor resi valid..."
                        className="w-full bg-white border border-blue-300 rounded-xl px-3 py-2.5 text-xs font-mono mt-1 focus:border-black outline-none uppercase tracking-widest"
                      />
                      <p className="text-[9px] text-blue-600 mt-1.5 font-medium leading-relaxed">
                        *Status berubah ke <b>SHIPPED</b>. Kustomer bisa tracking resi dan akan konfirmasi penerimaan sendiri.
                      </p>
                    </div>
                    <button
                      disabled={!trackingNumber.trim()}
                      onClick={() => updateOrderStatus(selectedOrder.id, 'SHIPPED')}
                      className="w-full bg-[#131317] text-white py-3.5 rounded-xl font-bold text-[11px] uppercase tracking-widest hover:bg-black transition-all disabled:opacity-50"
                    >
                      Submit Resi & Mulai Pengiriman
                    </button>
                  </div>
                )}

                {/* MARK AS DELIVERED */}
                {selectedOrder.status === 'SHIPPED' && (
                  <div className="flex flex-col gap-3">
                    <div className="bg-indigo-50 border border-indigo-100 p-3 rounded-xl">
                      <p className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest">Nomor Resi</p>
                      <p className="font-mono font-bold text-indigo-900 mt-0.5">{selectedOrder.trackingNumber}</p>
                    </div>
                    <button onClick={() => updateOrderStatus(selectedOrder.id, 'COMPLETED')} className="bg-emerald-600 text-white py-3 rounded-xl font-bold text-[11px] uppercase tracking-widest hover:bg-emerald-700 transition-colors w-full flex items-center justify-center gap-2">
                      <PackageCheck size={16} /> Mark as Delivered
                    </button>
                  </div>
                )}

                {/* CANCEL TRANSACTION */}
                {(selectedOrder.status === 'PAID' || selectedOrder.status === 'PENDING') && (
                  <div className="border-t border-gray-100 pt-4 flex flex-col gap-2">
                    <label className="text-[11px] font-bold text-red-500 uppercase tracking-widest">Cancel Transaction</label>
                    <input type="text" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Alasan pembatalan..." className="border border-red-200 px-3 py-2.5 rounded-xl outline-none focus:border-red-400 text-[13px] font-medium bg-white placeholder:text-red-200" />
                    <button onClick={() => updateOrderStatus(selectedOrder.id, 'CANCELLED')} className="bg-white border border-red-200 text-red-600 py-2.5 rounded-xl font-bold text-[11px] uppercase tracking-widest hover:bg-red-50 hover:border-red-300 transition-colors w-full flex items-center justify-center gap-2">
                      <XCircle size={15} /> Reject Order
                    </button>
                  </div>
                )}

                {/* Faktur Penjualan Accurate SIM (dibuat otomatis saat dikirim/selesai) */}
                {selectedOrder.accurateInvoice?.number && ['CANCELLED', 'RETURNED', 'REFUNDED'].includes(selectedOrder.status) && (
                  <div className="rounded-xl px-3.5 py-2.5 text-[12px] bg-amber-50 text-amber-800">
                    Order ini sudah jadi faktur Accurate <span className="font-mono font-bold">{selectedOrder.accurateInvoice.number}</span>. Buat <b>Retur Penjualan</b> dari faktur itu di Accurate supaya stok &amp; penjualan di Accurate ikut kembali.
                  </div>
                )}
                {(selectedOrder.accurateInvoice?.number || selectedOrder.accurateInvoiceError) && (
                  <div className={`rounded-xl px-3.5 py-2.5 text-[12px] ${selectedOrder.accurateInvoice?.number ? 'bg-gray-50 text-gray-700' : 'bg-red-50 text-red-700'}`}>
                    {selectedOrder.accurateInvoice?.number ? (
                      <>Faktur Accurate: <span className="font-mono font-bold">{selectedOrder.accurateInvoice.number}</span>{selectedOrder.accurateInvoice.existing ? ' (sudah diinput manual)' : ''}</>
                    ) : (
                      <>Faktur Accurate belum terbuat: {selectedOrder.accurateInvoiceError} (dicoba ulang otomatis)</>
                    )}
                  </div>
                )}

                {/* RMA — only from ACTIVE tab, not read-only History view */}
                {activeTab !== 'HISTORY' && (selectedOrder.status === 'COMPLETED' || selectedOrder.status === 'SHIPPED') && (
                  <div className="border-t border-gray-100 pt-4 flex flex-col gap-2">
                    <label className="text-[11px] font-bold text-purple-600 uppercase tracking-widest">Garansi & Retur (RMA)</label>
                    <div className="grid grid-cols-2 gap-2 mt-1">
                      <button
                        onClick={async () => {
                          const res = await PremiumConfirm.fire({ title: 'Retur Barang', text: 'Tandai barang diretur kembali ke gudang?', icon: 'warning', confirmButtonText: 'Ya, Set Returned' });
                          if (res.isConfirmed) updateOrderStatus(selectedOrder.id, 'RETURNED');
                        }}
                        className="bg-white border border-purple-200 text-purple-700 py-2.5 rounded-xl font-bold text-[10px] uppercase tracking-widest hover:bg-purple-50 transition-colors flex items-center justify-center gap-1.5"
                      >
                        <RefreshCcw size={13} /> Returned
                      </button>
                      <button
                        onClick={async () => {
                          const res = await PremiumConfirm.fire({ title: 'Refund Dana', text: 'Tandai dana telah di-refund ke kustomer?', icon: 'warning', confirmButtonText: 'Ya, Set Refunded' });
                          if (res.isConfirmed) updateOrderStatus(selectedOrder.id, 'REFUNDED');
                        }}
                        className="bg-white border border-purple-200 text-purple-700 py-2.5 rounded-xl font-bold text-[10px] uppercase tracking-widest hover:bg-purple-50 transition-colors flex items-center justify-center gap-1.5"
                      >
                        <RefreshCcw size={13} /> Refunded
                      </button>
                    </div>
                  </div>
                )}

                {/* STATUS BANNERS */}
                {selectedOrder.status === 'COMPLETED' && (
                  <div className="text-center py-6 bg-emerald-50 rounded-2xl border border-emerald-100 text-emerald-800">
                    <CheckCircle className="w-8 h-8 mx-auto mb-2 text-emerald-500" />
                    <p className="font-bold text-sm uppercase tracking-widest">Order Completed</p>
                    <p className="text-[12px] text-emerald-600 mt-1 font-medium">Barang telah diterima kustomer.</p>
                  </div>
                )}
                {selectedOrder.status === 'CANCELLED' && (
                  <div className="text-center py-6 bg-red-50 rounded-2xl border border-red-100 text-red-800">
                    <XCircle className="w-8 h-8 mx-auto mb-2 text-red-500" />
                    <p className="font-bold text-sm uppercase tracking-widest">Order Rejected</p>
                    <p className="text-[12px] text-red-600 mt-1 italic font-medium">"{selectedOrder.cancelReason}"</p>
                  </div>
                )}

                {/* REKONSILIASI PEMBAYARAN MANUAL — untuk order kecancel/expired padahal
                    ternyata lunas di Midtrans (mis. kartu ditolak duluan, retry sukses via
                    QRIS). Selalu verifikasi langsung ke Midtrans dulu sebelum ubah status —
                    tidak asal percaya klik admin — dan semua perubahan tercatat di audit log. */}
                {(selectedOrder.status === 'CANCELLED' || selectedOrder.status === 'EXPIRED') && (
                  <div className="border-t border-gray-100 pt-4 flex flex-col gap-2">
                    <label className="text-[11px] font-bold text-blue-600 uppercase tracking-widest flex items-center gap-1.5">
                      <ShieldCheck size={14} /> Rekonsiliasi Pembayaran
                    </label>
                    <p className="text-[11px] text-gray-500 leading-relaxed">
                      Kalau customer klaim sudah bayar (mis. kartu gagal lalu retry pakai QRIS/metode lain), pakai ini. Sistem akan cek status transaksi langsung ke Midtrans — kalau memang terbukti lunas, status order baru diubah otomatis.
                    </p>
                    <input
                      type="text"
                      value={reconcileReason}
                      onChange={(e) => setReconcileReason(e.target.value)}
                      placeholder="Konteks: mis. kartu ditolak, retry sukses via QRIS..."
                      className="border border-blue-200 px-3 py-2.5 rounded-xl outline-none focus:border-blue-400 text-[13px] font-medium bg-white placeholder:text-blue-200"
                    />
                    <button
                      onClick={handleReconcilePayment}
                      disabled={reconciling}
                      className="bg-blue-600 text-white py-2.5 rounded-xl font-bold text-[11px] uppercase tracking-widest hover:bg-blue-700 disabled:opacity-50 transition-colors w-full flex items-center justify-center gap-2"
                    >
                      <ShieldCheck size={15} /> {reconciling ? 'Mengecek ke Midtrans...' : 'Verifikasi & Tandai Lunas'}
                    </button>
                  </div>
                )}

                {/* RIWAYAT REKONSILIASI — audit trail siapa/kapan/kenapa status pembayaran diubah manual */}
                {(loadingAuditLog || auditLog.length > 0) && (
                  <div className="border-t border-gray-100 pt-4 flex flex-col gap-2">
                    <label className="text-[11px] font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1.5">
                      <History size={14} /> Riwayat Rekonsiliasi Manual
                    </label>
                    {loadingAuditLog ? (
                      <p className="text-[12px] text-gray-400">Memuat riwayat...</p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {auditLog.map((log) => (
                          <div key={log.id} className="bg-gray-50 border border-gray-100 rounded-xl p-3 text-[11px]">
                            <p className="font-bold text-gray-700">{log.fromStatus} → {log.toStatus}</p>
                            <p className="text-gray-500 mt-0.5">"{log.reason}"</p>
                            <p className="text-gray-400 mt-1">
                              Oleh {log.adminEmail || log.adminName || log.adminUid} · {log.timestamp ? new Date(log.timestamp).toLocaleString('id-ID') : ''}
                            </p>
                            {log.midtransTransactionStatus && (
                              <p className="text-gray-400">Midtrans: {log.midtransTransactionStatus} ({log.midtransPaymentType || '-'})</p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {selectedOrder.status === 'RETURNED' && (
                  <div className="text-center py-6 bg-orange-50 rounded-2xl border border-orange-100 text-orange-800">
                    <RefreshCcw className="w-8 h-8 mx-auto mb-2 text-orange-500" />
                    <p className="font-bold text-sm uppercase tracking-widest">Barang Dikembalikan</p>
                    <p className="text-[12px] text-orange-600 mt-1 font-medium">Barang telah tiba kembali di gudang.</p>
                  </div>
                )}
                {selectedOrder.status === 'REFUNDED' && (
                  <div className="text-center py-6 bg-purple-50 rounded-2xl border border-purple-100 text-purple-800">
                    <CheckCircle className="w-8 h-8 mx-auto mb-2 text-purple-500" />
                    <p className="font-bold text-sm uppercase tracking-widest">Dana Dikembalikan</p>
                    <p className="text-[12px] text-purple-600 mt-1 font-medium">Proses RMA / Refund selesai.</p>
                  </div>
                )}
                </>
                )}

              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}