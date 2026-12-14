"use client";

import { useState, useEffect, useRef } from 'react';
import Link from '@/components/AppLink';
import { useRouter } from 'next/navigation';
import {
  Edit2, Plus, Trash2, X, Check, MapPin, ArrowRight, Package, ChevronRight,
  ChevronDown, Search, LogOut, ShieldCheck, Truck, Store, CheckCircle2,
  Heart, Headphones, CreditCard, Wrench, ShoppingBag, Ticket, Diamond, Camera, UserRound, ChevronLeft,
} from 'lucide-react';
import { auth, db } from '@/lib/firebase';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, getDoc, setDoc, collection, addDoc, getDocs, updateDoc, deleteDoc, query, where } from 'firebase/firestore';
import TrackingTimeline from '@/components/TrackingTimeline';
import AccountServiceDrawer from '@/components/AccountServiceDrawer';
import { PremiumAlert, PremiumConfirm, PremiumToast } from '@/lib/premiumAlert';
import { useWishlistStore } from '@/store/wishlist';
import { useCartStore } from '@/store/cart';
import { LOYALTY_ENABLED } from '@/lib/features';
import { couponTitle, couponCondition, type CouponInfo } from '@/lib/couponLabel';
import { toAvatarDataUrl } from '@/lib/avatarImage';

const ORDER_STATUS_META: Record<string, { label: string; dot: string; text: string }> = {
  COMPLETED: { label: 'Selesai', dot: 'bg-emerald-600', text: 'text-emerald-700' },
  SHIPPED: { label: 'Dalam Pengiriman', dot: 'bg-indigo-600', text: 'text-indigo-700' },
  PAID: { label: 'Dibayar', dot: 'bg-black', text: 'text-black' },
  PROCESSING: { label: 'Diproses', dot: 'bg-black', text: 'text-black' },
  CANCELLED: { label: 'Dibatalkan', dot: 'bg-[#D70902]', text: 'text-[#D70902]' },
  EXPIRED: { label: 'Kedaluwarsa', dot: 'bg-neutral-400', text: 'text-neutral-500' },
  RETURNED: { label: 'Diretur', dot: 'bg-amber-600', text: 'text-amber-700' },
  REFUNDED: { label: 'Direfund', dot: 'bg-amber-600', text: 'text-amber-700' },
};

function orderStatusInfo(status: string) {
  return ORDER_STATUS_META[status] || { label: 'Menunggu Bayar', dot: 'bg-amber-500', text: 'text-amber-700' };
}

function getOrderDeliverySummary(o: any): { tag: string; line: string; mapsUrl?: string } {
  if (o.address?.street === 'AMBIL DI TOKO') {
    const state = o.status === 'COMPLETED'
      ? 'Sudah diambil di toko'
      : o.status === 'PAID'
        ? 'Siap diambil di toko'
        : 'Menunggu pembayaran';
    return {
      tag: 'Pick Up In-Store',
      line: `${state}${o.address?.city ? ` · ${o.address.city}` : ''}`,
      mapsUrl: ['PAID', 'COMPLETED'].includes(o.status) ? o.address?.mapsUrl : undefined,
    };
  }
  if (o.orderType === 'pos' || o.source === 'pos') {
    return { tag: 'Pembelian Toko', line: 'Bose Retail Store' };
  }
  return {
    tag: 'Pengiriman Kurir',
    line: [o.address?.street, [o.address?.city, o.address?.zip].filter(Boolean).join(', ')].filter(Boolean).join(' · '),
  };
}

export default function AccountPage() {
  const router = useRouter();
  const { items: wishlistItems, removeFromWishlist } = useWishlistStore();
  const { cart, addToCart } = useCartStore();

  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeView, setActiveView] = useState('ORDERS');
  const [coupons, setCoupons] = useState<CouponInfo[] | null>(null);

  const [extendedData, setExtendedData] = useState<any>({ mobile: '', birthday: '', firstName: '', lastName: '', email: '', bosePoints: 0 });
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [myOrders, setMyOrders] = useState<any[]>([]);
  const [orderFilter, setOrderFilter] = useState<'ALL' | 'PENDING' | 'ACTIVE' | 'DONE'>('ALL');
  const [expandedOrders, setExpandedOrders] = useState<Record<string, boolean>>({});
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [membershipConfig, setMembershipConfig] = useState({ silver: 10000000, platinum: 30000000 });

  const [myUnits, setMyUnits] = useState<any[]>([]);
  const [myServiceTickets, setMyServiceTickets] = useState<any[]>([]);
  const [serviceFilter, setServiceFilter] = useState<'ALL' | 'ACTIVE' | 'NEEDS_ACTION' | 'PAST'>('ALL');
  const [selectedServiceTicket, setSelectedServiceTicket] = useState<any>(null);
  const [selectedUnitModal, setSelectedUnitModal] = useState<any>(null);

  const [addresses, setAddresses] = useState<any[]>([]);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addressForm, setAddressForm] = useState({
    name: '', firstName: '', lastName: '', phone: '', street: '', city: '', cityId: '', zip: '', country: 'Indonesia',
  });

  const [citySuggestions, setCitySuggestions] = useState<any[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const validWishlistItems = wishlistItems.filter(item => item && typeof item === 'object' && item.price !== undefined);
  const cartCount = cart.reduce((sum, item) => sum + (item.quantity || 1), 0);

  useEffect(() => {
    if (!LOYALTY_ENABLED || activeView !== 'COUPONS' || !auth.currentUser) return;
    (async () => {
      try {
        const token = await auth.currentUser!.getIdToken();
        const r = await fetch('/api/coupons', { headers: { Authorization: `Bearer ${token}` } });
        const d = await r.json();
        setCoupons(d.items || []);
      } catch {
        setCoupons([]);
      }
    })();
  }, [activeView, user]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        await currentUser.getIdToken();

        const configSnap = await getDoc(doc(db, 'settings', 'global_config'));
        if (configSnap.exists()) {
          const cData = configSnap.data();
          setMembershipConfig({
            silver: cData.silverThreshold || 10000000,
            platinum: cData.platinumThreshold || 30000000,
          });
        }

        const docRef = doc(db, 'users', currentUser.uid);
        const docSnap = await getDoc(docRef);
        let userEmail = currentUser.email || '';

        if (docSnap.exists()) {
          const data = docSnap.data() as any;
          if (!data.email && currentUser.email) {
            data.email = currentUser.email;
            await updateDoc(docRef, { email: currentUser.email });
          }
          userEmail = data.email;
          setExtendedData(data);
        } else {
          const initial = {
            firstName: currentUser.displayName?.split(' ')[0] || '',
            lastName: currentUser.displayName?.split(' ').slice(1).join(' ') || '',
            email: currentUser.email || '',
            mobile: '',
            birthday: '',
          };
          setExtendedData(initial);
          await setDoc(docRef, initial);
        }

        fetchAddresses(currentUser.uid);
        if (userEmail) fetchMyOrders(userEmail);

        const qUnits = query(collection(db, 'customer_units'), where('userId', '==', currentUser.uid));
        const snapUnits = await getDocs(qUnits);
        setMyUnits(snapUnits.docs.map(d => ({ id: d.id, ...d.data() })));

        const qTickets = query(collection(db, 'tickets'), where('userId', '==', currentUser.uid));
        const snapTickets = await getDocs(qTickets);
        setMyServiceTickets(snapTickets.docs.map(d => ({ id: d.id, ...d.data() })));
      } else {
        router.push('/login');
      }
      setLoading(false);
    });

    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.get('tab') === 'service') {
      setActiveView('SERVICE_CENTER');
    }

    return () => unsubscribe();
  }, [router]);

  useEffect(() => {
    document.querySelector('nav[aria-label="Menu akun"] [aria-current="page"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [activeView]);

  const fetchMyOrders = async (email: string) => {
    try {
      const q = query(collection(db, 'orders'), where('customerEmail', '==', email));
      const snapshot = await getDocs(q);
      const fetchedOrders = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      fetchedOrders.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setMyOrders(fetchedOrders);
    } catch (error) {
      console.error('Gagal menarik riwayat pesanan', error);
    }
  };

  const fetchAddresses = async (uid: string) => {
    const querySnapshot = await getDocs(collection(db, 'users', uid, 'addresses'));
    setAddresses(querySnapshot.docs.map(d => ({ id: d.id, ...d.data() })));
  };

  const handleCustomerCancel = async (orderId: string) => {
    const result = await PremiumConfirm.fire({
      title: 'Batalkan Pesanan?',
      text: 'Apakah Anda yakin ingin membatalkan pesanan ini? Tindakan ini tidak dapat dibatalkan.',
      icon: 'warning',
      confirmButtonText: 'Ya, Batalkan',
    });
    if (!result.isConfirmed) return;
    try {
      await updateDoc(doc(db, 'orders', orderId), { status: 'CANCELLED', cancelReason: 'Dibatalkan oleh Kustomer dari dashboard' });
      await fetch('/api/webhook/midtrans', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`,
        },
        body: JSON.stringify({ orderId, action: 'CANCELLED', reason: 'Dibatalkan oleh Kustomer dari dashboard' }),
      });
      PremiumAlert.fire({ title: 'Dibatalkan', text: 'Pesanan berhasil dibatalkan.', icon: 'success' });
      if (user) fetchMyOrders(user.email!);
      setSelectedOrder(null);
    } catch {
      PremiumAlert.fire({ title: 'Error', text: 'Gagal membatalkan pesanan. Silakan hubungi admin.', icon: 'error' });
    }
  };

  const handleConfirmReceived = async (order: any) => {
    const result = await PremiumConfirm.fire({
      title: 'Konfirmasi Penerimaan',
      html: 'Barang sudah kamu terima dalam kondisi baik?<br/><small style="color:#999">Garansi 1 tahun akan aktif setelah konfirmasi.</small>',
      icon: 'question',
      confirmButtonText: 'Ya, Sudah Terima!',
      cancelButtonText: 'Belum',
    });
    if (!result.isConfirmed) return;
    try {
      const oneYearFromNow = new Date();
      oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);
      await updateDoc(doc(db, 'orders', order.id), {
        status: 'COMPLETED',
        warrantyExpiry: oneYearFromNow.toISOString(),
      });

      if (user && order.scannedSNs) {
        let productIdx = 1;
        for (const item of order.items || []) {
          const finalSns = order.scannedSNs[item.id] || [];
          const qty = item.quantity || 1;
          for (let i = 0; i < qty; i++) {
            const snValue = finalSns[i] || `NO-SN-${order.orderId.slice(-6)}-P${productIdx}-U${i + 1}`;
            const checkQ = query(
              collection(db, 'customer_units'),
              where('userId', '==', user.uid),
              where('sn', '==', snValue),
              where('orderId', '==', order.orderId)
            );
            const checkSnap = await getDocs(checkQ);
            if (checkSnap.empty) {
              await addDoc(collection(db, 'customer_units'), {
                userId: user.uid,
                productName: item.name,
                sn: snValue,
                orderId: order.orderId,
                createdAt: new Date(),
              });
            }
          }
          productIdx++;
        }
      }

      if (user) {
        const token = await user.getIdToken().catch(() => '');
        fetch('/api/send-notification', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            type: 'COMPLETED',
            orderData: {
              orderId: order.orderId,
              customerEmail: order.customerEmail,
              customerName: order.customerName,
            },
          }),
        }).catch(e => console.error('Gagal kirim notif email:', e));

        if (!order.reviewEmailSent) {
          await updateDoc(doc(db, 'orders', order.id), { reviewEmailSent: true });
          const firstItem = order.items?.[0];
          fetch('/api/send-notification', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              type: 'REVIEW_REQUEST',
              orderData: {
                orderId: order.orderId,
                customerEmail: order.customerEmail,
                customerName: order.customerName,
                productName: firstItem?.name,
                productSlug: firstItem?.slug || firstItem?.id,
              },
            }),
          }).catch(e => console.error('Gagal kirim review request email:', e));
        }
      }

      PremiumAlert.fire({ title: 'Terima Kasih!', text: 'Pesanan selesai. Garansi 1 tahun sudah aktif di Perangkat Saya.', icon: 'success' });
      if (user) fetchMyOrders(user.email!);
      setSelectedOrder(null);
    } catch {
      PremiumAlert.fire({ title: 'Error', text: 'Gagal mengkonfirmasi penerimaan. Coba lagi.', icon: 'error' });
    }
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    await updateDoc(doc(db, 'users', user.uid), extendedData);
    setIsEditingProfile(false);
    PremiumToast.fire({ icon: 'success', title: 'Profil diperbarui' });
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;
    try {
      const photoData = await toAvatarDataUrl(file);
      await updateDoc(doc(db, 'users', user.uid), { photoData });
      setExtendedData((prev: any) => ({ ...prev, photoData }));
      PremiumToast.fire({ icon: 'success', title: 'Foto profil diperbarui' });
    } catch {
      PremiumAlert.fire({ title: 'Foto gagal disimpan', text: 'Coba pakai foto lain (JPG atau PNG).', icon: 'error' });
    }
  };

  const handleCitySearch = (keyword: string) => {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (!keyword || keyword.length < 5) {
      setCitySuggestions([]);
      setShowSuggestions(false);
      return;
    }

    searchTimerRef.current = setTimeout(async () => {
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
        if (err.name !== 'AbortError') console.error(err);
      } finally {
        setIsSearching(false);
      }
    }, 400);
  };

  const handleOpenAddressForm = (existingAddress: any = null) => {
    if (existingAddress) {
      setEditingAddressId(existingAddress.id);
      setAddressForm({ cityId: '', ...existingAddress });
    } else {
      setEditingAddressId(null);
      setAddressForm({
        name: '',
        firstName: extendedData.firstName || '',
        lastName: extendedData.lastName || '',
        phone: extendedData.mobile || '',
        street: '',
        city: '',
        cityId: '',
        zip: '',
        country: 'Indonesia',
      });
    }
    setShowAddressForm(true);
  };

  const handleSaveAddress = async () => {
    if (!user) return;
    if (!addressForm.cityId) {
      return PremiumAlert.fire({
        title: 'Kota Tidak Valid',
        text: 'Ketik minimal 5 huruf lalu pilih kota dari daftar saran.',
        icon: 'warning',
      });
    }
    const addrCol = collection(db, 'users', user.uid, 'addresses');
    if (editingAddressId) await updateDoc(doc(db, 'users', user.uid, 'addresses', editingAddressId), addressForm);
    else await addDoc(addrCol, addressForm);
    setShowAddressForm(false);
    fetchAddresses(user.uid);
    PremiumToast.fire({ icon: 'success', title: 'Alamat tersimpan' });
  };

  const handleDeleteAddress = async (id: string) => {
    if (!user) return;
    const result = await PremiumConfirm.fire({
      title: 'Hapus alamat?',
      text: 'Alamat ini akan dihapus dari akun Anda.',
      icon: 'warning',
      confirmButtonText: 'Ya, hapus',
    });
    if (result.isConfirmed) {
      await deleteDoc(doc(db, 'users', user.uid, 'addresses', id));
      fetchAddresses(user.uid);
    }
  };

  const handleLogout = async () => {
    const result = await PremiumConfirm.fire({
      title: 'Keluar dari akun?',
      text: 'Anda yakin ingin keluar?',
      icon: 'question',
      confirmButtonText: 'Keluar',
    });
    if (result.isConfirmed) {
      await signOut(auth);
      router.push('/login');
    }
  };

  const handleOpenChatroom = (ticket: any) => {
    if (ticket.trackingPin) {
      localStorage.setItem('saved_pin_bose', ticket.trackingPin);
    }
    setSelectedUnitModal(null);
    setSelectedServiceTicket(ticket);
  };

  const refreshServiceTickets = async (uid: string) => {
    const qTickets = query(collection(db, 'tickets'), where('userId', '==', uid));
    const snapTickets = await getDocs(qTickets);
    const list = snapTickets.docs.map(d => ({ id: d.id, ...d.data() }));
    setMyServiceTickets(list);
    return list;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-[13px] tracking-widest uppercase text-[#6E6E73]">
        Memuat akun…
      </div>
    );
  }

  const isGoogleAuth = user?.providerData.some((p: any) => p.providerId === 'google.com');
  const totalSpent = myOrders
    .filter(o => ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status))
    .reduce((sum, o) => sum + (o.totalAmount || 0), 0);

  let membership = { tier: 'BRONZE', next: membershipConfig.silver };
  if (totalSpent >= membershipConfig.platinum) membership = { tier: 'PLATINUM ELITE', next: 0 };
  else if (totalSpent >= membershipConfig.silver) membership = { tier: 'SILVER', next: membershipConfig.platinum };

  const orderCount = {
    unpaid: myOrders.filter(o => o.status === 'PENDING').length,
    process: myOrders.filter(o => ['PAID', 'PROCESSING'].includes(o.status)).length,
    shipped: myOrders.filter(o => o.status === 'SHIPPED').length,
    done: myOrders.filter(o => o.status === 'COMPLETED').length,
  };
  const activeServiceTickets = myServiceTickets.filter(t => !['Closed', 'Cancelled'].includes(t.status));
  const pastServiceTickets = myServiceTickets.filter(t => ['Closed', 'Cancelled'].includes(t.status));
  const displayName = [extendedData?.firstName, extendedData?.lastName]
    .map((v: string) => (v || '').trim())
    .filter(v => v && v !== '-')
    .join(' ') || user?.displayName || 'Member Bose';
  const photoSrc: string = extendedData?.photoData || user?.photoURL || '';
  const initials = displayName.split(/\s+/).slice(0, 2).map((w: string) => w[0]).join('').toUpperCase();

  const menuItems = [
    { id: 'ORDERS', label: 'Pesanan' },
    { id: 'SERVICE_CENTER', label: activeServiceTickets.length ? `Service (${activeServiceTickets.length})` : 'Service Center' },
    { id: 'MY_PRODUCTS', label: myUnits.length ? `Perangkat (${myUnits.length})` : 'Perangkat' },
    { id: 'WISHLIST', label: validWishlistItems.length ? `Wishlist (${validWishlistItems.length})` : 'Wishlist' },
    ...(LOYALTY_ENABLED ? [{ id: 'COUPONS', label: 'Kupon' }] : []),
    { id: 'DETAILS', label: 'Data Diri' },
    { id: 'ADDRESSES', label: 'Alamat' },
    { id: 'PAYMENT', label: 'Pembayaran' },
  ];

  // Navbar bawah (HP): 4 menu utama + "Akun" sebagai pintu ke menu sisanya.
  const bottomTabs = [
    { id: 'ORDERS', label: 'Pesanan', Icon: Package, badge: 0 },
    { id: 'SERVICE_CENTER', label: 'Service', Icon: Wrench, badge: activeServiceTickets.length },
    { id: 'MY_PRODUCTS', label: 'Perangkat', Icon: Headphones, badge: 0 },
    { id: 'WISHLIST', label: 'Wishlist', Icon: Heart, badge: 0 },
    { id: 'ACCOUNT', label: 'Akun', Icon: UserRound, badge: 0 },
  ];
  const accountItems = [
    { id: 'DETAILS', label: 'Data Diri', Icon: UserRound },
    { id: 'ADDRESSES', label: 'Alamat', Icon: MapPin },
    { id: 'PAYMENT', label: 'Pembayaran', Icon: CreditCard },
    ...(LOYALTY_ENABLED ? [{ id: 'COUPONS', label: 'Kupon', Icon: Ticket }] : []),
  ];
  const inAccountSub = accountItems.some(i => i.id === activeView);
  const activeBottomTab = inAccountSub ? 'ACCOUNT' : activeView;
  const openView = (id: string) => {
    setActiveView(id);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="min-h-screen bg-white text-[#131317] flex flex-col selection:bg-black selection:text-white">
      {/* MINI TOPBAR KACA — fokus navigasi akun tanpa header storefront yang berat */}
      <header className="sticky top-0 z-40 h-[58px] bg-white/80 backdrop-blur-xl border-b border-black/[0.08]">
        <div className="max-w-[980px] mx-auto h-full px-5 md:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/" className="shrink-0 flex items-center gap-2 hover:opacity-70 transition-opacity" aria-label="Beranda Bose Indonesia">
              <img src="/bose-logo.png" alt="BOSE" className="h-[15px] w-auto brightness-0" />
            </Link>
            <span className="text-black/20 text-sm">/</span>
            <span className="text-[13px] font-medium text-[#6E6E73] truncate">Akun</span>
          </div>

          <div className="flex items-center gap-4 md:gap-6 text-[13px] font-medium shrink-0">
            <Link href="/shop" className="text-[#6E6E73] hover:text-black transition-colors">
              Toko
            </Link>
            <Link href="/service" className="hidden sm:inline text-[#6E6E73] hover:text-black transition-colors">
              Service Center
            </Link>
            <Link href="/cart" className="text-[#6E6E73] hover:text-black transition-colors inline-flex items-center gap-1.5">
              <ShoppingBag size={15} />
              <span className="hidden sm:inline">Keranjang</span>
              {cartCount > 0 && <span className="text-[11px] font-bold text-black tabular-nums">({cartCount})</span>}
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="hidden md:inline-flex text-[#6E6E73] hover:text-[#D70902] transition-colors items-center gap-1 cursor-pointer"
              title="Keluar"
            >
              <LogOut size={14} />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[980px] mx-auto px-5 md:px-8 pt-6 md:pt-14 pb-[calc(104px+env(safe-area-inset-bottom))] md:pb-20">
        {/* HERO PROFIL — di HP hanya tampil di Pesanan & Akun */}
        <section className={`${activeView === 'ORDERS' || activeView === 'ACCOUNT' ? 'block' : 'hidden md:block'} pb-6 md:pb-10`}>
          <div className="flex items-center gap-4 md:gap-6">
            <label className="relative shrink-0 cursor-pointer group" title="Ganti foto profil">
              <span className="w-[68px] h-[68px] md:w-[92px] md:h-[92px] rounded-full overflow-hidden bg-[#131317] text-white flex items-center justify-center text-[22px] md:text-[30px] font-semibold ring-1 ring-black/10">
                {photoSrc
                  ? <img src={photoSrc} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                  : initials}
              </span>
              <span className="absolute -right-0.5 -bottom-0.5 w-6 h-6 md:w-8 md:h-8 rounded-full bg-white border border-black/10 shadow-sm flex items-center justify-center text-black group-hover:bg-[#F5F5F7]">
                <Camera size={13} />
              </span>
              <input type="file" accept="image/*" onChange={handlePhotoChange} className="sr-only" aria-label="Ganti foto profil" />
            </label>
            <div className="min-w-0">
              <h1 className="text-[26px] md:text-[48px] font-bold tracking-[-0.03em] leading-[1.08] text-black break-words">
                {displayName}
              </h1>
              <p className="mt-1 md:mt-2 text-[13px] md:text-[15px] text-[#6E6E73] break-all">
                {user?.email}
                {LOYALTY_ENABLED ? ` · ${membership.tier}` : ''}
              </p>
            </div>
          </div>

          {/* Strip metrik bersih tanpa kartu */}
          <div className={`${activeView === 'ACCOUNT' ? 'hidden md:grid' : 'grid'} mt-6 md:mt-8 py-4 md:pt-6 md:pb-0 border-y md:border-b-0 border-black/[0.09] grid-cols-5 gap-x-1 md:gap-x-6`}>
            {[
              { label: 'Menunggu bayar', short: 'Bayar', n: orderCount.unpaid, target: 'ORDERS' },
              { label: 'Diproses', short: 'Diproses', n: orderCount.process, target: 'ORDERS' },
              { label: 'Dikirim', short: 'Dikirim', n: orderCount.shipped, target: 'ORDERS' },
              { label: 'Selesai', short: 'Selesai', n: orderCount.done, target: 'ORDERS' },
              { label: 'Service aktif', short: 'Service', n: activeServiceTickets.length, target: 'SERVICE_CENTER' },
            ].map((stat, idx) => (
              <button
                key={stat.label}
                type="button"
                onClick={() => setActiveView(stat.target)}
                className={`text-center md:text-left group cursor-pointer ${idx > 0 ? 'md:border-l md:border-black/[0.08] md:pl-6' : ''}`}
              >
                <span className={`block text-[22px] md:text-[30px] leading-none tabular-nums tracking-tight ${stat.n > 0 ? 'font-bold text-black' : 'font-normal text-[#C4C4C8]'}`}>
                  {stat.n}
                </span>
                <span className="mt-1.5 md:mt-2 block text-[11px] md:text-[12px] text-[#6E6E73] group-hover:text-black transition-colors">
                  <span className="md:hidden">{stat.short}</span>
                  <span className="hidden md:inline">{stat.label}</span>
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* NAVIGASI TAB BERGARIS BAWAH (EFEK KACA STICKY) */}
        <nav
          aria-label="Menu akun"
          className="hidden md:block sticky top-[58px] z-30 -mx-5 px-5 md:-mx-8 md:px-8 bg-white/85 backdrop-blur-lg border-b border-black/[0.08] mb-10 md:mb-12"
        >
          <ul className="flex items-center gap-6 md:gap-8 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {menuItems.map(item => {
              const isActive = activeView === item.id;
              return (
                <li key={item.id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => setActiveView(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`py-3.5 text-[14px] whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                      isActive
                        ? 'border-black text-black font-semibold'
                        : 'border-transparent text-[#6E6E73] hover:text-black font-medium'
                    }`}
                  >
                    {item.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* MENU AKUN (HP) */}
        {activeView === 'ACCOUNT' && (
          <section className="md:hidden animate-in fade-in duration-300">
            <ul className="border-t-2 border-black">
              {accountItems.map(({ id, label, Icon }) => (
                <li key={id} className="border-b border-black/[0.09]">
                  <button type="button" onClick={() => openView(id)} className="w-full min-h-[56px] flex items-center gap-4 text-left cursor-pointer active:bg-black/[0.03]">
                    <Icon size={19} strokeWidth={1.7} />
                    <span className="flex-1 text-[15px] font-semibold">{label}</span>
                    <ChevronRight size={16} className="text-[#6E6E73]" />
                  </button>
                </li>
              ))}
              {[
                { href: '/service', label: 'Service Center', Icon: Store },
                { href: '/warranty', label: 'Cek Garansi', Icon: ShieldCheck },
              ].map(({ href, label, Icon }) => (
                <li key={href} className="border-b border-black/[0.09]">
                  <Link href={href} className="min-h-[56px] flex items-center gap-4 active:bg-black/[0.03]">
                    <Icon size={19} strokeWidth={1.7} />
                    <span className="flex-1 text-[15px] font-semibold">{label}</span>
                    <ChevronRight size={16} className="text-[#6E6E73]" />
                  </Link>
                </li>
              ))}
              <li className="border-b border-black/[0.09]">
                <button type="button" onClick={handleLogout} className="w-full min-h-[56px] flex items-center gap-4 text-left text-[#D70902] cursor-pointer">
                  <LogOut size={19} strokeWidth={1.7} />
                  <span className="text-[15px] font-semibold">Keluar</span>
                </button>
              </li>
            </ul>
          </section>
        )}

        {inAccountSub && (
          <button type="button" onClick={() => openView('ACCOUNT')} className="md:hidden -ml-1 mb-5 min-h-[36px] inline-flex items-center gap-1 text-[14px] font-semibold cursor-pointer">
            <ChevronLeft size={18} /> Akun
          </button>
        )}

        {/* ============================================================
            VIEW: RIWAYAT PESANAN (GARIS TIPIS, BUKAN KARTU BERTUMPUK)
           ============================================================ */}
        {activeView === 'ORDERS' && (() => {
          const visibleOrders = myOrders.filter((o: any) => {
            if (orderFilter === 'PENDING') return o.status === 'PENDING';
            if (orderFilter === 'ACTIVE') return ['PAID', 'PROCESSING', 'SHIPPED'].includes(o.status);
            if (orderFilter === 'DONE') return o.status === 'COMPLETED';
            return true;
          });
          return (
          <section className="animate-in fade-in duration-300">
            <div className="border-t-2 border-black pt-4 pb-5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-3">
              <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight">Riwayat pesanan</h2>
              <div className="flex items-center gap-4 text-[13px]">
                {([
                  { id: 'ALL', label: `Semua (${myOrders.length})` },
                  { id: 'PENDING', label: `Menunggu (${orderCount.unpaid})` },
                  { id: 'ACTIVE', label: `Berjalan (${orderCount.process + orderCount.shipped})` },
                  { id: 'DONE', label: `Selesai (${orderCount.done})` },
                ] as const).map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOrderFilter(f.id)}
                    className={`pb-0.5 transition-colors cursor-pointer ${
                      orderFilter === f.id ? 'border-b border-black font-semibold text-black' : 'text-[#6E6E73] hover:text-black'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {visibleOrders.length === 0 ? (
              <div className="py-16 border-t border-b border-black/[0.09] text-center">
                <Package className="w-8 h-8 text-black/25 mx-auto mb-3" strokeWidth={1.5} />
                <p className="text-[16px] font-semibold">Tidak ada pesanan di kategori ini</p>
                <p className="text-[14px] text-[#6E6E73] mt-1">Koleksi audio Bose pilihan Anda akan tercatat di sini.</p>
                {orderFilter !== 'ALL' ? (
                  <button type="button" onClick={() => setOrderFilter('ALL')} className="mt-6 text-[13px] font-semibold text-black underline underline-offset-4 cursor-pointer">
                    Lihat semua pesanan
                  </button>
                ) : (
                  <Link href="/shop" className="inline-flex items-center gap-2 mt-6 bg-black text-white px-7 py-3 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors">
                    Mulai belanja <ArrowRight size={14} />
                  </Link>
                )}
              </div>
            ) : (
              <div className="border-t border-black/[0.09]">
                {visibleOrders.map((o: any) => {
                  const st = orderStatusInfo(o.status);
                  const deliv = getOrderDeliverySummary(o);
                  const firstItem = o.items?.[0];
                  const extraCount = Math.max(0, (o.items?.length || 0) - 1);
                  const isExpanded = !!expandedOrders[o.id];

                  return (
                    <div key={o.id} className="border-b border-black/[0.09] py-6 md:py-7">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
                        <div className="flex items-start gap-4 min-w-0 flex-1">
                          {firstItem?.image ? (
                            <div className="w-14 h-14 bg-[#F5F5F7] shrink-0 flex items-center justify-center p-2">
                              <img src={firstItem.image} alt={firstItem.name || ''} className="w-full h-full object-contain mix-blend-multiply" />
                            </div>
                          ) : (
                            <div className="w-14 h-14 bg-[#F5F5F7] shrink-0 flex items-center justify-center text-black/30">
                              <Package size={20} />
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <span className="text-[13px] font-mono font-bold text-black">{o.orderId}</span>
                              <span className="text-black/20">·</span>
                              <span className={`inline-flex items-center gap-1.5 text-[12px] font-semibold ${st.text}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                                {st.label}
                              </span>
                            </div>

                            <p className="text-[15px] md:text-[16px] font-semibold text-black mt-1.5 truncate">
                              {firstItem?.name || 'Pesanan Bose'}
                              {extraCount > 0 ? <span className="text-[#6E6E73] font-normal"> +{extraCount} item lainnya</span> : null}
                            </p>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[13px] text-[#6E6E73]">
                              <span>
                                {new Date(o.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                              </span>
                              <span>·</span>
                              <span>{deliv.tag}</span>
                              <button
                                type="button"
                                onClick={() => setExpandedOrders(prev => ({ ...prev, [o.id]: !prev[o.id] }))}
                                className="inline-flex items-center gap-1 text-black/70 hover:text-black underline underline-offset-4 cursor-pointer ml-1"
                              >
                                {isExpanded ? 'Tutup rincian' : 'Rincian'}
                                <ChevronDown size={13} className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between md:justify-end gap-6 md:pl-4 shrink-0">
                          <div className="md:text-right">
                            <p className="text-[11px] uppercase tracking-wider text-[#6E6E73]">Total</p>
                            <p className="text-[16px] md:text-[17px] font-bold text-black tabular-nums mt-0.5">
                              Rp {o.totalAmount?.toLocaleString('id-ID')}
                            </p>
                          </div>

                          <div className="flex items-center gap-4">
                            {o.status === 'SHIPPED' && o.address?.street !== 'AMBIL DI TOKO' && (
                              <button
                                type="button"
                                onClick={() => handleConfirmReceived(o)}
                                className="text-[13px] font-semibold text-emerald-700 hover:underline underline-offset-4 cursor-pointer"
                              >
                                Terima barang
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedOrder(o)}
                              className="inline-flex items-center gap-1 text-[13px] font-semibold text-black hover:underline underline-offset-4 cursor-pointer"
                            >
                              Detail <ChevronRight size={14} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* BARIS EXPANDABLE OPSIONAL */}
                      {isExpanded && (
                        <div className="mt-5 pl-0 md:pl-[72px] pt-4 border-t border-black/[0.06] space-y-3 text-[13px]">
                          <p className="text-[#6E6E73]">
                            <span className="font-semibold text-black">{deliv.tag}:</span> {deliv.line}
                          </p>
                          {deliv.mapsUrl && (
                            <a href={deliv.mapsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-black font-semibold underline underline-offset-4">
                              <MapPin size={13} /> Buka arah Maps toko
                            </a>
                          )}
                          <div className="divide-y divide-black/[0.06]">
                            {o.items?.map((item: any, idx: number) => (
                              <div key={idx} className="py-2 flex items-center justify-between gap-4">
                                <span className="text-black font-medium truncate">
                                  {item.name} <span className="text-[#6E6E73]">({item.color || 'Std'} × {item.quantity})</span>
                                </span>
                                <span className="font-semibold text-black tabular-nums shrink-0">
                                  Rp {(item.price * item.quantity).toLocaleString('id-ID')}
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="flex flex-wrap gap-5 pt-2">
                            {o.status === 'SHIPPED' && o.trackingNumber && (
                              <Link href={`/track?id=${o.orderId}`} className="font-semibold text-black underline underline-offset-4">
                                Lacak paket →
                              </Link>
                            )}
                            {o.status === 'PENDING' && (
                              <button type="button" onClick={() => handleCustomerCancel(o.orderId)} className="font-semibold text-[#D70902] hover:underline underline-offset-4 cursor-pointer">
                                Batalkan pesanan
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          );
        })()}

        {/* ============================================================
            VIEW: SERVICE CENTER
           ============================================================ */}
        {activeView === 'SERVICE_CENTER' && (() => {
          const ticketNeedsCustomerAction = (t: any) =>
            !['Closed', 'Cancelled', 'Void'].includes(t.status) &&
            (t.status === 'Waiting Approval' || t.costStatus === 'Awaiting Approval' || t.unreadCustomer || (t.status === 'Awaiting Device' && !t.shippingProofUrl));
          const needsActionCount = myServiceTickets.filter(ticketNeedsCustomerAction).length;
          const showActive = serviceFilter === 'ALL' || serviceFilter === 'ACTIVE';
          const showPast = serviceFilter === 'ALL' || serviceFilter === 'PAST';
          const displayedTickets =
            serviceFilter === 'NEEDS_ACTION'
              ? myServiceTickets.filter(ticketNeedsCustomerAction)
              : null;

          return (
          <section className="animate-in fade-in duration-300">
            <div className="border-t-2 border-black pt-4 pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight">Service Center</h2>
                <p className="text-[14px] text-[#6E6E73] mt-1">Klik tiket untuk langsung chat dengan tim, unggah resi, atau ACC biaya tanpa pindah halaman.</p>
              </div>
              <button
                type="button"
                onClick={() => router.push('/service')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-black text-white px-7 py-3 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
              >
                <Plus size={15} /> Buat Tiket Baru
              </button>
            </div>

            {myServiceTickets.length > 0 && (
              <div className="flex items-center gap-5 pb-5 text-[13px] overflow-x-auto">
                {([
                  { id: 'ALL', label: `Semua (${myServiceTickets.length})` },
                  { id: 'ACTIVE', label: `Berjalan (${activeServiceTickets.length})` },
                  { id: 'NEEDS_ACTION', label: `Perlu Tindakan (${needsActionCount})` },
                  { id: 'PAST', label: `Selesai (${pastServiceTickets.length})` },
                ] as const).map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setServiceFilter(f.id)}
                    className={`pb-0.5 whitespace-nowrap transition-colors cursor-pointer ${
                      serviceFilter === f.id ? 'border-b border-black font-semibold text-black' : 'text-[#6E6E73] hover:text-black'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}

            {myServiceTickets.length === 0 ? (
              <div className="py-16 border-t border-b border-black/[0.09] text-center">
                <Wrench className="w-8 h-8 text-black/25 mx-auto mb-3" strokeWidth={1.5} />
                <p className="text-[16px] font-semibold">Belum ada tiket servis</p>
                <p className="text-[14px] text-[#6E6E73] mt-1">Semua konsultasi dan perbaikan perangkat Anda akan tampil di sini.</p>
              </div>
            ) : displayedTickets ? (
              <div className="border-t border-black/[0.09]">
                {displayedTickets.length === 0 ? (
                  <p className="py-10 text-center text-[14px] text-[#6E6E73] border-b border-black/[0.09]">Tidak ada tiket yang membutuhkan tindakan saat ini.</p>
                ) : (
                  displayedTickets.map(ticket => (
                    <button
                      key={ticket.id}
                      type="button"
                      onClick={() => handleOpenChatroom(ticket)}
                      className="w-full text-left py-5 border-b border-black/[0.09] flex items-center justify-between gap-4 group hover:bg-black/[0.015] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span className="text-[13px] font-mono font-bold text-black">{ticket.id}</span>
                          <span className="text-black/20">·</span>
                          <span className="text-[12px] font-semibold text-[#D70902]">{ticket.status}</span>
                        </div>
                        <p className="text-[16px] font-semibold text-black mt-1 truncate">{ticket.productName}</p>
                        <p className="text-[13px] text-[#6E6E73] mt-1 truncate">{ticket.lastMessage || ticket.issueSummary}</p>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-black shrink-0">
                        Buka chat <ArrowRight size={14} />
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-10">
                {showActive && (
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6E6E73] pb-3 border-b border-black/[0.09]">
                    Sedang Berjalan ({activeServiceTickets.length})
                  </p>
                  {activeServiceTickets.length === 0 ? (
                    <p className="py-6 text-[14px] text-[#6E6E73] border-b border-black/[0.09]">Tidak ada servis yang sedang berjalan.</p>
                  ) : (
                    <div>
                      {activeServiceTickets.map(ticket => (
                        <button
                          key={ticket.id}
                          type="button"
                          onClick={() => handleOpenChatroom(ticket)}
                          className="w-full text-left py-5 border-b border-black/[0.09] flex items-center justify-between gap-4 group hover:bg-black/[0.015] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <span className="text-[13px] font-mono font-bold text-black">{ticket.id}</span>
                              <span className="text-black/20">·</span>
                              <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-emerald-700">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                                {ticket.status}
                              </span>
                              {ticket.unreadCustomer && (
                                <span className="text-[11px] font-semibold text-[#D70902]">· Pesan Baru</span>
                              )}
                            </div>
                            <p className="text-[16px] font-semibold text-black mt-1 truncate">{ticket.productName}</p>
                            <p className="text-[13px] text-[#6E6E73] mt-1 truncate">
                              {ticket.lastMessage
                                ? ticket.lastMessage
                                : `Pembaruan: ${ticket.updatedAt ? new Date(ticket.updatedAt.toDate ? ticket.updatedAt.toDate() : ticket.updatedAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Baru saja'}`}
                            </p>
                          </div>
                          <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-black shrink-0 group-hover:translate-x-0.5 transition-transform">
                            Buka chat <ArrowRight size={14} />
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                )}

                {showPast && pastServiceTickets.length > 0 && (
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6E6E73] pb-3 border-b border-black/[0.09]">
                      Riwayat Selesai ({pastServiceTickets.length})
                    </p>
                    {pastServiceTickets.map(ticket => (
                      <button
                        key={ticket.id}
                        type="button"
                        onClick={() => handleOpenChatroom(ticket)}
                        className="w-full text-left py-5 border-b border-black/[0.09] flex items-center justify-between gap-4 group hover:bg-black/[0.015] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[12px] text-[#6E6E73]">
                            <span className="font-mono font-semibold text-black">{ticket.id}</span>
                            <span>·</span>
                            <span>{ticket.status}</span>
                          </div>
                          <p className="text-[15px] font-semibold text-black mt-1 truncate">{ticket.productName}</p>
                        </div>
                        <ChevronRight size={16} className="text-[#6E6E73] group-hover:text-black transition-colors shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
          );
        })()}

        {/* ============================================================
            VIEW: PERANGKAT SAYA
           ============================================================ */}
        {activeView === 'MY_PRODUCTS' && (
          <section className="animate-in fade-in duration-300">
            <div className="border-t-2 border-black pt-4 pb-6 flex items-baseline justify-between gap-4">
              <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight">Perangkat saya</h2>
              <span className="text-[13px] text-[#6E6E73] tabular-nums">{myUnits.length} unit terdaftar</span>
            </div>

            {myUnits.length === 0 ? (
              <div className="py-16 border-t border-b border-black/[0.09] text-center">
                <Headphones className="w-8 h-8 text-black/25 mx-auto mb-3" strokeWidth={1.5} />
                <p className="text-[16px] font-semibold">Belum ada perangkat</p>
                <p className="text-[14px] text-[#6E6E73] mt-1 max-w-md mx-auto">
                  Perangkat audio Bose yang selesai dikirim akan otomatis tercatat di sini untuk pantauan garansi.
                </p>
              </div>
            ) : (
              <div className="border-t border-black/[0.09]">
                {myUnits.map(unit => (
                  <button
                    key={unit.id}
                    type="button"
                    onClick={() => setSelectedUnitModal(unit)}
                    className="w-full text-left py-6 border-b border-black/[0.09] flex items-center justify-between gap-4 group hover:bg-black/[0.015] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-11 h-11 rounded-full bg-[#F5F5F7] flex items-center justify-center text-black/60 group-hover:bg-black group-hover:text-white transition-colors shrink-0">
                        <Headphones size={18} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[16px] font-semibold text-black truncate">{unit.productName}</p>
                        <p className="text-[13px] font-mono text-[#6E6E73] mt-0.5">S/N: {unit.sn || 'NO-SERIAL'}</p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-black shrink-0">
                      Garansi <ChevronRight size={15} />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ============================================================
            VIEW: WISHLIST
           ============================================================ */}
        {activeView === 'WISHLIST' && (
          <section className="animate-in fade-in duration-300">
            <div className="border-t-2 border-black pt-4 pb-6 flex items-baseline justify-between gap-4">
              <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight">Wishlist</h2>
              <span className="text-[13px] text-[#6E6E73] tabular-nums">{validWishlistItems.length} produk</span>
            </div>

            {validWishlistItems.length === 0 ? (
              <div className="py-16 border-t border-b border-black/[0.09] text-center">
                <Heart className="w-8 h-8 text-black/25 mx-auto mb-3" strokeWidth={1.5} />
                <p className="text-[16px] font-semibold">Wishlist masih kosong</p>
                <p className="text-[14px] text-[#6E6E73] mt-1">Simpan produk favorit Anda di sini untuk dibeli nanti.</p>
                <Link href="/shop" className="inline-flex items-center gap-2 mt-6 bg-black text-white px-7 py-3 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors">
                  Jelajahi Produk <ArrowRight size={14} />
                </Link>
              </div>
            ) : (
              <div className="border-t border-black/[0.09]">
                {validWishlistItems.map(item => {
                  const inCart = cart.some(c => c.id === item.id);
                  return (
                  <div key={item.id} className="py-6 border-b border-black/[0.09] flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                    <div className="flex items-center gap-4 min-w-0 flex-1">
                      <Link href={`/shop?q=${encodeURIComponent(item.name)}`} className="w-16 h-16 bg-[#F5F5F7] shrink-0 flex items-center justify-center p-2 hover:opacity-80 transition-opacity">
                        <img src={item.image} alt={item.name} className="w-full h-full object-contain mix-blend-multiply" />
                      </Link>
                      <div className="min-w-0">
                        <Link href={`/shop?q=${encodeURIComponent(item.name)}`} className="text-[16px] font-semibold text-black truncate block hover:underline underline-offset-4">
                          {item.name}
                        </Link>
                        <p className="text-[13px] text-[#6E6E73] mt-0.5">{item.subtitle || 'Standard'}</p>
                        <div className="flex items-baseline gap-2 mt-1.5">
                          <span className="text-[15px] font-bold text-black tabular-nums">Rp {item.price.toLocaleString('id-ID')}</span>
                          {item.originalPrice && (
                            <span className="text-[12px] text-[#86868B] line-through tabular-nums">Rp {item.originalPrice.toLocaleString('id-ID')}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <button
                        type="button"
                        onClick={() => removeFromWishlist(item.id)}
                        className="text-[#6E6E73] hover:text-[#D70902] transition-colors p-2 cursor-pointer"
                        aria-label="Hapus dari wishlist"
                      >
                        <Trash2 size={16} />
                      </button>
                      {inCart ? (
                        <Link
                          href="/cart"
                          className="px-6 py-2.5 rounded-full border border-black text-black text-[13px] font-semibold hover:bg-black hover:text-white transition-colors"
                        >
                          Lihat Keranjang →
                        </Link>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            addToCart({ ...item, quantity: 1 });
                            PremiumToast.fire({ icon: 'success', title: 'Masuk ke keranjang' });
                          }}
                          className="bg-black text-white px-6 py-2.5 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors cursor-pointer"
                        >
                          Tambah ke Keranjang
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ============================================================
            VIEW: KUPON SAYA
           ============================================================ */}
        {LOYALTY_ENABLED && activeView === 'COUPONS' && (
          <section className="animate-in fade-in duration-300">
            <div className="border-t-2 border-black pt-4 pb-6">
              <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight">Kupon saya</h2>
            </div>

            {coupons === null ? (
              <p className="py-12 text-center text-[14px] text-[#6E6E73]">Memuat kupon…</p>
            ) : coupons.length === 0 ? (
              <div className="py-16 border-t border-b border-black/[0.09] text-center">
                <Ticket className="w-8 h-8 text-black/25 mx-auto mb-3" strokeWidth={1.5} />
                <p className="text-[16px] font-semibold">Belum ada kupon</p>
                <p className="text-[14px] text-[#6E6E73] mt-1">Kupon promo khusus akun Anda akan muncul di sini.</p>
              </div>
            ) : (
              <div className="border-t border-black/[0.09]">
                {coupons.map(c => (
                  <div key={c.code} className={`py-5 border-b border-black/[0.09] flex items-center justify-between gap-4 ${c.status !== 'available' ? 'opacity-50' : ''}`}>
                    <div>
                      <p className="text-[11px] font-mono uppercase tracking-wider text-[#6E6E73]">Kode: {c.code}</p>
                      <p className="text-[16px] font-semibold text-black mt-1">{couponTitle(c)}</p>
                      <p className="text-[13px] text-[#6E6E73] mt-0.5">{couponCondition(c)}</p>
                    </div>
                    <span className={`text-[12px] font-semibold shrink-0 ${c.status === 'available' ? 'text-emerald-700' : c.status === 'used' ? 'text-[#6E6E73]' : 'text-[#D70902]'}`}>
                      {c.status === 'available' ? 'Siap dipakai' : c.status === 'used' ? 'Sudah dipakai' : 'Kedaluwarsa'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ============================================================
            VIEW: DATA DIRI (ISIAN BERGARIS MINIMALIS)
           ============================================================ */}
        {activeView === 'DETAILS' && (
          <section className="animate-in fade-in duration-300 space-y-10">
            <div className="border-t-2 border-black pt-4 flex items-center justify-between gap-4">
              <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight">Data diri</h2>
              {isEditingProfile ? (
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => setIsEditingProfile(false)}
                    className="text-[13px] font-semibold text-[#6E6E73] hover:text-black cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveProfile}
                    className="bg-black text-white px-6 py-2.5 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check size={14} /> Simpan
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditingProfile(true)}
                  className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-black hover:underline underline-offset-4 cursor-pointer"
                >
                  <Edit2 size={13} /> Ubah data
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-10 gap-y-8 border-t border-black/[0.09] pt-8">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">Nama depan</label>
                {isEditingProfile ? (
                  <input
                    value={extendedData.firstName}
                    onChange={e => setExtendedData({ ...extendedData, firstName: e.target.value })}
                    className="w-full py-2 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                  />
                ) : (
                  <p className="text-[16px] font-semibold text-black py-1">{extendedData.firstName || '-'}</p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">Nama belakang</label>
                {isEditingProfile ? (
                  <input
                    value={extendedData.lastName}
                    onChange={e => setExtendedData({ ...extendedData, lastName: e.target.value })}
                    className="w-full py-2 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                  />
                ) : (
                  <p className="text-[16px] font-semibold text-black py-1">{extendedData.lastName || '-'}</p>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">Email</label>
                <p className="text-[16px] font-semibold text-black py-1 break-all">
                  {user?.email || '-'}
                  {isGoogleAuth && <span className="ml-2 text-[11px] font-medium text-[#6E6E73]">· Google</span>}
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">No. WhatsApp / Telepon</label>
                {isEditingProfile ? (
                  <input
                    value={extendedData.mobile}
                    onChange={e => setExtendedData({ ...extendedData, mobile: e.target.value })}
                    placeholder="cth: 0812..."
                    className="w-full py-2 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                  />
                ) : (
                  <p className="text-[16px] font-semibold text-black py-1">{extendedData.mobile || '-'}</p>
                )}
              </div>
            </div>

            {LOYALTY_ENABLED && (
              <div className="pt-8 border-t border-black/[0.09] grid grid-cols-1 sm:grid-cols-3 gap-6">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] flex items-center gap-1.5">
                    <Diamond size={12} /> Tier Member
                  </p>
                  <p className="text-[20px] font-bold text-black mt-1.5">{membership.tier}</p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73]">Total Belanja</p>
                  <p className="text-[20px] font-bold text-black mt-1.5 tabular-nums">Rp {totalSpent.toLocaleString('id-ID')}</p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73]">Bose Points</p>
                  <p className="text-[20px] font-bold text-black mt-1.5 tabular-nums">{extendedData.bosePoints?.toLocaleString('id-ID') || 0} Pts</p>
                  {membership.next > 0 && (
                    <p className="text-[12px] text-[#6E6E73] mt-0.5">Rp {(membership.next - totalSpent).toLocaleString('id-ID')} lagi ke tier berikutnya</p>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ============================================================
            VIEW: ALAMAT TERSIMPAN (GARIS & FORM BERGARIS)
           ============================================================ */}
        {activeView === 'ADDRESSES' && (
          <section className="animate-in fade-in duration-300">
            <div className="border-t-2 border-black pt-4 pb-6 flex items-center justify-between gap-4">
              <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight">Alamat tersimpan</h2>
              {!showAddressForm && (
                <button
                  type="button"
                  onClick={() => handleOpenAddressForm(null)}
                  className="bg-black text-white px-6 py-2.5 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Plus size={14} /> Tambah Alamat
                </button>
              )}
            </div>

            {showAddressForm ? (
              <div className="border-t border-black/[0.09] pt-8 space-y-8">
                <div className="flex items-center justify-between">
                  <h3 className="text-[17px] font-bold">{editingAddressId ? 'Ubah alamat' : 'Alamat baru'}</h3>
                  <button type="button" onClick={() => setShowAddressForm(false)} className="text-[13px] font-semibold text-[#6E6E73] hover:text-black cursor-pointer">
                    Batal
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-7">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">Label (Rumah / Kantor)</label>
                    <input
                      value={addressForm.name}
                      onChange={e => setAddressForm({ ...addressForm, name: e.target.value })}
                      placeholder="cth: Rumah"
                      className="w-full py-2 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">Nama depan</label>
                    <input
                      value={addressForm.firstName}
                      onChange={e => setAddressForm({ ...addressForm, firstName: e.target.value })}
                      className="w-full py-2 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">Nama belakang</label>
                    <input
                      value={addressForm.lastName}
                      onChange={e => setAddressForm({ ...addressForm, lastName: e.target.value })}
                      className="w-full py-2 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">No. telepon</label>
                    <input
                      value={addressForm.phone}
                      onChange={e => setAddressForm({ ...addressForm, phone: e.target.value })}
                      className="w-full py-2 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                    />
                  </div>
                  <div className="relative">
                    <label className="flex justify-between text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">
                      <span>Kota / Kecamatan</span>
                      {isSearching && <span className="normal-case tracking-normal font-medium">Mencari…</span>}
                    </label>
                    <div className="relative">
                      <input
                        placeholder="Ketik min. 5 huruf…"
                        className="w-full py-2 pr-8 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                        value={addressForm.city || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAddressForm({ ...addressForm, city: val, cityId: '' });
                          handleCitySearch(val);
                        }}
                        onFocus={() => { if (citySuggestions.length > 0) setShowSuggestions(true); }}
                        onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                      />
                      <Search className="absolute right-0 top-2.5 text-[#6E6E73]" size={16} />
                      {showSuggestions && citySuggestions.length > 0 && (
                        <ul className="absolute top-full left-0 w-full mt-2 bg-white/95 backdrop-blur-xl border border-black/15 max-h-56 overflow-y-auto z-50 shadow-lg">
                          {citySuggestions.map((city: any) => (
                            <li
                              key={city.city_id}
                              className="px-4 py-3 text-[13px] font-semibold text-black hover:bg-black/[0.04] cursor-pointer border-b border-black/[0.06] last:border-0"
                              onMouseDown={() => {
                                setAddressForm({ ...addressForm, city: city.city_name, cityId: city.city_id });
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
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73] mb-2">Alamat lengkap</label>
                    <input
                      value={addressForm.street}
                      onChange={e => setAddressForm({ ...addressForm, street: e.target.value })}
                      className="w-full py-2 border-b border-black/25 focus:border-black outline-none text-[15px] font-semibold bg-transparent"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-5 pt-2">
                  <button
                    type="button"
                    onClick={handleSaveAddress}
                    className="bg-black text-white px-8 py-3 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors cursor-pointer"
                  >
                    Simpan Alamat
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddressForm(false)}
                    className="text-[13px] font-semibold text-[#6E6E73] hover:text-black cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              </div>
            ) : addresses.length === 0 ? (
              <div className="py-16 border-t border-b border-black/[0.09] text-center">
                <MapPin className="w-8 h-8 text-black/25 mx-auto mb-3" strokeWidth={1.5} />
                <p className="text-[16px] font-semibold">Belum ada alamat tersimpan</p>
                <p className="text-[14px] text-[#6E6E73] mt-1">Simpan alamat pengiriman agar checkout berikutnya lebih cepat.</p>
              </div>
            ) : (
              <div className="border-t border-black/[0.09]">
                {addresses.map(addr => (
                  <div key={addr.id} className="py-6 border-b border-black/[0.09] flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div>
                      <p className="text-[12px] font-semibold uppercase tracking-wider text-[#6E6E73]">{addr.name || 'Alamat'}</p>
                      <p className="text-[16px] font-semibold text-black mt-1">{addr.firstName} {addr.lastName}</p>
                      <p className="text-[14px] text-[#6E6E73] mt-1 leading-relaxed">
                        {addr.street} · {[addr.city, addr.zip].filter(Boolean).join(', ')} · {addr.phone}
                      </p>
                    </div>
                    <div className="flex items-center gap-4 shrink-0 text-[13px] font-semibold">
                      <button type="button" onClick={() => handleOpenAddressForm(addr)} className="text-black hover:underline underline-offset-4 cursor-pointer">
                        Ubah
                      </button>
                      <button type="button" onClick={() => handleDeleteAddress(addr.id)} className="text-[#D70902] hover:underline underline-offset-4 cursor-pointer">
                        Hapus
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ============================================================
            VIEW: METODE PEMBAYARAN
           ============================================================ */}
        {activeView === 'PAYMENT' && (
          <section className="animate-in fade-in duration-300">
            <div className="border-t-2 border-black pt-4 pb-6">
              <h2 className="text-[22px] md:text-[26px] font-bold tracking-tight">Metode pembayaran</h2>
            </div>
            <div className="py-12 border-t border-b border-black/[0.09] flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div>
                <p className="text-[16px] font-semibold text-black">Belum ada kartu tersimpan</p>
                <p className="text-[14px] text-[#6E6E73] mt-1 max-w-md">
                  Pembayaran diproses aman lewat Midtrans &amp; DOKU (Visa, Mastercard, QRIS, GoPay, OVO, Virtual Account).
                </p>
              </div>
              <div className="flex flex-wrap gap-3 text-[12px] font-semibold text-[#6E6E73] shrink-0">
                {['Visa', 'Mastercard', 'QRIS', 'GoPay', 'OVO'].map(m => (
                  <span key={m} className="pb-0.5 border-b border-black/15">{m}</span>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>

      {/* MICRO FOOTER MINIMALIS — menggantikan footer storefront multi-kolom */}
      <footer className="hidden md:block border-t border-black/[0.08] py-7">
        <div className="max-w-[980px] mx-auto px-5 md:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-[12px] text-[#6E6E73]">
          <span>Bose Indonesia · Portal Akun Resmi</span>
          <div className="flex items-center gap-5">
            <Link href="/shop" className="hover:text-black transition-colors">Belanja</Link>
            <Link href="/service" className="hover:text-black transition-colors">Service Center</Link>
            <Link href="/legal" className="hover:text-black transition-colors">Kebijakan</Link>
          </div>
        </div>
      </footer>

      {/* NAVBAR BAWAH ALA APLIKASI (HP) */}
      <nav aria-label="Menu utama akun" className="acct-tabbar md:hidden fixed inset-x-0 bottom-0 z-40 bg-white/90 backdrop-blur-xl border-t border-black/[0.09] pb-[env(safe-area-inset-bottom)]">
        <ul className="grid grid-cols-5 h-[62px]">
          {bottomTabs.map(({ id, label, Icon, badge }) => {
            const isActive = activeBottomTab === id;
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => openView(id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full h-full flex flex-col items-center justify-center gap-1 cursor-pointer ${isActive ? 'text-black' : 'text-[#8E8E93]'}`}
                >
                  <span className="relative">
                    <Icon size={22} strokeWidth={isActive ? 2.3 : 1.6} />
                    {badge > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#D70902] text-white text-[10px] font-bold leading-4 text-center tabular-nums">
                        {badge}
                      </span>
                    )}
                  </span>
                  <span className={`text-[10.5px] leading-none ${isActive ? 'font-bold' : 'font-medium'}`}>{label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* ============================================================
          PANEL SAMPING KANAN KACA: DETAIL PESANAN (HP: LAYAR PENUH)
         ============================================================ */}
      {selectedOrder && (
        <div className="fixed inset-0 z-[100] bg-black/30 backdrop-blur-[2px] flex justify-end animate-in fade-in duration-200">
          <div className="w-full md:max-w-[540px] h-full bg-white/92 backdrop-blur-2xl md:border-l border-black/10 flex flex-col animate-in slide-in-from-right duration-300">
            <div className="shrink-0 px-6 md:px-8 py-5 border-b border-black/[0.08] flex items-center justify-between bg-white/70 backdrop-blur-xl">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6E6E73]">Detail Pesanan</p>
                <p className="text-[18px] font-bold font-mono text-black mt-0.5">{selectedOrder.orderId}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Tutup panel"
                className="w-9 h-9 rounded-full border border-black/10 flex items-center justify-center text-black/60 hover:text-black hover:border-black transition-colors cursor-pointer"
              >
                <X size={17} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 md:px-8 py-6 space-y-8">
              {(() => {
                const st = orderStatusInfo(selectedOrder.status);
                return (
                  <div className="pb-6 border-b border-black/[0.08]">
                    <p className={`inline-flex items-center gap-2 text-[13px] font-bold ${st.text}`}>
                      <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                      {st.label}
                    </p>
                    <p className="text-[13px] text-[#6E6E73] mt-1">
                      {selectedOrder.status === 'CANCELLED'
                        ? `Alasan: ${selectedOrder.cancelReason}`
                        : selectedOrder.status === 'SHIPPED' && selectedOrder.trackingNumber
                          ? `No. Resi: ${selectedOrder.trackingNumber}`
                          : 'Transaksi tercatat di sistem resmi Bose Indonesia.'}
                    </p>
                  </div>
                );
              })()}

              {/* TIMELINE PROGRES */}
              <div className="space-y-5 relative before:absolute before:left-[15px] before:top-2 before:bottom-2 before:w-px before:bg-black/10">
                <div className="flex gap-4 items-start relative z-10">
                  <div className="w-8 h-8 rounded-full bg-black text-white flex items-center justify-center shrink-0">
                    <Package size={13} />
                  </div>
                  <div className="pt-1">
                    <p className="text-[13px] font-semibold text-black">Pesanan diterima</p>
                    <p className="text-[12px] text-[#6E6E73] mt-0.5">
                      {new Date(selectedOrder.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
                    </p>
                  </div>
                </div>

                <div className="flex gap-4 items-start relative z-10">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border ${
                    ['PAID', 'SHIPPED', 'COMPLETED'].includes(selectedOrder.status)
                      ? 'bg-black text-white border-black'
                      : 'bg-white text-black/25 border-black/15'
                  }`}>
                    <CreditCard size={13} />
                  </div>
                  <div className="pt-1">
                    <p className={`text-[13px] font-semibold ${['PAID', 'SHIPPED', 'COMPLETED'].includes(selectedOrder.status) ? 'text-black' : 'text-[#86868B]'}`}>
                      Pembayaran lunas
                    </p>
                    <p className="text-[12px] text-[#6E6E73] mt-0.5">Verifikasi pembayaran selesai.</p>
                  </div>
                </div>

                <div className="flex gap-4 items-start relative z-10">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border ${
                    ['SHIPPED', 'COMPLETED'].includes(selectedOrder.status)
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-black/25 border-black/15'
                  }`}>
                    {selectedOrder.type === 'OFFLINE_POS' || selectedOrder.address?.street === 'AMBIL DI TOKO' ? <Store size={13} /> : <Truck size={13} />}
                  </div>
                  <div className="pt-1 flex-1 min-w-0">
                    <p className={`text-[13px] font-semibold ${['SHIPPED', 'COMPLETED'].includes(selectedOrder.status) ? 'text-emerald-700' : 'text-[#86868B]'}`}>
                      {selectedOrder.status === 'COMPLETED'
                        ? (selectedOrder.type === 'OFFLINE_POS' || selectedOrder.address?.street === 'AMBIL DI TOKO' ? 'Sudah diambil di toko' : 'Paket diterima')
                        : (selectedOrder.type === 'OFFLINE_POS' || selectedOrder.address?.street === 'AMBIL DI TOKO' ? 'Siap diambil di toko' : 'Dikirim kurir')}
                    </p>
                    {['SHIPPED', 'COMPLETED'].includes(selectedOrder.status) && selectedOrder.trackingNumber && (
                      <div className="mt-3 pt-3 border-t border-black/[0.08]">
                        <p className="text-[11px] font-semibold text-[#6E6E73] mb-2">
                          Kurir: {selectedOrder.courier || 'JNE'} · {selectedOrder.trackingNumber}
                        </p>
                        <TrackingTimeline waybill={selectedOrder.trackingNumber} courier={selectedOrder.courier || 'jne'} />
                      </div>
                    )}
                    {selectedOrder.status === 'SHIPPED' && selectedOrder.address?.street !== 'AMBIL DI TOKO' && (
                      <button
                        type="button"
                        onClick={() => handleConfirmReceived(selectedOrder)}
                        className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-semibold text-emerald-700 underline underline-offset-4 cursor-pointer"
                      >
                        <CheckCircle2 size={14} /> Konfirmasi barang sudah diterima
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* PRODUK & GARANSI */}
              <div className="pt-6 border-t border-black/[0.08]">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6E6E73] mb-4">Produk &amp; Garansi</p>
                <div className="divide-y divide-black/[0.08] border-t border-b border-black/[0.08]">
                  {selectedOrder.items?.map((item: any, idx: number) => {
                    let warrantyDaysLeft = 0;
                    let isWarrantyActive = false;
                    if (selectedOrder.warrantyExpiry) {
                      const diffTime = new Date(selectedOrder.warrantyExpiry).getTime() - new Date().getTime();
                      warrantyDaysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                      isWarrantyActive = warrantyDaysLeft > 0;
                    }
                    return (
                      <div key={idx} className="py-4 space-y-2">
                        <div className="flex items-center gap-3.5">
                          <div className="w-12 h-12 bg-[#F5F5F7] p-1.5 shrink-0">
                            <img src={item.image} alt={item.name || ''} className="w-full h-full object-contain mix-blend-multiply" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-[14px] font-semibold text-black truncate">{item.name}</p>
                            <p className="text-[12px] text-[#6E6E73] mt-0.5">{item.color || 'Standard'} · Qty {item.quantity}</p>
                          </div>
                          <p className="text-[14px] font-semibold text-black tabular-nums shrink-0">
                            Rp {(item.price * item.quantity).toLocaleString('id-ID')}
                          </p>
                        </div>
                        {selectedOrder.status === 'COMPLETED' && selectedOrder.warrantyExpiry && (
                          <div className="flex items-center justify-between text-[12px] pl-[62px]">
                            <span className={`font-semibold inline-flex items-center gap-1 ${isWarrantyActive ? 'text-emerald-700' : 'text-[#6E6E73]'}`}>
                              <ShieldCheck size={13} />
                              {isWarrantyActive ? 'Garansi Resmi Aktif' : 'Garansi Berakhir'}
                            </span>
                            <span className="font-semibold tabular-nums text-[#6E6E73]">
                              {isWarrantyActive ? `${warrantyDaysLeft} hari lagi` : '0 hari'}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="shrink-0 px-6 md:px-8 py-5 border-t border-black/[0.08] bg-white/80 backdrop-blur-xl flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#6E6E73]">Total pembayaran</p>
                <p className="text-[20px] font-bold text-black tabular-nums">Rp {selectedOrder.totalAmount?.toLocaleString('id-ID')}</p>
              </div>
              <button
                type="button"
                onClick={() => window.open(`/invoice/${selectedOrder.orderId}`, '_blank')}
                className="bg-black text-white px-7 py-3 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
              >
                Download Invoice
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          PANEL SAMPING KANAN KACA: DETAIL PERANGKAT & GARANSI
         ============================================================ */}
      {selectedUnitModal && (
        <div className="fixed inset-0 z-[100] bg-black/30 backdrop-blur-[2px] flex justify-end animate-in fade-in duration-200">
          {(() => {
            const unit = selectedUnitModal;
            const activeTicket = myServiceTickets.find((t: any) => t.serialNumber === unit.sn && !['Closed', 'Cancelled'].includes(t.status));
            const pastTickets = myServiceTickets.filter((t: any) => t.serialNumber === unit.sn && ['Closed', 'Completed', 'Void'].includes(t.status));

            const purchaseDate = unit.createdAt?.toDate ? unit.createdAt.toDate() : new Date(unit.createdAt || Date.now());
            const warrantyExpiry = new Date(purchaseDate);
            warrantyExpiry.setFullYear(warrantyExpiry.getFullYear() + 1);
            const daysLeft = Math.ceil((warrantyExpiry.getTime() - Date.now()) / (1000 * 3600 * 24));
            const isWarrantyActive = daysLeft > 0;

            return (
              <div className="w-full md:max-w-[460px] h-full bg-white/92 backdrop-blur-2xl md:border-l border-black/10 flex flex-col animate-in slide-in-from-right duration-300">
                <div className="shrink-0 px-6 md:px-8 py-5 border-b border-black/[0.08] flex items-center justify-between bg-white/70 backdrop-blur-xl">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6E6E73]">Detail Perangkat</p>
                  <button
                    type="button"
                    onClick={() => setSelectedUnitModal(null)}
                    aria-label="Tutup panel"
                    className="w-9 h-9 rounded-full border border-black/10 flex items-center justify-center text-black/60 hover:text-black hover:border-black transition-colors cursor-pointer"
                  >
                    <X size={17} />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto px-6 md:px-8 py-8 space-y-8">
                  <div>
                    <h3 className="text-[26px] font-bold tracking-tight text-black leading-tight">{unit.productName}</h3>
                    <p className="text-[13px] font-mono text-[#6E6E73] mt-2">S/N: {unit.sn || 'NO-SERIAL'}</p>
                  </div>

                  <div className="divide-y divide-black/[0.08] border-t border-b border-black/[0.08] text-[14px]">
                    <div className="py-4 flex items-center justify-between">
                      <span className="text-[#6E6E73]">Tanggal pembelian</span>
                      <span className="font-semibold text-black">{purchaseDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                    </div>
                    <div className="py-4 flex items-center justify-between">
                      <span className="text-[#6E6E73]">ID Pesanan</span>
                      {unit.orderId && myOrders.some(o => o.orderId === unit.orderId) ? (
                        <button
                          type="button"
                          onClick={() => {
                            const ord = myOrders.find(o => o.orderId === unit.orderId);
                            if (ord) {
                              setSelectedUnitModal(null);
                              setSelectedOrder(ord);
                            }
                          }}
                          className="font-semibold font-mono text-black underline underline-offset-4 cursor-pointer"
                        >
                          {unit.orderId}
                        </button>
                      ) : (
                        <span className="font-semibold font-mono text-black">{unit.orderId || 'STORE REGISTRATION'}</span>
                      )}
                    </div>
                    <div className="py-4 flex items-center justify-between">
                      <span className="text-[#6E6E73]">Garansi resmi (1 Tahun)</span>
                      <span className={`font-semibold ${isWarrantyActive ? 'text-emerald-700' : 'text-[#D70902]'}`}>
                        {isWarrantyActive ? `Aktif · ${daysLeft} hari lagi` : 'Telah berakhir'}
                      </span>
                    </div>
                    <div className="py-4 flex items-center justify-between">
                      <span className="text-[#6E6E73]">Riwayat klaim / servis</span>
                      <span className="font-semibold text-black">{pastTickets.length}× selesai</span>
                    </div>
                  </div>

                  {activeTicket && (
                    <div className="border-t-2 border-black pt-4 space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6E6E73]">Tiket Servis Aktif</p>
                      <p className="text-[16px] font-bold text-black">{activeTicket.id} · {activeTicket.status}</p>
                      <p className="text-[13px] font-mono text-[#6E6E73]">PIN: {activeTicket.trackingPin}</p>
                    </div>
                  )}

                  {pastTickets.length > 0 && (
                    <div className="pt-2">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#6E6E73] pb-2 border-b border-black/[0.08]">
                        Riwayat Servis Unit Ini
                      </p>
                      {pastTickets.map((pt: any) => (
                        <button
                          key={pt.id}
                          type="button"
                          onClick={() => handleOpenChatroom(pt)}
                          className="w-full py-3 border-b border-black/[0.08] flex items-center justify-between text-left hover:bg-black/[0.02] cursor-pointer"
                        >
                          <span className="text-[13px] font-mono font-semibold text-black">#{pt.id} · {pt.status}</span>
                          <ChevronRight size={14} className="text-[#6E6E73]" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="shrink-0 px-6 md:px-8 py-5 border-t border-black/[0.08] bg-white/80 backdrop-blur-xl">
                  {activeTicket ? (
                    <button
                      type="button"
                      onClick={() => handleOpenChatroom(activeTicket)}
                      className="w-full bg-black text-white py-3.5 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors cursor-pointer"
                    >
                      Buka Chat Service Center
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => router.push(`/service?sn=${unit.sn}&product=${encodeURIComponent(unit.productName)}`)}
                      className="w-full bg-black text-white py-3.5 rounded-full text-[13px] font-semibold hover:bg-neutral-800 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <ShieldCheck size={15} /> Ajukan Servis / Garansi
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ============================================================
          PANEL SAMPING KANAN KACA: LIVE CHAT & PROGRESS SERVICE CENTER
         ============================================================ */}
      {selectedServiceTicket && user && (
        <AccountServiceDrawer
          initialTicket={selectedServiceTicket}
          user={user}
          onClose={() => {
            setSelectedServiceTicket(null);
            if (user?.uid) refreshServiceTickets(user.uid).catch(() => {});
          }}
          onTicketCreated={async (newTicketId) => {
            const list = await refreshServiceTickets(user.uid);
            const found = list.find((t: any) => t.id === newTicketId);
            if (found) setSelectedServiceTicket(found);
          }}
        />
      )}
    </div>
  );
}
