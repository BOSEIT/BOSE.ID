"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useEffect, useState, useMemo, useRef } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, query, orderBy, getDocs, doc, updateDoc, getDoc, where, addDoc, increment, limit, onSnapshot, startAfter, runTransaction } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { Search, Truck, CheckCircle, Clock, XCircle, PackageCheck, Filter, ChevronLeft, ChevronRight, Download, Mail, RefreshCcw, MapPin, ChevronDown, ShieldCheck, History } from 'lucide-react';
import { baseProductId } from '@/lib/productKey';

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
  const [selectedStores, setSelectedStores] = useState<string[]>([]);
  const [selectedRoutings, setSelectedRoutings] = useState<string[]>([]);

  // --- TAB & HISTORY STATE ---
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'HISTORY'>('ACTIVE');
  const [historyOrders, setHistoryOrders] = useState<any[]>([]);
  const [lastHistoryDoc, setLastHistoryDoc] = useState<any>(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historySearchTerm, setHistorySearchTerm] = useState('');
  const [historyDateFrom, setHistoryDateFrom] = useState('');
  const [historyDateTo, setHistoryDateTo] = useState('');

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
      if (filterBarRef.current && !filterBarRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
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

  // [+] Fetch riwayat (COMPLETED/CANCELLED/RETURNED/REFUNDED) — one-time getDocs + cursor pagination, no realtime
  const fetchHistory = async (reset = false) => {
    if (loadingHistory && !reset) return;
    setLoadingHistory(true);
    try {
      const historyStatuses = ["COMPLETED", "CANCELLED", "RETURNED", "REFUNDED", "EXPIRED"];
      const isOrderIdSearch = historySearchTerm.trim().toUpperCase().startsWith('BOSE-') || historySearchTerm.trim().toUpperCase().startsWith('WEB-') || historySearchTerm.trim().toUpperCase().startsWith('POS-');

      let baseQ;
      if (isOrderIdSearch) {
        baseQ = query(collection(db, "orders"), where("orderId", "==", historySearchTerm.trim().toUpperCase()));
      } else if (userRole === 'ADMIN' && userStoreId) {
        baseQ = (reset || !lastHistoryDoc)
          ? query(collection(db, "orders"), where("storeId", "==", userStoreId), where("status", "in", historyStatuses), orderBy("createdAt", "desc"), limit(10))
          : query(collection(db, "orders"), where("storeId", "==", userStoreId), where("status", "in", historyStatuses), orderBy("createdAt", "desc"), startAfter(lastHistoryDoc), limit(10));
      } else {
        baseQ = (reset || !lastHistoryDoc)
          ? query(collection(db, "orders"), where("status", "in", historyStatuses), orderBy("createdAt", "desc"), limit(10))
          : query(collection(db, "orders"), where("status", "in", historyStatuses), orderBy("createdAt", "desc"), startAfter(lastHistoryDoc), limit(10));
      }

      const snap = await getDocs(baseQ);
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));

      if (reset) {
        setHistoryOrders(docs);
        setLastHistoryDoc(snap.docs[snap.docs.length - 1] || null);
      } else {
        setHistoryOrders(prev => [...prev, ...docs]);
        if (snap.docs.length > 0) setLastHistoryDoc(snap.docs[snap.docs.length - 1]);
      }

      setHasMoreHistory(!isOrderIdSearch && snap.docs.length === 10);
    } catch (err) {
      console.error("Gagal memuat riwayat pesanan:", err);
    } finally {
      setLoadingHistory(false);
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

      const orderDate = new Date(o.createdAt).toISOString().split('T')[0];
      const matchDateFrom = dateFrom ? orderDate >= dateFrom : true;
      const matchDateTo = dateTo ? orderDate <= dateTo : true;

      // [+] Filter visibilitas order berdasarkan routing & role
      let matchStore = true;
      if (userRole === 'ADMIN') {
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

  // Client-side filter untuk history (sudah di-load via cursor pagination)
  const filteredHistoryOrders = useMemo(() => {
    const lowerSearch = historySearchTerm.toLowerCase();
    return historyOrders.filter(o => {
      const matchSearch = !historySearchTerm ||
        o.orderId?.toLowerCase().includes(lowerSearch) ||
        o.customerName?.toLowerCase().includes(lowerSearch);
      const orderDate = new Date(o.createdAt).toISOString().split('T')[0];
      const matchFrom = historyDateFrom ? orderDate >= historyDateFrom : true;
      const matchTo = historyDateTo ? orderDate <= historyDateTo : true;
      return matchSearch && matchFrom && matchTo;
    });
  }, [historyOrders, historySearchTerm, historyDateFrom, historyDateTo]);

  // [+] TRIGGER PENCARIAN SERVER-SIDE JIKA USER MENGETIK ORDER ID
  useEffect(() => {
    const isSpecificOrder = searchTerm.trim().toUpperCase().startsWith('BOSE-') || searchTerm.trim().toUpperCase().startsWith('WEB-') || searchTerm.trim().toUpperCase().startsWith('POS-');
    if (isSpecificOrder || searchTerm === '') {
      fetchOrders();
    }
    setCurrentPage(1);
  }, [searchTerm, dateFrom, dateTo]);

  // Re-fetch history saat tanggal history berubah
  useEffect(() => {
    if (activeTab === 'HISTORY' && userRole) fetchHistory(true);
  }, [historyDateFrom, historyDateTo]);

  // Re-fetch history saat historySearchTerm berupa Order ID spesifik
  useEffect(() => {
    const isOrderId = historySearchTerm.trim().toUpperCase().startsWith('BOSE-') || historySearchTerm.trim().toUpperCase().startsWith('WEB-') || historySearchTerm.trim().toUpperCase().startsWith('POS-');
    if (activeTab === 'HISTORY' && userRole && (isOrderId || historySearchTerm === '')) {
      fetchHistory(true);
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
      html: `Sistem akan cek status transaksi <b>${selectedOrder.orderId}</b> langsung ke Midtrans. Kalau memang terbukti lunas, status order akan diubah otomatis (stok/poin/voucher diproses seperti pembayaran normal) dan tercatat di log.`,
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

  // [+] Poin 4: EXPORT KE EXCEL/CSV (Pemisahan Harga, Ongkir, dan Pajak)
  const handleExportCSV = () => {
    const headers = ["Order ID", "Tanggal", "Tipe Penjualan", "Nama Kustomer", "Email", "No. HP", "Harga Total Barang (Rp)", "Ongkos Kirim (Rp)", "Pajak PPN (Rp)", "Total Pembayaran (Rp)", "Status", "Toko Pemroses"];
    const csvRows = filteredOrders.map(o => {
      const ongkir = o.shippingCost || 0;
      const pajak = o.taxAmount || 0;
      const totalBarang = (o.totalAmount || 0) - ongkir - pajak;
      return [
        o.orderId,
        new Date(o.createdAt).toLocaleDateString('id-ID'),
        o.type === 'OFFLINE_POS' ? 'POS Store' : 'Website Online',
        `"${o.customerName}"`, 
        o.customerEmail,
        `'${o.address?.phone || "-"}'`, 
        totalBarang,
        ongkir,
        pajak,
        o.totalAmount,
        o.status,
        o.storeId || "Gudang Utama"
      ];
    });

    const csvContent = [headers.join(","), ...csvRows.map(r => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Laporan_Penjualan_PAI_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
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
    switch (status) {
      case 'PAID': return <span className="bg-blue-100 text-blue-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><CheckCircle size={12}/> PAID</span>;
      case 'SHIPPED': return <span className="bg-indigo-100 text-indigo-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><Truck size={12}/> SHIPPED</span>;
      case 'COMPLETED': return <span className="bg-green-100 text-green-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><PackageCheck size={12}/> DELIVERED</span>;
      case 'PENDING': return <span className="bg-yellow-100 text-yellow-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><Clock size={12}/> PENDING</span>;
      case 'CANCELLED': return <span className="bg-red-100 text-red-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><XCircle size={12}/> CANCELLED</span>;
      case 'EXPIRED': return <span className="bg-gray-200 text-gray-700 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><Clock size={12}/> EXPIRED</span>;
      case 'RETURNED': return <span className="bg-orange-100 text-orange-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><RefreshCcw size={12}/> RETURNED</span>;
      case 'REFUNDED': return <span className="bg-purple-100 text-purple-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><RefreshCcw size={12}/> REFUNDED</span>;
      default: return <span className="bg-gray-100 text-gray-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider w-max">{status}</span>;
    }
  };

  if (loading) return <div className="p-10 text-sm font-bold animate-pulse text-gray-500">Memuat data operasional...</div>;

  return (
    <div className="pb-20">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-6 gap-4">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-tighter">Order Management</h1>
          <p className="text-sm text-gray-500 font-medium mt-1">Kelola pesanan masuk, logistik, dan analitik data.</p>
        </div>
      </div>

      {/* TAB SWITCHER */}
      <div className="flex gap-2 mb-5 border-b border-gray-100 pb-5">
        <button
          onClick={() => setActiveTab('ACTIVE')}
          className={`px-5 py-2.5 rounded-xl text-[11px] font-bold uppercase tracking-widest transition-all flex items-center gap-2 ${
            activeTab === 'ACTIVE' ? 'bg-[#131317] text-white shadow-md' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
          }`}
        >
          Pesanan Aktif
          <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-black ${activeTab === 'ACTIVE' ? 'bg-white/20' : 'bg-gray-300 text-gray-600'}`}>
            {filteredOrders.length}
          </span>
        </button>
        <button
          onClick={() => {
            setActiveTab('HISTORY');
            if (historyOrders.length === 0 && userRole) fetchHistory(true);
          }}
          className={`px-5 py-2.5 rounded-xl text-[11px] font-bold uppercase tracking-widest transition-all ${
            activeTab === 'HISTORY' ? 'bg-[#131317] text-white shadow-md' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
          }`}
        >
          Riwayat & Arsip
        </button>
      </div>

      {activeTab === 'ACTIVE' && (<>
      <div className="flex justify-end mb-4">
        <button
          onClick={handleExportCSV}
          className="bg-green-600 text-white px-5 py-2.5 rounded-lg font-bold text-[11px] uppercase tracking-widest hover:bg-green-700 transition flex items-center gap-2 shadow-sm"
        >
          <Download size={16} /> Export to CSV
        </button>
      </div>

      {/* FILTER BAR */}
      <div ref={filterBarRef} className="bg-white border border-gray-100 rounded-2xl shadow-sm mb-6 overflow-visible">
        {/* Row 1: Search + Date */}
        <div className="px-5 py-4 border-b border-gray-100 flex flex-col sm:flex-row gap-3 items-start sm:items-center">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
            <EnterSearchInput
              placeholder="Cari Order ID atau Nama Customer ↵"
              value={searchTerm}
              onSearch={(term) => setSearchTerm(term)}
              className="pl-9 pr-4 py-2.5 w-full border border-gray-200 rounded-xl text-[13px] font-medium outline-none focus:border-gray-400 transition-colors bg-gray-50/50 placeholder:text-gray-400"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex gap-1">
              {[
                { label: 'Semua', fn: () => handleQuickDate(0) },
                { label: '7H', fn: () => handleQuickDate(7) },
                { label: '30H', fn: () => handleQuickDate(30) },
              ].map(({ label, fn }) => (
                <button key={label} onClick={fn} className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:bg-gray-100 transition-colors border border-gray-200">{label}</button>
              ))}
            </div>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border border-gray-200 rounded-xl px-3 py-2 text-[12px] font-medium outline-none focus:border-gray-400 bg-white cursor-pointer" />
            <span className="text-gray-300">–</span>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border border-gray-200 rounded-xl px-3 py-2 text-[12px] font-medium outline-none focus:border-gray-400 bg-white cursor-pointer" />
          </div>
        </div>

        {/* Row 2: Dropdown Filters */}
        <div className="px-5 py-3 flex items-center gap-2 flex-wrap">

          {/* Status */}
          <div className="relative">
            <button
              onClick={() => setOpenDropdown(prev => prev === 'status' ? null : 'status')}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[11px] font-bold uppercase tracking-widest border transition-all ${
                selectedStatuses.length > 0 ? 'bg-[#131317] text-white border-[#131317]' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'
              }`}
            >
              Status
              {selectedStatuses.length > 0 && <span className="bg-white/25 rounded-full w-4 h-4 text-[9px] flex items-center justify-center font-black">{selectedStatuses.length}</span>}
              <ChevronDown size={11} className={`transition-transform duration-200 ${openDropdown === 'status' ? 'rotate-180' : ''}`} />
            </button>
            {openDropdown === 'status' && (
              <div className="absolute top-full left-0 mt-2 z-50 bg-white border border-gray-100 rounded-2xl shadow-xl p-2 min-w-[155px]">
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
                  <label key={value} onClick={() => { setSelectedStatuses(prev => toggleFilter(prev, value)); setCurrentPage(1); }} className="flex items-center gap-2.5 px-3 py-2 rounded-xl cursor-pointer hover:bg-gray-50 transition-colors">
                    <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${selectedStatuses.includes(value) ? 'bg-[#131317] border-[#131317]' : 'border-gray-300'}`}>
                      {selectedStatuses.includes(value) && <span className="text-white text-[8px] leading-none font-black">✓</span>}
                    </div>
                    <span className="text-[12px] font-medium text-gray-700">{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Tipe Order */}
          <div className="relative">
            <button
              onClick={() => setOpenDropdown(prev => prev === 'type' ? null : 'type')}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[11px] font-bold uppercase tracking-widest border transition-all ${
                selectedTypes.length > 0 ? 'bg-[#131317] text-white border-[#131317]' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'
              }`}
            >
              Tipe Order
              {selectedTypes.length > 0 && <span className="bg-white/25 rounded-full w-4 h-4 text-[9px] flex items-center justify-center font-black">{selectedTypes.length}</span>}
              <ChevronDown size={11} className={`transition-transform duration-200 ${openDropdown === 'type' ? 'rotate-180' : ''}`} />
            </button>
            {openDropdown === 'type' && (
              <div className="absolute top-full left-0 mt-2 z-50 bg-white border border-gray-100 rounded-2xl shadow-xl p-2 min-w-[160px]">
                {[
                  { value: 'ONLINE', label: 'Online Delivery' },
                  { value: 'OFFLINE_POS', label: 'POS / Walk-in' },
                ].map(({ value, label }) => (
                  <label key={value} onClick={() => { setSelectedTypes(prev => toggleFilter(prev, value)); setCurrentPage(1); }} className="flex items-center gap-2.5 px-3 py-2 rounded-xl cursor-pointer hover:bg-gray-50 transition-colors">
                    <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${selectedTypes.includes(value) ? 'bg-[#131317] border-[#131317]' : 'border-gray-300'}`}>
                      {selectedTypes.includes(value) && <span className="text-white text-[8px] leading-none font-black">✓</span>}
                    </div>
                    <span className="text-[12px] font-medium text-gray-700">{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Routing */}
          <div className="relative">
            <button
              onClick={() => setOpenDropdown(prev => prev === 'routing' ? null : 'routing')}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[11px] font-bold uppercase tracking-widest border transition-all ${
                selectedRoutings.length > 0 ? 'bg-[#131317] text-white border-[#131317]' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'
              }`}
            >
              Routing
              {selectedRoutings.length > 0 && <span className="bg-white/25 rounded-full w-4 h-4 text-[9px] flex items-center justify-center font-black">{selectedRoutings.length}</span>}
              <ChevronDown size={11} className={`transition-transform duration-200 ${openDropdown === 'routing' ? 'rotate-180' : ''}`} />
            </button>
            {openDropdown === 'routing' && (
              <div className="absolute top-full left-0 mt-2 z-50 bg-white border border-gray-100 rounded-2xl shadow-xl p-2 min-w-[160px]">
                {[
                  { value: 'UNROUTED', label: 'Belum Diroute' },
                  { value: 'ROUTED', label: 'Sudah Diroute' },
                ].map(({ value, label }) => (
                  <label key={value} onClick={() => { setSelectedRoutings(prev => toggleFilter(prev, value)); setCurrentPage(1); }} className="flex items-center gap-2.5 px-3 py-2 rounded-xl cursor-pointer hover:bg-gray-50 transition-colors">
                    <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${selectedRoutings.includes(value) ? 'bg-[#131317] border-[#131317]' : 'border-gray-300'}`}>
                      {selectedRoutings.includes(value) && <span className="text-white text-[8px] leading-none font-black">✓</span>}
                    </div>
                    <span className="text-[12px] font-medium text-gray-700">{label}</span>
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
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[11px] font-bold uppercase tracking-widest border transition-all ${
                  selectedStores.length > 0 ? 'bg-[#131317] text-white border-[#131317]' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'
                }`}
              >
                Toko
                {selectedStores.length > 0 && <span className="bg-white/25 rounded-full w-4 h-4 text-[9px] flex items-center justify-center font-black">{selectedStores.length}</span>}
                <ChevronDown size={11} className={`transition-transform duration-200 ${openDropdown === 'store' ? 'rotate-180' : ''}`} />
              </button>
              {openDropdown === 'store' && (
                <div className="absolute top-full left-0 mt-2 z-50 bg-white border border-gray-100 rounded-2xl shadow-xl p-2 min-w-[180px]">
                  {storesList.map(store => (
                    <label key={store.id} onClick={() => { setSelectedStores(prev => toggleFilter(prev, store.id)); setCurrentPage(1); }} className="flex items-center gap-2.5 px-3 py-2 rounded-xl cursor-pointer hover:bg-gray-50 transition-colors">
                      <div className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 transition-colors ${selectedStores.includes(store.id) ? 'bg-[#131317] border-[#131317]' : 'border-gray-300'}`}>
                        {selectedStores.includes(store.id) && <span className="text-white text-[8px] leading-none font-black">✓</span>}
                      </div>
                      <span className="text-[12px] font-medium text-gray-700">{store.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {(selectedStatuses.length > 0 || selectedTypes.length > 0 || selectedRoutings.length > 0 || selectedStores.length > 0) && (
            <>
              <div className="w-px h-5 bg-gray-200 mx-1" />
              <button
                onClick={() => { setSelectedStatuses([]); setSelectedTypes([]); setSelectedRoutings([]); setSelectedStores([]); setCurrentPage(1); }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold uppercase tracking-widest text-red-500 hover:bg-red-50 transition-colors border border-red-200"
              >
                Reset Filter
              </button>
            </>
          )}
        </div>
      </div>

      {/* STATS BAR */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 mb-6">
        {[
          { label: 'Total Order', value: orderStats.total, color: 'text-gray-800', bg: 'bg-white' },
          { label: 'Revenue', value: `Rp ${orderStats.revenue.toLocaleString('id-ID')}`, color: 'text-emerald-700', bg: 'bg-emerald-50' },
          { label: 'Pending', value: orderStats.pending, color: 'text-yellow-700', bg: 'bg-yellow-50' },
          { label: 'Paid', value: orderStats.paid, color: 'text-blue-700', bg: 'bg-blue-50' },
          { label: 'Shipped', value: orderStats.shipped, color: 'text-indigo-700', bg: 'bg-indigo-50' },
          { label: 'Delivered', value: orderStats.completed, color: 'text-green-700', bg: 'bg-green-50' },
          { label: 'Belum Route', value: orderStats.unrouted, color: 'text-orange-700', bg: 'bg-orange-50' },
        ].map(stat => (
          <div key={stat.label} className={`${stat.bg} border border-white/60 rounded-2xl p-4 shadow-sm`}>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">{stat.label}</p>
            <p className={`text-xl font-black ${stat.color}`}>{stat.value}</p>
          </div>
        ))}
      </div>

      {/* TABLE */}
      <div className="bg-white/80 backdrop-blur-xl border border-white/50 rounded-[24px] shadow-[0_8px_30px_rgb(0,0,0,0.04)] overflow-hidden mb-8">
        <div className="flex items-center justify-between px-5 py-4 bg-white/50 border-b border-gray-100">
          <span className="text-xs font-bold text-gray-500 flex items-center gap-2"><Filter size={13} /> {filteredOrders.length} orders</span>
          <span className="text-[10px] font-bold text-emerald-600 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse inline-block" /> Live
          </span>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-gray-50/80 border-b border-gray-200 text-[10px] uppercase tracking-widest text-gray-400 font-bold">
              <th className="px-5 py-3">Order</th>
              <th className="px-5 py-3">Customer</th>
              <th className="px-5 py-3">Items</th>
              <th className="px-5 py-3">Total</th>
              <th className="px-5 py-3">Status & Routing</th>
              <th className="px-5 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="text-sm divide-y divide-gray-100">
            {currentOrders.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-12 text-center text-gray-400 font-medium">Tidak ada transaksi yang sesuai dengan filter.</td>
              </tr>
            ) : (
              currentOrders.map((order) => (
                <tr key={order.id} className="hover:bg-gray-50/60 transition-colors group">
                  {/* Order */}
                  <td className="px-5 py-4">
                    <p className="font-black text-[12px] text-[#131317] tracking-tight">{order.orderId}</p>
                    <p className="text-[10px] text-gray-400 mt-0.5 font-medium">
                      {new Date(order.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </p>
                    <div className="mt-2">
                      {order.type === 'OFFLINE_POS' ? (
                        <span className="bg-purple-100 text-purple-800 border border-purple-200 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">POS</span>
                      ) : order.address?.street === 'AMBIL DI TOKO' ? (
                        <span className="bg-blue-100 text-blue-800 border border-blue-200 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">Pickup</span>
                      ) : (
                        <span className="bg-gray-100 text-gray-600 border border-gray-200 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">Online</span>
                      )}
                    </div>
                  </td>

                  {/* Customer */}
                  <td className="px-5 py-4 max-w-[180px]">
                    <p className="font-bold text-[12px] text-[#131317] leading-tight truncate">{order.customerName || 'Guest'}</p>
                    <p className="text-[10px] text-gray-400 mt-0.5 truncate">{order.customerEmail || '—'}</p>
                    <p className="text-[10px] font-semibold text-gray-600 mt-1">
                      {order.address?.street === 'AMBIL DI TOKO'
                        ? `📍 ${order.address.city}`
                        : order.address?.city || '—'}
                    </p>
                  </td>

                  {/* Items */}
                  <td className="px-5 py-4 max-w-[180px]">
                    {order.items?.slice(0, 2).map((item: any, i: number) => (
                      <p key={i} className="text-[11px] text-gray-700 truncate leading-snug" title={`${item.name} - ${item.color}`}>
                        <span className="font-bold">{item.quantity}×</span> {item.name}
                      </p>
                    ))}
                    {(order.items?.length || 0) > 2 && (
                      <p className="text-[10px] text-gray-400 font-medium mt-0.5">+{order.items.length - 2} lainnya</p>
                    )}
                  </td>

                  {/* Total */}
                  <td className="px-5 py-4 whitespace-nowrap">
                    <p className="font-black text-[13px] text-[#131317]">Rp {order.totalAmount?.toLocaleString('id-ID')}</p>
                    <p className="text-[10px] text-gray-400 mt-0.5 uppercase font-semibold">
                      {order.type === 'OFFLINE_POS' || order.address?.street === 'AMBIL DI TOKO'
                        ? 'In-Store'
                        : order.courier ? `${order.courier.toUpperCase()} · Rp ${(order.shippingCost || 0).toLocaleString('id-ID')}`
                        : `Ongkir Rp ${(order.shippingCost || 0).toLocaleString('id-ID')}`}
                    </p>
                  </td>

                  {/* Status & Routing */}
                  <td className="px-5 py-4">
                    <div className="flex flex-col gap-1.5">
                      {getStatusBadge(order.status)}
                      {!!order.storeId ? (
                        <span
                          title={storesList.find(s => s.id === order.storeId)?.name || order.storeId}
                          className={`flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest border max-w-[130px] ${
                            order.type === 'OFFLINE_POS' ? 'bg-purple-100 text-purple-800 border-purple-200'
                            : order.address?.street === 'AMBIL DI TOKO' ? 'bg-blue-100 text-blue-800 border-blue-200'
                            : 'bg-green-100 text-green-800 border-green-200'
                          }`}
                        >
                          <MapPin size={8} className="shrink-0" />
                          <span className="truncate">{storesList.find(s => s.id === order.storeId)?.name || order.storeId}</span>
                        </span>
                      ) : order.status === 'PENDING' ? (
                        <span className="flex items-center gap-1 bg-yellow-50 text-yellow-800 border border-yellow-200 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">
                          <Clock size={8} className="shrink-0" /> Menunggu Bayar
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 bg-orange-100 text-orange-800 border border-orange-200 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">
                          <Clock size={8} className="shrink-0" /> Belum Diroute
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Action */}
                  <td className="px-5 py-4 text-right">
                    <button
                      onClick={() => { setSelectedOrder(order); setProcessStep('IDLE'); setScannedSNs({}); setIsDent(false); }}
                      className={`font-bold text-[10px] uppercase tracking-widest border px-4 py-2 rounded-lg transition-all shadow-sm ${
                        ['PAID', 'PENDING', 'SHIPPED'].includes(order.status)
                          ? 'bg-black text-white border-black hover:bg-gray-800'
                          : 'bg-white text-black border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      {['PAID', 'PENDING', 'SHIPPED'].includes(order.status) ? 'Manage' : 'View'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-gray-200 p-6 bg-[#fcfcfc]">
            <p className="text-sm text-gray-500 font-medium">
              Showing <span className="font-bold text-black">{indexOfFirstItem + 1}</span> to <span className="font-bold text-black">{Math.min(indexOfLastItem, filteredOrders.length)}</span> of <span className="font-bold text-black">{filteredOrders.length}</span> orders
            </p>
            <div className="flex items-center gap-2">
              <button 
                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))} 
                disabled={currentPage === 1}
                className="p-2 border border-gray-200 bg-white rounded-lg hover:bg-gray-50 disabled:opacity-50 transition shadow-sm"
              >
                <ChevronLeft size={18} />
              </button>
              <span className="px-4 py-2 bg-white border border-gray-200 rounded-lg text-sm font-bold shadow-sm">
                {currentPage} / {totalPages}
              </span>
              <button 
                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))} 
                disabled={currentPage === totalPages}
                className="p-2 border border-gray-200 bg-white rounded-lg hover:bg-gray-50 disabled:opacity-50 transition shadow-sm"
              >
                <ChevronRight size={18} />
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
        <div className="bg-white border border-gray-100 rounded-2xl shadow-sm mb-6">
          <div className="px-5 py-4 flex flex-col sm:flex-row gap-3 items-start sm:items-center">
            <div className="relative flex-1 w-full">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
              <EnterSearchInput
                placeholder="Cari Order ID atau Nama Customer ↵"
                value={historySearchTerm}
                onSearch={(term) => setHistorySearchTerm(term)}
                className="pl-9 pr-4 py-2.5 w-full border border-gray-200 rounded-xl text-[13px] font-medium outline-none focus:border-gray-400 transition-colors bg-gray-50/50 placeholder:text-gray-400"
              />
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <div className="flex gap-1">
                {[
                  { label: 'Semua', fn: () => { setHistoryDateFrom(''); setHistoryDateTo(''); } },
                  { label: '30H', fn: () => {
                    const t = new Date(); const p = new Date(); p.setDate(t.getDate() - 30);
                    setHistoryDateTo(t.toISOString().split('T')[0]); setHistoryDateFrom(p.toISOString().split('T')[0]);
                  }},
                  { label: '90H', fn: () => {
                    const t = new Date(); const p = new Date(); p.setDate(t.getDate() - 90);
                    setHistoryDateTo(t.toISOString().split('T')[0]); setHistoryDateFrom(p.toISOString().split('T')[0]);
                  }},
                ].map(({ label, fn }) => (
                  <button key={label} onClick={fn} className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:bg-gray-100 transition-colors border border-gray-200">{label}</button>
                ))}
              </div>
              <input type="date" value={historyDateFrom} onChange={(e) => setHistoryDateFrom(e.target.value)} className="border border-gray-200 rounded-xl px-3 py-2 text-[12px] font-medium outline-none focus:border-gray-400 bg-white cursor-pointer" />
              <span className="text-gray-300">–</span>
              <input type="date" value={historyDateTo} onChange={(e) => setHistoryDateTo(e.target.value)} className="border border-gray-200 rounded-xl px-3 py-2 text-[12px] font-medium outline-none focus:border-gray-400 bg-white cursor-pointer" />
              <button
                onClick={() => fetchHistory(true)}
                disabled={loadingHistory}
                className="px-4 py-2 bg-gray-900 text-white rounded-xl text-[11px] font-bold uppercase tracking-widest hover:bg-black transition disabled:opacity-50 flex items-center gap-2"
              >
                <RefreshCcw size={12} className={loadingHistory ? 'animate-spin' : ''} /> Refresh
              </button>
            </div>
          </div>
        </div>

        {/* History Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          {[
            { label: 'Riwayat Dimuat', value: filteredHistoryOrders.length, color: 'text-gray-800', bg: 'bg-white' },
            { label: 'Revenue Selesai (dimuat)', value: `Rp ${filteredHistoryOrders.filter(o => o.status === 'COMPLETED').reduce((s, o) => s + (o.totalAmount || 0), 0).toLocaleString('id-ID')}`, color: 'text-emerald-700', bg: 'bg-emerald-50' },
            { label: 'Delivered', value: filteredHistoryOrders.filter(o => o.status === 'COMPLETED').length, color: 'text-green-700', bg: 'bg-green-50' },
            { label: 'Dibatalkan', value: filteredHistoryOrders.filter(o => o.status === 'CANCELLED').length, color: 'text-red-700', bg: 'bg-red-50' },
          ].map(stat => (
            <div key={stat.label} className={`${stat.bg} border border-white/60 rounded-2xl p-4 shadow-sm`}>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">{stat.label}</p>
              <p className={`text-xl font-black ${stat.color}`}>{stat.value}</p>
            </div>
          ))}
        </div>

        {/* History Table */}
        <div className="bg-white border border-gray-100 rounded-[24px] shadow-sm overflow-hidden mb-8">
          <div className="flex items-center justify-between px-5 py-4 bg-white border-b border-gray-100">
            <span className="text-xs font-bold text-gray-500 flex items-center gap-2"><Filter size={13} /> {filteredHistoryOrders.length} riwayat ditampilkan</span>
            {loadingHistory && <span className="text-[11px] font-bold text-gray-400 animate-pulse">Memuat...</span>}
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gray-50/80 border-b border-gray-200 text-[10px] uppercase tracking-widest text-gray-400 font-bold">
                <th className="px-5 py-3">Order</th>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">Items</th>
                <th className="px-5 py-3">Total</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="text-sm divide-y divide-gray-100">
              {filteredHistoryOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-12 text-center text-gray-400 font-medium">
                    {loadingHistory ? 'Memuat riwayat pesanan...' : 'Tidak ada riwayat yang sesuai filter.'}
                  </td>
                </tr>
              ) : (
                filteredHistoryOrders.map((order) => (
                  <tr key={order.id} className="hover:bg-gray-50/60 transition-colors">
                    <td className="px-5 py-4">
                      <p className="font-black text-[12px] text-[#131317] tracking-tight">{order.orderId}</p>
                      <p className="text-[10px] text-gray-400 mt-0.5 font-medium">
                        {new Date(order.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </p>
                      <div className="mt-2">
                        {order.type === 'OFFLINE_POS' ? (
                          <span className="bg-purple-100 text-purple-800 border border-purple-200 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">POS</span>
                        ) : order.address?.street === 'AMBIL DI TOKO' ? (
                          <span className="bg-blue-100 text-blue-800 border border-blue-200 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">Pickup</span>
                        ) : (
                          <span className="bg-gray-100 text-gray-600 border border-gray-200 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">Online</span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-4 max-w-[180px]">
                      <p className="font-bold text-[12px] text-[#131317] leading-tight truncate">{order.customerName || 'Guest'}</p>
                      <p className="text-[10px] text-gray-400 mt-0.5 truncate">{order.customerEmail || '—'}</p>
                    </td>
                    <td className="px-5 py-4 max-w-[180px]">
                      {order.items?.slice(0, 2).map((item: any, i: number) => (
                        <p key={i} className="text-[11px] text-gray-700 truncate leading-snug">
                          <span className="font-bold">{item.quantity}×</span> {item.name}
                        </p>
                      ))}
                      {(order.items?.length || 0) > 2 && (
                        <p className="text-[10px] text-gray-400 font-medium mt-0.5">+{order.items.length - 2} lainnya</p>
                      )}
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      <p className="font-black text-[13px] text-[#131317]">Rp {order.totalAmount?.toLocaleString('id-ID')}</p>
                    </td>
                    <td className="px-5 py-4">
                      {getStatusBadge(order.status)}
                    </td>
                    <td className="px-5 py-4 text-right">
                      <button
                        onClick={() => { setSelectedOrder(order); setProcessStep('IDLE'); setScannedSNs({}); setIsDent(false); }}
                        className="font-bold text-[10px] uppercase tracking-widest border px-4 py-2 rounded-lg transition-all shadow-sm bg-white text-black border-gray-300 hover:bg-gray-50"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {/* Load More */}
          {hasMoreHistory && (
            <div className="p-4 border-t border-gray-100 flex justify-center">
              <button
                onClick={() => fetchHistory(false)}
                disabled={loadingHistory}
                className="px-6 py-2.5 bg-gray-900 text-white rounded-xl text-[11px] font-bold uppercase tracking-widest hover:bg-black transition disabled:opacity-50 flex items-center gap-2"
              >
                {loadingHistory ? <><RefreshCcw size={12} className="animate-spin" /> Memuat...</> : 'Muat 20 Lebih Banyak'}
              </button>
            </div>
          )}
        </div>
      </>)}

      {/* MODAL MANAGE ORDER */}
      {selectedOrder && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 backdrop-blur-md">
          <div className="bg-white w-full max-w-3xl rounded-3xl shadow-[0_32px_80px_rgba(0,0,0,0.18)] flex flex-col max-h-[92vh] overflow-hidden border border-gray-100">

            {/* HEADER */}
            <div className="px-8 pt-7 pb-6 border-b border-gray-100 flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2 mb-2.5">
                  {getStatusBadge(selectedOrder.status)}
                  {selectedOrder.type === 'OFFLINE_POS' ? (
                    <span className="bg-purple-50 text-purple-700 border border-purple-200 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-widest">POS Walk-in</span>
                  ) : selectedOrder.address?.street === 'AMBIL DI TOKO' ? (
                    <span className="bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-widest">In-Store Pickup</span>
                  ) : (
                    <span className="bg-gray-100 text-gray-600 border border-gray-200 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-widest">Online Delivery</span>
                  )}
                </div>
                <h2 className="text-2xl font-black tracking-tight text-[#131317]">{selectedOrder.orderId}</h2>
                <p className="text-xs text-gray-400 font-medium mt-1">
                  {new Date(selectedOrder.createdAt).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  {' · '}
                  {new Date(selectedOrder.createdAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
              <button
                onClick={() => { setSelectedOrder(null); setCancelReason(''); setTrackingNumber(''); }}
                className="w-9 h-9 rounded-xl bg-gray-100 flex items-center justify-center text-gray-500 hover:bg-gray-200 hover:text-black transition-all mt-1 shrink-0"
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
                  <p className="font-black text-[15px] text-[#131317]">{selectedOrder.customerName}</p>
                  {selectedOrder.address?.street === 'AMBIL DI TOKO' ? (
                    <div className="mt-2 space-y-1">
                      <p className="text-[13px] text-gray-600 font-medium">Toko: <span className="font-bold text-gray-800">{selectedOrder.address?.city}</span></p>
                      <p className="text-[13px] text-gray-600 font-medium">HP: {selectedOrder.address?.phone}</p>
                      {selectedOrder.address?.mapsUrl && (
                        <div className="mt-3">
                          <a href={selectedOrder.address.mapsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 bg-white border border-blue-200 px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-widest text-blue-700 hover:bg-blue-50 transition-colors shadow-sm">
                            <MapPin size={12} /> Buka Arah Maps
                          </a>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-2">
                      <p className="text-[13px] text-gray-600 leading-relaxed">
                        {selectedOrder.address?.street}<br />
                        {selectedOrder.address?.city}, {selectedOrder.address?.zip}<br />
                        {selectedOrder.address?.phone}
                      </p>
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
                            <title>Shipping Label - ${selectedOrder.orderId}</title>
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
                              <div class="text">${selectedOrder.orderId}</div>
                              <div class="title">PENERIMA (DELIVER TO)</div>
                              <div class="text">${selectedOrder.customerName}<br/>${selectedOrder.address?.phone || '-'}<br/>${selectedOrder.address?.street}<br/>${selectedOrder.address?.city}, ${selectedOrder.address?.zip}</div>
                              <div class="items">
                                <div class="title" style="margin-bottom: 10px;">ISI PAKET (ITEMS)</div>
                                ${selectedOrder.items?.map((item: any) => `
                                  <div class="item-row">
                                    <span>${item.quantity}x ${item.name} (${item.color || 'Std'})</span>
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

              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}