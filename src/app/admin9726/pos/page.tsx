"use client";

import { includedTax } from '@/lib/orderAmounts';
import { useEffect, useRef, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { doc, getDoc, getDocs, collection, setDoc, query, where, increment, updateDoc, addDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { PremiumAlert, PremiumConfirm, PremiumToast } from '@/lib/premiumAlert';
import { useRouter } from 'next/navigation';
import { createClient } from 'next-sanity';
import { Monitor, ShoppingCart, Plus, Minus, Search, Tag, X, CheckCircle, PauseCircle, PlayCircle, Trash2, WalletCards, Printer, ChevronLeft, ChevronRight, Sun, Moon, Package, Maximize2, Minimize2 } from 'lucide-react';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

export default function AdminPOS() {
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [products, setProducts] = useState<any[]>([]);
  const [cart, setCart] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState('');

  const [userStoreId, setUserStoreId] = useState('');

  // STATE TERMINAL KASIR (SISTEM PIN)
  const [activeCashier, setActiveCashier] = useState<any>(null);
  const [enteredPin, setEnteredPin] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);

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
  const [qcProcessing, setQcProcessing] = useState(false);

  // HERO SPOTLIGHT STATE
  const [activeProductIndex, setActiveProductIndex] = useState(0);

  // THEME STATE
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  // CART EXPAND STATE
  const [isCartExpanded, setIsCartExpanded] = useState(false);

  const isDark = theme === 'dark';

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

    setParkedCarts(parkedCarts.filter(p => p.id !== parked.id));
    setShowParkedModal(false);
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

// 4. Ambil Katalog Sanity & Stok Firebase — stok disegarkan dulu dari Accurate (maks 10 detik)
      await Promise.race([
        fetch('/api/accurate/sync-stock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stale', maxAge: 2 }) }).catch(() => null),
        new Promise((r) => setTimeout(r, 10000)),
      ]);
      const sanityProducts = await sanityClient.fetch(`*[_type == "product"] { _id, name, price, "imageUrl": images[0].asset->url, variants[]{ colorName, colorHex } }`);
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
              image: sp.imageUrl,
              stock: currentLiveStatus ? qty : 999
            });
          }
        });
      });
      setProducts(storeProducts);

      // Restore sesi kasir dari sessionStorage (tab switch / navigasi tanpa logout)
      const savedCashier = sessionStorage.getItem('pos_cashier');
      if (savedCashier) {
        try {
          const cashierData = JSON.parse(savedCashier);
          setActiveCashier(cashierData);
          const shiftQ = query(
            collection(db, 'pos_shifts'),
            where('storeId', '==', currentStoreId),
            where('cashierUid', '==', cashierData.id),
            where('status', '==', 'OPEN')
          );
          const shiftSnap = await getDocs(shiftQ);
          if (!shiftSnap.empty) {
            setActiveShift({ id: shiftSnap.docs[0].id, ...shiftSnap.docs[0].data() });
          }
        } catch {
          sessionStorage.removeItem('pos_cashier');
        }
      }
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

  let discountAmount = 0;
  if (appliedPromo) {
    if (appliedPromo.discountType === 'percentage') {
      const calc = cartSubtotal * (appliedPromo.discountValue / 100);
      discountAmount = appliedPromo.maxDiscount > 0 ? Math.min(calc, appliedPromo.maxDiscount) : calc;
    } else {
      discountAmount = appliedPromo.discountValue;
    }
  }

  const pointsDiscount = Number(pointsToUse) * 100;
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
          pointsUsed: Number(pointsToUse),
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
        const verifiedPointsUsed = typeof data.verifiedPointsUsed === 'number' ? data.verifiedPointsUsed : Number(pointsToUse);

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
          totalAmount: finalTotal,
          shippingCost: 0,
          discount: discountAmount,
          promoCode: appliedPromo ? appliedPromo.code : null, // [+] Menyimpan kode promo untuk dipotong oleh Webhook Midtrans
          taxRate: taxRate,
          taxAmount: taxIncluded,
          pointsUsed: verifiedPointsUsed,
          pointsEarned: pointsEarned,
          paymentMethod: 'MIDTRANS (POS)',
          splitCashAmount: 0,
          status: 'PENDING',
          type: 'OFFLINE_POS',
          cashier: activeCashier.fullName || activeCashier.firstName,
          createdAt: new Date().toISOString()
        });

        (window as any).snap.pay(data.token, {
          onSuccess: async function() {
            if (activeShift) {
              await updateDoc(doc(db, "pos_shifts", activeShift.id), {
                midtransSales: increment(finalTotal),
                totalSales: increment(finalTotal)
              });
              setActiveShift((prev: any) => ({
                ...prev,
                midtransSales: prev.midtransSales + finalTotal,
                totalSales: prev.totalSales + finalTotal
              }));
            }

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
              if (selectedCustomer && verifiedPointsUsed > 0) {
                await updateDoc(doc(db, "users", selectedCustomer.id), { bosePoints: increment(verifiedPointsUsed) });
              }
              PremiumAlert.fire({ title: 'Masuk Antrean', text: 'Transaksi tersimpan di sistem dengan status PENDING.', icon: 'info', timer: 2000 });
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
      const oldSN: string = swapItem.serialNumbers?.[0] || '';
      const productId: string = swapItem.productId;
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
            sns[0] = qcNewSN;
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
        html: `SN lama <b>${oldSN || '-'}</b> → DENT_DAMAGED<br>SN baru <b>${qcNewSN}</b> → diserahkan ke kustomer`,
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

  // Clamp activeProductIndex when filteredProducts changes
  const clampedIndex = filteredProducts.length > 0
    ? Math.min(activeProductIndex, filteredProducts.length - 1)
    : 0;
  const heroProduct = filteredProducts[clampedIndex] || null;

  // Carousel shows one card per unique product (deduplicated by productId)
  const carouselProducts = filteredProducts.reduce((acc: any[], p) => {
    if (!acc.find(a => a.productId === p.productId)) acc.push(p);
    return acc;
  }, []);
  const activeCarouselIdx = Math.max(0, carouselProducts.findIndex(
    p => p.productId === heroProduct?.productId
  ));

  const goToPrev = () => setActiveProductIndex(i => Math.max(0, i - 1));
  const goToNext = () => setActiveProductIndex(i => Math.min(filteredProducts.length - 1, i + 1));

  // Auto-advance through unique products in carousel
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (carouselProducts.length <= 1) return;
    const timer = setInterval(() => {
      setActiveProductIndex(() => {
        const nextCarouselIdx = (activeCarouselIdx + 1) % carouselProducts.length;
        const nextProduct = carouselProducts[nextCarouselIdx];
        return filteredProducts.findIndex(p => p.productId === nextProduct?.productId);
      });
    }, 2800);
    return () => clearInterval(timer);
  }, [activeCarouselIdx, carouselProducts.length]);

  // Esc to collapse expanded cart
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setIsCartExpanded(false); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Auto-expand when cart has more than 2 items
  useEffect(() => {
    if (cart.length > 2) setIsCartExpanded(true);
  }, [cart.length]);

  // Setelah 3DS redirect: tunggu data selesai load, lalu fetch order & trigger QC
  useEffect(() => {
    if (!paymentDoneOrderId || paymentDoneOrderId === 'UNKNOWN' || loading) return;
    (async () => {
      try {
        const orderSnap = await getDoc(doc(db, 'orders', paymentDoneOrderId));
        if (!orderSnap.exists()) return;
        const order = orderSnap.data();
        if (activeShift) {
          await updateDoc(doc(db, 'pos_shifts', activeShift.id), {
            midtransSales: increment(order.totalAmount || 0),
            totalSales: increment(order.totalAmount || 0),
          });
          setActiveShift((prev: any) => ({
            ...prev,
            midtransSales: (prev.midtransSales || 0) + (order.totalAmount || 0),
            totalSales: (prev.totalSales || 0) + (order.totalAmount || 0),
          }));
        }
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

  if (loading) return (
    <div className="flex h-screen items-center justify-center bg-[#0a0a0f]">
      <p className="text-white/40 font-black uppercase tracking-[0.2em] text-[11px] animate-pulse">Menyiapkan Mesin Kasir...</p>
    </div>
  );

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (enteredPin.length < 5) return PremiumAlert.fire({title: 'Invalid', text: 'Masukkan 5 angka PIN.', icon: 'warning'});
    setVerifyingPin(true);
    try {
      const q = query(collection(db, "users"), where("storeId", "==", userStoreId), where("posPin", "==", enteredPin));
      const snap = await getDocs(q);
      if (snap.empty) {
        PremiumAlert.fire({title: 'Akses Ditolak', text: 'PIN tidak dikenali di cabang ini.', icon: 'error'});
      } else {
        const cashierData = { id: snap.docs[0].id, ...snap.docs[0].data() };
        setActiveCashier(cashierData);
        sessionStorage.setItem('pos_cashier', JSON.stringify(cashierData));
        setEnteredPin('');

        const shiftQ = query(collection(db, "pos_shifts"), where("storeId", "==", userStoreId), where("cashierUid", "==", cashierData.id), where("status", "==", "OPEN"));
        const shiftSnap = await getDocs(shiftQ);
        if (!shiftSnap.empty) {
          setActiveShift({ id: shiftSnap.docs[0].id, ...shiftSnap.docs[0].data() });
        }
      }
    } catch (err) { console.error(err); } finally { setVerifyingPin(false); }
  };

  // LAYAR LOGIN PIN KASIR
  if (!activeCashier) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#0a0a0f]">
        <div className="w-full max-w-sm text-center">
          {/* Branding */}
          <div className="mb-10">
            <p className="text-[10px] font-black uppercase tracking-[0.4em] text-white/30 mb-3">Bose Indonesia</p>
            <h1 className="text-4xl font-black text-white tracking-tighter">POS Terminal</h1>
            <p className="text-white/40 text-sm font-medium mt-2">Masukkan PIN Kasir Anda</p>
          </div>

          {/* PIN dots display */}
          <div className="flex justify-center gap-3 mb-8">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className={`w-4 h-4 rounded-full border-2 transition-all duration-200 ${
                  i < enteredPin.length
                    ? 'bg-white border-white scale-110'
                    : 'bg-transparent border-white/20'
                }`}
              />
            ))}
          </div>

          <form onSubmit={handleVerifyPin} className="bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] rounded-3xl p-8">
            <input
              type="password"
              autoFocus
              maxLength={5}
              value={enteredPin}
              onChange={e => setEnteredPin(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="•••••"
              className="w-full bg-white/[0.06] border border-white/[0.1] text-white rounded-2xl py-4 text-center tracking-[0.5em] outline-none focus:border-white/30 font-black text-2xl transition-all mb-6 placeholder:text-white/20"
            />

            {/* PIN pad */}
            <div className="grid grid-cols-3 gap-3 mb-6">
              {[1,2,3,4,5,6,7,8,9,'',0,'⌫'].map((key, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    if (key === '⌫') setEnteredPin(p => p.slice(0, -1));
                    else if (key !== '' && enteredPin.length < 5) setEnteredPin(p => p + String(key));
                  }}
                  className={`h-14 rounded-2xl font-black text-xl transition-all active:scale-95 ${
                    key === ''
                      ? 'pointer-events-none'
                      : key === '⌫'
                      ? 'bg-white/[0.06] border border-white/[0.08] text-white/50 hover:bg-white/[0.12] hover:text-white'
                      : 'bg-white/[0.08] border border-white/[0.1] text-white hover:bg-white/[0.16]'
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={verifyingPin}
              className="w-full bg-white text-black py-4 rounded-2xl font-black uppercase tracking-[0.2em] text-[11px] hover:bg-slate-100 transition-all shadow-[0_8px_32px_rgba(255,255,255,0.15)] disabled:opacity-30"
            >
              {verifyingPin ? 'Memverifikasi...' : 'Masuk POS'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // LAYAR GEMBOK SHIFT
  if (!activeShift) {
    return (
      <div className="h-screen flex items-center justify-center bg-[#0a0a0f]">
        <div className="w-full max-w-md text-center">
          <div className="mb-8">
            <p className="text-[10px] font-black uppercase tracking-[0.4em] text-white/30 mb-3">Bose Indonesia</p>
            <h1 className="text-4xl font-black text-white tracking-tighter mb-2">Buka Sesi Kasir</h1>
          </div>
          <div className="bg-white/[0.04] backdrop-blur-xl border border-white/[0.06] rounded-3xl p-10">
            <div className="w-16 h-16 bg-blue-500/20 border border-blue-500/30 rounded-2xl flex items-center justify-center mx-auto mb-6">
              <Monitor size={28} className="text-blue-400" />
            </div>
            <p className="text-white/60 text-sm font-medium mb-1">Selamat datang,</p>
            <p className="text-white font-black text-xl mb-2">{activeCashier.fullName || activeCashier.firstName}</p>
            <p className="text-white/40 text-xs font-medium mb-8">Mesin kasir siap digunakan. Seluruh transaksi tercatat otomatis via Midtrans.</p>
            <button
              onClick={handleOpenShift}
              disabled={processing}
              className="w-full bg-white text-black py-5 rounded-2xl font-black uppercase tracking-[0.2em] text-[11px] hover:bg-slate-100 transition-all shadow-[0_8px_32px_rgba(255,255,255,0.15)] disabled:opacity-30"
            >
              {processing ? 'Membuka Kasir...' : 'Buka Shift Sekarang'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ─────────────────────────────────────────────────────────────────
  // THEME HELPERS
  // ─────────────────────────────────────────────────────────────────
  const t = {
    rootBg:          isDark ? 'bg-[#0a0a0f]'                                   : 'bg-[#F5F4F0]',
    topBar:          isDark ? 'bg-[#0f0f13] border-white/[0.06]'               : 'bg-[#FAFAF8] border-black/[0.08]',
    textPrimary:     isDark ? 'text-white'                                      : 'text-[#0f0f13]',
    textSecondary:   isDark ? 'text-white/50'                                   : 'text-[#0f0f13]/50',
    textTertiary:    isDark ? 'text-white/30'                                   : 'text-[#0f0f13]/30',
    productArea:     isDark ? 'bg-[#0a0a0f]'                                   : 'bg-[#F5F4F0]',
    thumbStrip:      isDark ? 'bg-[#0f0f13] border-white/[0.06]'               : 'bg-[#FAFAF8] border-black/[0.08]',
    card:            isDark ? 'bg-white/[0.04] border-white/[0.06]'            : 'bg-white border-black/[0.08] shadow-sm',
    cardHover:       isDark ? 'hover:bg-white/[0.08] hover:border-white/[0.14]': 'hover:bg-black/[0.02] hover:border-black/[0.15]',
    cartPanel:       isDark ? 'bg-[#0f0f13] border-white/[0.06]'               : 'bg-[#FAFAF8] border-black/[0.08]',
    cartItem:        isDark ? 'bg-white/[0.04] border-white/[0.06]'            : 'bg-white border-black/[0.06]',
    input:           isDark ? 'bg-white/[0.06] border-white/[0.1] text-white placeholder:text-white/20'
                            : 'bg-white border-black/[0.15] text-[#0f0f13] placeholder:text-black/30',
    inputFocus:      isDark ? 'focus:border-white/30'                          : 'focus:border-black/40',
    btn:             isDark ? 'bg-white/[0.08] border-white/[0.1] text-white hover:bg-white/[0.14]'
                            : 'bg-black/[0.06] border-black/[0.1] text-[#0f0f13] hover:bg-black/[0.1]',
    addToCart:       isDark ? 'bg-white text-black hover:bg-slate-100 shadow-[0_8px_32px_rgba(255,255,255,0.15)]'
                            : 'bg-[#0f0f13] text-white hover:bg-[#1a1a1a] shadow-[0_8px_32px_rgba(0,0,0,0.15)]',
    payBtn:          isDark ? 'bg-white text-black hover:bg-slate-100 hover:shadow-[0_0_40px_rgba(255,255,255,0.2)] shadow-[0_8px_32px_rgba(255,255,255,0.15)]'
                            : 'bg-[#0f0f13] text-white hover:bg-[#1a1a1a] hover:shadow-[0_0_40px_rgba(0,0,0,0.3)] shadow-[0_8px_32px_rgba(0,0,0,0.15)]',
    divider:         isDark ? 'border-white/[0.06]'                            : 'border-black/[0.08]',
    dividerDash:     isDark ? 'border-white/[0.1]'                             : 'border-black/[0.1]',
    scannerInput:    isDark ? 'bg-blue-500/10 border-blue-500/20 text-white placeholder:text-white/30 focus:border-blue-400/40'
                            : 'bg-blue-50 border-blue-200 text-[#0f0f13] placeholder:text-black/30 focus:border-blue-400',
    emeraldBadge:    isDark ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-400'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-700',
    modalBackdrop:   isDark ? 'bg-black/70 backdrop-blur-md'                   : 'bg-black/40 backdrop-blur-sm',
    modal:           isDark ? 'bg-[#0f0f13] border-white/[0.1] shadow-[0_32px_80px_rgba(0,0,0,0.8)]'
                            : 'bg-white border-black/[0.1] shadow-[0_32px_80px_rgba(0,0,0,0.15)]',
    memberCard:      isDark ? 'bg-gradient-to-r from-blue-500/10 to-purple-500/10 border-blue-500/20'
                            : 'bg-gradient-to-r from-blue-50 to-purple-50 border-blue-200',
    suggestionBg:    isDark ? 'bg-[#1a1a2e] border-white/[0.1]'               : 'bg-white border-black/[0.1] shadow-2xl',
    suggestionHover: isDark ? 'hover:bg-white/[0.06]'                         : 'hover:bg-black/[0.03]',
    promoBg:         isDark ? 'bg-black/30 border-white/[0.06]'               : 'bg-[#F5F4F0] border-black/[0.08]',
    summaryBg:       isDark ? 'bg-black/20 border-white/[0.06]'               : 'bg-[#F5F4F0] border-black/[0.08]',
    snInput:         isDark ? 'bg-white/[0.06] border-white/[0.15] text-white focus:border-white/40 focus:bg-white/[0.08] placeholder:text-white/20'
                            : 'bg-black/[0.03] border-black/[0.15] text-[#0f0f13] focus:border-black/40 focus:bg-white placeholder:text-black/25',
  };

  return (
    <div className={`flex h-screen ${t.rootBg} ${t.textPrimary} overflow-hidden`}>
      <style>{`
        .pos-spotlight-card { transition: transform 0.55s cubic-bezier(0.34,1.2,0.64,1), opacity 0.55s ease; }
      `}</style>

      {/* AREA PRODUK KIRI */}
      <div className={`flex-1 flex flex-col overflow-hidden`}>

        {/* TOP BAR */}
        <div className={`px-5 py-3 border-b ${t.topBar} flex justify-between items-center gap-4 shrink-0`}>
          {/* Left: branding + live badge */}
          <div className="flex items-center gap-3 shrink-0">
            <span className={`text-base font-black uppercase tracking-tight ${t.textPrimary}`}>BOSE</span>
            {isLiveMode ? (
              <span className={`${t.emeraldBadge} border px-2 py-0.5 rounded-lg text-[8px] font-black uppercase tracking-widest flex items-center gap-1`}>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block animate-pulse" />
                LIVE
              </span>
            ) : (
              <span className="bg-amber-500/20 border border-amber-500/30 text-amber-400 px-2 py-0.5 rounded-lg text-[8px] font-black uppercase tracking-widest">
                DEMO
              </span>
            )}
          </div>

          {/* Center: search + scanner */}
          <div className="flex items-center gap-2 flex-1 justify-center">
            {/* Search product */}
            <div className="relative w-44">
              <Search size={13} className={`absolute left-3 top-1/2 -translate-y-1/2 ${t.textTertiary}`} />
              <input
                type="text"
                placeholder="Cari produk..."
                value={searchTerm}
                onChange={e => { setSearchTerm(e.target.value); setActiveProductIndex(0); }}
                className={`w-full pl-8 pr-3 py-2 border rounded-xl text-xs outline-none transition-all ${t.input} ${t.inputFocus}`}
              />
            </div>

            {/* Scanner input */}
            <div className="relative w-64">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-blue-400 animate-pulse" />
              <input
                type="text"
                autoFocus
                placeholder="Scan barcode SN → auto-fill ke keranjang..."
                value={scannerInput}
                onChange={e => setScannerInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const scanned = scannerInput.toUpperCase().trim();
                    if (!scanned) { setScannerInput(''); return; }

                    // Cek duplikat dulu
                    const alreadyInCart = cart.some(c => (c.serialNumbers || []).includes(scanned));
                    if (alreadyInCart) {
                      PremiumToast.fire({ icon: 'error', title: 'SN sudah ada di keranjang!' });
                      setScannerInput('');
                      return;
                    }

                    // Auto-fill ke slot SN kosong pertama di cart
                    let filled = false;
                    const updatedCart = cart.map(item => {
                      if (filled) return item;
                      const sns = item.serialNumbers ? [...item.serialNumbers] : Array(item.quantity).fill('');
                      const emptyIdx = sns.findIndex((s: string) => !s.trim());
                      if (emptyIdx >= 0) {
                        sns[emptyIdx] = scanned;
                        filled = true;
                        PremiumToast.fire({ icon: 'success', title: `SN untuk ${item.name} (Unit ${emptyIdx + 1}) terisi!` });
                        return { ...item, serialNumbers: sns };
                      }
                      return item;
                    });

                    if (filled) {
                      setCart(updatedCart);
                    } else if (cart.length === 0) {
                      PremiumToast.fire({ icon: 'warning', title: 'Tambahkan produk ke keranjang terlebih dahulu.' });
                    } else {
                      PremiumToast.fire({ icon: 'info', title: 'Semua slot SN di keranjang sudah terisi.' });
                    }
                    setScannerInput('');
                  }
                }}
                className={`w-full pl-8 pr-3 py-2 border rounded-xl text-xs outline-none transition-all uppercase font-bold ${t.scannerInput}`}
              />
            </div>
          </div>

          {/* Right: action buttons + theme toggle */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Held carts */}
            <button
              onClick={() => setShowParkedModal(true)}
              className={`relative border px-3 py-2 rounded-2xl text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-2 ${t.btn}`}
            >
              <PauseCircle size={13} />
              Held
              {parkedCarts.length > 0 && (
                <span className="absolute -top-2 -right-2 bg-amber-500 text-black w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black">
                  {parkedCarts.length}
                </span>
              )}
            </button>

            {/* Reset terminal — bersihkan sesi kasir, kembali ke layar PIN */}
            <button
              onClick={() => { sessionStorage.removeItem('pos_cashier'); setActiveCashier(null); setActiveShift(null); resetCartState(); }}
              className={`border px-3 py-2 rounded-2xl text-[10px] font-bold uppercase tracking-widest transition-all ${t.btn}`}
            >
              Reset
            </button>

            {/* Tutup kasir */}
            <button
              onClick={() => setShowCloseShiftModal(true)}
              className="bg-red-500/20 border border-red-500/30 text-red-400 px-3 py-2 rounded-2xl text-[10px] font-bold uppercase tracking-widest hover:bg-red-500/30 transition-all"
            >
              Tutup
            </button>

            {/* Theme toggle */}
            <button
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
              className={`w-9 h-9 rounded-2xl border flex items-center justify-center transition-all ${t.btn}`}
              title={isDark ? 'Switch to Light' : 'Switch to Dark'}
            >
              {isDark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </div>

        {/* HERO SPOTLIGHT AREA */}
        <div className={`flex-1 flex flex-col overflow-hidden ${t.productArea}`}>
          {filteredProducts.length === 0 ? (
            /* Zero results state */
            <div className="flex-1 flex flex-col items-center justify-center gap-4">
              <Search size={48} className={`${t.textTertiary} opacity-30`} />
              <p className={`font-black text-sm uppercase tracking-[0.2em] ${t.textSecondary}`}>Produk tidak ditemukan</p>
              <p className={`text-xs ${t.textTertiary}`}>Coba kata kunci lain</p>
            </div>
          ) : (
            <>
              {/* Hero product display + carousel — one seamless section */}
              <div className="flex-1 flex flex-col items-center justify-center px-6 py-4 relative overflow-hidden gap-14">
                {/* Prev / Next arrows — anchored to upper product area */}
                <button
                  onClick={goToPrev}
                  disabled={clampedIndex === 0}
                  className={`absolute left-2 top-[38%] -translate-y-1/2 w-9 h-9 rounded-xl border flex items-center justify-center transition-all z-10 disabled:opacity-20 ${t.btn}`}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  onClick={goToNext}
                  disabled={clampedIndex === filteredProducts.length - 1}
                  className={`absolute right-2 top-[38%] -translate-y-1/2 w-9 h-9 rounded-xl border flex items-center justify-center transition-all z-10 disabled:opacity-20 ${t.btn}`}
                >
                  <ChevronRight size={16} />
                </button>

                {heroProduct && (
                  <div className="w-full max-w-2xl flex items-center gap-8 px-10">
                    {/* Product image — fixed square, no border */}
                    <div className="w-[200px] h-[200px] shrink-0 flex items-center justify-center p-4">
                      {heroProduct.image ? (
                        <img
                          src={heroProduct.image}
                          alt={heroProduct.name}
                          className="w-full h-full object-contain transition-all duration-300"
                        />
                      ) : (
                        <Package size={48} className={t.textTertiary} />
                      )}
                    </div>

                    {/* Product info — right side */}
                    <div className="flex-1 min-w-0 flex flex-col gap-3">
                      {/* Name + Price */}
                      <div>
                        <h2 className={`text-xl font-black tracking-tight leading-tight ${t.textPrimary}`}>{heroProduct.name}</h2>
                        <p className={`text-3xl font-black tracking-tighter mt-1 ${t.textPrimary}`}>
                          Rp {heroProduct.price.toLocaleString('id-ID')}
                        </p>
                      </div>

                      {/* Color label */}
                      <p className={`text-[10px] font-black uppercase tracking-[0.2em] ${t.textSecondary}`}>{heroProduct.color}</p>

                      {/* Color variant dots */}
                      {(() => {
                        const baseId = heroProduct.productId;
                        const sameProductVariants = filteredProducts.filter(p => p.productId === baseId);
                        if (sameProductVariants.length <= 1) return null;
                        return (
                          <div className="flex items-center gap-2">
                            {sameProductVariants.map((v, vi) => {
                              const vIdx = filteredProducts.indexOf(v);
                              const isActive = vIdx === clampedIndex;
                              return (
                                <button
                                  key={vi}
                                  onClick={() => setActiveProductIndex(vIdx)}
                                  title={v.color}
                                  className={`w-5 h-5 rounded-full border-2 transition-all ${isActive ? 'scale-125 border-current' : isDark ? 'border-white/20' : 'border-black/20'}`}
                                  style={{ backgroundColor: v.colorHex }}
                                />
                              );
                            })}
                          </div>
                        );
                      })()}

                      {/* Stock */}
                      <p className={`text-[11px] font-bold ${t.textSecondary}`}>
                        {!isLiveMode ? (
                          <span className={isDark ? 'text-white/40' : 'text-black/40'}>Stok: &infin;</span>
                        ) : (
                          <span className={heroProduct.stock > 0 ? t.emeraldBadge : 'text-red-400'}>
                            Stok: {heroProduct.stock} unit
                          </span>
                        )}
                      </p>

                      {/* Add to cart button */}
                      <button
                        onClick={() => addToCart(heroProduct)}
                        className={`py-3 px-6 rounded-xl font-black text-[12px] uppercase tracking-[0.2em] transition-all flex items-center justify-center gap-2 ${t.addToCart}`}
                      >
                        <Plus size={15} /> Tambah ke Keranjang
                      </button>
                    </div>
                  </div>
                )}

                {/* SPOTLIGHT CAROUSEL — seamless, no background, inline with hero */}
                <div className="w-full shrink-0" style={{ height: '90px' }}>
                  <div className="flex items-end justify-center h-full gap-3 pb-2">
                  {Array.from({ length: 7 }, (_, i) => {
                    const offset = i - 3;
                    const realCarouselIdx = carouselProducts.length > 0
                      ? ((activeCarouselIdx + offset) % carouselProducts.length + carouselProducts.length) % carouselProducts.length
                      : 0;
                    const p = carouselProducts[realCarouselIdx];
                    if (!p) return null;
                    const dist = Math.abs(offset);
                    const scale = dist === 0 ? 1.45 : dist === 1 ? 1.0 : dist === 2 ? 0.76 : 0.56;
                    const opacity = dist === 0 ? 1 : dist === 1 ? 0.65 : dist === 2 ? 0.35 : 0.12;
                    const translateY = dist === 0 ? -22 : dist === 1 ? -5 : 0;
                    const isCenter = offset === 0;
                    return (
                      <button
                        key={`spot-${realCarouselIdx}-${i}`}
                        onClick={() => {
                          const fpIdx = filteredProducts.findIndex(fp => fp.productId === p.productId);
                          if (fpIdx !== -1) setActiveProductIndex(fpIdx);
                        }}
                        title={p.name}
                        className="shrink-0"
                        style={{
                          transform: `scale(${scale}) translateY(${translateY}px)`,
                          opacity,
                          zIndex: 7 - dist,
                          transition: 'transform 0.5s cubic-bezier(0.34,1.2,0.64,1), opacity 0.5s ease',
                        }}
                      >
                        <div className={`w-14 h-14 rounded-xl border-2 flex items-center justify-center p-1.5 overflow-hidden ${
                          isCenter
                            ? isDark
                              ? 'border-white/70 bg-white/[0.1] shadow-[0_0_20px_rgba(255,255,255,0.15)]'
                              : 'border-[#0f0f13]/70 bg-black/[0.07] shadow-[0_6px_20px_rgba(0,0,0,0.18)]'
                            : isDark
                              ? 'border-white/[0.08] bg-white/[0.03]'
                              : 'border-black/[0.1] bg-white/70'
                        }`}>
                          {p.image ? (
                            <img src={p.image} alt={p.name} className="w-full h-full object-contain" />
                          ) : (
                            <Package size={18} className={t.textTertiary} />
                          )}
                        </div>
                      </button>
                    );
                  })}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* BILL KERANJANG KASIR KANAN — floating receipt card */}
      {/* Placeholder keeps left panel from shifting when cart is fixed/expanded */}
      {isCartExpanded && <div className="w-[340px] shrink-0" />}

      <div
        onClick={isCartExpanded ? (e) => { if (e.target === e.currentTarget) setIsCartExpanded(false); } : undefined}
        className={isCartExpanded
          ? 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm'
          : 'w-[340px] shrink-0 p-3 flex flex-col justify-center'
        }
      >
        <div className={`flex flex-col overflow-hidden rounded-3xl transition-all duration-300 ${
          isCartExpanded
            ? 'w-[500px] h-[88vh] shadow-[0_48px_120px_rgba(0,0,0,0.9)]'
            : 'w-full h-[min(600px,calc(100vh-1.5rem))]'
        } ${
          isDark
            ? 'bg-[#0c0c10] shadow-[0_0_0_1px_rgba(255,255,255,0.07),_0_32px_80px_rgba(0,0,0,0.75)]'
            : 'bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.07),_0_32px_80px_rgba(0,0,0,0.15)]'
        }`}>

        {/* Receipt header */}
        <div className="relative px-5 pt-4 pb-2 text-center shrink-0">
          <div className="absolute top-3 right-3 flex gap-1.5">
            <button
              onClick={resetCartState}
              title="Kosongkan Keranjang"
              className={`w-7 h-7 rounded-lg border flex items-center justify-center hover:bg-red-500/20 hover:border-red-500/30 hover:text-red-400 transition-all ${t.btn}`}
            >
              <Trash2 size={12}/>
            </button>
            <button
              onClick={handleHoldCart}
              title="Hold Transaksi"
              className={`w-7 h-7 rounded-lg border flex items-center justify-center hover:bg-amber-500/20 hover:border-amber-500/30 hover:text-amber-400 transition-all ${t.btn}`}
            >
              <PauseCircle size={12}/>
            </button>
            <button
              onClick={() => setIsCartExpanded(v => !v)}
              title={isCartExpanded ? 'Perkecil Keranjang' : 'Perbesar Keranjang'}
              className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-all ${t.btn} ${isCartExpanded ? 'bg-white/10 border-white/20' : ''}`}
            >
              {isCartExpanded ? <Minimize2 size={12}/> : <Maximize2 size={12}/>}
            </button>
          </div>
          <p className={`text-[8px] font-black uppercase tracking-[0.5em] ${t.textTertiary}`}>BOSE INDONESIA</p>
          <div className="flex items-center justify-center gap-2 mt-1">
            <h2 className={`text-sm font-black tracking-tight ${t.textPrimary}`}>POS Terminal</h2>
            {cart.length > 0 && (
              <span
                key={cart.length}
                className={`w-5 h-5 rounded-full text-[9px] font-black flex items-center justify-center animate-bounce ${isDark ? 'bg-white text-black' : 'bg-[#0f0f13] text-white'}`}
                style={{ animationDuration: '0.4s', animationIterationCount: 3 }}
              >
                {cart.length}
              </span>
            )}
          </div>
          <p className={`text-[9px] font-medium mt-0.5 ${t.textTertiary}`}>{activeCashier?.fullName || activeCashier?.firstName}</p>
          <div className={`mt-3 border-b border-dashed ${t.dividerDash}`} />
        </div>

        {/* Cart items */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {cart.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center py-10 gap-3">
              <ShoppingCart size={48} className={`${t.textTertiary} opacity-20`} />
              <p className={`font-black text-sm ${t.textPrimary}`}>Keranjang Kosong</p>
              <p className={`text-xs ${t.textTertiary}`}>Pilih produk untuk mulai transaksi</p>
            </div>
          ) : (
            cart.map(item => (
              <div key={item.id} className={`${t.cartItem} border rounded-2xl p-3`}>
                <div className="flex gap-3">
                  {/* Product thumbnail */}
                  <div className={`w-10 h-10 rounded-xl shrink-0 overflow-hidden flex items-center justify-center ${isDark ? 'bg-white/[0.06]' : 'bg-black/[0.04]'}`}>
                    {item.image ? (
                      <img src={item.image} alt={item.name} className="w-full h-full object-contain" />
                    ) : (
                      <Package size={16} className={t.textTertiary} />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start gap-2">
                      <p className={`font-bold text-sm leading-tight truncate ${t.textPrimary}`}>{item.name}</p>
                      <p className={`font-black text-sm shrink-0 ${t.textPrimary}`}>Rp {(item.price * item.quantity).toLocaleString('id-ID')}</p>
                    </div>
                    <p className={`text-[10px] uppercase tracking-widest mt-0.5 ${t.textSecondary}`}>{item.color}</p>

                    {/* MULTI-SN SCANNER */}
                    <div className="flex flex-col gap-1 mt-2">
                      {Array.from({ length: item.quantity }).map((_, qIdx) => (
                        <input
                          key={qIdx}
                          type="text"
                          placeholder={`Scan SN Unit Ke-${qIdx + 1}...`}
                          value={item.serialNumbers?.[qIdx] || ''}
                          onChange={(e) => updateSN(item.id, qIdx, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              PremiumToast.fire({ icon: 'success', title: `SN Ke-${qIdx + 1} Berhasil Di-Bind!` });
                              const nextInput = (e.target as any).nextElementSibling;
                              if (nextInput) nextInput.focus();
                            }
                          }}
                          className={`w-full border border-dashed font-mono text-[10px] rounded-lg px-2.5 py-1.5 outline-none uppercase transition-all ${t.snInput}`}
                        />
                      ))}
                    </div>

                    {/* Qty controls */}
                    <div className="flex items-center justify-between mt-2">
                      <div className={`flex items-center gap-2 border rounded-xl px-2 py-1 ${isDark ? 'bg-white/[0.06] border-white/[0.08]' : 'bg-black/[0.04] border-black/[0.08]'}`}>
                        <button onClick={() => updateQuantity(item.id, -1)} className={`${t.textSecondary} hover:${t.textPrimary} transition-colors`}><Minus size={12}/></button>
                        <span className={`font-bold text-xs w-4 text-center ${t.textPrimary}`}>{item.quantity}</span>
                        <button onClick={() => updateQuantity(item.id, 1)} className={`${t.textSecondary} hover:${t.textPrimary} transition-colors`}><Plus size={12}/></button>
                      </div>
                      <p className={`text-[10px] ${t.textTertiary}`}>Rp {item.price.toLocaleString('id-ID')} / unit</p>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* MEMBER LINKING */}
        <div className={`border-t ${t.divider} p-3 flex flex-col gap-2 relative shrink-0`}>
          <div className="relative">
            <label className={`text-[9px] font-black uppercase tracking-[0.2em] flex justify-between items-center mb-1.5 ${t.textTertiary}`}>
              Nama Kustomer
              {selectedCustomer && (
                <span className="text-emerald-400 text-[9px] font-black uppercase tracking-widest">Member Linked</span>
              )}
            </label>
            <input
              type="text"
              placeholder="Ketik nama kustomer..."
              value={searchCustomerInput}
              onChange={(e) => { setSearchCustomerInput(e.target.value); setSelectedCustomer(null); setShowCustomerSuggestions(true); }}
              onFocus={() => setShowCustomerSuggestions(true)}
              onBlur={() => setTimeout(() => setShowCustomerSuggestions(false), 200)}
              className={`w-full border px-3 py-2.5 rounded-xl text-sm font-bold outline-none transition-all ${
                selectedCustomer
                  ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                  : `${t.input} ${t.inputFocus}`
              }`}
            />

            {showCustomerSuggestions && searchCustomerInput.trim().length > 0 && (
              <ul className={`absolute top-[calc(100%+4px)] left-0 w-full border shadow-2xl max-h-56 overflow-y-auto z-50 rounded-xl overflow-hidden ${t.suggestionBg}`}>
                {customersList.filter(c => (c.fullName || `${c.firstName} ${c.lastName}`).toLowerCase().includes(searchCustomerInput.toLowerCase())).slice(0, 5).map(c => {
                  const name = c.fullName || `${c.firstName} ${c.lastName}`.trim();
                  return (
                    <li
                      key={c.id}
                      onMouseDown={() => { setSelectedCustomer(c); setSearchCustomerInput(name); setShowCustomerSuggestions(false); setGuestEmail(''); }}
                      className={`p-3 cursor-pointer border-b ${t.divider} ${t.suggestionHover} flex justify-between items-center transition-colors`}
                    >
                      <div>
                        <p className={`text-[13px] font-bold ${t.textPrimary}`}>{name}</p>
                        <p className={`text-[10px] font-medium ${t.textSecondary}`}>{c.email}</p>
                      </div>
                      <span className="bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-lg text-[8px] font-black uppercase tracking-widest border border-blue-500/20">Member</span>
                    </li>
                  );
                })}
                <li
                  onMouseDown={() => { setSelectedCustomer(null); setShowCustomerSuggestions(false); }}
                  className={`p-3 cursor-pointer ${t.suggestionHover} border-t ${t.divider} flex justify-between items-center transition-colors`}
                >
                  <div>
                    <p className={`text-[13px] font-bold ${t.textSecondary}`}>Lanjut sebagai Guest</p>
                    <p className={`text-[10px] font-medium ${t.textTertiary}`}>Atas nama: &quot;{searchCustomerInput}&quot;</p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-lg text-[8px] font-black uppercase tracking-widest border ${isDark ? 'bg-white/[0.08] text-white/40 border-white/[0.06]' : 'bg-black/[0.06] text-black/40 border-black/[0.06]'}`}>Guest</span>
                </li>
              </ul>
            )}
          </div>

          {selectedCustomer && (
            <div className={`border rounded-xl p-3 ${t.memberCard}`}>
              <div className="flex justify-between items-center mb-2">
                <span className={`text-[9px] font-black uppercase tracking-[0.2em] ${t.textSecondary}`}>
                  Available Points: <span className={`font-black ${t.textPrimary}`}>{selectedCustomer.bosePoints || 0}</span>
                </span>
                <span className="text-[9px] font-black text-blue-400 uppercase tracking-widest">+{pointsEarned} Earn</span>
              </div>
              {(selectedCustomer.bosePoints || 0) > 0 && (
                <div className="flex gap-2">
                  <input
                    type="number"
                    max={selectedCustomer.bosePoints}
                    value={pointsToUse}
                    onChange={e => { const val = Number(e.target.value); setPointsToUse(val > (selectedCustomer.bosePoints || 0) ? selectedCustomer.bosePoints : val); }}
                    placeholder="Redeem pts..."
                    className={`flex-1 border px-3 py-1.5 outline-none text-[11px] font-bold rounded-xl transition-all ${t.input} ${t.inputFocus}`}
                  />
                  <button
                    onClick={() => setPointsToUse(selectedCustomer.bosePoints)}
                    className={`border px-3 font-bold uppercase tracking-widest text-[10px] transition-colors rounded-xl ${t.btn}`}
                  >
                    Max
                  </button>
                </div>
              )}
            </div>
          )}

          {!selectedCustomer && searchCustomerInput.trim().length > 0 && (
            <div className="flex flex-col animate-in fade-in zoom-in duration-200">
              <input
                type="email"
                placeholder="Email (Opsional untuk e-Receipt)"
                value={guestEmail}
                onChange={e => setGuestEmail(e.target.value)}
                className={`w-full border px-3 py-2.5 rounded-xl text-sm outline-none transition-all ${t.input} ${t.inputFocus}`}
              />
              <p className={`text-[9px] font-medium leading-tight mt-1 ${t.textTertiary}`}>*Struk akan dikirim ke email jika diisi.</p>
            </div>
          )}
        </div>

        {/* PROMO */}
        <div className={`border-t ${t.promoBg} p-3 text-xs shrink-0`}>
          {!appliedPromo ? (
            <div className="flex flex-col gap-1.5">
              <label className={`text-[9px] font-black uppercase tracking-[0.2em] ${t.textTertiary}`}>Scan / Input Promo</label>
              <div className="flex gap-2">
                <input
                  value={promoInput}
                  onChange={e => setPromoInput(e.target.value.toUpperCase())}
                  placeholder="Ketik kode promo..."
                  className={`flex-1 border px-3 py-2 outline-none font-bold uppercase text-sm rounded-xl transition-all ${t.input} ${t.inputFocus}`}
                />
                <button
                  onClick={applyPromoOffline}
                  disabled={loadingPromo || !promoInput}
                  className={`px-4 font-black uppercase text-[10px] tracking-widest rounded-xl transition-all disabled:opacity-30 ${isDark ? 'bg-white text-black hover:bg-slate-100' : 'bg-[#0f0f13] text-white hover:bg-[#1a1a1a]'}`}
                >
                  {loadingPromo ? '...' : 'Apply'}
                </button>
              </div>
              {promoError && <p className="text-red-400 font-bold mt-1 text-[10px]">{promoError}</p>}
            </div>
          ) : (
            <div className={`flex justify-between items-center border rounded-xl p-3 ${t.emeraldBadge}`}>
              <div className="flex items-center gap-1.5">
                <Tag size={13}/>
                <span className="uppercase font-black text-sm tracking-wider">{appliedPromo.code} APPLIED</span>
              </div>
              <button onClick={() => setAppliedPromo(null)} className="opacity-50 hover:opacity-100 transition-opacity"><X size={15}/></button>
            </div>
          )}
        </div>

        {/* LUXURY RECEIPT SUMMARY & PAY */}
        <div className={`p-4 border-t ${t.summaryBg} shrink-0`}>
          {/* Ringkasan label */}
          <p className={`text-[9px] font-black uppercase tracking-[0.3em] mb-2 ${t.textTertiary}`}>Ringkasan</p>

          <div className="space-y-1.5 mb-2">
            <div className={`flex justify-between text-xs ${t.textSecondary}`}>
              <span>Subtotal</span>
              <span className={`font-black ${t.textPrimary}`}>Rp {cartSubtotal.toLocaleString('id-ID')}</span>
            </div>
            {discountAmount > 0 && (
              <div className="flex justify-between text-emerald-500 text-xs">
                <span>Voucher Diskon</span>
                <span className="font-black">- Rp {discountAmount.toLocaleString('id-ID')}</span>
              </div>
            )}
            {pointsDiscount > 0 && (
              <div className="flex justify-between text-blue-500 text-xs">
                <span>Points Redeemed</span>
                <span className="font-black">- Rp {pointsDiscount.toLocaleString('id-ID')}</span>
              </div>
            )}
            {taxIncluded > 0 && (
              <div className={`flex justify-between text-xs ${t.textSecondary}`}>
                <span>Sudah termasuk PPN {taxRate}%</span>
                <span className="font-black">Rp {taxIncluded.toLocaleString('id-ID')}</span>
              </div>
            )}
          </div>

          {/* Dashed divider before total */}
          <div className={`border-t border-dashed ${t.dividerDash} mb-2`} />

          {/* Total row */}
          <div className="flex justify-between items-center mb-3">
            <span className={`text-[10px] font-black uppercase tracking-[0.3em] ${t.textSecondary}`}>Total</span>
            <span className={`text-3xl font-black tracking-tighter ${t.textPrimary}`}>Rp {finalTotal.toLocaleString('id-ID')}</span>
          </div>

          {/* PAY button */}
          <button
            onClick={() => handleCheckout()}
            disabled={processing || cart.length === 0}
            className={`w-full py-4 rounded-2xl font-black text-[13px] uppercase tracking-[0.2em] transition-all flex justify-center items-center gap-2 disabled:opacity-30 ${t.payBtn}`}
          >
            <WalletCards size={18} /> Pay via QRIS / EDC
          </button>
        </div>
        </div>{/* closes inner rounded card */}
      </div>{/* closes outer padding wrapper */}

      {/* MODAL CLOSE SHIFT */}
      {showCloseShiftModal && (
        <div className={`fixed inset-0 ${t.modalBackdrop} flex items-center justify-center z-[100] p-4 animate-in fade-in duration-200`}>
          <div className={`border rounded-3xl w-full max-w-md overflow-hidden ${t.modal}`}>
            <div className={`border-b ${t.divider} px-6 py-5 flex justify-between items-center`}>
              <div>
                <h2 className="text-xl font-black tracking-tight text-red-400">Akhiri Sesi Kasir</h2>
                <p className={`text-[9px] font-black uppercase tracking-[0.2em] mt-1 ${t.textTertiary}`}>
                  Staf: {activeCashier.fullName || activeCashier.firstName}
                </p>
              </div>
              <button
                onClick={() => setShowCloseShiftModal(false)}
                className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${t.btn}`}
              >
                <X size={16}/>
              </button>
            </div>
            <div className="p-8">
              <div className="text-center mb-8">
                <div className="w-16 h-16 bg-emerald-500/20 border border-emerald-500/30 rounded-2xl flex items-center justify-center mx-auto mb-4">
                  <CheckCircle size={32} className="text-emerald-400" />
                </div>
                <h3 className={`font-black text-3xl tracking-tighter ${t.textPrimary}`}>
                  Rp {activeShift?.totalSales?.toLocaleString('id-ID') || 0}
                </h3>
                <p className={`text-[9px] font-black uppercase tracking-[0.2em] mt-2 ${t.textTertiary}`}>Total Penjualan Shift Ini</p>
              </div>
              <button
                onClick={async () => {
                  setClosingShift(true);
                  try {
                    await updateDoc(doc(db, "pos_shifts", activeShift.id), { status: 'CLOSED', endTime: new Date().toISOString() });
                    await PremiumAlert.fire({ title: 'Shift Ditutup (Z-Report)', html: `Data penjualan berhasil direkapitulasi secara cashless.`, icon: 'success', confirmButtonText: 'Cetak Z-Report & Keluar' }).then(() => {
                      window.open(`/zreport/${activeShift.id}`, '_blank', 'width=400,height=600');
                      setActiveShift(null); setShowCloseShiftModal(false);
                    });
                  } catch (error) { PremiumAlert.fire({ title: 'Error', text: 'Gagal menutup shift.', icon: 'error' }); } finally { setClosingShift(false); }
                }}
                disabled={closingShift}
                className={`w-full py-4 rounded-2xl font-black uppercase tracking-[0.15em] text-[11px] transition-all disabled:opacity-30 ${isDark ? 'bg-white text-black hover:bg-slate-100 shadow-[0_8px_32px_rgba(255,255,255,0.12)]' : 'bg-[#0f0f13] text-white hover:bg-[#1a1a1a] shadow-[0_8px_32px_rgba(0,0,0,0.12)]'}`}
              >
                {closingShift ? 'Merekapitulasi...' : 'Tutup Sesi & Cetak Laporan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL QC UNBOXING */}
      {qcPendingOrder && (
        <div className={`fixed inset-0 ${t.modalBackdrop} flex items-center justify-center z-[200] p-4 animate-in fade-in duration-200`}>
          <div className={`border rounded-3xl w-full max-w-lg overflow-hidden ${t.modal}`}>
            <div className={`border-b ${t.divider} px-6 py-5 flex items-center gap-3`}>
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center shrink-0">
                <span className="text-amber-400 font-black text-lg">!</span>
              </div>
              <div className="flex-1">
                <h2 className={`font-black tracking-tight text-lg ${t.textPrimary}`}>QC Unboxing Check</h2>
                <p className={`text-[10px] font-medium ${t.textTertiary}`}>Order: {qcPendingOrder.orderId}</p>
              </div>
            </div>

            <div className="p-6">
              {qcSwapItemIdx === null ? (
                <>
                  <p className={`text-[9px] font-black uppercase tracking-[0.2em] mb-4 ${t.textTertiary}`}>
                    Buka bersama kustomer & verifikasi kondisi unit:
                  </p>
                  <div className="space-y-3 mb-6 max-h-[40vh] overflow-y-auto pr-1">
                    {qcPendingOrder.items.map((item: any, idx: number) => (
                      <div key={idx} className={`flex items-center gap-3 p-3 border rounded-xl ${t.cartItem}`}>
                        {item.image && (
                          <img src={item.image} alt={item.name} className="w-12 h-12 object-contain rounded-xl shrink-0" />
                        )}
                        <div className="flex-1 min-w-0">
                          <p className={`font-black text-sm truncate ${t.textPrimary}`}>{item.name}</p>
                          <p className={`text-[10px] font-medium ${t.textSecondary}`}>{item.color} &bull; Qty: {item.quantity}</p>
                          <p className={`text-[10px] font-mono ${t.textTertiary}`}>SN: {item.serialNumbers?.filter(Boolean).join(', ') || '-'}</p>
                        </div>
                        <button
                          onClick={() => setQcSwapItemIdx(idx)}
                          className="text-[10px] font-bold bg-red-500/20 border border-red-500/30 text-red-400 px-3 py-1.5 rounded-xl hover:bg-red-500/30 transition-all uppercase tracking-widest shrink-0"
                        >
                          Ada Masalah
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={handleQCApprove}
                    className={`w-full py-4 rounded-2xl font-black text-sm uppercase tracking-[0.15em] transition-all flex items-center justify-center gap-2 ${isDark ? 'bg-white text-black hover:bg-slate-100 shadow-[0_8px_32px_rgba(255,255,255,0.12)]' : 'bg-[#0f0f13] text-white hover:bg-[#1a1a1a] shadow-[0_8px_32px_rgba(0,0,0,0.12)]'}`}
                  >
                    <CheckCircle size={18} /> Semua OK — Cetak Struk
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={() => { setQcSwapItemIdx(null); setQcNewSN(''); }}
                    className={`text-xs font-bold flex items-center gap-1 mb-4 transition-colors ${t.textSecondary} hover:${t.textPrimary}`}
                  >
                    &larr; Kembali
                  </button>
                  <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-2xl mb-5">
                    <p className="text-[9px] font-black text-red-400 uppercase tracking-[0.2em] mb-1">Unit Bermasalah:</p>
                    <p className={`font-black text-sm ${t.textPrimary}`}>{qcPendingOrder.items[qcSwapItemIdx]?.name}</p>
                    <p className="text-[11px] text-red-400 font-bold mt-1">
                      SN Lama: {qcPendingOrder.items[qcSwapItemIdx]?.serialNumbers?.[0] || 'Tidak ada SN'}
                    </p>
                    <p className="text-[10px] text-red-400/60 mt-1">Unit ini akan ditandai DENT_DAMAGED di inventory.</p>
                  </div>
                  <div className="mb-5">
                    <label className={`text-[9px] font-black uppercase tracking-[0.2em] block mb-2 ${t.textTertiary}`}>
                      Scan / Input SN Unit Pengganti:
                    </label>
                    <input
                      type="text"
                      value={qcNewSN}
                      onChange={e => setQcNewSN(e.target.value.toUpperCase())}
                      placeholder="Scan barcode atau ketik SN baru..."
                      autoFocus
                      className={`w-full border px-3 py-3 rounded-xl text-sm font-bold font-mono uppercase tracking-wider outline-none transition-all ${t.input} ${t.inputFocus}`}
                    />
                  </div>
                  <button
                    onClick={handleUnitSwap}
                    disabled={!qcNewSN.trim() || qcProcessing}
                    className="w-full bg-amber-500/20 border border-amber-500/30 text-amber-300 py-4 rounded-2xl font-black text-sm uppercase tracking-[0.15em] hover:bg-amber-500/30 transition-all disabled:opacity-30"
                  >
                    {qcProcessing ? 'Memproses...' : 'Konfirmasi Tukar Unit'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL HELD CARTS */}
      {showParkedModal && (
        <div className={`fixed inset-0 ${t.modalBackdrop} flex items-center justify-center z-[100] p-4 animate-in fade-in duration-200`}>
          <div className={`border rounded-3xl w-full max-w-lg overflow-hidden ${t.modal}`}>
            <div className={`border-b ${t.divider} px-6 py-5 flex justify-between items-center`}>
              <div>
                <h2 className={`text-xl font-black tracking-tight flex items-center gap-2 ${t.textPrimary}`}>
                  <PauseCircle size={20} className="text-amber-400"/> Held Transactions
                </h2>
                <p className={`text-[9px] font-black uppercase tracking-[0.2em] mt-1 ${t.textTertiary}`}>Lanjutkan pesanan kustomer yang tertunda.</p>
              </div>
              <button
                onClick={() => setShowParkedModal(false)}
                className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all ${t.btn}`}
              >
                <X size={16}/>
              </button>
            </div>
            <div className="p-6 overflow-y-auto max-h-[60vh]">
              {parkedCarts.length === 0 ? (
                <div className={`text-center py-10 border-2 border-dashed ${isDark ? 'border-white/[0.06]' : 'border-black/[0.08]'} rounded-2xl`}>
                  <p className={`font-bold text-sm ${t.textTertiary}`}>Tidak ada transaksi yang sedang ditahan.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {parkedCarts.map((p) => (
                    <div key={p.id} className={`border p-4 rounded-2xl flex justify-between items-center transition-all group ${t.cartItem} ${t.cardHover}`}>
                      <div>
                        <p className={`font-bold text-sm uppercase tracking-wide ${t.textPrimary}`}>
                          {p.customer ? p.customer.fullName || p.customer.firstName : p.guestEmail || 'Walk-in Customer'}
                        </p>
                        <p className={`text-[9px] font-black uppercase tracking-[0.2em] mt-1 ${t.textTertiary}`}>
                          {new Date(p.timestamp).toLocaleTimeString('id-ID')} &bull; {p.cart.length} Items
                        </p>
                        <p className="text-sm font-black text-blue-400 mt-1.5">Rp {p.total.toLocaleString('id-ID')}</p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setParkedCarts(parkedCarts.filter(item => item.id !== p.id))}
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center hover:bg-red-500/20 hover:border-red-500/30 hover:text-red-400 transition-all ${t.btn}`}
                          title="Hapus Transaksi Ini"
                        >
                          <Trash2 size={14}/>
                        </button>
                        <button
                          onClick={() => handleResumeCart(p)}
                          className={`px-4 py-2 rounded-xl font-black text-[10px] uppercase tracking-widest transition-all flex items-center gap-1.5 ${isDark ? 'bg-white text-black hover:bg-slate-100 shadow-[0_4px_16px_rgba(255,255,255,0.1)]' : 'bg-[#0f0f13] text-white hover:bg-[#1a1a1a] shadow-[0_4px_16px_rgba(0,0,0,0.1)]'}`}
                        >
                          <PlayCircle size={13}/> Resume
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL SUCCESS — 3DS redirect (loading: tunggu QC; fallback: kalau fetch order gagal) */}
      {paymentDoneOrderId && (
        <div className={`fixed inset-0 ${t.modalBackdrop} flex items-center justify-center z-[300] p-4 animate-in fade-in duration-200`}>
          <div className={`border rounded-3xl w-full max-w-md overflow-hidden ${t.modal}`}>
            <div className="p-8 flex flex-col items-center text-center">
              <div className="w-16 h-16 bg-emerald-500/20 border border-emerald-500/30 rounded-2xl flex items-center justify-center mb-6">
                <CheckCircle size={32} className="text-emerald-400" />
              </div>
              <h2 className={`text-2xl font-black tracking-tight mb-2 ${t.textPrimary}`}>Pembayaran Berhasil</h2>
              <p className={`text-[9px] font-black uppercase tracking-[0.2em] mb-1 ${t.textTertiary}`}>Order ID</p>
              <p className={`font-mono font-black text-sm mb-2 ${t.textPrimary}`}>{paymentDoneOrderId}</p>
              {loading ? (
                <p className={`text-[11px] font-medium mb-8 animate-pulse ${t.textTertiary}`}>Menyiapkan QC Unboxing...</p>
              ) : (
                <>
                  <p className={`text-[11px] font-medium mb-8 ${t.textTertiary}`}>Transaksi dikonfirmasi. Tidak bisa memuat QC — cetak struk langsung.</p>
                  <div className="flex flex-col gap-3 w-full">
                    <button
                      onClick={() => window.open(`/receipt/${paymentDoneOrderId}`, '_blank', 'width=400,height=600')}
                      className={`w-full border py-3 rounded-2xl font-bold text-sm uppercase tracking-widest transition-all flex items-center justify-center gap-2 ${t.btn}`}
                    >
                      <Printer size={16} /> Cetak Struk
                    </button>
                    <button
                      onClick={() => setPaymentDoneOrderId(null)}
                      className={`w-full py-4 rounded-2xl font-black text-sm uppercase tracking-[0.15em] transition-all ${isDark ? 'bg-white text-black hover:bg-slate-100 shadow-[0_8px_32px_rgba(255,255,255,0.12)]' : 'bg-[#0f0f13] text-white hover:bg-[#1a1a1a] shadow-[0_8px_32px_rgba(0,0,0,0.12)]'}`}
                    >
                      Kembali ke Kasir
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
