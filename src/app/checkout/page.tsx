"use client";

import { useCartStore } from '@/store/cart';
import { useRouter } from 'next/navigation';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Link from '@/components/AppLink';
import { LOYALTY_ENABLED } from '@/lib/features';
import { couponTitle, type CouponInfo } from '@/lib/couponLabel';
import { CheckCircle2, MapPin, Plus, Edit2, X, Lock, Truck, Search, Store } from 'lucide-react';
import { useEffect, useState, useRef } from 'react';
import { auth, db } from '@/lib/firebase';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';

import { collection, getDocs, doc, addDoc, updateDoc, getDoc, query, where, increment } from 'firebase/firestore';
import { createClient } from 'next-sanity';
import { isCheckoutPreviewClient } from '@/lib/previewMode';
import { ORDER_LOGIN_HREF } from '@/lib/authNav';
import { baseProductId } from '@/lib/productKey';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

const NAV_QUERY = `*[_type == "navigation"][0] {
  ...,
  "shopPromo": { ...shopPromo, "imageUrl": shopPromo.image.asset->url },
  "explorePromo": { ...explorePromo, "imageUrl": explorePromo.image.asset->url },
  "supportPromo": { ...supportPromo, "imageUrl": supportPromo.image.asset->url },
  "mothersDayPromo": { ...mothersDayPromo, "imageUrl": mothersDayPromo.image.asset->url },
  shopCategories[] { ..., "imageUrl": categoryImage.asset->url }
}`;

export default function CheckoutPage() {
  const { cart, clearCart } = useCartStore();
  const router = useRouter();

  const [navData, setNavData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [user, setUser] = useState<any>(null);
  const [addresses, setAddresses] = useState<any[]>([]);
  const [selectedAddress, setSelectedAddress] = useState<any>(null);
  const [userTier, setUserTier] = useState('BRONZE');
  const [taxRate, setTaxRate] = useState(11); 


  // [+] STATE SISTEM POIN LOYALTI
  const [bosePoints, setBosePoints] = useState(0);
  const [pointsToUse, setPointsToUse] = useState<number | ''>(''); // [+] STATE PAJAK DINAMIS
  
  // --- STATE LIVE SEARCH KOTA ---
  const [citySuggestions, setCitySuggestions] = useState<any[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [showAddressForm, setShowAddressForm] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addressForm, setAddressForm] = useState({
    name: '', firstName: '', lastName: '', phone: '', street: '', city: '', cityId: '', zip: '', country: 'Indonesia'
  });

  const [guestForm, setGuestForm] = useState({
    firstName: '', lastName: '', email: '', phone: '', street: '', city: '', cityId: '', zip: ''
  });
  const [isGuestFormValid, setIsGuestFormValid] = useState(false);
  
  const [shippingOptions, setShippingOptions] = useState<any[]>([]);
  const [selectedShippingCost, setSelectedShippingCost] = useState<number>(0);
  const [loadingShipping, setLoadingShipping] = useState(false);
  const [subsidySettings, setSubsidySettings] = useState<any>(null);

  // [+] STATE UNTUK FITUR CLICK & COLLECT (AMBIL DI TOKO)
  const [deliveryMethod, setDeliveryMethod] = useState<'DELIVERY' | 'PICKUP'>('DELIVERY');
  const [storesList, setStoresList] = useState<any[]>([]);
  const [selectedPickupStore, setSelectedPickupStore] = useState<any>(null);
  const [storeSearch, setStoreSearch] = useState('');
  const [showAvailableOnly, setShowAvailableOnly] = useState(false);
  const [cartStocks, setCartStocks] = useState<Record<string, any>>({});

  // --- STATE PROMO CODE ---
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<any>(null);
  const [promoError, setPromoError] = useState('');
  const [loadingPromo, setLoadingPromo] = useState(false);
  const [myCoupons, setMyCoupons] = useState<CouponInfo[]>([]);
  useEffect(() => {
    if (!LOYALTY_ENABLED || !user || user.isAnonymous) { setMyCoupons([]); return; }
    (async () => {
      try {
        const token = await user.getIdToken();
        const r = await fetch('/api/coupons', { headers: { Authorization: `Bearer ${token}` } });
        const d = await r.json();
        setMyCoupons((d.items || []).filter((c: CouponInfo) => c.status === 'available'));
      } catch { setMyCoupons([]); }
    })();
  }, [user]);

  const subtotal = cart.reduce((total, item) => total + (item.price * item.quantity), 0);

  // --- KALKULASI SUBSIDI ONGKIR ---
  const today = new Date().toISOString().split('T')[0];
  const subsidyActive = subsidySettings?.subsidyEnabled === true
    && (!subsidySettings?.subsidyStartDate || today >= subsidySettings.subsidyStartDate)
    && (!subsidySettings?.subsidyEndDate || today <= subsidySettings.subsidyEndDate)
    && deliveryMethod === 'DELIVERY';
  const shippingSubsidy = subsidyActive
    ? Math.min(selectedShippingCost, subsidySettings?.subsidyAmount || 0)
    : 0;
  const customerShippingCost = selectedShippingCost - shippingSubsidy;

  // --- LOGIKA MENGHITUNG DISKON PROMO ---
  let discountAmount = 0;
  if (appliedPromo) {
    if (appliedPromo.type === 'percentage') {
      const calc = subtotal * (appliedPromo.value / 100);
      discountAmount = appliedPromo.maxDiscount ? Math.min(calc, appliedPromo.maxDiscount) : calc;
    }
    else if (appliedPromo.type === 'fixed') {
      discountAmount = appliedPromo.value;
    }
    else if (appliedPromo.type === 'freeShipping') {
      discountAmount = appliedPromo.maxDiscount ? Math.min(customerShippingCost, appliedPromo.maxDiscount) : customerShippingCost;
    }
  }

// [+] KALKULASI POIN (EARN & BURN)
  const pointsDiscount = Number(pointsToUse) * 100; // 1 Poin = Rp 100
  let multiplier = 1;
  if (userTier === 'SILVER') multiplier = 1.5;
  if (userTier === 'PLATINUM ELITE') multiplier = 2;
  const pointsEarned = Math.floor((subtotal / 10000) * multiplier);

  // Harga produk SUDAH termasuk PPN — taxAmount di sini cuma breakdown info
  // (diekstrak dari dalam subtotal), bukan biaya tambahan di atas subtotal.
  const taxAmount = Math.round(subtotal - subtotal / (1 + taxRate / 100));
  const total = Math.max(0, subtotal + customerShippingCost - discountAmount - pointsDiscount);

  useEffect(() => {
    sanityClient.fetch(NAV_QUERY).then(setNavData).catch(() => {});
  }, []);

  useEffect(() => {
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
    return () => { document.body.removeChild(script); }
  }, []);

  const fetchUserAddresses = async (uid: string) => {
    const querySnapshot = await getDocs(collection(db, "users", uid, "addresses"));
    const userAddresses = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    setAddresses(userAddresses);
    return userAddresses;
  };

  

    useEffect(() => {
      // [+] FETCH DAFTAR TOKO UNTUK OPSI PICKUP
      const fetchStores = async () => {
        const snap = await getDocs(collection(db, "stores"));
        setStoresList(snap.docs.map(doc => ({ id: doc.id, ...doc.data() })));
      };
      fetchStores();

      getDoc(doc(db, "settings", "shipping")).then(snap => {
        if (snap.exists()) setSubsidySettings(snap.data());
      }).catch(() => {});


      const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
        // Login anonim (dipasang otomatis oleh live chat) BUKAN akun pelanggan — perlakukan sebagai tamu
        // agar form tamu (nama, email, HP) tampil dan email pemesan tidak kosong.
        if (currentUser && currentUser.isAnonymous) { setUser(null); return; }
        if (currentUser) {
          setUser(currentUser);
          const addrs = await fetchUserAddresses(currentUser.uid);
          if (addrs.length > 0) handleSelectAddress(addrs[0]);

          // [+] HITUNG KASTA MEMBER UNTUK VALIDASI PROMO
          try {
            const configSnap = await getDoc(doc(db, "settings", "global_config"));
            const cData = configSnap.exists() ? configSnap.data() : { silverThreshold: 10000000, platinumThreshold: 30000000, taxRate: 11, isLive: false };
            if (cData.taxRate) setTaxRate(cData.taxRate);
            
            // Tarik data poin pengguna
            const userProfileSnap = await getDoc(doc(db, "users", currentUser.uid));
            if (userProfileSnap.exists()) {
              setBosePoints(userProfileSnap.data().bosePoints || 0);
            }

            const qOrders = query(collection(db, "orders"), where("customerEmail", "==", currentUser.email));
            const snapOrders = await getDocs(qOrders);
            const totalSpent = snapOrders.docs
              .map(d => d.data())
              .filter(o => ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status))
              .reduce((sum, o) => sum + (o.totalAmount || 0), 0);

            if (totalSpent >= cData.platinumThreshold) setUserTier('PLATINUM ELITE');
            else if (totalSpent >= cData.silverThreshold) setUserTier('SILVER');
            else setUserTier('BRONZE');
          } catch (err) {
            console.error("Gagal kalkulasi kasta di checkout", err);
          }
        }
      });
      return () => unsubscribe();
    }, []);

  // Fetch stock counts from Firestore (stocks field only — no SN registry)
  const fetchCartStocks = async () => {
    if (cart.length === 0) return;
    // Stok toko diambil dari Accurate; segarkan dulu kalau sudah basi (maks 8 detik).
    await Promise.race([
      fetch('/api/accurate/sync-stock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stale' }) }).catch(() => null),
      new Promise((r) => setTimeout(r, 8000)),
    ]);
    const uniqueProductIds = [...new Set(cart.map(item => baseProductId(item)))];
    const stocksMap: Record<string, any> = {};
    await Promise.all(uniqueProductIds.map(async (productId) => {
      try {
        const snap = await getDoc(doc(db, 'products', productId));
        if (snap.exists()) stocksMap[productId] = snap.data().stocks || {};
      } catch (e) {
        console.warn('[CartStocks] Failed to fetch', productId, e);
      }
    }));
    setCartStocks(stocksMap);
  };

  const checkStoreAvailability = (storeId: string): { isAvailable: boolean; isLowStock: boolean; stockInfo: string } => {
    for (const item of cart) {
      const productId = baseProductId(item);
      const colorKey = item.color || 'Standard';
      const stock = cartStocks[productId]?.[storeId]?.[colorKey] ?? 0;
      if (stock < item.quantity) return { isAvailable: false, isLowStock: false, stockInfo: `Stok habis` };
      if (stock < 3) return { isAvailable: true, isLowStock: true, stockInfo: `Tersisa ${stock}` };
    }
    return { isAvailable: true, isLowStock: false, stockInfo: 'Tersedia' };
  };

  // Fetch stock counts when stores list loads or cart changes
  useEffect(() => {
    if (storesList.length > 0 && cart.length > 0) fetchCartStocks();
  }, [storesList, cart]);

  // Trigger shipping fetch when cityId changes
  useEffect(() => {
    if (user) return;
    if (guestForm.cityId) {
      handleSelectAddress({ ...guestForm, id: 'guest-address' });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestForm.cityId]);

  // Keep isGuestFormValid in sync with all required fields
  useEffect(() => {
    if (user) return;
    const { firstName, email, street, cityId, phone } = guestForm;
    setIsGuestFormValid(!!(firstName && email && street && cityId && phone));
  }, [user, guestForm.firstName, guestForm.email, guestForm.street, guestForm.cityId, guestForm.phone]);

  const handleCitySearch = (keyword: string) => {
    // Bersihkan timer sebelumnya supaya tidak nembak tiap huruf
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);

    if (!keyword || keyword.length < 5) {
      setCitySuggestions([]);
      setShowSuggestions(false);
      return;
    }

    // Tunggu 400ms setelah user berhenti ngetik
    searchTimerRef.current = setTimeout(async () => {
      // Cancel request sebelumnya yang masih jalan
      if (abortControllerRef.current) abortControllerRef.current.abort();
      abortControllerRef.current = new AbortController();

      setIsSearching(true);
      try {
        const res = await fetch(`/api/cities?search=${encodeURIComponent(keyword)}`, {
          signal: abortControllerRef.current.signal,
        });
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          setCitySuggestions(data);
          setShowSuggestions(true);
        } else {
          setCitySuggestions([]);
          setShowSuggestions(false);
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') console.error("Gagal cari kota", err);
      } finally {
        setIsSearching(false);
      }
    }, 400);
  };

  const handleSaveAddress = async () => {
    if (!user) return;
    
    // [+] Validasi tambahan agar nama & jalan wajib diisi
    if (!addressForm.firstName || !addressForm.street || !addressForm.phone) {
      PremiumAlert.fire({ title: 'Form Belum Lengkap', text: 'Mohon isi Nama Depan, Nomor Telepon, dan Alamat Lengkap.', icon: 'warning' });
      return;
    }
    
    if (!addressForm.cityId) {
      PremiumAlert.fire({ title: 'Kota Tidak Valid', text: 'Tolong ketik dan pilih kota dari kotak saran (suggestion box).', icon: 'warning' });
      return;
    }

    const addrCol = collection(db, "users", user.uid, "addresses");
    if (editingAddressId) {
      await updateDoc(doc(db, "users", user.uid, "addresses", editingAddressId), addressForm);
    } else {
      await addDoc(addrCol, addressForm);
    }
    
    setShowAddressForm(false);
    setEditingAddressId(null);
    const updated = await fetchUserAddresses(user.uid);
    const newlySaved = updated.find((a: any) => a.name === addressForm.name) || updated[0];
    if (newlySaved) handleSelectAddress(newlySaved);
  };

  const openEditForm = (addr: any) => {
    setEditingAddressId(addr.id);
    setAddressForm(addr);
    setShowAddressForm(true);
  };

  const openAddForm = () => {
    setEditingAddressId(null);
    // [+] Auto-fill nama dari profil Google jika tersedia
    const userFirstName = user?.displayName ? user.displayName.split(' ')[0] : '';
    const userLastName = user?.displayName ? user.displayName.split(' ').slice(1).join(' ') : '';
    
    setAddressForm({ 
      name: '', 
      firstName: userFirstName, 
      lastName: userLastName, 
      phone: '', 
      street: '', 
      city: '', 
      cityId: '', 
      zip: '', 
      country: 'Indonesia' 
    });
    setShowAddressForm(true);
  };

  const handleSelectAddress = async (addr: any) => {
    setSelectedAddress(addr);
    setLoadingShipping(true);
    setShippingOptions([]);
    setSelectedShippingCost(0);

    try {
      const totalWeight = Math.max(1000, cart.reduce((sum, item) => sum + (1000 * item.quantity), 0));
      const destId = addr.cityId; 

      if (!destId) {
        PremiumAlert.fire({ title: 'Alamat Tidak Lengkap', text: 'Alamat ini tidak memiliki ID Kota yang valid. Silakan edit alamat.', icon: 'warning' });
        setLoadingShipping(false);
        return;
      }

      const response = await fetch('/api/shipping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination: destId, weight: totalWeight, courier: 'jne' }) 
      });

      const data = await response.json();
      if (data && data.length > 0) {
        const optionsList = data[0].costs || data;
        setShippingOptions(optionsList); 
        
        if (optionsList.length > 0) {
          const firstOption = optionsList[0];
          let defaultCost = 0;
          if (typeof firstOption.cost === 'number') defaultCost = firstOption.cost;
          else if (typeof firstOption.value === 'number') defaultCost = firstOption.value;
          else if (Array.isArray(firstOption.cost)) defaultCost = firstOption.cost[0]?.value || 0;
          
          setSelectedShippingCost(defaultCost);
        }
      }
    } catch (error) {
      console.error("Gagal ambil ongkir:", error);
    } finally {
      setLoadingShipping(false);
    }
  };

  // --- FUNGSI APPLY & REMOVE PROMO ---
  const applyPromo = async (codeOverride?: string) => {
    const codeToUse = (codeOverride || promoInput).trim();
    if (!codeToUse) return;
    setLoadingPromo(true);
    setPromoError('');
    try {
      const res = await fetch('/api/promo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // [+] LEMPAR KASTA KE API
        body: JSON.stringify({ code: codeToUse, subtotal, userTier, userId: user?.uid })
      });
      const data = await res.json();
      if (res.ok) {
        setAppliedPromo(data);
        setPromoInput(''); // Clear input after success
      } else {
        setPromoError(data.error);
        setAppliedPromo(null);
      }
    } catch (err) {
      setPromoError('Gagal memverifikasi promo.');
    } finally {
      setLoadingPromo(false);
    }
  };

  const removePromo = () => {
    setAppliedPromo(null);
    setPromoError('');
  };


  const handlePay = async () => {
    // Validasi beda antara Delivery dan Pickup
    if (deliveryMethod === 'DELIVERY') {
      if (!selectedAddress) {
        PremiumAlert.fire({ title: 'Missing Info', text: 'Please select or enter a shipping address first.', icon: 'warning' });
        return;
      }
      if (selectedShippingCost === 0 && shippingOptions.length > 0) {
        PremiumAlert.fire({ title: 'Missing Info', text: 'Please select a shipping method.', icon: 'warning' });
        return;
      }
    } else {
      if (!selectedPickupStore) {
        PremiumAlert.fire({ title: 'Missing Info', text: 'Pilih toko untuk lokasi pengambilan barang.', icon: 'warning' });
        return;
      }
      // Khusus guest yang milih pickup, tetep harus ngisi minimal nama & kontak
      if (!user && !isGuestFormValid) {
        PremiumAlert.fire({ title: 'Missing Info', text: 'Mohon isi form Guest Information (Nama, Email, No HP) agar kami bisa menghubungi Anda.', icon: 'warning' });
        return;
      }
    }
    
    setLoading(true);
    try {
      const customerEmail = user ? user.email : guestForm.email;
      // Untuk user login: nama/phone dari alamat terpilih, fallback ke addressForm (saat isi form baru), lalu displayName
      const activeAddr = selectedAddress || addressForm;
      const customerName = user
        ? (`${activeAddr.firstName || ''} ${activeAddr.lastName || ''}`.trim() || user.displayName || '')
        : `${guestForm.firstName} ${guestForm.lastName}`.trim();
      const customerPhone = user ? (activeAddr.phone || addressForm.phone || '') : guestForm.phone;

      
      const payloadAddress = deliveryMethod === 'PICKUP' 
        ? { 
            street: 'AMBIL DI TOKO', 
            city: selectedPickupStore.name, 
            zip: '-', 
            phone: customerPhone,
            mapsUrl: selectedPickupStore.mapsLink || '' 
          } 
        : selectedAddress;

      // GA4 begin_checkout
      if (typeof window !== 'undefined' && (window as any).gtag) {
        (window as any).gtag('event', 'begin_checkout', {
          currency: 'IDR',
          value: total,
          items: cart.map((item, idx) => ({
            item_id: item.id,
            item_name: item.name,
            item_variant: item.color || undefined,
            price: item.price,
            quantity: item.quantity,
            index: idx,
          })),
        });
      }

      // Token cuma dikirim buat akun asli (bukan sesi anonim guest) — dipakai server
      // buat verifikasi saldo Bose Points beneran sebelum diskon poin diterapkan.
      const idToken = (auth.currentUser && !auth.currentUser.isAnonymous)
        ? await auth.currentUser.getIdToken().catch(() => null)
        : null;

      if (isCheckoutPreviewClient) {
        setLoading(false);
        PremiumAlert.fire({ title: 'Mode Preview', text: 'Pembayaran dikunci di versi preview. Di situs live, tombol ini membuka halaman pembayaran Midtrans.', icon: 'info' });
        return;
      }
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          cart,
          shippingCost: customerShippingCost,
          shippingSubsidy: shippingSubsidy,
          taxAmount: taxAmount,
          customerName,
          customerEmail,
          customerPhone,
          address: payloadAddress,
          // DELIVERY tidak lagi auto-pilih cabang (nearest-branch guess-nya suka meleset) —
          // storeId dikosongkan biar order masuk pool "belum diklaim" dan semua cabang bisa
          // lihat & ambil manual lewat Order Management.
          storeId: deliveryMethod === 'PICKUP' ? selectedPickupStore.id : null,
          pointsUsed: Number(pointsToUse),
          pointsEarned: pointsEarned,
          promoCode: appliedPromo?.code || null,
          userTier,
          userId: user?.uid || null,
        })
      });
      const data = await response.json();

      // Cek apakah ada token Snap dari Midtrans
      if (response.ok && data.token) {
        // Angka yang beneran dipakai server buat nge-charge Midtrans — dipakai lagi
        // buat nulis dokumen order & motong poin, biar catatan Firestore-nya selalu
        // sinkron sama yang beneran dibayar (bukan angka mentah hasil hitung browser).
        const verifiedDiscount = typeof data.verifiedDiscount === 'number' ? data.verifiedDiscount : discountAmount;
        const verifiedPointsUsed = typeof data.verifiedPointsUsed === 'number' ? data.verifiedPointsUsed : Number(pointsToUse);

// 1. Simpan order ke Firebase
        let firebaseOrderId = "";
        try {
          // Guest (belum login) perlu sesi anonim dulu, karena Firestore rules
          // mensyaratkan request.auth != null untuk menulis ke collection "orders".
          if (!auth.currentUser) {
            await signInAnonymously(auth);
          }
          try { localStorage.setItem('bose-last-order', JSON.stringify({ orderId: data.orderId, email: customerEmail })); } catch { /* abaikan */ }
          const docRef = await addDoc(collection(db, "orders"), {
            orderId: data.orderId,
            customerEmail: customerEmail,
            customerName: customerName,
            userId: auth.currentUser?.uid || null,
            address: payloadAddress,
            // DELIVERY tidak lagi auto-pilih cabang (nearest-branch guess-nya suka meleset) —
          // storeId dikosongkan biar order masuk pool "belum diklaim" dan semua cabang bisa
          // lihat & ambil manual lewat Order Management.
          storeId: deliveryMethod === 'PICKUP' ? selectedPickupStore.id : null,
            items: cart,
            shippingCost: customerShippingCost,
            shippingSubsidy: shippingSubsidy,
            discount: verifiedDiscount,
            totalAmount: total,
            taxRate: taxRate,
            taxAmount: taxAmount,
            pointsUsed: verifiedPointsUsed,
            pointsEarned: pointsEarned,
            promoCode: appliedPromo?.code || null,
            status: 'PENDING',
            createdAt: new Date().toISOString(),
          });
          firebaseOrderId = docRef.id;
          if (verifiedPointsUsed > 0 && user) {
            await updateDoc(doc(db, "users", user.uid), { bosePoints: increment(-verifiedPointsUsed) });
          }
        } catch (fbError) {
          console.error("Gagal simpan order ke Firebase:", fbError);
          await PremiumAlert.fire({ title: 'Gagal Membuat Order', text: 'Tidak dapat menyimpan pesanan ke sistem. Silakan coba lagi.', icon: 'error' });
          setLoading(false);
          return;
        }

        (window as any).snap.pay(data.token, {
          onSuccess: function(result: any) {
            clearCart();
            router.push(`/success?order_id=${data.orderId}&transaction_status=${result.transaction_status || 'settlement'}`);
          },
          onPending: function(result: any) {
            PremiumAlert.fire({
              title: 'Payment Pending',
              text: 'Menunggu konfirmasi pembayaran Anda...',
              icon: 'info'
            }).then(() => {
              clearCart();
              router.push(`/success?order_id=${data.orderId}&transaction_status=${result.transaction_status || 'pending'}`);
            });
          },
          onError: async function() { 
            await PremiumAlert.fire({
              title: 'Payment Failed',
              text: 'Transaksi gagal diproses! Pesanan otomatis dibatalkan oleh sistem.',
              icon: 'error'
            });
            // [+] LOGIKA AUTO-CANCEL JIKA PEMBAYARAN GAGAL
            if (firebaseOrderId) {
               await updateDoc(doc(db, "orders", firebaseOrderId), { 
                 status: 'CANCELLED', 
                 cancelReason: 'Sistem Midtrans Gagal/Error' 
               });
               // [+] REFUND POIN KARENA BATAL
               if (verifiedPointsUsed > 0 && user) {
                 await updateDoc(doc(db, "users", user.uid), { bosePoints: increment(verifiedPointsUsed) });
               }
            }
          },
          onClose: async function() { 
            // [+] LOGIKA TANYA KUSTOMER DENGAN UI PREMIUM
            const result = await PremiumConfirm.fire({
              title: 'Batalkan Pesanan?',
              html: 'Kamu menutup popup sebelum menyelesaikan pembayaran.<br><br>Apakah kamu ingin <b>MEMBATALKAN</b> pesanan ini?',
              icon: 'warning',
              confirmButtonText: 'Ya, Batalkan',
              cancelButtonText: 'Simpan ke Draft'
            });

            if (result.isConfirmed && firebaseOrderId) {
               await updateDoc(doc(db, "orders", firebaseOrderId), { 
                 status: 'CANCELLED', 
                 cancelReason: 'Dibatalkan Kustomer (Menutup Popup Pembayaran)' 
               });
               // [+] REFUND POIN KARENA BATAL
               if (verifiedPointsUsed > 0 && user) {
                 await updateDoc(doc(db, "users", user.uid), { bosePoints: increment(verifiedPointsUsed) });
               }
               PremiumAlert.fire({
                 title: 'Order Cancelled',
                 text: 'Pesanan kamu berhasil dibatalkan.',
                 icon: 'success',
                 timer: 3000
               });
            } else {
               PremiumAlert.fire({
                 title: 'Saved to Draft',
                 text: 'Pesanan tersimpan sebagai PENDING. Silakan bayar melalui menu My Orders.',
                 icon: 'info'
               }).then(() => {
                 clearCart();
                 router.push('/account'); 
               });
            }
          }
        });
        
      } else {
        const isStockError = data.error === 'Stok Habis' || data.error === 'Stok Tidak Mencukupi';
        PremiumAlert.fire({
          title: isStockError ? 'Stok Tidak Tersedia' : 'Checkout Gagal',
          text: data.detail || data.error || 'Terjadi kesalahan internal. Silakan coba lagi.',
          icon: 'error'
        });
      }
    } catch (error) {
      PremiumAlert.fire({ title: 'System Error', text: 'Terjadi kesalahan sistem saat menghubungi backend.', icon: 'error' });
      console.error("Checkout error:", error);
    } finally {
      setLoading(false);
    }
  };

  if (cart.length === 0) {
    return (
      <main className="min-h-screen bg-white text-[#191919] font-sans flex flex-col">
        <Header navData={navData} />
        <div className="flex-grow flex flex-col items-center justify-center py-32 px-4">
          <h2 className="text-3xl md:text-[40px] font-black tracking-tighter uppercase mb-6">Keranjang Anda kosong</h2>
          <Link href="/shop" className="bg-[#131317] text-white px-12 py-5 font-bold uppercase tracking-[0.2em] text-[12px] hover:bg-black transition-all shadow-xl active:scale-95">Lanjut belanja</Link>
        </div>
        <Footer />
      </main>
    );
  }

  return (
    <main className="kr-ui kr-checkout min-h-screen bg-[#f2f2f2] text-[#181818]">
      <Header navData={navData} />

      <div className="max-w-[1060px] mx-auto px-[15px] md:px-[20px] pt-[40px] md:pt-[60px] pb-[80px]">
        {/* Judul tengah seperti halaman 결제하기 bose.co.kr */}
        <div className="text-center mb-[30px] md:mb-[40px]">
          <h1 className="text-[24px] md:text-[28px] font-normal text-[#181818]">Pembayaran</h1>
          <p className="flex items-center justify-center gap-1.5 text-[12px] text-[#757575] mt-2"><Lock size={12} /> Pembayaran aman melalui Midtrans</p>
          {isCheckoutPreviewClient && (
            <p className="inline-block mt-3 px-3 py-1.5 bg-[#fff4d6] text-[#7a5a00] text-[12px]">Mode preview — pembayaran dikunci, data kota & ongkir hanya contoh.</p>
          )}
        </div>

        <div className="flex flex-col lg:flex-row gap-[16px] items-start">
          <div className="flex-1 min-w-0 w-full flex flex-col gap-[16px]">
            
            {/* METODE: dipilih paling awal supaya tidak perlu scroll melewati form alamat */}
            <div className="order-1 bg-white p-[20px] md:p-[24px]">
              <h2 className="text-[20px] md:text-[22px] font-bold mb-[20px]">Metode pengiriman</h2>
              {/* TOGGLE METHOD */}
              <div className="flex flex-col sm:flex-row gap-3">
                <button 
                  onClick={() => { setDeliveryMethod('DELIVERY'); setSelectedShippingCost(shippingOptions[0]?.cost || 0); }}
                  className={`flex-1 py-4 px-6 border-2 rounded-xl font-bold text-[14px] transition-all flex items-center justify-center gap-3 ${deliveryMethod === 'DELIVERY' ? 'border-black bg-gray-50' : 'border-gray-200 text-gray-400 hover:border-gray-300'}`}
                >
                  <Truck size={18} /> Dikirim ke alamat
                </button>
                <button 
                  onClick={() => { setDeliveryMethod('PICKUP'); setSelectedShippingCost(0); }}
                  className={`flex-1 py-4 px-6 border-2 rounded-xl font-bold text-[14px] transition-all flex items-center justify-center gap-3 ${deliveryMethod === 'PICKUP' ? 'border-black bg-gray-50' : 'border-gray-200 text-gray-400 hover:border-gray-300'}`}
                >
                  <Store size={18} /> Ambil di toko (gratis)
                </button>
              </div>

            </div>

            {/* STEP 1: SHIPPING ADDRESS */}
            <div className={`bg-white p-[20px] md:p-[24px] ${deliveryMethod === 'PICKUP' ? 'order-3' : 'order-2'}`}>
              <h2 className="text-[20px] md:text-[22px] font-bold mb-[20px] flex items-center gap-3"> Data pengiriman</h2>
              
              {!user ? (
                <div className="bg-white">
                  <div className="flex justify-between items-center mb-8 border-b border-gray-100 pb-4">
                    <h3 className="font-bold uppercase tracking-widest text-[13px]">Data pemesan</h3>
                    <Link href={ORDER_LOGIN_HREF} className="text-[11px] font-bold text-gray-500 hover:text-black underline underline-offset-4 flex items-center gap-1">Sudah punya akun? Masuk</Link>
                  </div>
                  
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-[10px] gap-y-[14px]">
                      <div className="flex flex-col relative group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Nama depan *</label>
                        <input placeholder="Misal: Muhammad" className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" value={guestForm.firstName || ''} onChange={(e) => setGuestForm({...guestForm, firstName: e.target.value})} />
                      </div>
                      <div className="flex flex-col relative group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Nama belakang</label>
                        <input placeholder="Misal: Rizal" className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" value={guestForm.lastName || ''} onChange={(e) => setGuestForm({...guestForm, lastName: e.target.value})} />
                      </div>
                      <div className="md:col-span-2 flex flex-col relative group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Email *</label>
                        <input placeholder="Misal: rizal@email.com" type="email" className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" value={guestForm.email || ''} onChange={(e) => setGuestForm({...guestForm, email: e.target.value})} />
                      </div>
                      <div className="md:col-span-2 flex flex-col relative group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Alamat lengkap *</label>
                        <input placeholder="Misal: Jl. Sudirman No. 10, RT 01/RW 02, Patokan: Sebelah Indomaret" className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" value={guestForm.street || ''} onChange={(e) => setGuestForm({...guestForm, street: e.target.value})} />
                      </div>
                      
                      {/* CUSTOM DROPDOWN KOTA UNTUK GUEST */}
                      <div className="md:col-span-2 flex flex-col relative group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black flex justify-between">
                          Kota / kecamatan * {isSearching && <span className="text-gray-400 animate-pulse normal-case font-medium">Mencari...</span>}
                        </label>
                        <div className="relative">
                          <input 
                            placeholder="Ketik nama kota/kecamatan..."
                            className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium pr-8"
                            value={guestForm.city || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setGuestForm({...guestForm, city: val, cityId: ''});
                            handleCitySearch(val);
                          }}
                          onFocus={() => { if(citySuggestions.length > 0) setShowSuggestions(true); }}
                          onBlur={() => setTimeout(() => setShowSuggestions(false), 200)} 
                        />
                        <Search className="absolute right-0 top-3 text-gray-400" size={16} />
                        
                        {showSuggestions && citySuggestions.length > 0 && (
                          <ul className="absolute top-full left-0 w-full mt-1 bg-white border border-gray-200 shadow-xl max-h-52 overflow-y-auto z-50 rounded-b-md">
                            {citySuggestions.map((city: any) => (
                              <li 
                                key={city.city_id} 
                                className="p-3 text-[13px] font-medium text-gray-700 hover:text-black hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-0"
                                onMouseDown={() => {
                                  setGuestForm({...guestForm, city: city.city_name, cityId: city.city_id});
                                  setShowSuggestions(false);
                                }}
                              >
                                {city.city_name}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col relative group">
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Nomor HP *</label>
                      <input placeholder="Misal: 08123456789" className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" value={guestForm.phone || ''} onChange={(e) => setGuestForm({...guestForm, phone: e.target.value})} />
                    </div>
                  </div>
                  
                  {/* Auto-confirmed — no button needed. Subtle status indicator. */}
                  <div className={`mt-10 flex items-center gap-2 transition-all duration-500 ${isGuestFormValid ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1 pointer-events-none'}`}>
                    <CheckCircle2 size={14} className="text-green-600 shrink-0" />
                    <span className="text-[11px] font-bold text-green-700 uppercase tracking-widest">Alamat dikonfirmasi — pilih pengiriman di bawah</span>
                  </div>
                </div>
              ) : showAddressForm ? (
                <div className="bg-white p-8 md:p-10 border border-gray-200 shadow-sm animate-in fade-in duration-300">
                  <div className="flex justify-between items-center mb-8 border-b border-gray-100 pb-4">
                    <h3 className="font-bold uppercase tracking-widest text-[13px]">{editingAddressId ? 'Ubah alamat' : 'Tambah alamat baru'}</h3>
                    <button onClick={() => setShowAddressForm(false)} className="text-gray-400 hover:text-black transition-colors"><X size={24}/></button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-[10px] gap-y-[14px]">
                    <div className="md:col-span-2 flex flex-col group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Label alamat (contoh: Rumah / Kantor)</label>
                        <input value={addressForm.name || ''} onChange={e => setAddressForm({...addressForm, name: e.target.value})} className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" />
                    </div>
                    <div className="flex flex-col group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Nama depan *</label>
                        <input placeholder="Misal: Muhammad" value={addressForm.firstName || ''} onChange={e => setAddressForm({...addressForm, firstName: e.target.value})} className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" />
                    </div>
                    <div className="flex flex-col group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Nama belakang</label>
                        <input placeholder="Misal: Rizal" value={addressForm.lastName || ''} onChange={e => setAddressForm({...addressForm, lastName: e.target.value})} className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" />
                    </div>
                    <div className="flex flex-col group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Nomor HP *</label>
                        <input placeholder="Misal: 08123456789" value={addressForm.phone || ''} onChange={e => setAddressForm({...addressForm, phone: e.target.value})} className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" />
                    </div>

                    {/* CUSTOM DROPDOWN KOTA UNTUK LOGGED IN USER */}
                    <div className="flex flex-col group relative">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black flex justify-between">
                          Kota / kecamatan * {isSearching && <span className="text-gray-400 animate-pulse normal-case font-medium">Mencari...</span>}
                        </label>
                        <div className="relative">
                          <input 
                            placeholder="Ketik nama kota/kecamatan..."
                            className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium pr-8"
                            value={addressForm.city || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setAddressForm({...addressForm, city: val, cityId: ''});
                              handleCitySearch(val);
                            }}
                            onFocus={() => { if(citySuggestions.length > 0) setShowSuggestions(true); }}
                            onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                          />
                          <Search className="absolute right-0 top-3 text-gray-400" size={16} />
                          
                          {showSuggestions && citySuggestions.length > 0 && (
                            <ul className="absolute top-full left-0 w-full mt-1 bg-white border border-gray-200 shadow-xl max-h-52 overflow-y-auto z-50 rounded-b-md">
                              {citySuggestions.map((city: any) => (
                                <li 
                                  key={city.city_id} 
                                  className="p-3 text-[13px] font-medium text-gray-700 hover:text-black hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-0"
                                  onMouseDown={() => {
                                    setAddressForm({...addressForm, city: city.city_name, cityId: city.city_id});
                                    setShowSuggestions(false);
                                  }}
                                >
                                  {city.city_name}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                    </div>

                    <div className="md:col-span-2 flex flex-col group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Alamat lengkap *</label>
                        <input placeholder="Misal: Jl. Sudirman No. 10, RT 01/RW 02, Patokan: Sebelah Indomaret" value={addressForm.street || ''} onChange={e => setAddressForm({...addressForm, street: e.target.value})} className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" />
                    </div>
                    <div className="flex flex-col group">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 group-focus-within:text-black">Kode pos</label>
                        <input value={addressForm.zip || ''} onChange={e => setAddressForm({...addressForm, zip: e.target.value})} className="w-full bg-transparent border-b-2 border-gray-200 py-2 outline-none focus:border-black text-[15px] font-medium" />
                    </div>
                  </div>
                  <div className="mt-12 flex gap-4">
                    <button onClick={handleSaveAddress} className="bg-black text-white px-10 py-4 font-bold uppercase text-[11px] tracking-[0.2em] hover:bg-gray-900 transition-colors shadow-md">Simpan alamat</button>
                    <button onClick={() => setShowAddressForm(false)} className="border border-black text-black px-10 py-4 font-bold uppercase text-[11px] tracking-[0.2em] hover:bg-gray-50 transition-colors">Batal</button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {addresses.map(addr => (
                    <div key={addr.id} className={`p-6 border transition-all duration-300 relative group cursor-pointer ${selectedAddress?.id === addr.id ? 'border-black bg-white shadow-md ring-1 ring-black' : 'border-gray-200 bg-[#fcfcfc] hover:border-gray-400 hover:shadow-sm'}`}>
                      {selectedAddress?.id === addr.id && <CheckCircle2 className="absolute top-5 right-5 text-black" size={20} />}
                      <div className="flex justify-between items-start mb-4">
                         <div className="flex items-center gap-2" onClick={() => handleSelectAddress(addr)}>
                            <MapPin size={18} className={selectedAddress?.id === addr.id ? 'text-black' : 'text-gray-400'} />
                            <span className="font-black text-[14px] uppercase tracking-tighter">{addr.name}</span>
                         </div>
                         <button onClick={(e) => { e.stopPropagation(); openEditForm(addr); }} className="text-gray-400 hover:text-black opacity-0 group-hover:opacity-100 transition-opacity p-1"><Edit2 size={16}/></button>
                      </div>
                      <div className="text-[14px] text-gray-600 font-medium leading-relaxed" onClick={() => handleSelectAddress(addr)}>
                        <p className="text-black font-bold mb-1">{addr.firstName} {addr.lastName}</p>
                        <p>{addr.street}</p>
                        <p>{addr.city}, {addr.zip}</p>
                        <p className="mt-2 text-gray-500">{addr.phone}</p>
                      </div>
                    </div>
                  ))}
                  
                  <button onClick={openAddForm} className="border-2 border-dashed border-gray-200 bg-[#fafafa] p-8 flex flex-col items-center justify-center hover:border-black hover:bg-white transition-all group min-h-[200px]">
                    <div className="w-12 h-12 rounded-full bg-white border border-gray-200 flex items-center justify-center mb-4 group-hover:border-black transition-colors shadow-sm">
                        <Plus className="w-6 h-6 text-gray-400 group-hover:text-black transition-colors" />
                    </div>
                    <span className="text-[12px] font-bold uppercase tracking-widest text-gray-500 group-hover:text-black">Tambah alamat baru</span>
                  </button>
                </div>
              )}
            </div>

{/* STEP 2: SHIPPING / PICKUP METHOD */}
            <div className={`bg-white p-[20px] md:p-[24px] transition-all duration-500 ${deliveryMethod === 'PICKUP' ? 'order-2' : 'order-3'} ${deliveryMethod === 'DELIVERY' && !selectedAddress ? 'opacity-40 grayscale pointer-events-none' : 'opacity-100'}`}>
              <h2 className="text-[20px] md:text-[22px] font-bold mb-[20px] flex items-center gap-3">
                {deliveryMethod === 'PICKUP' ? 'Pilih toko pengambilan' : 'Pilih layanan pengiriman'}
              </h2>

              <div className="flex flex-col gap-4">
                {deliveryMethod === 'DELIVERY' ? (
                  // KONTEN LOGISTIK RAJAONGKIR
                  loadingShipping ? (
                    <div className="flex items-center gap-3 text-sm font-bold text-gray-500 p-4">
                      <div className="w-5 h-5 border-2 border-gray-300 border-t-black rounded-full animate-spin"></div>
                      Calculating best rates...
                    </div>
                  ) : shippingOptions.length === 0 ? (
                    <p className="text-[14px] text-gray-500 font-medium p-4 text-center border border-dashed border-gray-200">Pilih alamat di atas untuk melihat pilihan pengiriman.</p>
                  ) : (
                    <>
                      {shippingOptions.map((option: any, idx: number) => {
                        const optionName = option.service || option.name || option.description || "Reguler";
                        let optionCost = 0;
                        if (typeof option.cost === 'number') optionCost = option.cost;
                        else if (typeof option.value === 'number') optionCost = option.value;
                        else if (Array.isArray(option.cost)) optionCost = option.cost[0]?.value || 0;

                        let optionEtd = option.etd || option.estimation || "-";
                        if (Array.isArray(option.cost)) optionEtd = option.cost[0]?.etd || optionEtd;

                        return (
                          <label
                            key={idx}
                            onClick={() => setSelectedShippingCost(optionCost)}
                            className={`flex items-center justify-between p-5 border transition-all cursor-pointer rounded-lg ${selectedShippingCost === optionCost ? 'border-black ring-1 ring-black bg-[#fafafa]' : 'border-gray-200 hover:border-gray-300'}`}
                          >
                            <div className="flex items-center gap-5">
                              <div className={`w-5 h-5 rounded-full border flex items-center justify-center ${selectedShippingCost === optionCost ? 'border-black' : 'border-gray-300'}`}>
                                  {selectedShippingCost === optionCost && <div className="w-3 h-3 bg-black rounded-full"></div>}
                              </div>
                              <div>
                                <p className="font-bold text-[15px] uppercase tracking-wide text-[#191919]">JNE {optionName}</p>
                                <p className="text-[13px] text-gray-500 font-medium mt-0.5">Estimated Delivery: {optionEtd} Business Days</p>
                              </div>
                            </div>
                            <span className="font-black text-[16px]">Rp {optionCost.toLocaleString('id-ID')}</span>
                          </label>
                        )
                      })}
                    </>
                  )
                ) : (
                  // KONTEN CLICK & COLLECT (AMBIL DI TOKO)
                  <div className="flex flex-col gap-4 animate-in fade-in zoom-in duration-300">
                    <p className="text-sm font-medium text-gray-600 mb-2">Pilih lokasi toko resmi Bose untuk pengambilan barang. Anda tidak akan dikenakan biaya ongkos kirim.</p>

                    {/* Search & filter bar */}
                    <div className="flex flex-col sm:flex-row gap-3 mb-1">
                      <div className="relative flex-1">
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
                        <input
                          type="text"
                          placeholder="Cari toko... (contoh: Jakarta, Surabaya)"
                          value={storeSearch}
                          onChange={e => setStoreSearch(e.target.value)}
                          className="w-full pl-9 pr-9 py-2.5 border border-gray-200 rounded-lg text-sm font-medium focus:outline-none focus:border-black transition"
                        />
                        {storeSearch && (
                          <button onClick={() => setStoreSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-black transition">
                            <X size={14}/>
                          </button>
                        )}
                      </div>
                      <label className="flex items-center gap-2 text-xs font-bold text-gray-600 cursor-pointer whitespace-nowrap select-none py-2.5">
                        <input
                          type="checkbox"
                          checked={showAvailableOnly}
                          onChange={e => setShowAvailableOnly(e.target.checked)}
                          className="accent-black w-3.5 h-3.5"
                        />
                        Stok tersedia saja
                      </label>
                    </div>

                    {(() => {
                      const visibleStores = storesList
                        .filter((s: any) => `${s.name} ${s.address}`.toLowerCase().includes(storeSearch.toLowerCase()))
                        .filter((s: any) => !showAvailableOnly || checkStoreAvailability(s.id).isAvailable);

                      return (
                        <>
                          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest -mt-1">
                            {visibleStores.length} toko {showAvailableOnly ? 'dengan stok tersedia' : 'ditemukan'}
                          </p>

                          {visibleStores.length === 0 ? (
                            <p className="text-center text-sm text-gray-400 py-6 font-medium border border-dashed border-gray-200 rounded-lg">
                              Tidak ada toko yang cocok.{' '}
                              <button onClick={() => { setStoreSearch(''); setShowAvailableOnly(false); }} className="underline hover:text-black transition">Reset</button>
                            </p>
                          ) : (
                            <div className="flex flex-col gap-3 max-h-[60vh] md:max-h-[460px] overflow-y-auto pr-1 -mr-1">
                            {visibleStores.map((store: any) => {
                              const storeStatus = checkStoreAvailability(store.id);
                              return (
                                <label
                                  key={store.id}
                                  onClick={() => { if (storeStatus.isAvailable) setSelectedPickupStore(store); }}
                                  className={`flex items-center justify-between p-5 border transition-all rounded-lg ${
                                    !storeStatus.isAvailable ? 'opacity-50 cursor-not-allowed bg-gray-50 border-gray-200 grayscale' :
                                    selectedPickupStore?.id === store.id ? 'border-black ring-1 ring-black bg-[#fafafa] cursor-pointer' :
                                    'border-gray-200 hover:border-gray-300 cursor-pointer'
                                  }`}
                                >
                                  <div className="flex items-start gap-5">
                                    <div className={`w-5 h-5 mt-0.5 rounded-full border flex items-center justify-center shrink-0 ${selectedPickupStore?.id === store.id ? 'border-black' : 'border-gray-300'}`}>
                                      {selectedPickupStore?.id === store.id && <div className="w-3 h-3 bg-black rounded-full"></div>}
                                    </div>
                                    <div>
                                      <p className="font-bold text-[15px] uppercase tracking-wide text-[#191919] flex items-center flex-wrap gap-2">
                                        {store.name}
                                        {!storeStatus.isAvailable ? (
                                          <span className="text-[9px] bg-red-100 text-red-700 px-2 py-0.5 rounded font-black tracking-widest">{storeStatus.stockInfo}</span>
                                        ) : storeStatus.isLowStock ? (
                                          <span className="text-[9px] bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded font-black tracking-widest animate-pulse border border-yellow-200">⚠️ {storeStatus.stockInfo}</span>
                                        ) : (
                                          <span className="text-[9px] bg-green-100 text-green-700 px-2 py-0.5 rounded font-black tracking-widest border border-green-200">Tersedia</span>
                                        )}
                                      </p>
                                      <p className="text-[13px] text-gray-500 font-medium mt-1.5 leading-relaxed max-w-sm">{store.address}</p>
                                    </div>
                                  </div>
                                </label>
                              );
                            })}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* KOLOM KANAN: ORDER SUMMARY */}
          <div className="w-full lg:w-[360px] lg:sticky lg:top-[20px]">
            <div className="bg-white">
              <div className="p-[20px] md:p-[24px] border-b border-[#eee]">
                <h2 className="text-[20px] md:text-[22px] font-bold mb-[20px]">Ringkasan pesanan</h2>
                <div className="flex flex-col gap-6 max-h-[350px] overflow-y-auto hide-scrollbar pr-2">
                  {cart.map((item) => (
                    <div key={item.id} className="flex gap-5">
                      <div className="w-20 h-20 bg-white border border-gray-100 flex-shrink-0 p-2 shadow-sm">
                        <img src={item.image} className="w-full h-full object-contain mix-blend-multiply" alt={item.name} />
                      </div>
                      <div className="flex-1 flex flex-col justify-center">
                        <p className="font-bold text-[14px] leading-snug line-clamp-2 mb-1 text-[#191919]">{item.name}</p>
                        <div className="flex justify-between items-center w-full mt-1">
                          <p className="text-[13px] text-gray-500 font-medium">Qty: {item.quantity}</p>
                          <p className="font-black text-[14px]">Rp {(item.price * item.quantity).toLocaleString('id-ID')}</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* BAGIAN PROMO CODE */}
              <div className="p-8 md:p-10 bg-[#fafafa] border-b border-gray-200">
                {!appliedPromo ? (
                  <div className="flex flex-col gap-3">
                    <label className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">Kode promo / voucher</label>
                    {myCoupons.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {myCoupons.map((c) => (
                          <button key={c.code} type="button" onClick={() => applyPromo(c.code)} disabled={loadingPromo}
                            className="text-left border border-dashed border-gray-400 bg-white px-3 py-2 hover:border-black transition-colors disabled:opacity-50">
                            <span className="block text-[10px] font-bold tracking-widest text-gray-400 uppercase">Kupon Anda · {c.code}</span>
                            <span className="block text-[12px] font-black text-[#131317]">{couponTitle(c)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex gap-3">
                      <input 
                        value={promoInput}
                        onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                        placeholder="Masukkan kode" 
                        className="flex-1 bg-white border border-gray-300 px-4 py-3 outline-none focus:border-black text-[13px] font-bold uppercase"
                      />
                      <button 
                        onClick={() => applyPromo()}
                        disabled={loadingPromo || !promoInput}
                        className="bg-black text-white px-6 font-bold uppercase tracking-widest text-[11px] disabled:opacity-50 hover:bg-gray-800 transition-colors"
                      >
                        {loadingPromo ? '...' : 'Pakai'}
                      </button>
                    </div>
                    {promoError && <p className="text-red-500 text-[12px] font-bold mt-1">{promoError}</p>}
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    <label className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">Promo dipakai</label>
                    <div className="flex justify-between items-center bg-green-50 border border-green-200 p-4">
                      <div className="flex items-center gap-2 text-green-700">
                        <CheckCircle2 size={16} />
                        <span className="font-bold uppercase text-[12px] tracking-widest">{appliedPromo.code}</span>
                      </div>
                      <button onClick={removePromo} className="text-gray-400 hover:text-red-500 transition-colors"><X size={16}/></button>
                    </div>
                  </div>
                )}
              </div>

              {/* [+] BOSE ELITE REWARDS (GLASSMORPHISM UI) — HIDDEN: program on hold */}
              {false && user && (
                <div className="p-8 md:p-10 relative overflow-hidden bg-gradient-to-br from-gray-50 to-gray-100 border-b border-gray-200">
                  <div className="absolute top-0 right-0 w-32 h-32 bg-white opacity-50 rounded-full blur-2xl -mr-10 -mt-10"></div>
                  <div className="relative z-10">
                    <div className="flex justify-between items-center mb-4">
                      <h3 className="text-[11px] font-black uppercase tracking-widest text-gray-800 flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-black"></span> Bose Elite Rewards
                      </h3>
                      <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest bg-white/50 backdrop-blur-md px-2 py-1 rounded-md border border-gray-200">{userTier}</span>
                    </div>
                    
                    <div className="flex justify-between items-end mb-4">
                      <div>
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Poin tersedia</p>
                        <p className="text-2xl font-black tracking-tighter">{bosePoints.toLocaleString('id-ID')}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Poin yang didapat</p>
                        <p className="text-sm font-black text-green-600">+{pointsEarned.toLocaleString('id-ID')} Pts</p>
                      </div>
                    </div>

                    {bosePoints > 0 && (
                      <div className="flex gap-3">
                        <input 
                          type="number" 
                          max={bosePoints}
                          value={pointsToUse}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setPointsToUse(val > bosePoints ? bosePoints : val);
                          }}
                          placeholder="Tukar poin..." 
                          className="flex-1 bg-white/60 backdrop-blur-sm border border-gray-300 px-4 py-3 outline-none focus:border-black text-[13px] font-bold"
                        />
                        <button 
                          onClick={() => setPointsToUse(bosePoints)}
                          className="bg-black text-white px-4 font-bold uppercase tracking-widest text-[10px] hover:bg-gray-800 transition-colors shadow-sm rounded-md"
                        >
                          Max
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="p-8 md:p-10 bg-white border-b border-gray-200">
                <div className="space-y-3 text-[14px] font-medium">
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500">Subtotal ({cart.reduce((s, i) => s + i.quantity, 0)} item)</span>
                    <span className="text-black font-bold">Rp {subtotal.toLocaleString('id-ID')}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500">PPN {taxRate}% (sudah termasuk harga)</span>
                    <span className="text-black font-bold">Rp {taxAmount.toLocaleString('id-ID')}</span>
                  </div>

                  <div className="flex justify-between items-center pt-3 border-t border-dashed border-gray-200">
                    <span className="text-gray-500">Ongkos Kirim</span>
                    {selectedShippingCost > 0
                      ? <span className={`font-bold ${shippingSubsidy > 0 ? 'line-through text-gray-400 text-[12px]' : 'text-black'}`}>Rp {selectedShippingCost.toLocaleString('id-ID')}</span>
                      : <span className="text-amber-500 font-medium text-[12px]">Pilih metode pengiriman</span>
                    }
                  </div>
                  {shippingSubsidy > 0 && selectedShippingCost > 0 && (
                    <>
                      <div className="flex justify-between items-center text-green-600 font-bold">
                        <span>Subsidi Ongkir</span>
                        <span>- Rp {shippingSubsidy.toLocaleString('id-ID')}</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-gray-500">Ongkos Kirim yang Anda Bayar</span>
                        <span className="text-black font-bold">
                          {customerShippingCost === 0 ? 'GRATIS' : `Rp ${customerShippingCost.toLocaleString('id-ID')}`}
                        </span>
                      </div>
                    </>
                  )}

                  {discountAmount > 0 && (
                    <div className="flex justify-between items-center text-green-600 font-bold">
                      <span>Diskon ({appliedPromo?.code})</span>
                      <span>- Rp {discountAmount.toLocaleString('id-ID')}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="p-[20px] md:p-[24px] bg-white border-t-[8px] border-[#f2f2f2]">
                {selectedShippingCost > 0 ? (
                  <div className="flex justify-between items-end mb-8">
                    <span className="text-[16px] font-bold">Total pembayaran</span>
                    <span className="text-[22px] font-bold text-[#181818]">Rp {total.toLocaleString('id-ID')}</span>
                  </div>
                ) : (
                  <div className="mb-8">
                    <div className="flex justify-between items-end mb-1.5">
                      <span className="text-[15px] font-bold text-[#757575] shrink-0">Estimasi total</span>
                      <span className="text-[22px] font-bold text-[#181818]">Rp {Math.max(0, subtotal - discountAmount - pointsDiscount).toLocaleString('id-ID')}</span>
                    </div>
                    <p className="text-right text-[11px] text-amber-500 font-semibold">+ ongkos kirim belum dipilih</p>
                  </div>
                )}

                <button 
                  onClick={handlePay}
                  // [+] LOGIKA DISABLED BARU: Support Delivery & Pick Up
                  disabled={
                    loading || 
                    cart.length === 0 || 
                    (deliveryMethod === 'DELIVERY' ? (!selectedAddress || selectedShippingCost === 0) : !selectedPickupStore)
                  }
                  className="w-full relative bg-[#181818] text-white h-[52px] text-[16px] font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                                    <span className="relative flex items-center justify-center gap-3">
                    {loading ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <Lock size={16} />} 
                    {loading ? "Memproses..." : "Bayar sekarang"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Footer />
    </main>
  );
}