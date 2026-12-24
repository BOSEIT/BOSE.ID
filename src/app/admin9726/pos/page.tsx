"use client";

import { escapeHtml } from '@/lib/escapeHtml';
import { includedTax } from '@/lib/orderAmounts';
import { useEffect, useRef, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { doc, getDoc, getDocs, collection, setDoc, query, where, increment, updateDoc, addDoc, onSnapshot } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { PremiumAlert, PremiumConfirm, PremiumToast } from '@/lib/premiumAlert';
import { useRouter } from 'next/navigation';
import { Plus_Jakarta_Sans } from 'next/font/google';
import { createClient } from 'next-sanity';
import { Monitor, ShoppingCart, Plus, Minus, Search, Tag, X, CheckCircle, PauseCircle, PlayCircle, Trash2, WalletCards, Printer, Package } from 'lucide-react';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

const posFont = Plus_Jakarta_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-pos', display: 'swap' });

// Tukar poin belum dipakai toko. Sebelum dinyalakan: pemotongan saldo harus dipindah ke server.
const POINTS_REDEEM_ENABLED = false;

export default function AdminPOS() {
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [products, setProducts] = useState<any[]>([]);
  const [cart, setCart] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');

  const [userStoreId, setUserStoreId] = useState('');

  // Kasir = akun yang sedang login (tanpa PIN terpisah).
  const [activeCashier, setActiveCashier] = useState<any>(null);

  // MEMBER LINKING STATE
  const [customersList, setCustomersList] = useState<any[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<any>(null);

  // [+] STATE BARU: MAPPING SN UNTUK AUTO-SCAN & INPUT SCANNER
  const [scannerInput, setScannerInput] = useState('');

  // STATE LIVE SEARCH CUSTOMER & GUEST
  const [searchCustomerInput, setSearchCustomerInput] = useState('');
  const [showCustomerSuggestions, setShowCustomerSuggestions] = useState(false);
  // Daftar pelanggan (ratusan akun) baru dimuat saat kasir mulai mengetik nama, sekali per sesi kasir.
  const customersRequested = useRef(false);
  useEffect(() => {
    if (customersRequested.current || !searchCustomerInput.trim()) return;
    customersRequested.current = true;
    getDocs(collection(db, "users"))
      .then((snap) => setCustomersList(snap.docs
        .map(d => ({ id: d.id, ...(d.data() as any) }))
        .filter(c => !c.role || c.role === 'CUSTOMER')))
      .catch(() => { customersRequested.current = false; });
  }, [searchCustomerInput]);
  const [guestEmail, setGuestEmail] = useState('');
  const [taxRate, setTaxRate] = useState(11);

  // LIVE SEARCH PROMO STATE
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<any>(null);
  const [promoError, setPromoError] = useState('');
  const [loadingPromo, setLoadingPromo] = useState(false);

  // STATE PARKED CARTS (HOLD TRANSAKSI ANTREAN)
  const [parkedCarts, setParkedCarts] = useState<any[]>([]);
  const [showParkedModal, setShowParkedModal] = useState(false);

  // STATE POIN KASIR
  const [pointsToUse, setPointsToUse] = useState<number | ''>('');

  // STATE TIER KUSTOMER (untuk multiplier poin)
  const [selectedCustomerTier, setSelectedCustomerTier] = useState('BRONZE');
  const [tierConfig, setTierConfig] = useState({ silver: 10000000, platinum: 30000000 });

  // STATE LIVE MODE
  const [isLiveMode, setIsLiveMode] = useState(false);

  // STATE SISTEM SHIFT KASIR (CASHLESS)
  const [activeShift, setActiveShift] = useState<any>(null);
  const [showCloseShiftModal, setShowCloseShiftModal] = useState(false);
  const [closingShift, setClosingShift] = useState(false);

  // STATE QC UNBOXING CHECK (setelah pembayaran POS berhasil)
  const [qcPendingOrder, setQcPendingOrder] = useState<{ orderId: string; items: any[]; customerEmail: string; customerId: string | null } | null>(null);

  // STATE SUCCESS MODAL (setelah 3DS credit card redirect balik ke POS)
  const [paymentDoneOrderId, setPaymentDoneOrderId] = useState<string | null>(null);
  const [qcSwapItemIdx, setQcSwapItemIdx] = useState<number | null>(null);
  const [qcNewSN, setQcNewSN] = useState('');
  const [qcSnIdx, setQcSnIdx] = useState(0);
  const [qcProcessing, setQcProcessing] = useState(false);

  const [variantPick, setVariantPick] = useState<Record<string, string>>({});

  const router = useRouter();

  useEffect(() => {
    // SETUP MIDTRANS SNAP SCRIPT UNTUK POS
    const isSandbox = (process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY || '').startsWith('SB-');
    const midtransScriptUrl = isSandbox
      ? "https://app.sandbox.midtrans.com/snap/snap.js"
      : "https://app.midtrans.com/snap/snap.js";
    const clientKey = process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY || "";
    let script = document.createElement('script');
    script.src = midtransScriptUrl;
    script.setAttribute('data-client-key', clientKey);
    script.async = true;
    document.body.appendChild(script);

    // Deteksi redirect balik dari Midtrans 3DS (credit card)
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment_done') === 'success') {
      setPaymentDoneOrderId(params.get('order_id') || 'UNKNOWN');
      window.history.replaceState({}, '', '/admin9726/pos');
    }

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin9726/login');
      else fetchData(user.uid);
    });

    return () => {
      document.body.removeChild(script);
      unsubscribe();
    };
  }, []);

  // Hitung tier kustomer saat dipilih, untuk multiplier poin yang benar
  useEffect(() => {
    if (!selectedCustomer?.email) { setSelectedCustomerTier('BRONZE'); return; }
    (async () => {
      try {
        const q = query(collection(db, 'orders'), where('customerEmail', '==', selectedCustomer.email));
        const snap = await getDocs(q);
        const spent = snap.docs
          .map(d => d.data())
          .filter(o => ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status))
          .reduce((s, o) => s + (o.totalAmount || 0), 0);
        setSelectedCustomerTier(spent >= tierConfig.platinum ? 'PLATINUM ELITE' : spent >= tierConfig.silver ? 'SILVER' : 'BRONZE');
      } catch { setSelectedCustomerTier('BRONZE'); }
    })();
  }, [selectedCustomer]);

  // Transaksi ditahan ikut tersimpan di perangkat, tidak hilang saat halaman di-refresh.
  const heldLoaded = useRef(false);
  useEffect(() => {
    if (heldLoaded.current && userStoreId) localStorage.setItem(`pos_held_${userStoreId}`, JSON.stringify(parkedCarts));
  }, [parkedCarts, userStoreId]);

  // Total shift ditambah oleh webhook Midtrans saat uang benar-benar masuk (termasuk QRIS yang telat).
  useEffect(() => {
    if (!activeShift?.id) return;
    return onSnapshot(doc(db, 'pos_shifts', activeShift.id), snap => {
      if (snap.exists() && snap.data().status === 'OPEN') setActiveShift({ id: snap.id, ...snap.data() });
    }, () => {});
  }, [activeShift?.id]);

  // FUNGSI HELPER UNTUK RESET KERANJANG
  const resetCartState = () => {
    setCart([]);
    setAppliedPromo(null);
    setSelectedCustomer(null);
    setSearchCustomerInput('');
    setGuestEmail('');
    setPointsToUse('');
  };

  // FUNGSI UNTUK MENAHAN (HOLD) TRANSAKSI KE DALAM ANTREAN
  const handleHoldCart = () => {
    if (cart.length === 0) return PremiumAlert.fire({ title: 'Keranjang Kosong', text: 'Tidak ada transaksi yang bisa ditahan.', icon: 'warning' });

    const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const newParked = {
      id: `HOLD-${Date.now()}`,
      timestamp: new Date().toISOString(),
      cart: [...cart],
      customer: selectedCustomer,
      guestEmail: guestEmail,
      promo: appliedPromo,
      total: cartSubtotal
    };

    setParkedCarts([...parkedCarts, newParked]);
    resetCartState();
    PremiumAlert.fire({ title: 'Transaksi Ditahan', text: 'Keranjang berhasil disimpan ke antrean Hold. Layar kasir sekarang bersih.', icon: 'success', timer: 1500 });
  };

  // FUNGSI UNTUK MELANJUTKAN (RESUME) TRANSAKSI YANG DITAHAN
  const handleResumeCart = (parked: any) => {
    setCart(parked.cart);
    setSelectedCustomer(parked.customer);
    if (parked.customer) {
      setSearchCustomerInput(parked.customer.fullName || parked.customer.firstName);
    } else {
      setSearchCustomerInput('');
    }
    setGuestEmail(parked.guestEmail);
    setAppliedPromo(parked.promo);
    setPointsToUse('');

    setParkedCarts(parkedCarts.filter(p => p.id !== parked.id));
    setShowParkedModal(false);
  };

  // Katalog dimuat langsung; sinkron stok Accurate menyusul di belakang, lalu angka stok disegarkan.
  const [catalogError, setCatalogError] = useState(false);
  const loadCatalog = async (currentStoreId: string, currentLiveStatus: boolean) => {
    try {
      const sanityProducts = await sanityClient.fetch(`*[_type == "product"] { _id, name, price, "imageUrl": images[0].asset->url, variants[]{ colorName, colorHex, "imageUrl": images[0].asset->url } }`);
      const fbProductsSnap = await getDocs(collection(db, "products"));
      const fbStocks = fbProductsSnap.docs.reduce((acc: any, d) => { acc[d.id] = d.data() || {}; return acc; }, {});

      const storeProducts: any[] = [];

      sanityProducts.forEach((sp: any) => {
        const variants = sp.variants && sp.variants.length > 0 ? sp.variants : [{ colorName: 'Standard', colorHex: '#cccccc' }];

        variants.forEach((v: any) => {
          const variantName = v.colorName;
          const variantHex = v.colorHex || '#cccccc';
          const qty = fbStocks[sp._id]?.stocks?.[currentStoreId]?.[variantName] || 0;

          if (!currentLiveStatus || qty > 0) {
            storeProducts.push({
              id: `${sp._id}___${variantName}`,
              productId: sp._id,
              name: sp.name,
              color: variantName,
              colorHex: variantHex,
              price: sp.price,
              // Foto warna yang dipilih; dikecilkan lewat CDN Sanity supaya katalog cepat tampil.
              image: (v.imageUrl || sp.imageUrl) ? `${v.imageUrl || sp.imageUrl}?w=600&auto=format&q=80` : null,
              stock: currentLiveStatus ? qty : 999
            });
          }
        });
      });
      setProducts(storeProducts);
      setCatalogError(false);
    } catch (error) {
      console.warn('Katalog gagal dimuat:', error);
      setCatalogError(true);
    }
  };

  const fetchData = async (uid: string) => {
    try {
      const configSnap = await getDoc(doc(db, "settings", "global_config"));
      const configData = configSnap.exists() ? configSnap.data() : null;
      const currentLiveStatus = configData?.isLive || false;
      setIsLiveMode(currentLiveStatus);
      if (configData?.taxRate) setTaxRate(configData.taxRate);
      setTierConfig({
        silver: configData?.silverThreshold || 10000000,
        platinum: configData?.platinumThreshold || 30000000,
      });

      const userDoc = await getDoc(doc(db, "users", uid));
      const userData = userDoc.data();
      const currentStoreId = userData?.storeId || 'gudang-utama';
      setUserStoreId(currentStoreId);

      // Kasir = user yang login; lanjutkan shift-nya yang masih terbuka.
      setActiveCashier({ id: uid, email: auth.currentUser?.email, ...userData });
      const shiftSnap = await getDocs(query(collection(db, 'pos_shifts'), where('storeId', '==', currentStoreId), where('cashierUid', '==', uid), where('status', '==', 'OPEN')));
      if (!shiftSnap.empty) setActiveShift({ id: shiftSnap.docs[0].id, ...shiftSnap.docs[0].data() });

      try { setParkedCarts(JSON.parse(localStorage.getItem(`pos_held_${currentStoreId}`) || '[]')); } catch { /* data rusak diabaikan */ }
      heldLoaded.current = true;

      await loadCatalog(currentStoreId, currentLiveStatus);
      fetch('/api/accurate/sync-stock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stale', maxAge: 2 }) })
        .then(r => r.json())
        .then(r => { if (r?.ran) loadCatalog(currentStoreId, currentLiveStatus); })
        .catch(() => {});
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  };

  // FUNGSI BUKA KASIR (OPEN SHIFT - CASHLESS)
  const handleOpenShift = async () => {
    setProcessing(true);
    try {
      const shiftData = {
        storeId: userStoreId,
        cashierUid: activeCashier.id,
        cashierName: activeCashier.fullName || activeCashier.firstName,
        startTime: new Date().toISOString(),
        midtransSales: 0,
        totalSales: 0,
        status: 'OPEN'
      };
      const docRef = await addDoc(collection(db, "pos_shifts"), shiftData);
      setActiveShift({ id: docRef.id, ...shiftData });
      PremiumAlert.fire({ title: 'Shift Dimulai', text: 'Mesin kasir berhasil dibuka. Selamat bekerja!', icon: 'success', timer: 2000 });
    } catch (error) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal membuka shift kasir.', icon: 'error' });
    } finally {
      setProcessing(false);
    }
  };

  const addToCart = (product: any) => {
    const existing = cart.find(item => item.id === product.id);
    if (existing) {
      if (isLiveMode && existing.quantity >= product.stock) return PremiumToast.fire({ icon: 'error', title: 'Stok fisik habis!' });
      setCart(cart.map(item => item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item));
    } else {
      setCart([...cart, { ...product, quantity: 1 }]);
    }
  };

  const updateQuantity = (id: string, delta: number) => {
    const item = cart.find(i => i.id === id);
    if (!item) return;
    const newQty = item.quantity + delta;
    if (newQty <= 0) setCart(cart.filter(i => i.id !== id));
    else if (isLiveMode && newQty > item.stock) PremiumToast.fire({ icon: 'error', title: 'Maksimal stok tercapai!' });
    else setCart(cart.map(i => i.id === id ? { ...i, quantity: newQty } : i));
  };

  // [+] Poin 6: Multi-SN Array Support untuk pembelian massal di POS
  const updateSN = (id: string, index: number, snValue: string) => {
    setCart(cart.map(i => {
      if (i.id === id) {
        const currentSNs = i.serialNumbers ? [...i.serialNumbers] : Array(i.quantity).fill('');
        currentSNs[index] = snValue.toUpperCase();
        return { ...i, serialNumbers: currentSNs };
      }
      return i;
    }));
  };

  const applyPromoOffline = async () => {
    if (!promoInput.trim()) return;
    setLoadingPromo(true);
    setPromoError('');
    const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);

    try {
      const promoRef = doc(db, "promos", promoInput.toUpperCase().trim());
      const promoSnap = await getDoc(promoRef);

      if (!promoSnap.exists()) {
        setPromoError("Voucher tidak terdaftar!");
        setAppliedPromo(null);
        return;
      }

      const pData = promoSnap.data();

      if (!pData.isActive) return setPromoError("Voucher sudah tidak aktif!");
      if (pData.expiryDate && new Date(pData.expiryDate) < new Date()) return setPromoError("Voucher ini sudah kedaluwarsa!");
      if (pData.usedCount >= pData.usageLimit) return setPromoError("Kuota pemakaian voucher habis!");
      if (!['OFFLINE', 'BOTH'].includes(pData.applicableTo)) return setPromoError("Voucher ini hanya berlaku untuk transaksi Online!");
      if (pData.storeIds && pData.storeIds.length > 0 && !pData.storeIds.includes(userStoreId)) return setPromoError("Voucher ini tidak berlaku di toko ini!");
      if (cartSubtotal < pData.minPurchase) return setPromoError(`Minimum belanja Rp ${pData.minPurchase.toLocaleString('id-ID')} belum terpenuhi!`);

      setAppliedPromo(pData);
      setPromoInput('');
    } catch (err) {
      setPromoError("Gagal cek voucher.");
    } finally {
      setLoadingPromo(false);
    }
  };

  const cartSubtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);

  // Voucher dicek ulang tiap keranjang berubah; poin dibatasi saldo dan total belanja.
  const promoActive = !!appliedPromo && cartSubtotal >= (appliedPromo.minPurchase || 0);
  let discountAmount = 0;
  if (promoActive) {
    if (appliedPromo.discountType === 'percentage') {
      const calc = cartSubtotal * (appliedPromo.discountValue / 100);
      discountAmount = appliedPromo.maxDiscount > 0 ? Math.min(calc, appliedPromo.maxDiscount) : calc;
    } else {
      discountAmount = appliedPromo.discountValue;
    }
    discountAmount = Math.min(cartSubtotal, Math.round(discountAmount));
  }

  const maxPoints = POINTS_REDEEM_ENABLED && selectedCustomer ? Math.max(0, Math.min(Number(selectedCustomer.bosePoints) || 0, Math.floor((cartSubtotal - discountAmount - 1) / 100))) : 0;
  const usedPoints = Math.min(Math.max(0, Math.floor(Number(pointsToUse) || 0)), maxPoints);
  const pointsDiscount = usedPoints * 100;
  const multiplier = selectedCustomerTier === 'PLATINUM ELITE' ? 2 : selectedCustomerTier === 'SILVER' ? 1.5 : 1;
  const pointsEarned = Math.floor((cartSubtotal / 10000) * multiplier);

  // Dibulatkan seperti gross_amount yang ditagih server ke Midtrans.
  const finalTotal = Math.round(Math.max(0, cartSubtotal - discountAmount - pointsDiscount));
  const taxIncluded = includedTax(finalTotal, taxRate);

  // TRANSAKSI CASHLESS (MIDTRANS ONLY)
  const handleCheckout = async () => {
    if (cart.length === 0) return alert("Keranjang kosong!");
    setProcessing(true);

    try {
      const finalName = selectedCustomer ? (selectedCustomer.fullName || `${selectedCustomer.firstName} ${selectedCustomer.lastName}`.trim()) : (searchCustomerInput || "Walk-in Customer");
      const finalEmail = selectedCustomer ? selectedCustomer.email : (guestEmail || "offline@store.local");

      const payloadAddress = { street: 'PEMBELIAN OFFLINE (POS)', city: userStoreId.replace(/-/g, ' ').toUpperCase(), zip: '-', phone: '-' };

      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`
        },
        body: JSON.stringify({
          cart: cart.map(c => ({ id: `${c.productId}-${c.color}`, name: c.name, color: c.color, price: c.price, quantity: c.quantity, image: c.image, serialNumbers: c.serialNumbers || Array(c.quantity).fill('') })),
          shippingCost: 0,
          discount: discountAmount,
          customerName: finalName,
          customerEmail: finalEmail,
          customerPhone: '-',
          address: payloadAddress,
          storeId: userStoreId,
          pointsUsed: usedPoints,
          pointsEarned: pointsEarned,
          customerId: selectedCustomer?.id || null,
          source: 'pos'
        })
      });

      const data = await response.json();

      if (response.ok && data.token) {
        const midtransOrderId = data.orderId;
        // Poin yang server beneran acc (dicocokkan ke saldo asli pelanggan) — dipakai
        // buat motong saldo & nyatet di order, bukan angka mentah dari input kasir,
        // biar catatan Firestore-nya selalu sinkron sama yang beneran di-charge.
        const verifiedPointsUsed = typeof data.verifiedPointsUsed === 'number' ? data.verifiedPointsUsed : usedPoints;
        // Yang dicatat = yang benar-benar ditagih (server bisa memangkas poin).
        const chargedTotal = Math.round(Math.max(0, cartSubtotal - discountAmount - verifiedPointsUsed * 100));

        if (selectedCustomer && verifiedPointsUsed > 0) {
          await updateDoc(doc(db, "users", selectedCustomer.id), {
            bosePoints: increment(-verifiedPointsUsed)
          });
        }

        await setDoc(doc(db, "orders", midtransOrderId), {
          orderId: midtransOrderId,
          customerName: finalName,
          customerEmail: finalEmail,
          storeId: userStoreId,
          items: cart.map((c: any) => ({ id: c.productId, name: c.name, color: c.color, price: c.price, quantity: c.quantity, image: c.image, serialNumbers: c.serialNumbers || Array(c.quantity).fill('') })),
          totalAmount: chargedTotal,
          shippingCost: 0,
          discount: discountAmount,
          promoCode: promoActive ? appliedPromo.code : null, // [+] Menyimpan kode promo untuk dipotong oleh Webhook Midtrans
          taxRate: taxRate,
          taxAmount: includedTax(chargedTotal, taxRate),
          pointsUsed: verifiedPointsUsed,
          pointsEarned: pointsEarned,
          paymentMethod: 'MIDTRANS (POS)',
          splitCashAmount: 0,
          status: 'PENDING',
          type: 'OFFLINE_POS',
          shiftId: activeShift?.id || null,
          cashier: activeCashier.fullName || activeCashier.firstName,
          createdAt: new Date().toISOString()
        });

        (window as any).snap.pay(data.token, {
          onSuccess: async function() {
            // Buka QC Unboxing panel — kasir + kustomer cek unit sebelum struk dicetak
            setQcPendingOrder({
              orderId: midtransOrderId,
              items: cart.map((c: any) => ({ ...c, serialNumbers: c.serialNumbers || [] })),
              customerEmail: finalEmail,
              customerId: selectedCustomer?.id || null,
            });
          },
          onPending: function() {
            PremiumAlert.fire({
              title: 'Menunggu Pembayaran',
              text: 'Menunggu pembayaran diselesaikan oleh kustomer melalui QRIS/EDC...',
              icon: 'info'
            }).then(() => {
              resetCartState();
              fetchData(auth.currentUser!.uid);
            });
          },
          onError: async function() {
            await PremiumAlert.fire({
              title: 'Pembayaran Gagal',
              text: 'Transaksi gagal diproses oleh Midtrans! Order otomatis dibatalkan.',
              icon: 'error'
            });
            await updateDoc(doc(db, "orders", midtransOrderId), {
              status: 'CANCELLED',
              cancelReason: 'Payment Failed / Error dari Mesin Kasir'
            });
            if (selectedCustomer && verifiedPointsUsed > 0) {
              await updateDoc(doc(db, "users", selectedCustomer.id), { bosePoints: increment(verifiedPointsUsed) });
            }
            resetCartState();
            fetchData(auth.currentUser!.uid);
          },
          onClose: async function() {
            const result = await PremiumConfirm.fire({
              title: 'Batalkan Transaksi?',
              html: 'Popup pembayaran ditutup.<br><br>Apakah Anda ingin <b>MEMBATALKAN</b> transaksi ini agar tidak nyepam di antrean order?',
              icon: 'warning',
              confirmButtonText: 'Ya, Batalkan Order',
              cancelButtonText: 'Simpan ke Antrean'
            });

            if (result.isConfirmed) {
              await updateDoc(doc(db, "orders", midtransOrderId), {
                status: 'CANCELLED',
                cancelReason: 'Dibatalkan Kasir (Menutup Popup Midtrans)'
              });
              if (selectedCustomer && verifiedPointsUsed > 0) {
                await updateDoc(doc(db, "users", selectedCustomer.id), { bosePoints: increment(verifiedPointsUsed) });
              }
              await PremiumAlert.fire({ title: 'Dibatalkan', text: 'Transaksi berhasil dibatalkan.', icon: 'success', timer: 2000 });
              resetCartState();
            } else {
              PremiumAlert.fire({ title: 'Masuk Antrean', text: 'Transaksi tersimpan di sistem dengan status PENDING.', icon: 'info', timer: 2000 });
              resetCartState();
            }
            fetchData(auth.currentUser!.uid);
          }
        });
      } else {
        alert(`Gagal membuat tagihan Midtrans: ${data.detail || data.error}`);
      }
    } catch (error) {
      alert("Gagal memproses transaksi offline.");
    } finally {
      setProcessing(false);
    }
  };

  // HANDLER QC UNBOXING: konfirmasi OK tanpa masalah
  const handleQCApprove = () => {
    if (!qcPendingOrder) return;
    window.open(`/receipt/${qcPendingOrder.orderId}`, '_blank', 'width=400,height=600');
    setQcPendingOrder(null);
    setQcSwapItemIdx(null);
    setQcNewSN('');
    resetCartState();
    fetchData(auth.currentUser!.uid);
  };

  // HANDLER QC UNBOXING: tukar unit cacat dengan unit pengganti dari stok
  const handleUnitSwap = async () => {
    if (!qcPendingOrder || qcSwapItemIdx === null || !qcNewSN.trim()) return;
    setQcProcessing(true);
    try {
      const swapItem = qcPendingOrder.items[qcSwapItemIdx];
      const oldSN: string = swapItem.serialNumbers?.[qcSnIdx] || '';
      // Dari keranjang ada productId; dari order tersimpan (redirect 3DS) id-nya yang productId.
      const productId: string = swapItem.productId || swapItem.id;
      const color: string = swapItem.color || 'Standard';

      // Notify Accurate: old SN → DENT_DAMAGED, new SN → SOLD (non-blocking)
      try {
        await fetch('/api/accurate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` },
          body: JSON.stringify({
            event: 'SN_SWAP_DENT',
            orderId: qcPendingOrder.orderId,
            storeId: userStoreId,
            productId,
            color,
            oldSn: oldSN,
            newSn: qcNewSN,
            notes: `Unit cacat diganti saat unboxing POS`,
          }),
        });
      } catch (e) { console.warn('[Accurate] SN swap notification failed (non-blocking):', e); }

      // Update order: ganti SN di items
      const orderRef = doc(db, 'orders', qcPendingOrder.orderId);
      const orderSnap = await getDoc(orderRef);
      if (orderSnap.exists()) {
        const orderItems: any[] = orderSnap.data()?.items || [];
        const updatedItems = orderItems.map((item: any, idx: number) => {
          if (idx === qcSwapItemIdx) {
            const sns = [...(item.serialNumbers || [])];
            sns[qcSnIdx] = qcNewSN;
            return { ...item, serialNumbers: sns };
          }
          return item;
        });
        await updateDoc(orderRef, {
          items: updatedItems,
          snSwapNote: `SN "${oldSN || '-'}" ditukar dengan "${qcNewSN}" oleh kasir saat unboxing.`,
        });
      }

      // Update customer_units jika member (ganti SN lama → baru)
      if (qcPendingOrder.customerId && oldSN) {
        const cuQ = query(
          collection(db, 'customer_units'),
          where('userId', '==', qcPendingOrder.customerId),
          where('orderId', '==', qcPendingOrder.orderId),
          where('sn', '==', oldSN)
        );
        const cuSnap = await getDocs(cuQ);
        if (!cuSnap.empty) {
          await updateDoc(cuSnap.docs[0].ref, {
            sn: qcNewSN,
            snSwapNote: `Ditukar saat unboxing POS dari ${oldSN}`,
          });
        }
      }

      await PremiumAlert.fire({
        title: 'Tukar Unit Berhasil',
        html: `SN lama <b>${escapeHtml(oldSN || '-')}</b> → DENT_DAMAGED<br>SN baru <b>${escapeHtml(qcNewSN)}</b> → diserahkan ke kustomer`,
        icon: 'success',
        timer: 3000,
        showConfirmButton: false,
      });

      window.open(`/receipt/${qcPendingOrder.orderId}`, '_blank', 'width=400,height=600');
      setQcPendingOrder(null);
      setQcSwapItemIdx(null);
      setQcNewSN('');
      resetCartState();
      fetchData(auth.currentUser!.uid);
    } catch {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal menukar unit. Coba lagi.', icon: 'error' });
    } finally {
      setQcProcessing(false);
    }
  };

  const filteredProducts = products.filter(p =>
    p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    p.color.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // Setelah 3DS redirect: tunggu data selesai load, lalu fetch order & trigger QC
  useEffect(() => {
    if (!paymentDoneOrderId || paymentDoneOrderId === 'UNKNOWN' || loading) return;
    (async () => {
      try {
        const orderSnap = await getDoc(doc(db, 'orders', paymentDoneOrderId));
        if (!orderSnap.exists()) return;
        const order = orderSnap.data();
        setQcPendingOrder({
          orderId: paymentDoneOrderId,
          items: (order.items || []).map((item: any) => ({ ...item, serialNumbers: item.serialNumbers || [] })),
          customerEmail: order.customerEmail || '',
          customerId: order.customerId || null,
        });
        setPaymentDoneOrderId(null);
      } catch {
        // Fallback: biarkan modal simple tetap tampil kalau fetch gagal
      }
    })();
  }, [paymentDoneOrderId, loading]);

  const handleScan = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const scanned = scannerInput.toUpperCase().trim();
    setScannerInput('');
    if (!scanned) return;
    if (cart.some(c => (c.serialNumbers || []).includes(scanned))) { PremiumToast.fire({ icon: 'error', title: 'SN sudah ada di keranjang!' }); return; }
    let filled = false;
    const updated = cart.map(item => {
      if (filled) return item;
      const sns = Array.from({ length: item.quantity }, (_, i) => item.serialNumbers?.[i] || '');
      const empty = sns.findIndex((x: string) => !x.trim());
      if (empty < 0) return item;
      sns[empty] = scanned;
      filled = true;
      PremiumToast.fire({ icon: 'success', title: `SN untuk ${item.name} (unit ${empty + 1}) terisi` });
      return { ...item, serialNumbers: sns };
    });
    if (filled) setCart(updated);
    else PremiumToast.fire({ icon: 'warning', title: cart.length === 0 ? 'Tambahkan produk dulu.' : 'Semua slot SN sudah terisi.' });
  };

  const handleCloseShift = async () => {
    setClosingShift(true);
    try {
      await updateDoc(doc(db, 'pos_shifts', activeShift.id), { status: 'CLOSED', endTime: new Date().toISOString() });
      await PremiumAlert.fire({ title: 'Shift Ditutup (Z-Report)', html: 'Data penjualan berhasil direkap.', icon: 'success', confirmButtonText: 'Cetak Z-Report' });
      window.open(`/zreport/${activeShift.id}`, '_blank', 'width=400,height=600');
      setActiveShift(null);
      setShowCloseShiftModal(false);
    } catch {
      PremiumAlert.fire({ title: 'Error', text: 'Gagal menutup shift.', icon: 'error' });
    } finally {
      setClosingShift(false);
    }
  };

  if (loading || !activeCashier) return (
    <div className={`${posFont.variable} pos-glass flex h-screen items-center justify-center`}>
      <p className="text-sm text-slate-500">{loading ? 'Menyiapkan kasir...' : 'Gagal memuat data kasir. Muat ulang halaman.'}</p>
    </div>
  );

  if (!activeShift) {
    return (
      <div className={`${posFont.variable} pos-glass h-screen flex items-center justify-center p-4`}>
        <div className="w-full max-w-sm text-center rounded-[28px] bg-white/60 backdrop-blur-xl border border-white shadow-[0_20px_60px_rgba(15,23,42,0.1)] p-8">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-4"><Monitor size={26} /></div>
          <p className="text-lg font-semibold">Buka shift kasir</p>
          <p className="text-sm text-slate-500 mb-6">{activeCashier.fullName || activeCashier.firstName || activeCashier.email} · {userStoreId.replace(/-/g, ' ')}</p>
          <button onClick={handleOpenShift} disabled={processing} className="w-full h-12 rounded-2xl bg-blue-600 text-white font-semibold disabled:opacity-40">{processing ? 'Membuka...' : 'Buka shift'}</button>
        </div>
      </div>
    );
  }

  // Satu kartu per produk; warna dipilih di kartunya.
  const productGroups = Array.from(
    filteredProducts.reduce((m: Map<string, any[]>, p) => m.set(p.productId, [...(m.get(p.productId) || []), p]), new Map<string, any[]>()).values()
  );
  const cashierName = activeCashier.fullName || activeCashier.firstName || activeCashier.email || 'Kasir';
  const storeLabel = userStoreId.replace(/-/g, ' ');
  const glass = 'bg-white/35 backdrop-blur-2xl border border-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_10px_34px_rgba(15,23,42,0.08)]';
  const field = 'w-full h-11 px-3.5 rounded-xl border border-black/[0.07] bg-white/70 text-sm outline-none focus:border-blue-500 focus:bg-white';
  const pill = 'h-10 px-4 rounded-full text-sm font-semibold transition active:scale-95 disabled:opacity-40';
  const sheet = 'w-full max-w-lg rounded-[28px] bg-white/90 backdrop-blur-2xl border border-white shadow-[0_30px_80px_rgba(15,23,42,0.25)] overflow-hidden';
  const backdrop = 'fixed inset-0 flex items-center justify-center p-4 bg-slate-900/20 backdrop-blur-md';

  return (
    <div className={`${posFont.variable} pos-glass flex h-screen overflow-hidden gap-3 p-3 text-slate-900`}>
      {/* KATALOG */}
      <div className="flex-1 min-w-0 flex flex-col gap-3">
        <div className={`${glass} rounded-3xl px-4 py-3 flex items-center gap-3 flex-wrap`}>
          <div className="mr-1">
            <p className="text-base font-semibold leading-tight">Kasir Toko</p>
            <p className="text-xs text-slate-500 capitalize">{storeLabel} · {cashierName}</p>
          </div>
          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${isLiveMode ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>{isLiveMode ? 'Live' : 'Demo · stok tidak dikurangi'}</span>
          <div className="relative flex-1 min-w-[160px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="text" placeholder="Cari produk atau warna" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={`${field} !pl-9`} />
          </div>
          <input
            type="text"
            autoFocus
            placeholder="Scan SN unit"
            value={scannerInput}
            onChange={e => setScannerInput(e.target.value)}
            onKeyDown={handleScan}
            className={`${field} !w-48 uppercase`}
          />
          <button onClick={() => setShowParkedModal(true)} className={`${pill} bg-white/70 border border-black/[0.07] flex items-center gap-1.5`}>
            <PauseCircle size={15} /> Ditahan{parkedCarts.length > 0 && <span className="px-1.5 rounded-full bg-amber-400 text-xs">{parkedCarts.length}</span>}
          </button>
          <button onClick={() => setShowCloseShiftModal(true)} className={`${pill} bg-rose-50 border border-rose-200 text-rose-700`}>Tutup shift</button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {productGroups.length === 0 ? (
            <p className="text-center text-sm text-slate-500 py-20">{catalogError ? 'Katalog gagal dimuat. Cek koneksi lalu muat ulang halaman.' : products.length === 0 ? 'Memuat katalog...' : 'Produk tidak ditemukan'}</p>
          ) : (
            <div className="grid gap-4 p-1 grid-cols-[repeat(auto-fill,minmax(230px,1fr))]">
              {productGroups.map(variants => {
                const p = variants.find(v => v.id === variantPick[variants[0].productId]) || variants[0];
                const empty = isLiveMode && p.stock <= 0;
                const inCart = cart.filter(c => c.productId === p.productId).reduce((n, c) => n + c.quantity, 0);
                return (
                  <div key={p.productId} className={`group relative rounded-[28px] bg-white/40 backdrop-blur-xl border shadow-[0_10px_30px_rgba(15,23,42,0.07)] overflow-hidden flex flex-col transition hover:shadow-[0_18px_44px_rgba(15,23,42,0.13)] ${inCart ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-white/90'}`}>
                    <button onClick={() => addToCart(p)} disabled={empty} aria-label={`Tambah ${p.name} ${p.color}`} className="relative aspect-square w-full bg-white/30 disabled:opacity-40">
                      {p.image
                        ? <img src={p.image} alt={p.name} loading="lazy" className="absolute inset-0 w-full h-full object-contain p-3 mix-blend-multiply transition duration-300 group-hover:scale-[1.04]" />
                        : <Package size={40} className="m-auto text-slate-300" />}
                    </button>
                    {inCart > 0 && <span className="absolute top-3 right-3 min-w-7 h-7 px-2 rounded-full bg-blue-600 text-white text-xs font-semibold flex items-center justify-center pointer-events-none">{inCart}</span>}
                    {isLiveMode && p.stock <= 2 && <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold pointer-events-none">{p.stock <= 0 ? 'Habis' : `Sisa ${p.stock}`}</span>}
                    <div className="p-4 pt-2 flex flex-col gap-2 flex-1 border-t border-white/70">
                      <p className="text-[15px] font-semibold leading-snug line-clamp-2 min-h-[42px]">{p.name.replace(/^Bose\s+/i, '')}</p>
                      <div className="flex items-center gap-1.5 min-h-[22px]">
                        {variants.length > 1 && variants.map(v => (
                          <button key={v.id} onClick={() => setVariantPick(x => ({ ...x, [v.productId]: v.id }))} title={v.color} aria-label={`Warna ${v.color}`} className={`w-[18px] h-[18px] shrink-0 rounded-full border border-black/15 ${v.id === p.id ? 'ring-2 ring-blue-500 ring-offset-2' : ''}`} style={{ backgroundColor: v.colorHex }} />
                        ))}
                      </div>
                      <p className="text-xs text-slate-500 truncate">{p.color}{isLiveMode ? ` · stok ${p.stock}` : ''}</p>
                      <div className="mt-auto flex items-center justify-between gap-2">
                        <p className="text-lg font-semibold tabular-nums">Rp {Number(p.price || 0).toLocaleString('id-ID')}</p>
                        <button onClick={() => addToCart(p)} disabled={empty} aria-label={`Tambah ${p.name} ${p.color}`} className="w-11 h-11 shrink-0 rounded-full bg-blue-600 text-white flex items-center justify-center active:scale-95 disabled:opacity-30"><Plus size={19} /></button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* KERANJANG */}
      <div className={`${glass} rounded-3xl w-[380px] xl:w-[420px] shrink-0 flex flex-col overflow-hidden`}>
        <div className="px-4 py-3 border-b border-black/[0.06] flex items-center justify-between">
          <p className="font-semibold">Keranjang{cart.length > 0 ? ` · ${cart.reduce((n, i) => n + i.quantity, 0)} unit` : ''}</p>
          <div className="flex gap-1.5">
            <button onClick={handleHoldCart} title="Tahan transaksi" aria-label="Tahan transaksi" className="w-9 h-9 rounded-full bg-white/70 border border-black/[0.07] flex items-center justify-center"><PauseCircle size={15} /></button>
            <button onClick={resetCartState} title="Kosongkan keranjang" aria-label="Kosongkan keranjang" className="w-9 h-9 rounded-full bg-white/70 border border-black/[0.07] flex items-center justify-center text-rose-600"><Trash2 size={15} /></button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400">
              <ShoppingCart size={34} />
              <p className="text-sm">Pilih produk untuk mulai</p>
            </div>
          ) : cart.map(item => (
            <div key={item.id} className="rounded-2xl bg-white/45 border border-white/80 p-3 space-y-2">
              <div className="flex justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{item.name}</p>
                  <p className="text-xs text-slate-500">{item.color} · Rp {item.price.toLocaleString('id-ID')}</p>
                </div>
                <p className="text-sm font-semibold tabular-nums shrink-0">Rp {(item.price * item.quantity).toLocaleString('id-ID')}</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => updateQuantity(item.id, -1)} aria-label="Kurangi" className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center"><Minus size={14} /></button>
                <span className="w-6 text-center text-sm font-semibold tabular-nums">{item.quantity}</span>
                <button onClick={() => updateQuantity(item.id, 1)} aria-label="Tambah" className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center"><Plus size={14} /></button>
              </div>
              {Array.from({ length: item.quantity }).map((_, i) => (
                <input key={i} type="text" placeholder={`SN unit ${i + 1}`} value={item.serialNumbers?.[i] || ''} onChange={e => updateSN(item.id, i, e.target.value)} className={`${field} !h-9 uppercase font-mono text-xs`} />
              ))}
            </div>
          ))}
        </div>

        <div className="border-t border-black/[0.06] p-3 space-y-2 max-h-[55%] overflow-y-auto shrink-0">
          <div className="relative">
            <input
              type="text"
              placeholder="Nama pelanggan atau member"
              value={searchCustomerInput}
              onChange={e => { setSearchCustomerInput(e.target.value); setSelectedCustomer(null); setPointsToUse(''); setShowCustomerSuggestions(true); }}
              onFocus={() => setShowCustomerSuggestions(true)}
              onBlur={() => setTimeout(() => setShowCustomerSuggestions(false), 200)}
              className={`${field} ${selectedCustomer ? '!border-emerald-300 !bg-emerald-50' : ''}`}
            />
            {showCustomerSuggestions && searchCustomerInput.trim().length > 0 && !selectedCustomer && (
              <ul className="absolute bottom-[calc(100%+4px)] left-0 w-full max-h-56 overflow-y-auto z-50 rounded-2xl bg-white border border-black/10 shadow-xl">
                {customersList.filter(c => (c.fullName || `${c.firstName} ${c.lastName}`).toLowerCase().includes(searchCustomerInput.toLowerCase())).slice(0, 5).map(c => {
                  const name = c.fullName || `${c.firstName} ${c.lastName}`.trim();
                  return (
                    <li key={c.id} onMouseDown={() => { setSelectedCustomer(c); setSearchCustomerInput(name); setShowCustomerSuggestions(false); setGuestEmail(''); }} className="px-3 py-2.5 cursor-pointer hover:bg-slate-50 border-b border-black/5">
                      <p className="text-sm font-semibold">{name}</p>
                      <p className="text-xs text-slate-500">Member · {c.email}</p>
                    </li>
                  );
                })}
                <li onMouseDown={() => setShowCustomerSuggestions(false)} className="px-3 py-2.5 cursor-pointer hover:bg-slate-50 text-sm text-slate-600">Lanjut sebagai tamu</li>
              </ul>
            )}
          </div>

          {POINTS_REDEEM_ENABLED && selectedCustomer && (
            <div className="rounded-2xl bg-blue-50/80 border border-blue-100 p-3 text-xs space-y-2">
              <p>Poin tersedia <b className="tabular-nums">{selectedCustomer.bosePoints || 0}</b> · dapat +{pointsEarned}</p>
              {maxPoints > 0 && (
                <div className="flex gap-2">
                  <input type="number" min={0} max={maxPoints} value={pointsToUse} onChange={e => setPointsToUse(e.target.value === '' ? '' : Math.min(maxPoints, Math.max(0, Math.floor(Number(e.target.value)))))} placeholder="Poin dipakai" className={`${field} !h-9`} />
                  <button onClick={() => setPointsToUse(maxPoints)} className={`${pill} !h-9 bg-white border border-black/10`}>Maks</button>
                </div>
              )}
            </div>
          )}

          {!selectedCustomer && searchCustomerInput.trim().length > 0 && (
            <input type="email" placeholder="Email untuk struk (opsional)" value={guestEmail} onChange={e => setGuestEmail(e.target.value)} className={field} />
          )}

          {!appliedPromo ? (
            <div>
              <div className="flex gap-2">
                <input value={promoInput} onChange={e => setPromoInput(e.target.value.toUpperCase())} placeholder="Kode voucher" className={`${field} uppercase`} />
                <button onClick={applyPromoOffline} disabled={loadingPromo || !promoInput} className={`${pill} !h-11 bg-white border border-black/10`}>{loadingPromo ? '...' : 'Pakai'}</button>
              </div>
              {promoError && <p className="text-xs text-rose-600 mt-1">{promoError}</p>}
            </div>
          ) : (
            <div className={`flex items-center justify-between rounded-2xl px-3 py-2 text-sm border ${promoActive ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
              <span className="flex items-center gap-1.5"><Tag size={14} /> {appliedPromo.code}{promoActive ? '' : ` · belum mencapai minimum Rp ${Number(appliedPromo.minPurchase || 0).toLocaleString('id-ID')}`}</span>
              <button onClick={() => setAppliedPromo(null)} aria-label="Lepas voucher"><X size={15} /></button>
            </div>
          )}

          <div className="text-sm space-y-1 pt-1 tabular-nums">
            <div className="flex justify-between text-slate-500"><span>Subtotal</span><span>Rp {cartSubtotal.toLocaleString('id-ID')}</span></div>
            {discountAmount > 0 && <div className="flex justify-between text-emerald-700"><span>Voucher</span><span>- Rp {discountAmount.toLocaleString('id-ID')}</span></div>}
            {pointsDiscount > 0 && <div className="flex justify-between text-blue-700"><span>Poin</span><span>- Rp {pointsDiscount.toLocaleString('id-ID')}</span></div>}
            {taxIncluded > 0 && <div className="flex justify-between text-slate-400 text-xs"><span>Sudah termasuk PPN {taxRate}%</span><span>Rp {taxIncluded.toLocaleString('id-ID')}</span></div>}
            <div className="flex justify-between items-baseline pt-1"><span className="font-semibold">Total</span><span className="text-2xl font-semibold">Rp {finalTotal.toLocaleString('id-ID')}</span></div>
          </div>
          <button onClick={() => handleCheckout()} disabled={processing || cart.length === 0} className="w-full h-14 rounded-2xl bg-blue-600 text-white font-semibold flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-40">
            <WalletCards size={18} /> {processing ? 'Memproses...' : 'Bayar QRIS / EDC'}
          </button>
        </div>
      </div>

      {showCloseShiftModal && (
        <div className={`${backdrop} z-[100]`}>
          <div className={`${sheet} !max-w-md p-6 text-center`}>
            <p className="text-lg font-semibold">Akhiri shift</p>
            <p className="text-xs text-slate-500">{cashierName}</p>
            <p className="text-3xl font-semibold tabular-nums mt-5">Rp {activeShift?.totalSales?.toLocaleString('id-ID') || 0}</p>
            <p className="text-xs text-slate-500 mb-5">Total penjualan shift ini</p>
            <button onClick={handleCloseShift} disabled={closingShift} className="w-full h-12 rounded-2xl bg-blue-600 text-white font-semibold disabled:opacity-40">{closingShift ? 'Merekap...' : 'Tutup & cetak laporan'}</button>
            <button onClick={() => setShowCloseShiftModal(false)} className="mt-3 text-sm text-slate-500">Batal</button>
          </div>
        </div>
      )}

      {qcPendingOrder && (
        <div className={`${backdrop} z-[200]`}>
          <div className={`${sheet} p-6`}>
            <p className="text-lg font-semibold">Cek unit bersama pelanggan</p>
            <p className="text-xs text-slate-500 mb-4">Order {qcPendingOrder.orderId}</p>
            {qcSwapItemIdx === null ? (
              <>
                <div className="space-y-2 mb-4 max-h-[40vh] overflow-y-auto">
                  {qcPendingOrder.items.map((item: any, idx: number) => (
                    <div key={idx} className="flex items-center gap-3 p-3 rounded-2xl bg-white border border-black/[0.06]">
                      {item.image && <img src={item.image} alt={item.name} className="w-12 h-12 object-contain shrink-0" />}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold truncate">{item.name}</p>
                        <p className="text-xs text-slate-500">{item.color} · Qty {item.quantity}</p>
                        <p className="text-xs font-mono text-slate-400">SN {item.serialNumbers?.filter(Boolean).join(', ') || '-'}</p>
                      </div>
                      <button onClick={() => { setQcSwapItemIdx(idx); setQcSnIdx(0); }} className={`${pill} !h-9 bg-rose-50 border border-rose-200 text-rose-700`}>Ada masalah</button>
                    </div>
                  ))}
                </div>
                <button onClick={handleQCApprove} className="w-full h-12 rounded-2xl bg-blue-600 text-white font-semibold flex items-center justify-center gap-2"><CheckCircle size={18} /> Semua OK, cetak struk</button>
              </>
            ) : (
              <>
                <button onClick={() => { setQcSwapItemIdx(null); setQcNewSN(''); }} className="text-sm text-slate-500 mb-3">&larr; Kembali</button>
                <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3 mb-3 text-sm">
                  <p className="font-semibold">{qcPendingOrder.items[qcSwapItemIdx]?.name}</p>
                  <p className="text-rose-700 text-xs">SN lama {qcPendingOrder.items[qcSwapItemIdx]?.serialNumbers?.[qcSnIdx] || 'tidak ada'} · akan ditandai DENT_DAMAGED</p>
                </div>
                {(qcPendingOrder.items[qcSwapItemIdx]?.quantity || 1) > 1 && (
                  <select value={qcSnIdx} onChange={e => setQcSnIdx(Number(e.target.value))} className={`${field} mb-3`} aria-label="Unit yang ditukar">
                    {Array.from({ length: qcPendingOrder.items[qcSwapItemIdx].quantity }).map((_, i) => (
                      <option key={i} value={i}>Unit {i + 1} · SN {qcPendingOrder.items[qcSwapItemIdx]?.serialNumbers?.[i] || 'belum diisi'}</option>
                    ))}
                  </select>
                )}
                <input type="text" value={qcNewSN} onChange={e => setQcNewSN(e.target.value.toUpperCase())} placeholder="SN unit pengganti" autoFocus className={`${field} uppercase font-mono mb-3`} />
                <button onClick={handleUnitSwap} disabled={!qcNewSN.trim() || qcProcessing} className="w-full h-12 rounded-2xl bg-amber-500 text-white font-semibold disabled:opacity-40">{qcProcessing ? 'Memproses...' : 'Tukar unit'}</button>
              </>
            )}
          </div>
        </div>
      )}

      {showParkedModal && (
        <div className={`${backdrop} z-[100]`}>
          <div className={`${sheet} p-6`}>
            <div className="flex justify-between items-center mb-4">
              <p className="text-lg font-semibold">Transaksi ditahan</p>
              <button onClick={() => setShowParkedModal(false)} aria-label="Tutup" className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center"><X size={16} /></button>
            </div>
            <div className="space-y-2 max-h-[60vh] overflow-y-auto">
              {parkedCarts.length === 0 && <p className="text-sm text-slate-500 text-center py-8">Tidak ada transaksi yang ditahan</p>}
              {parkedCarts.map(p => (
                <div key={p.id} className="p-3 rounded-2xl bg-white border border-black/[0.06] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{p.customer ? p.customer.fullName || p.customer.firstName : p.guestEmail || 'Pelanggan walk-in'}</p>
                    <p className="text-xs text-slate-500">{new Date(p.timestamp).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · {p.cart.length} produk · Rp {p.total.toLocaleString('id-ID')}</p>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <button onClick={() => setParkedCarts(parkedCarts.filter(x => x.id !== p.id))} aria-label="Hapus" className="w-9 h-9 rounded-full bg-slate-100 text-rose-600 flex items-center justify-center"><Trash2 size={14} /></button>
                    <button onClick={() => handleResumeCart(p)} className={`${pill} !h-9 bg-blue-600 text-white flex items-center gap-1`}><PlayCircle size={14} /> Lanjut</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {paymentDoneOrderId && (
        <div className={`${backdrop} z-[300]`}>
          <div className={`${sheet} !max-w-md p-8 text-center`}>
            <CheckCircle size={40} className="text-emerald-500 mx-auto mb-3" />
            <p className="text-lg font-semibold">Pembayaran berhasil</p>
            <p className="font-mono text-sm mb-4">{paymentDoneOrderId}</p>
            <button onClick={() => window.open(`/receipt/${paymentDoneOrderId}`, '_blank', 'width=400,height=600')} className="w-full h-12 rounded-2xl bg-blue-600 text-white font-semibold flex items-center justify-center gap-2"><Printer size={16} /> Cetak struk</button>
            <button onClick={() => setPaymentDoneOrderId(null)} className="mt-3 text-sm text-slate-500">Kembali ke kasir</button>
          </div>
        </div>
      )}
    </div>
  );
}
