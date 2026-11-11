"use client";

import { useState, useEffect, useRef } from 'react';
import TrackingTimeline from '@/components/TrackingTimeline';
import { useRouter } from 'next/navigation';
import { Edit2, Plus, Trash2, X, Check, MapPin, ArrowRight, Package, ChevronRight, Search, LogOut, ShieldCheck, Truck, Store, CheckCircle2, ChevronLeft, Heart, Headphones, CreditCard, Clock, WalletCards, User, Diamond, Wrench, ShoppingBag, Ticket } from 'lucide-react'; // [+] Tambah Wrench // [+] Tambah User & Diamond
import { auth, db } from '@/lib/firebase';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { PremiumAlert, PremiumConfirm, PremiumToast } from '@/lib/premiumAlert'; // [+] Tambah PremiumToast
import { doc, getDoc, setDoc, collection, addDoc, getDocs, updateDoc, deleteDoc, query, where } from 'firebase/firestore';
import { useWishlistStore } from '../../store/wishlist';
import { LOYALTY_ENABLED } from '@/lib/features';
import { couponTitle, couponCondition, type CouponInfo } from '@/lib/couponLabel';
import { useCartStore } from '../../store/cart';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Link from 'next/link';
import { createClient } from 'next-sanity';
import { NAV_QUERY } from '@/lib/navQuery';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

export default function AccountPage() {
  const router = useRouter();
  const { items: wishlistItems, removeFromWishlist } = useWishlistStore();
  const { addToCart } = useCartStore();

  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  
  // [+] STATE UI BARU UNTUK MOBILE APP FEEL
  // activeView: 'DASHBOARD' | 'ORDERS' | 'DETAILS' | 'ADDRESSES' | 'WISHLIST' | 'PAYMENT'
  const [activeView, setActiveView] = useState('DASHBOARD');
  const [coupons, setCoupons] = useState<CouponInfo[] | null>(null);
  useEffect(() => {
    if (!LOYALTY_ENABLED || activeView !== 'COUPONS' || !auth.currentUser) return;
    (async () => {
      try {
        const token = await auth.currentUser!.getIdToken();
        const r = await fetch('/api/coupons', { headers: { Authorization: `Bearer ${token}` } });
        const d = await r.json();
        setCoupons(d.items || []);
      } catch { setCoupons([]); }
    })();
  }, [activeView, user]);
  // mobileView: 'MENU' (tampil dashboard app) | 'CONTENT' (tampil isi menu)
  const [mobileView, setMobileView] = useState<'MENU' | 'CONTENT'>('MENU');
  
  // Data Profil & Order
  // [+] FIX TS ERROR: Tambahkan <any> agar TypeScript tidak rewel saat kita panggil bosePoints
  const [extendedData, setExtendedData] = useState<any>({ mobile: '', birthday: '', firstName: '', lastName: '', email: '', bosePoints: 0 });
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [myOrders, setMyOrders] = useState<any[]>([]); 
  const [selectedOrder, setSelectedOrder] = useState<any>(null); 
  const [membershipConfig, setMembershipConfig] = useState({ silver: 10000000, platinum: 30000000 }); 
  
  // [+] STATE BARU UNTUK MY DEVICES & SERVICE
  const [myUnits, setMyUnits] = useState<any[]>([]);
  const [myServiceTickets, setMyServiceTickets] = useState<any[]>([]);
  const [selectedUnitModal, setSelectedUnitModal] = useState<any>(null); // [+] State untuk Modal Pop-up Minimalist 
  
  // State Addresses & Cities
  const [addresses, setAddresses] = useState<any[]>([]);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addressForm, setAddressForm] = useState({
    name: '', firstName: '', lastName: '', phone: '', street: '', city: '', cityId: '', zip: '', country: 'Indonesia'
  });

  const [citySuggestions, setCitySuggestions] = useState<any[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const fallbackNavData = { shopCategories: [], exploreCol1: [], exploreCol2: [], supportLinks: [], mothersDayLinks: [], shopPromo: null, explorePromo: null, supportPromo: null, mothersDayPromo: null };
  const [navData, setNavData] = useState<any>(fallbackNavData); 
  
  const validWishlistItems = wishlistItems.filter(item => item && typeof item === 'object' && item.price !== undefined);

  useEffect(() => {
    const fetchNavData = async () => {
      try {
        const data = await sanityClient.fetch(NAV_QUERY);
        if (data) setNavData(data); 
      } catch (error) { console.error("Gagal menarik data navigasi Header:", error); }
    };
    fetchNavData();
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setUser(currentUser);

        // Di browser yang beneran baru, query Firestore pertama abis login/signup
        // kadang nembak sebelum token auth fresh ke-attach penuh ke koneksinya —
        // diam-diam gagal, halaman nongol tapi datanya kosong semua (kerangka doang),
        // baru bener setelah logout-login ulang. Minta token fresh dulu biar nggak balapan.
        await currentUser.getIdToken();

        const configSnap = await getDoc(doc(db, "settings", "global_config"));
        if (configSnap.exists()) {
          const cData = configSnap.data();
          setMembershipConfig({ silver: cData.silverThreshold || 10000000, platinum: cData.platinumThreshold || 30000000 });
        }

        const docRef = doc(db, "users", currentUser.uid);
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
            mobile: '', birthday: ''
          };
          setExtendedData(initial);
          await setDoc(docRef, initial);
        }
        
        fetchAddresses(currentUser.uid);
        if (userEmail) fetchMyOrders(userEmail);
        
        // [+] TARIK DATA ASET & TIKET SERVICE MILIK KUSTOMER INI
        const qUnits = query(collection(db, "customer_units"), where("userId", "==", currentUser.uid));
        const snapUnits = await getDocs(qUnits);
        setMyUnits(snapUnits.docs.map(d => ({ id: d.id, ...d.data() })));
        
        const qTickets = query(collection(db, "tickets"), where("userId", "==", currentUser.uid));
        const snapTickets = await getDocs(qTickets);
        setMyServiceTickets(snapTickets.docs.map(d => ({ id: d.id, ...d.data() })));
        
      } else {
        router.push('/login');
      }
      setLoading(false);
    });
    
    // Default Desktop View & Query Params
    const searchParams = new URLSearchParams(window.location.search);
    const tab = searchParams.get('tab');
    
    if (tab === 'service') {
      setActiveView('SERVICE_CENTER');
      setMobileView('CONTENT');
    } else if (window.innerWidth >= 768) {
      setActiveView('ORDERS');
      setMobileView('CONTENT');
    }

    return () => unsubscribe();
  }, [router]);

  const fetchMyOrders = async (email: string) => {
    try {
      const q = query(collection(db, "orders"), where("customerEmail", "==", email));
      const snapshot = await getDocs(q);
      const fetchedOrders = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      fetchedOrders.sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setMyOrders(fetchedOrders);
    } catch (error) { console.error("Gagal menarik riwayat pesanan", error); }
  };

  const fetchAddresses = async (uid: string) => {
    const querySnapshot = await getDocs(collection(db, "users", uid, "addresses"));
    setAddresses(querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
  };

  const handleCustomerCancel = async (orderId: string) => {
    const result = await PremiumConfirm.fire({
      title: 'Batalkan Pesanan?',
      text: 'Apakah Anda yakin ingin membatalkan pesanan ini? Tindakan ini tidak dapat dibatalkan.',
      icon: 'warning',
      confirmButtonText: 'Ya, Batalkan'
    });
    if (!result.isConfirmed) return;
    try {
      await updateDoc(doc(db, "orders", orderId), { status: 'CANCELLED', cancelReason: 'Dibatalkan oleh Kustomer dari dashboard' });
      await fetch('/api/webhook/midtrans', {
         method: 'PUT',
         headers: {
           'Content-Type': 'application/json',
           'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`
         },
         body: JSON.stringify({ orderId: orderId, action: 'CANCELLED', reason: 'Dibatalkan oleh Kustomer dari dashboard' })
      });
      PremiumAlert.fire({ title: 'Dibatalkan', text: 'Pesanan berhasil dibatalkan.', icon: 'success' });
      if (user) fetchMyOrders(user.email!);
    } catch(e) { PremiumAlert.fire({ title: 'Error', text: 'Gagal membatalkan pesanan. Silakan hubungi admin.', icon: 'error' }); }
  };

  const handleConfirmReceived = async (order: any) => {
    const result = await PremiumConfirm.fire({
      title: 'Konfirmasi Penerimaan',
      html: 'Barang sudah kamu terima dalam kondisi baik?<br/><small style="color:#999">Garansi 1 tahun akan aktif setelah konfirmasi.</small>',
      icon: 'question',
      confirmButtonText: 'Ya, Sudah Terima!',
      cancelButtonText: 'Belum'
    });
    if (!result.isConfirmed) return;
    try {
      const oneYearFromNow = new Date();
      oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);
      await updateDoc(doc(db, "orders", order.id), {
        status: 'COMPLETED',
        warrantyExpiry: oneYearFromNow.toISOString()
      });

      // Register unit ke My Devices jika belum ada
      if (user && order.scannedSNs) {
        let productIdx = 1;
        for (const item of order.items || []) {
          const finalSns = order.scannedSNs[item.id] || [];
          const qty = item.quantity || 1;
          for (let i = 0; i < qty; i++) {
            const snValue = finalSns[i] || `NO-SN-${order.orderId.slice(-6)}-P${productIdx}-U${i + 1}`;
            const checkQ = query(collection(db, "customer_units"),
              where("userId", "==", user.uid),
              where("sn", "==", snValue),
              where("orderId", "==", order.orderId)
            );
            const checkSnap = await getDocs(checkQ);
            if (checkSnap.empty) {
              await addDoc(collection(db, "customer_units"), {
                userId: user.uid,
                productName: item.name,
                sn: snValue,
                orderId: order.orderId,
                createdAt: new Date()
              });
            }
          }
          productIdx++;
        }
      }

      // Kirim email konfirmasi + (sekali saja) email minta review — sama seperti saat admin
      // yang menandai "Mark as Delivered", supaya perilakunya konsisten siapa pun yang konfirmasi.
      if (user) {
        const token = await user.getIdToken().catch(() => '');
        fetch('/api/send-notification', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
          body: JSON.stringify({
            type: 'COMPLETED',
            orderData: {
              orderId: order.orderId,
              customerEmail: order.customerEmail,
              customerName: order.customerName,
            }
          })
        }).catch(e => console.error('Gagal kirim notif email:', e));

        if (!order.reviewEmailSent) {
          await updateDoc(doc(db, 'orders', order.id), { reviewEmailSent: true });
          const firstItem = order.items?.[0];
          fetch('/api/send-notification', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({
              type: 'REVIEW_REQUEST',
              orderData: {
                orderId: order.orderId,
                customerEmail: order.customerEmail,
                customerName: order.customerName,
                productName: firstItem?.name,
                productSlug: firstItem?.slug || firstItem?.id,
              }
            })
          }).catch(e => console.error('Gagal kirim review request email:', e));
        }
      }

      PremiumAlert.fire({ title: 'Terima Kasih!', text: 'Pesanan selesai. Garansi 1 tahun sudah aktif di My Devices.', icon: 'success' });
      if (user) fetchMyOrders(user.email!);
      setSelectedOrder(null);
    } catch (e) {
      PremiumAlert.fire({ title: 'Error', text: 'Gagal mengkonfirmasi penerimaan. Coba lagi.', icon: 'error' });
    }
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    await updateDoc(doc(db, "users", user.uid), extendedData);
    setIsEditingProfile(false);
  };

  const handleCitySearch = (keyword: string) => {
    // Bersihkan timer debounce sebelumnya
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);

    if (!keyword || keyword.length < 5) { // ← sesuai dengan API
      setCitySuggestions([]);
      setShowSuggestions(false);
      return;
    }

    // Tunggu 400ms setelah user berhenti ngetik, baru fire request
    searchTimerRef.current = setTimeout(async () => {
      // Cancel request sebelumnya jika masih jalan (cegah race condition)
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
        // AbortError itu normal, jangan di-log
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
        name: '', firstName: extendedData.firstName || '', lastName: extendedData.lastName || '', 
        phone: extendedData.mobile || '', street: '', city: '', cityId: '', zip: '', country: 'Indonesia'
      });
    }
    setShowAddressForm(true);
  };

  const handleSaveAddress = async () => {
    if (!user) return;
    if (!addressForm.cityId) return PremiumAlert.fire({ title: 'Kota Tidak Valid', text: 'Tolong ketik dan pilih kota dari kotak saran (suggestion box).', icon: 'warning' }); 
    const addrCol = collection(db, "users", user.uid, "addresses");
    if (editingAddressId) await updateDoc(doc(db, "users", user.uid, "addresses", editingAddressId), addressForm);
    else await addDoc(addrCol, addressForm);
    setShowAddressForm(false);
    fetchAddresses(user.uid);
  };

  const handleLogout = async () => {
    const result = await PremiumConfirm.fire({ title: 'Sign Out?', text: 'Are you sure you want to sign out?', icon: 'question', confirmButtonText: 'Sign Out' });
    if (result.isConfirmed) { await signOut(auth); router.push('/login'); }
  };

  const handleDeleteAddress = async (id: string) => {
    if (!user) return;
    const result = await PremiumConfirm.fire({ title: 'Delete Address?', text: 'Are you sure you want to delete this address?', icon: 'warning', confirmButtonText: 'Yes, Delete' });
    if (result.isConfirmed) { await deleteDoc(doc(db, "users", user.uid, "addresses", id)); fetchAddresses(user.uid); }
  };

  const changeView = (viewName: string) => {
    setActiveView(viewName);
    setMobileView('CONTENT');
    if (window.innerWidth < 768) window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenChatroom = (ticket: any) => {
    if (ticket.trackingPin) {
      localStorage.setItem('saved_pin_bose', ticket.trackingPin);
    }
    router.push(`/service/${ticket.id}`);
  };

  if (loading) return <div className="min-h-screen bg-white flex items-center justify-center font-bold uppercase tracking-widest animate-pulse">Loading Account...</div>;

  const isGoogleAuth = user?.providerData.some((p: any) => p.providerId === 'google.com');

  const totalSpent = myOrders.filter(o => ['PAID', 'SHIPPED', 'COMPLETED'].includes(o.status)).reduce((sum, o) => sum + (o.totalAmount || 0), 0);
  let membership = { tier: 'BRONZE', color: 'bg-gradient-to-br from-[#cd7f32] to-[#8b5a2b]', text: 'text-white', next: membershipConfig.silver };
  if (totalSpent >= membershipConfig.platinum) membership = { tier: 'PLATINUM ELITE', color: 'bg-gradient-to-br from-[#1a1a1a] via-[#333] to-[#000]', text: 'text-[#d4af37]', next: 0 };
  else if (totalSpent >= membershipConfig.silver) membership = { tier: 'SILVER', color: 'bg-gradient-to-br from-[#e5e7eb] to-[#9ca3af]', text: 'text-gray-800', next: membershipConfig.platinum };

  // Hitung jumlah order yang sedang aktif
  const activeOrdersCount = myOrders.filter(o => ['PENDING', 'PAID', 'SHIPPED'].includes(o.status)).length;

  return (
    <div className="w-full min-h-screen bg-[#f4f4f5] md:bg-white flex flex-col font-sans text-[#131317]">
      <div className="hidden md:block"><Header navData={navData} /></div>

      <main className="flex-grow flex flex-col relative w-full max-w-[1440px] mx-auto md:px-8 lg:px-12 md:py-16">
        
        {/* ==========================================
            MOBILE APP VIEW: DASHBOARD MENU
            ========================================== */}
        <div className={`md:hidden ${mobileView === 'MENU' ? 'block' : 'hidden'} pb-24`}>
          
          {/* Header Profil Gelap Melengkung */}
          <div className="bg-[#131317] text-white pt-16 pb-20 px-6 rounded-b-[2.5rem] relative shadow-lg">
            <div className="absolute top-0 right-0 w-40 h-40 bg-white opacity-5 rounded-full blur-2xl -mr-10 -mt-10"></div>
            <div className="flex items-center gap-4 relative z-10">
              <div className="w-14 h-14 bg-white/10 border border-white/20 rounded-full flex items-center justify-center text-xl font-black uppercase shadow-inner">
                {/* [+] FIX: Beri pengaman jika firstName kosong */}
                {(extendedData?.firstName || '').charAt(0) || <User size={24}/>}
              </div>
              <div>
                <p className="text-[11px] text-gray-400 font-bold uppercase tracking-widest mb-0.5">Welcome Back,</p>
                <h2 className="text-xl font-black tracking-tight leading-none">{extendedData?.firstName || 'Bose Member'}</h2>
              </div>
            </div>

          </div>

          {/* Kartu Poin Mengambang (Floating Card) */}
          <div className="-mt-10 mx-5 bg-white rounded-2xl shadow-[0_10px_30px_rgba(0,0,0,0.08)] p-5 relative z-20 flex justify-between items-center border border-gray-100">
            <div>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest flex items-center gap-1.5 mb-1"><WalletCards size={12}/> {membership.tier} TIER</p>
              {LOYALTY_ENABLED && (<p className="text-2xl font-black tracking-tighter text-[#131317]">{extendedData.bosePoints?.toLocaleString('id-ID') || 0} <span className="text-sm text-gray-400 font-bold">Pts</span></p>)}
            </div>
            <div className={`w-12 h-12 rounded-full ${membership.color} flex items-center justify-center shadow-inner`}>
              <ShieldCheck size={20} className={membership.text} />
            </div>
          </div>

          {/* Quick Access Orders */}
          <div className="mx-5 mt-6 bg-white rounded-2xl p-5 shadow-sm border border-gray-100">
            <div className="flex justify-between items-center mb-5 border-b border-gray-50 pb-3">
              <h3 className="font-black text-[13px] uppercase tracking-widest text-[#131317]">My Orders</h3>
              <button onClick={() => changeView('ORDERS')} className="text-[10px] font-bold text-gray-400 hover:text-black uppercase flex items-center gap-1">View All <ChevronRight size={12}/></button>
            </div>
            <div className="flex justify-between items-center px-2">
              <button onClick={() => changeView('ORDERS')} className="flex flex-col items-center gap-2 group relative">
                <div className="w-10 h-10 bg-gray-50 rounded-full flex items-center justify-center text-gray-600 group-hover:bg-black group-hover:text-white transition-colors relative">
                  <Clock size={18} strokeWidth={1.5} />
                  {myOrders.filter(o => o.status === 'PENDING').length > 0 && <span className="absolute -top-1 -right-1 bg-red-500 w-3.5 h-3.5 rounded-full border-2 border-white"></span>}
                </div>
                <span className="text-[9px] font-bold uppercase tracking-widest text-gray-500">Unpaid</span>
              </button>
              <button onClick={() => changeView('ORDERS')} className="flex flex-col items-center gap-2 group">
                <div className="w-10 h-10 bg-gray-50 rounded-full flex items-center justify-center text-gray-600 group-hover:bg-black group-hover:text-white transition-colors">
                  <Package size={18} strokeWidth={1.5} />
                </div>
                <span className="text-[9px] font-bold uppercase tracking-widest text-gray-500">Process</span>
              </button>
              <button onClick={() => changeView('ORDERS')} className="flex flex-col items-center gap-2 group">
                <div className="w-10 h-10 bg-gray-50 rounded-full flex items-center justify-center text-gray-600 group-hover:bg-black group-hover:text-white transition-colors relative">
                  <Truck size={18} strokeWidth={1.5} />
                  {myOrders.filter(o => o.status === 'SHIPPED').length > 0 && <span className="absolute -top-1 -right-1 bg-green-500 w-3.5 h-3.5 rounded-full border-2 border-white"></span>}
                </div>
                <span className="text-[9px] font-bold uppercase tracking-widest text-gray-500">Shipped</span>
              </button>
              <button onClick={() => changeView('ORDERS')} className="flex flex-col items-center gap-2 group">
                <div className="w-10 h-10 bg-gray-50 rounded-full flex items-center justify-center text-gray-600 group-hover:bg-black group-hover:text-white transition-colors">
                  <CheckCircle2 size={18} strokeWidth={1.5} />
                </div>
                <span className="text-[9px] font-bold uppercase tracking-widest text-gray-500">Completed</span>
              </button>
            </div>
          </div>

          {/* List Menu iOS Style */}
          <div className="mx-5 mt-6 bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <button onClick={() => changeView('DETAILS')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50 transition-colors active:bg-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-600"><User size={14}/></div>
                <span className="font-bold text-[13px] text-[#131317]">Personal Details</span>
              </div>
              <ChevronRight size={16} className="text-gray-300" />
            </button>

            {/* [+] TAMBAHAN MENU: MY DEVICES DI MOBILE */}
            <button onClick={() => changeView('MY_PRODUCTS')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50 transition-colors active:bg-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-600"><Headphones size={14}/></div>
                <span className="font-bold text-[13px] text-[#131317]">My Devices</span>
              </div>
              <ChevronRight size={16} className="text-gray-300" />
            </button>

            <button onClick={() => changeView('ADDRESSES')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50 transition-colors active:bg-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-600"><MapPin size={14}/></div>
                <span className="font-bold text-[13px] text-[#131317]">Saved Addresses</span>
              </div>
              <ChevronRight size={16} className="text-gray-300" />
            </button>
            <button onClick={() => changeView('WISHLIST')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50 transition-colors active:bg-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-600"><Heart size={14}/></div>
                <span className="font-bold text-[13px] text-[#131317]">My Wishlist <span className="ml-1 text-[10px] text-gray-400">({wishlistItems.length})</span></span>
              </div>
              <ChevronRight size={16} className="text-gray-300" />
            </button>
            {LOYALTY_ENABLED && (
            <button onClick={() => changeView('COUPONS')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50 transition-colors active:bg-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-600"><Ticket size={14}/></div>
                <span className="font-bold text-[13px] text-[#131317]">My Coupons</span>
              </div>
              <ChevronRight size={16} className="text-gray-300" />
            </button>
            )}
            <button onClick={() => changeView('PAYMENT')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50 transition-colors active:bg-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-600"><CreditCard size={14}/></div>
                <span className="font-bold text-[13px] text-[#131317]">Payment Methods</span>
              </div>
              <ChevronRight size={16} className="text-gray-300" />
            </button>
            <button onClick={() => changeView('SERVICE_CENTER')} className="w-full flex items-center justify-between p-4 border-b border-gray-50 hover:bg-gray-50 transition-colors active:bg-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-600"><Wrench size={14}/></div>
                <span className="font-bold text-[13px] text-[#131317]">Service Center</span>
              </div>
              <ChevronRight size={16} className="text-gray-300" />
            </button>
            <button onClick={handleLogout} className="w-full flex items-center justify-between p-4 hover:bg-red-50 transition-colors active:bg-red-100">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-red-100 rounded-full flex items-center justify-center text-red-500"><LogOut size={14}/></div>
                <span className="font-bold text-[13px] text-red-600">Sign Out</span>
              </div>
            </button>
          </div>

          {/* Tombol Kembali Belanja */}
          <Link
            href="/shop"
            className="mx-5 mt-4 flex items-center justify-center gap-3 bg-[#131317] text-white py-4 rounded-2xl font-black text-[12px] uppercase tracking-widest shadow-lg active:scale-95 transition-transform"
          >
            <ShoppingBag size={15} />
            Kembali Belanja
          </Link>
        </div>

        {/* ==========================================
            DESKTOP SIDEBAR + MOBILE CONTENT VIEW
            ========================================== */}
        <div className={`w-full flex flex-col md:flex-row gap-8 ${mobileView === 'CONTENT' ? 'block' : 'hidden md:flex'}`}>
          
          {/* MOBILE BACK HEADER */}
          <div className="md:hidden flex items-center justify-between p-4 bg-white sticky top-0 z-30 border-b border-gray-100 shadow-sm">
            <button onClick={() => setMobileView('MENU')} className="p-2 -ml-2 bg-gray-50 rounded-full active:scale-90 transition-transform"><ChevronLeft size={20}/></button>
            <h1 className="font-black text-sm uppercase tracking-widest text-[#131317]">{activeView.replace('_', ' ')}</h1>
            <div className="w-8"></div> {/* Spacer for center alignment */}
          </div>

          {/* DESKTOP SIDEBAR MENU */}
          <div className="hidden md:flex w-[260px] flex-shrink-0 flex-col gap-2">
            <div className="p-6 bg-gray-50 rounded-2xl mb-4 border border-gray-100 text-center">
              <div className="w-16 h-16 bg-white border border-gray-200 rounded-full flex items-center justify-center text-2xl font-black uppercase shadow-sm mx-auto mb-3">
                {/* [+] FIX: Beri pengaman jika firstName kosong */}
                {(extendedData?.firstName || '').charAt(0) || <User size={24}/>}
              </div>
              <h3 className="font-black text-lg uppercase tracking-tight">{extendedData?.firstName || 'Bose Member'}</h3>
              <p className="text-[10px] font-bold text-gray-400 tracking-widest uppercase mt-1">{membership.tier} MEMBER</p>
            </div>

            {[
              { id: 'ORDERS', icon: Package, label: 'Order History' },
              { id: 'MY_PRODUCTS', icon: Headphones, label: 'My Devices' }, // [+] TAB BARU
              { id: 'WISHLIST', icon: Heart, label: `My Wishlist (${wishlistItems.length})` },
              ...(LOYALTY_ENABLED ? [{ id: 'COUPONS', icon: Ticket, label: 'My Coupons' }] : []),
              { id: 'DETAILS', icon: User, label: 'Personal Details' },
              { id: 'ADDRESSES', icon: MapPin, label: 'Saved Addresses' },
              { id: 'PAYMENT', icon: CreditCard, label: 'Payment Methods' }
            ].map(item => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button key={item.id} onClick={() => changeView(item.id)} className={`flex items-center gap-4 px-5 py-3.5 rounded-xl font-bold text-[13px] uppercase tracking-wider transition-all ${isActive ? 'bg-[#131317] text-white shadow-md' : 'text-gray-600 hover:bg-gray-100 hover:text-black'}`}>
                  <Icon size={16} className={isActive ? 'text-white' : 'text-gray-400'} /> {item.label}
                </button>
              )
            })}
            
            <button onClick={() => changeView('SERVICE_CENTER')} className={`flex items-center gap-4 px-5 py-3.5 rounded-xl font-bold text-[13px] uppercase tracking-wider transition-all ${activeView === 'SERVICE_CENTER' ? 'bg-[#131317] text-white shadow-md' : 'text-gray-600 hover:bg-gray-100 hover:text-black'}`}>
              <Wrench size={16} className={activeView === 'SERVICE_CENTER' ? 'text-white' : 'text-gray-400'} /> Service Center
            </button>
            
            <div className="border-t border-gray-200 my-2"></div>
            
            <button onClick={handleLogout} className="flex items-center gap-4 px-5 py-3.5 rounded-xl font-bold text-[13px] uppercase tracking-wider text-red-500 hover:bg-red-50 transition-all">
              <LogOut size={16} /> Sign Out
            </button>
          </div>

          {/* MAIN CONTENT AREA */}
          <div className="flex-1 bg-white md:border border-gray-200 md:rounded-[24px] min-h-[70vh] md:p-10 md:shadow-[0_10px_40px_rgba(0,0,0,0.03)] pb-24 md:pb-10">
            
            {/* VIEW: ORDERS */}
            {activeView === 'ORDERS' && (
              <div className="animate-in fade-in duration-500 p-4 md:p-0">
                <h2 className="hidden md:block text-3xl font-black tracking-tighter uppercase mb-8 pb-4 border-b border-gray-100">Order History</h2>
                {myOrders.length === 0 ? (
                  <div className="bg-[#f8f8f8] p-12 text-center border border-gray-200 rounded-2xl">
                    <Package className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                    <h3 className="text-[17px] font-black uppercase tracking-widest mb-2">No Orders Yet</h3>
                    <p className="text-[14px] text-gray-500">You haven't placed any orders. Start exploring our premium audio collection.</p>
                    <Link href="/shop" className="inline-block mt-8 bg-black text-white px-8 py-3 text-[11px] font-bold uppercase tracking-widest hover:bg-gray-800 transition rounded-lg">Start Shopping</Link>
                  </div>
                ) : (
                  <div className="flex flex-col gap-4 md:gap-6">
                    {myOrders.map((o: any) => (
                      <div key={o.id} className="border border-gray-200 bg-white p-5 md:p-8 rounded-2xl flex flex-col gap-4 md:gap-6 hover:shadow-md transition-shadow relative">
                        <div className="flex flex-col md:flex-row justify-between gap-4">
                          <div className="flex-1">
                            <div className="flex items-center justify-between md:justify-start gap-3 mb-2">
                              <h3 className="font-black text-sm md:text-lg">{o.orderId}</h3>
                              <span className={`px-2.5 py-1 text-[9px] md:text-[10px] font-black uppercase tracking-widest rounded-md border ${
                                o.status === 'SHIPPED' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' :
                                o.status === 'COMPLETED' ? 'bg-green-50 text-green-700 border-green-200' :
                                o.status === 'PAID' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                                o.status === 'CANCELLED' ? 'bg-red-50 text-red-700 border-red-200' :
                                o.status === 'EXPIRED' ? 'bg-gray-100 text-gray-700 border-gray-200' : 'bg-yellow-50 text-yellow-700 border-yellow-200'
                              }`}>
                                {o.status === 'SHIPPED' ? 'Dalam Pengiriman' :
                                 o.status === 'COMPLETED' ? 'Selesai' :
                                 o.status === 'PAID' ? 'Dibayar' :
                                 o.status === 'CANCELLED' ? 'Dibatalkan' :
                                 o.status === 'EXPIRED' ? 'Kedaluwarsa' :
                                 o.status === 'RETURNED' ? 'Diretur' :
                                 o.status === 'REFUNDED' ? 'Direfund' : 'Menunggu Bayar'}
                              </span>
                            </div>
                            <p className="text-[10px] md:text-xs text-gray-500 uppercase tracking-widest font-bold mb-4">
                              {new Date(o.createdAt).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' })}
                            </p>

                            <div className="mb-4 md:mb-6 p-3 md:p-4 bg-gray-50 border border-gray-100 rounded-xl text-[11px] md:text-[12px]">
                              {o.address?.street === 'AMBIL DI TOKO' ? (
                                <div className="text-blue-800">
                                  <span className="bg-blue-600 text-white px-2 py-0.5 rounded text-[8px] md:text-[9px] font-black uppercase tracking-widest mb-1.5 inline-block">Pick Up In-Store</span>
                                  <h4 className={`font-bold text-sm ${['PAID', 'COMPLETED'].includes(o.status) ? 'text-green-700 mt-2' : 'text-gray-400 mt-2'}`}>
                                    {o.status === 'COMPLETED' ? 'Pesanan Sudah Diambil' : o.status === 'PAID' ? 'Silakan Ambil di Toko' : 'Menunggu Pembayaran'}
                                  </h4>
                                  {['PAID', 'COMPLETED'].includes(o.status) && (
                                    <>
                                      <p className="font-bold mt-1 text-[12px] md:text-[13px]">Toko: {o.address?.city}</p>
                                      {o.address?.mapsUrl && (
                                        <a href={o.address.mapsUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1.5 bg-white border border-blue-200 px-3 py-1.5 rounded-md text-[9px] md:text-[10px] font-bold uppercase tracking-widest text-blue-800 hover:bg-blue-50 transition-colors shadow-sm">
                                          <MapPin size={12} /> Buka Arah Maps
                                        </a>
                                      )}
                                    </>
                                  )}
                                </div>
                              ) : (
                                o.orderType === 'pos' || o.source === 'pos' ? (
                                  <div className="text-gray-600">
                                    <span className="bg-purple-100 text-purple-800 border border-purple-200 px-2 py-0.5 rounded text-[8px] md:text-[9px] font-black uppercase tracking-widest mb-1.5 inline-block">Buy In Store</span>
                                    <p className="font-bold text-black mt-1 text-[12px] md:text-[13px]">Bose Retail Store</p>
                                    <p>Offline Purchase</p>
                                  </div>
                                ) : (
                                  <div className="text-gray-600">
                                    <span className="bg-gray-200 text-black px-2 py-0.5 rounded text-[8px] md:text-[9px] font-black uppercase tracking-widest mb-1.5 inline-block">Home Delivery</span>
                                    <p className="font-bold text-black mt-1 text-[12px] md:text-[13px]">{o.address?.street}</p>
                                    <p>{o.address?.city}, {o.address?.zip}</p>
                                  </div>
                                )
                              )}
                            </div>

                            <div className="flex flex-col gap-2">
                              {o.items?.map((item: any, i: number) => (
                                <div key={i} className="flex items-center gap-3 text-xs md:text-sm font-medium border border-gray-100 p-2 rounded-lg">
                                  <div className="w-10 h-10 bg-gray-50 rounded p-1 border border-gray-100 shrink-0"><img src={item.image} className="w-full h-full object-contain mix-blend-multiply" /></div>
                                  <div className="flex-1 overflow-hidden">
                                    <span className="font-bold text-[#131317] line-clamp-1">{item.name}</span>
                                    <span className="text-gray-400 text-[10px] uppercase font-bold tracking-widest block">{item.quantity}x • {item.color || 'Std'}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div className="flex flex-col justify-between items-start md:items-end border-t md:border-t-0 md:border-l border-gray-100 pt-4 md:pt-0 md:pl-6 min-w-0 md:min-w-[200px]">
                            <div className="text-left md:text-right w-full mb-4 md:mb-6 flex justify-between md:block items-end">
                              <p className="text-[9px] md:text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Total Amount</p>
                              <p className="text-lg md:text-xl font-black text-[#131317]">Rp {o.totalAmount?.toLocaleString('id-ID')}</p>
                            </div>
                            
                            <div className="flex flex-row md:flex-col gap-2 w-full">
                              <button
                                onClick={() => setSelectedOrder(o)}
                                className="flex-1 md:w-full text-center bg-black text-white px-4 md:px-6 py-3 text-[10px] md:text-[11px] font-bold uppercase tracking-widest hover:bg-gray-800 transition rounded-xl shadow-md"
                              >
                                Lihat Detail
                              </button>
                              {o.status === 'SHIPPED' && o.trackingNumber && (
                                <a
                                  href={`/track?id=${o.orderId}`}
                                  className="flex-1 md:w-full text-center bg-indigo-50 text-indigo-700 border border-indigo-200 px-4 md:px-6 py-3 text-[10px] md:text-[11px] font-bold uppercase tracking-widest hover:bg-indigo-100 transition rounded-xl"
                                >
                                  Track Paket →
                                </a>
                              )}
                              {o.status === 'SHIPPED' && o.address?.street !== 'AMBIL DI TOKO' && (
                                <button
                                  onClick={() => handleConfirmReceived(o)}
                                  className="flex-1 md:w-full text-center bg-emerald-600 text-white px-4 md:px-6 py-3 text-[10px] md:text-[11px] font-bold uppercase tracking-widest hover:bg-emerald-700 transition rounded-xl shadow-md"
                                >
                                  Terima Barang ✓
                                </button>
                              )}
                              {o.status === 'PENDING' && (
                                <button
                                  onClick={() => handleCustomerCancel(o.orderId)}
                                  className="flex-1 md:w-full text-center bg-white text-red-600 border border-red-200 px-4 md:px-6 py-3 text-[10px] md:text-[11px] font-bold uppercase tracking-widest hover:bg-red-50 hover:border-red-300 transition rounded-xl shadow-sm"
                                >
                                  Batalkan
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* VIEW: DETAILS */}
            {activeView === 'DETAILS' && (
              <div className="animate-in fade-in duration-500 p-4 md:p-0">
                <h2 className="hidden md:block text-3xl font-black tracking-tighter uppercase mb-8 pb-4 border-b border-gray-100">Personal Details</h2>
                
                <div className={`w-full bg-gradient-to-br ${membership.color} p-6 md:p-8 rounded-2xl shadow-xl mb-8 md:mb-12 relative overflow-hidden`}>
                  <div className="absolute top-0 right-0 w-40 h-40 bg-white opacity-5 rounded-full -mr-10 -mt-10 blur-2xl"></div>
                  <h3 className={`text-[10px] font-black uppercase tracking-[0.3em] ${membership.text} opacity-80 mb-6 flex items-center gap-2`}><Diamond size={14}/> Bose Loyalty Program</h3>
                  <p className={`text-3xl font-black tracking-tighter uppercase ${membership.text} mb-1`}>{membership.tier}</p>
                  <p className={`text-sm font-bold ${membership.text} opacity-90 mb-8 tracking-widest uppercase`}>{extendedData.firstName} {extendedData.lastName}</p>
                  
                  <div className={`border-t border-white/20 pt-5 mt-2 flex justify-between items-end ${membership.text}`}>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-widest opacity-80 mb-1">Total Accumulated Spend</p>
                      <p className="font-black text-xl mb-3">Rp {totalSpent.toLocaleString('id-ID')}</p>
                      
                      {/* [+] POIN 12: VISIBILITAS POIN LOYALTI DI DESKTOP */}
                      {LOYALTY_ENABLED && (<>
                      <p className="text-[10px] font-bold uppercase tracking-widest opacity-80 mb-1 flex items-center gap-1.5"><WalletCards size={12}/> Bose Points (Active)</p>
                      <p className="font-black text-2xl">{extendedData.bosePoints?.toLocaleString('id-ID') || 0} <span className="text-sm font-bold opacity-80 tracking-widest">Pts</span></p>
                      </>)}
                    </div>
                    {membership.next > 0 && (
                      <div className="text-right">
                        <p className="text-[10px] font-bold uppercase tracking-widest opacity-80 mb-1">Next Tier Qualification</p>
                        <p className="text-sm font-black">Rp {(membership.next - totalSpent).toLocaleString('id-ID')} left</p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-gray-50 p-6 md:p-8 rounded-2xl border border-gray-100">
                  <div className="flex justify-between items-center mb-6 border-b border-gray-200 pb-4">
                    <h3 className="text-[13px] md:text-[15px] font-black uppercase tracking-widest text-[#131317]">Account Information</h3>
                    {isEditingProfile ? (
                      <div className="flex gap-2">
                        <button onClick={() => setIsEditingProfile(false)} className="text-[10px] md:text-[11px] font-bold uppercase tracking-widest text-gray-500 hover:text-black flex items-center gap-1 bg-white px-3 py-1.5 rounded-md border"><X size={14} /> Cancel</button>
                        <button onClick={handleSaveProfile} className="text-[10px] md:text-[11px] font-bold uppercase tracking-widest text-white bg-black hover:bg-gray-800 flex items-center gap-1 px-3 py-1.5 rounded-md"><Check size={14} /> Save</button>
                      </div>
                    ) : (
                      <button onClick={() => setIsEditingProfile(true)} className="text-[10px] md:text-[11px] font-bold uppercase tracking-widest text-gray-500 hover:text-black flex items-center gap-1.5 bg-white border border-gray-200 px-3 py-1.5 rounded-md shadow-sm"><Edit2 size={12} /> Edit</button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-6 gap-x-8 text-[13px] md:text-[14px]">
                    <div className="flex flex-col gap-1">
                      <span className="font-bold text-gray-400 text-[10px] uppercase tracking-widest">First Name</span>
                      {isEditingProfile ? <input value={extendedData.firstName} onChange={e => setExtendedData({...extendedData, firstName: e.target.value})} className="border border-gray-300 rounded px-3 py-2 outline-none focus:border-black font-bold" /> : <span className="font-black text-[#131317]">{extendedData.firstName || '-'}</span>}
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="font-bold text-gray-400 text-[10px] uppercase tracking-widest">Last Name</span>
                      {isEditingProfile ? <input value={extendedData.lastName} onChange={e => setExtendedData({...extendedData, lastName: e.target.value})} className="border border-gray-300 rounded px-3 py-2 outline-none focus:border-black font-bold" /> : <span className="font-black text-[#131317]">{extendedData.lastName || '-'}</span>}
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="font-bold text-gray-400 text-[10px] uppercase tracking-widest">Email (Login ID)</span>
                      <span className="font-black text-[#131317]">{user?.email} {isGoogleAuth && <span className="text-[9px] bg-blue-100 text-blue-700 px-2 py-0.5 rounded ml-2 uppercase tracking-widest">Google Auth</span>}</span>
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="font-bold text-gray-400 text-[10px] uppercase tracking-widest">Phone Number</span>
                      {isEditingProfile ? <input value={extendedData.mobile} onChange={e => setExtendedData({...extendedData, mobile: e.target.value})} className="border border-gray-300 rounded px-3 py-2 outline-none focus:border-black font-bold" placeholder="e.g. 0812..." /> : <span className="font-black text-[#131317]">{extendedData.mobile || '-'}</span>}
                    </div>
                  </div>
                </div>
              </div>
            )}

{/* VIEW: SERVICE CENTER (DASHBOARD) - PREMIUM GLASSMORPHISM */}
            {activeView === 'SERVICE_CENTER' && (
              <div className="animate-in fade-in duration-500 p-4 md:p-0">
                {/* Hero Header Card Spesial Mobile & Desktop */}
                <div className="bg-[#131317] text-white p-6 md:p-8 rounded-[2rem] shadow-2xl mb-8 relative overflow-hidden border border-white/10">
                  <div className="absolute top-0 right-0 w-48 h-48 bg-white/5 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none"></div>
                  
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-6 relative z-10">
                    <div>
                      <div className="flex items-center gap-2 text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-2">
                        <Wrench size={14} className="text-white" /> Concierge Service
                      </div>
                      <h2 className="text-3xl font-black tracking-tighter uppercase text-white leading-none">Service Center</h2>
                      <p className="text-[11px] font-medium text-gray-400 mt-2">Pusat pelacakan perbaikan & klaim garansi eksklusif.</p>
                    </div>

                    <button 
                      onClick={() => router.push('/service')} 
                      className="w-full sm:w-auto bg-gradient-to-br from-white to-gray-200 text-[#131317] px-6 py-4 rounded-2xl text-[11px] font-black uppercase tracking-[0.15em] hover:scale-105 transition-transform shadow-[0_10px_30px_rgba(255,255,255,0.15)] flex items-center justify-center gap-2.5 active:scale-95 shrink-0"
                    >
                      <Plus size={16} strokeWidth={3} /> Buat Tiket Baru
                    </button>
                  </div>
                </div>
                
                {myServiceTickets.length === 0 ? (
                  <div className="bg-[#f8f8f8] p-12 text-center border border-gray-200 rounded-3xl">
                    <div className="w-20 h-20 bg-white shadow-sm border border-gray-100 rounded-full flex items-center justify-center mx-auto mb-6">
                      <Wrench className="w-8 h-8 text-gray-400" />
                    </div>
                    <h3 className="text-[17px] font-black uppercase tracking-widest mb-2">Belum Ada Servis</h3>
                    <p className="text-[14px] text-gray-500 max-w-sm mx-auto font-medium">Perangkat yang sedang atau pernah diservis akan muncul di sini.</p>
                    <button onClick={() => router.push('/service')} className="mt-6 bg-[#131317] text-white px-6 py-3 rounded-xl text-[11px] font-bold uppercase tracking-widest hover:bg-black transition shadow-md inline-flex items-center gap-2">
                      <Headphones size={14} /> Konsultasi Sekarang
                    </button>
                  </div>
                ) : (
                  <div className="space-y-8">
                    {/* ACTIVE SERVICES */}
                    <div>
                      <h3 className="text-[12px] font-black text-gray-800 uppercase tracking-widest mb-4 flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></span> Active Services</h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {myServiceTickets.filter(t => !['Closed', 'Cancelled'].includes(t.status)).length === 0 ? (
                          <p className="text-xs text-gray-400 font-bold col-span-2">Tidak ada servis yang sedang berjalan.</p>
                        ) : (
                          myServiceTickets.filter(t => !['Closed', 'Cancelled'].includes(t.status)).map(ticket => (
                            <div key={ticket.id} onClick={() => handleOpenChatroom(ticket)} className="relative bg-[#131317] rounded-3xl p-6 md:p-8 overflow-hidden group cursor-pointer shadow-xl hover:shadow-2xl transition-all duration-500 border border-white/10">
                              <div className="absolute -top-20 -right-20 w-48 h-48 bg-white/5 rounded-full blur-3xl group-hover:bg-white/10 transition-colors"></div>
                              <div className="flex justify-between items-start mb-6 relative z-10">
                                <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/10">
                                  <span className="relative flex h-2.5 w-2.5">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-green-500"></span>
                                  </span>
                                  <span className="text-[9px] text-white font-bold uppercase tracking-widest">{ticket.status}</span>
                                </div>
                                <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white backdrop-blur-md border border-white/20 group-hover:bg-white group-hover:text-black transition-all shadow-lg">
                                  <ArrowRight size={16} />
                                </div>
                              </div>
                              <div className="relative z-10">
                                <h3 className="text-xl md:text-2xl font-black text-white tracking-tighter mb-1 line-clamp-1">{ticket.productName}</h3>
                                <p className="text-[11px] text-gray-400 font-bold uppercase tracking-widest font-mono">ID: {ticket.id}</p>
                              </div>
                              <div className="mt-8 pt-5 border-t border-white/10 flex justify-between items-end relative z-10">
                                <div>
                                  <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest mb-1">Last Update</p>
                                  <p className="text-[11px] text-white font-bold">{ticket.updatedAt ? new Date(ticket.updatedAt.toDate ? ticket.updatedAt.toDate() : ticket.updatedAt).toLocaleDateString('id-ID', {day:'numeric', month:'short', year:'numeric'}) : 'Baru saja'}</p>
                                </div>
                                {ticket.unreadCustomer && (
                                  <span className="bg-red-500 text-white text-[9px] px-2.5 py-1 rounded-md font-bold uppercase tracking-widest animate-pulse shadow-lg">Pesan Baru</span>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                    
                    {/* PAST SERVICES */}
                    {myServiceTickets.filter(t => ['Closed', 'Cancelled'].includes(t.status)).length > 0 && (
                      <div>
                        <h3 className="text-[12px] font-black text-gray-400 uppercase tracking-widest mb-4">Past Services</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {myServiceTickets.filter(t => ['Closed', 'Cancelled'].includes(t.status)).map(ticket => (
                            <div key={ticket.id} onClick={() => handleOpenChatroom(ticket)} className="bg-white border border-gray-200 rounded-3xl p-5 md:p-6 group cursor-pointer hover:border-black hover:shadow-lg transition-all duration-300 flex items-center justify-between">
                              <div className="flex items-center gap-4">
                                <div className="w-12 h-12 bg-gray-50 rounded-full flex items-center justify-center text-gray-400 border border-gray-100 group-hover:bg-black group-hover:text-white transition-colors shrink-0">
                                  <ShieldCheck size={20} />
                                </div>
                                <div>
                                  <h3 className="text-sm font-black text-[#131317] uppercase tracking-tight line-clamp-1">{ticket.productName}</h3>
                                  <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-1">Status: {ticket.status}</p>
                                </div>
                              </div>
                              <ArrowRight size={16} className="text-gray-300 group-hover:text-black transition-colors" />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* VIEW: MY PRODUCTS (DEVICES) - MINIMALIST PREMIUM */}
            {activeView === 'MY_PRODUCTS' && (
              <div className="animate-in fade-in duration-500 p-4 md:p-0">
                <h2 className="hidden md:block text-3xl font-black tracking-tighter uppercase mb-8 pb-4 border-b border-gray-100">My Devices</h2>
                
                {myUnits.length === 0 ? (
                  <div className="bg-[#f8f8f8] p-12 text-center border border-gray-200 rounded-3xl">
                    <div className="w-20 h-20 bg-white shadow-sm border border-gray-100 rounded-full flex items-center justify-center mx-auto mb-6">
                      <Headphones className="w-8 h-8 text-gray-400" />
                    </div>
                    <h3 className="text-[17px] font-black uppercase tracking-widest mb-2">Vault Kosong</h3>
                    <p className="text-[14px] text-gray-500 max-w-sm mx-auto font-medium">Perangkat audio yang Anda beli akan otomatis terdaftar di sini sebagai sertifikat kepemilikan digital.</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-4">
                    {/* List Perangkat yang Sangat Bersih & Minimalis */}
                    {myUnits.map(unit => (
                      <div 
                        key={unit.id} 
                        onClick={() => setSelectedUnitModal(unit)} 
                        className="bg-white border border-gray-100 p-5 md:p-6 rounded-2xl flex items-center justify-between cursor-pointer hover:border-black hover:shadow-[0_10px_40px_rgba(0,0,0,0.06)] transition-all duration-300 group"
                      >
                        <div className="flex items-center gap-4 md:gap-6">
                          <div className="w-12 h-12 md:w-16 md:h-16 bg-gray-50 border border-gray-100 rounded-full flex items-center justify-center text-gray-400 group-hover:text-black group-hover:border-gray-300 transition-colors shrink-0">
                            <Headphones size={24} className="w-5 h-5 md:w-6 md:h-6" />
                          </div>
                          <div>
                            <h3 className="font-black text-sm md:text-lg text-[#131317] tracking-tight line-clamp-1">{unit.productName}</h3>
                            <p className="text-[10px] md:text-[11px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">S/N: {unit.sn || 'NO-SERIAL'}</p>
                          </div>
                        </div>
                        <div className="w-10 h-10 rounded-full bg-gray-50 flex items-center justify-center group-hover:bg-black group-hover:text-white text-gray-400 transition-colors shrink-0">
                           <ChevronRight size={18} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* MODAL DETAIL DEVICE (POP UP) - WHITE EXCLUSIVE */}
                {selectedUnitModal && (
                  <div className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
                    {(() => {
                      const unit = selectedUnitModal;
                      const activeTicket = myServiceTickets.find((t: any) => t.serialNumber === unit.sn && !['Closed', 'Cancelled'].includes(t.status));
                      const pastTickets = myServiceTickets.filter((t: any) => t.serialNumber === unit.sn && ['Closed', 'Completed'].includes(t.status));

                      // Engine Kalkulasi Garansi (1 Tahun)
                      const purchaseDate = unit.createdAt?.toDate ? unit.createdAt.toDate() : new Date(unit.createdAt || Date.now());
                      const warrantyExpiry = new Date(purchaseDate);
                      warrantyExpiry.setFullYear(warrantyExpiry.getFullYear() + 1);
                      
                      const now = new Date();
                      const timeDiff = warrantyExpiry.getTime() - now.getTime();
                      const daysLeft = Math.ceil(timeDiff / (1000 * 3600 * 24));
                      const isWarrantyActive = daysLeft > 0;

                      return (
                        <div className="bg-white w-full max-w-md rounded-[28px] shadow-2xl overflow-hidden relative animate-in zoom-in-95 duration-300">
                          {/* Modal Header */}
                          <div className="p-6 md:p-8 flex justify-between items-start bg-gray-50/50">
                            <div className="pr-4">
                               <div className="w-14 h-14 bg-white border border-gray-200 rounded-2xl flex items-center justify-center text-black shadow-sm mb-5">
                                 <Headphones size={24} />
                               </div>
                               <h2 className="text-2xl font-black uppercase tracking-tighter text-[#131317] leading-none mb-2">{unit.productName}</h2>
                               <span className="inline-block bg-white text-gray-600 px-2.5 py-1 rounded-md text-[10px] font-mono font-bold tracking-widest border border-gray-200 shadow-sm">
                                 SN: {unit.sn || 'NO-SERIAL'}
                               </span>
                            </div>
                            <button onClick={() => setSelectedUnitModal(null)} className="w-10 h-10 bg-white border border-gray-200 rounded-full flex items-center justify-center text-gray-400 hover:text-black hover:border-black transition-colors shrink-0 shadow-sm">
                              <X size={18} />
                            </button>
                          </div>

                          <div className="p-6 md:p-8 bg-white">
                            {/* Metadata Grid */}
                            <div className="grid grid-cols-2 gap-4 mb-8">
                               <div className="bg-gray-50 border border-gray-100 p-4 rounded-2xl">
                                 <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Tanggal Pembelian</p>
                                 <p className="text-sm font-black text-[#131317]">{purchaseDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
                               </div>
                               <div className="bg-gray-50 border border-gray-100 p-4 rounded-2xl">
                                 <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Order Ref ID</p>
                                 <p className="text-sm font-black text-[#131317] truncate">{unit.orderId || 'STORE REGISTRATION'}</p>
                               </div>
                            </div>

                            {/* Warranty Clean Banner */}
                            <div className={`p-5 rounded-2xl border flex items-center justify-between mb-8 ${isWarrantyActive ? 'bg-green-50/50 border-green-200' : 'bg-red-50/50 border-red-200'}`}>
                               <div className="flex items-center gap-4">
                                 <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${isWarrantyActive ? 'bg-green-100 text-green-600' : 'bg-red-100 text-red-500'}`}>
                                   <ShieldCheck size={20} strokeWidth={2} />
                                 </div>
                                 <div>
                                   <p className="text-[9px] font-bold text-gray-500 uppercase tracking-widest mb-0.5">Status Garansi Resmi</p>
                                   <p className={`text-[13px] font-black uppercase tracking-wide ${isWarrantyActive ? 'text-green-700' : 'text-red-600'}`}>
                                     {isWarrantyActive ? 'Aktif (1 Tahun)' : 'Telah Berakhir'}
                                   </p>
                                 </div>
                               </div>
                               <div className="text-right border-l border-gray-200 pl-4">
                                  <p className={`text-2xl font-black tracking-tighter leading-none ${isWarrantyActive ? 'text-green-700' : 'text-red-600'}`}>{isWarrantyActive ? daysLeft : 0}</p>
                                  <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mt-1">Hari Lagi</p>
                               </div>
                            </div>

                            {/* Service Section */}
                            <div className="border-t border-gray-100 pt-8">
                               <div className="flex justify-between items-center mb-4 px-1">
                                 <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Riwayat Bose Service</p>
                                 <p className="text-[10px] font-black text-gray-500 bg-gray-100 px-2 py-0.5 rounded">{pastTickets.length}x Klaim</p>
                               </div>

                               {activeTicket ? (
                                 <div className="bg-[#131317] text-white p-5 rounded-2xl flex flex-col gap-4 shadow-xl border border-white/10">
                                    <div className="flex justify-between items-start">
                                      <div>
                                        <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest mb-1.5 flex items-center gap-1.5"><Wrench size={10}/> Status Tiket</p>
                                        <p className="text-xs font-bold text-white">{activeTicket.status}</p>
                                      </div>
                                      <div className="text-right">
                                        <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest mb-1.5">PIN Tracking</p>
                                        <p className="text-sm font-mono font-black tracking-widest text-blue-400 bg-blue-900/30 px-2 py-0.5 rounded border border-blue-800/50">{activeTicket.trackingPin}</p>
                                      </div>
                                    </div>
                                    <button onClick={() => handleOpenChatroom(activeTicket)} className="w-full text-center bg-white text-black py-3.5 rounded-xl text-[11px] font-black uppercase tracking-widest hover:bg-gray-200 transition shadow-sm">
                                      Buka Chatroom Servis
                                    </button>
                                 </div>
                               ) : (
                                 <button onClick={() => router.push(`/service?sn=${unit.sn}&product=${encodeURIComponent(unit.productName)}`)} className="w-full bg-white border border-gray-200 text-[#131317] py-4 rounded-2xl text-[11px] font-black uppercase tracking-widest hover:border-black hover:shadow-lg transition-all flex justify-center items-center gap-2">
                                   <ShieldCheck size={16} /> Ajukan Servis / Garansi
                                 </button>
                               )}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            )}

            {/* VIEW: ADDRESSES */}
            {activeView === 'ADDRESSES' && (
              <div className="animate-in fade-in duration-500 p-4 md:p-0">
                <h2 className="hidden md:block text-3xl font-black tracking-tighter uppercase mb-8 pb-4 border-b border-gray-100">Saved Addresses</h2>
                
                {showAddressForm ? (
                  <div className="bg-[#fcfcfc] p-6 md:p-10 border border-gray-200 rounded-2xl shadow-sm">
                    <h3 className="font-black uppercase tracking-widest text-[13px] md:text-[15px] mb-8">{editingAddressId ? 'Edit Address' : 'Add New Address'}</h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-6 md:gap-y-8">
                      <div className="md:col-span-2 flex flex-col gap-2">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Label (e.g. Home / Office)</label>
                        <input value={addressForm.name} className="bg-white border border-gray-300 px-4 py-3 rounded-lg outline-none focus:border-black text-sm font-bold shadow-sm" onChange={e => setAddressForm({...addressForm, name: e.target.value})} />
                      </div>
                      <div className="flex flex-col gap-2">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">First Name</label>
                        <input value={addressForm.firstName} className="bg-white border border-gray-300 px-4 py-3 rounded-lg outline-none focus:border-black text-sm font-bold shadow-sm" onChange={e => setAddressForm({...addressForm, firstName: e.target.value})} />
                      </div>
                      <div className="flex flex-col gap-2">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Last Name</label>
                        <input value={addressForm.lastName} className="bg-white border border-gray-300 px-4 py-3 rounded-lg outline-none focus:border-black text-sm font-bold shadow-sm" onChange={e => setAddressForm({...addressForm, lastName: e.target.value})} />
                      </div>
                      <div className="flex flex-col gap-2">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Phone Number</label>
                        <input value={addressForm.phone} className="bg-white border border-gray-300 px-4 py-3 rounded-lg outline-none focus:border-black text-sm font-bold shadow-sm" onChange={e => setAddressForm({...addressForm, phone: e.target.value})} />
                      </div>
                      
                      {/* LIVE SEARCH KOTA */}
                      <div className="flex flex-col gap-2 relative">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest flex justify-between">
                          City / District {isSearching && <span className="text-gray-400 animate-pulse normal-case font-medium">Searching...</span>}
                        </label>
                        <div className="relative">
                          <input 
                            placeholder="Ketik nama kota/kecamatan..."
                            className="w-full bg-white border border-gray-300 px-4 py-3 rounded-lg outline-none focus:border-black text-sm font-bold shadow-sm pr-10"
                            value={addressForm.city || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setAddressForm({...addressForm, city: val, cityId: ''});
                              handleCitySearch(val);
                            }}
                            onFocus={() => { if(citySuggestions.length > 0) setShowSuggestions(true); }}
                            onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                          />
                          <Search className="absolute right-3 top-3.5 text-gray-400" size={16} />
                          
                          {showSuggestions && citySuggestions.length > 0 && (
                            <ul className="absolute top-full left-0 w-full mt-1 bg-white border border-gray-200 shadow-2xl max-h-52 overflow-y-auto z-50 rounded-lg">
                              {citySuggestions.map((city: any) => (
                                <li 
                                  key={city.city_id} 
                                  className="p-4 text-[13px] font-bold text-gray-700 hover:text-black hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-0"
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

                      <div className="md:col-span-2 flex flex-col gap-2">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Street Address</label>
                        <input value={addressForm.street} className="bg-white border border-gray-300 px-4 py-3 rounded-lg outline-none focus:border-black text-sm font-bold shadow-sm" onChange={e => setAddressForm({...addressForm, street: e.target.value})} />
                      </div>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3 mt-10">
                      <button onClick={handleSaveAddress} className="w-full sm:w-auto bg-[#131317] text-white px-10 py-4 rounded-xl font-bold uppercase tracking-widest text-[11px] hover:bg-black transition shadow-md">Save Address</button>
                      <button onClick={() => setShowAddressForm(false)} className="w-full sm:w-auto bg-white border border-gray-200 px-10 py-4 rounded-xl font-bold uppercase tracking-widest text-[11px] text-gray-600 hover:text-black hover:border-black transition">Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 md:gap-6">
                    {addresses.map(addr => (
                      <div key={addr.id} className="border border-gray-200 bg-white p-6 md:p-8 rounded-2xl flex flex-col relative group hover:border-black hover:shadow-lg transition-all duration-300">
                        <div className="flex justify-between items-start mb-4">
                          <div className="flex items-center gap-2">
                            <div className="w-8 h-8 rounded-full bg-gray-50 flex items-center justify-center text-gray-400 group-hover:bg-black group-hover:text-white transition-colors"><MapPin size={14} /></div>
                            <span className="font-black text-[13px] md:text-[15px] uppercase tracking-tighter text-[#131317]">{addr.name}</span>
                          </div>
                          <div className="flex gap-2">
                            <button onClick={() => handleOpenAddressForm(addr)} className="w-8 h-8 flex items-center justify-center rounded-full bg-gray-50 text-gray-400 hover:text-blue-600 hover:bg-blue-50 transition-colors border border-gray-100"><Edit2 size={12} /></button>
                            <button onClick={() => handleDeleteAddress(addr.id)} className="w-8 h-8 flex items-center justify-center rounded-full bg-gray-50 text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors border border-gray-100"><Trash2 size={12} /></button>
                          </div>
                        </div>
                        <p className="text-[13px] text-gray-500 font-medium leading-relaxed mt-2">
                          <strong className="text-[#131317] block mb-1">{addr.firstName} {addr.lastName}</strong>
                          {addr.street}<br/>{addr.city}, {addr.zip}<br/>{addr.phone}
                        </p>
                      </div>
                    ))}
                    <button onClick={() => handleOpenAddressForm(null)} className="border-2 border-dashed border-gray-200 bg-[#fafafa] p-8 rounded-2xl flex flex-col items-center justify-center hover:border-black hover:bg-white transition-all group min-h-[220px]">
                      <div className="w-12 h-12 rounded-full bg-white border border-gray-200 flex items-center justify-center mb-4 group-hover:border-black transition-colors shadow-sm">
                        <Plus className="w-6 h-6 text-gray-400 group-hover:text-black transition-colors" />
                      </div>
                      <span className="text-[12px] font-bold uppercase tracking-widest text-gray-500 group-hover:text-black">Add New Address</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* VIEW: KUPON SAYA */}
            {LOYALTY_ENABLED && activeView === 'COUPONS' && (
              <div className="animate-in fade-in duration-500 p-4 md:p-0">
                <h2 className="hidden md:block text-3xl font-black tracking-tighter uppercase mb-8 pb-4 border-b border-gray-100">My Coupons</h2>
                {coupons === null ? (
                  <p className="text-center text-gray-400 text-sm py-12">Memuat kupon…</p>
                ) : coupons.length === 0 ? (
                  <div className="bg-[#f8f8f8] p-12 text-center border border-gray-200 rounded-2xl">
                    <Ticket size={32} className="mx-auto text-gray-300 mb-4" />
                    <h3 className="text-[17px] font-black uppercase tracking-widest mb-2">Belum ada kupon</h3>
                    <p className="text-gray-500 text-[13px]">Kupon selamat datang dan promo khusus akun Anda akan muncul di sini.</p>
                  </div>
                ) : (
                  <div className="grid gap-4 md:grid-cols-2">
                    {coupons.map((c) => (
                      <div key={c.code} className={`border rounded-2xl p-5 ${c.status === 'available' ? 'border-gray-200 bg-white' : 'border-gray-100 bg-gray-50 opacity-60'}`}>
                        <p className="text-[11px] font-bold tracking-widest text-gray-400 uppercase">Kode {c.code}</p>
                        <p className="mt-1 text-[18px] font-black text-[#131317]">{couponTitle(c)}</p>
                        <p className="mt-1 text-[12px] text-gray-500">{couponCondition(c)}</p>
                        <p className="mt-3 text-[11px] font-bold uppercase tracking-widest">{c.status === 'available' ? <span className="text-emerald-600">Bisa dipakai di checkout</span> : c.status === 'used' ? <span className="text-gray-500">Sudah dipakai</span> : <span className="text-red-500">Kedaluwarsa</span>}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* VIEW: WISHLIST (Pindah dari halaman terpisah ke Account Dashboard) */}
            {activeView === 'WISHLIST' && (
              <div className="animate-in fade-in duration-500 p-4 md:p-0">
                <h2 className="hidden md:block text-3xl font-black tracking-tighter uppercase mb-8 pb-4 border-b border-gray-100">My Wishlist</h2>
                {validWishlistItems.length === 0 ? (
                  <div className="bg-[#f8f8f8] p-12 text-center border border-gray-200 rounded-2xl">
                    <Heart className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                    <h3 className="text-[17px] font-black uppercase tracking-widest mb-2">Wishlist is empty</h3>
                    <p className="text-[14px] text-gray-500">Save items you love here to buy them later.</p>
                    <Link href="/shop" className="inline-block mt-8 bg-black text-white px-8 py-3 text-[11px] font-bold uppercase tracking-widest hover:bg-gray-800 transition rounded-lg">Explore Audio</Link>
                  </div>
                ) : (
                  <div className="flex flex-col gap-4 md:gap-6">
                    {validWishlistItems.map((item) => (
                      <div key={item.id} className="group flex flex-col md:flex-row w-full bg-white border border-gray-100 rounded-2xl shadow-sm hover:shadow-xl transition-all duration-500 overflow-hidden">
                        <div className="w-full md:w-48 h-48 md:h-auto bg-[#f4f4f5] flex items-center justify-center p-6 mix-blend-multiply group-hover:bg-gray-100 transition-colors">
                           <img src={item.image} alt={item.name} className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-700" />
                        </div>
                        <div className="flex-1 p-6 md:p-8 flex flex-col justify-center relative">
                          <button onClick={() => removeFromWishlist(item.id)} className="absolute top-4 right-4 md:top-6 md:right-6 w-8 h-8 rounded-full bg-gray-50 flex items-center justify-center text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors border border-gray-100">
                            <Trash2 size={14} />
                          </button>
                          <h3 className="text-lg md:text-xl font-black text-[#131317] mb-1 pr-10">{item.name}</h3>
                          <p className="text-[11px] text-gray-500 font-bold uppercase tracking-widest mb-4">Color: {item.subtitle || 'Standard'}</p>
                          <div className="mt-auto flex flex-col sm:flex-row justify-between sm:items-end gap-6">
                            <div className="flex items-baseline gap-2">
                              {item.originalPrice && <span className="text-gray-400 line-through text-xs font-bold">Rp {item.originalPrice.toLocaleString('id-ID')}</span>}
                              <span className="font-black text-2xl tracking-tight text-[#131317]">Rp {item.price.toLocaleString('id-ID')}</span>
                            </div>
                            <button onClick={() => {addToCart({ ...item, quantity: 1 }); PremiumToast.fire({ icon: 'success', title: 'Added to Cart' });}} className="w-full sm:w-auto bg-[#131317] text-white px-8 py-3.5 rounded-xl text-[10px] font-bold uppercase tracking-[0.2em] hover:bg-black transition-colors shadow-md active:scale-95">
                              Add to Cart
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* VIEW: PAYMENT METHODS */}
            {activeView === 'PAYMENT' && (
              <div className="animate-in fade-in duration-500 p-4 md:p-0">
                <h2 className="hidden md:block text-3xl font-black tracking-tighter uppercase mb-8 pb-4 border-b border-gray-100">Payment Methods</h2>
                <div className="bg-[#f8f8f8] p-8 md:p-12 border border-gray-200 rounded-2xl flex flex-col items-center text-center">
                  <div className="flex gap-3 mb-6">
                    {['Visa', 'Mastercard', 'QRIS', 'GoPay', 'OVO'].map((m) => (
                      <span key={m} className="px-2.5 py-1 border border-gray-300 rounded text-[10px] font-black text-gray-400 uppercase tracking-wider">{m}</span>
                    ))}
                  </div>
                  <h3 className="text-[17px] font-black uppercase tracking-widest mb-3">No Saved Cards</h3>
                  <p className="text-[14px] text-gray-500 font-medium leading-relaxed max-w-md mb-8">Faster checkout is just a click away. Pay securely with Midtrans and save your credit or debit card for future purchases.</p>
                  <button className="bg-white border border-gray-300 px-8 py-4 rounded-xl text-[11px] font-bold uppercase tracking-widest text-[#131317] hover:border-black hover:shadow-md transition-all flex items-center gap-2">
                    <CreditCard size={16} /> Link Card Securely
                  </button>
                </div>
              </div>
            )}

          </div>
        </div>

        {/* ==========================================
            MOBILE BOTTOM SHEET: ORDER DETAILS MODAL
            ========================================== */}
        {selectedOrder && (
          <div className="fixed inset-0 bg-black/60 z-[100] flex flex-col justify-end md:justify-center items-center p-0 md:p-4 backdrop-blur-sm animate-in fade-in duration-200">
            {/* Laci meluncur dari bawah di HP, kotak rapih di tengah saat Desktop */}
            <div className="bg-white w-full max-w-2xl mx-auto rounded-t-[2rem] md:rounded-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-in slide-in-from-bottom-full md:slide-in-from-bottom-0 md:zoom-in-95 duration-300">
              
              <div className="p-6 md:p-8 border-b border-gray-100 flex justify-between items-center bg-gray-50 relative">
                {/* Garis pilar laci untuk mobile */}
                <div className="md:hidden absolute top-3 left-1/2 -translate-x-1/2 w-12 h-1.5 bg-gray-300 rounded-full"></div>
                
                <div className="mt-2 md:mt-0">
                  <h2 className="text-xl md:text-2xl font-black uppercase tracking-tighter text-[#131317]">Order Detail</h2>
                  <p className="text-[11px] text-gray-500 font-bold uppercase tracking-widest mt-1">{selectedOrder.orderId}</p>
                </div>
                <button onClick={() => setSelectedOrder(null)} className="w-10 h-10 bg-white border border-gray-200 rounded-full flex items-center justify-center text-gray-500 hover:text-black hover:border-black transition-colors shadow-sm"><X size={18}/></button>
              </div>

              <div className="p-6 md:p-8 overflow-y-auto flex-1 bg-white hide-scrollbar">
                
                {/* STATUS BAR BANNER */}
                <div className={`p-4 rounded-xl border flex items-start gap-4 mb-8 ${
                  ['COMPLETED', 'SHIPPED'].includes(selectedOrder.status) ? 'bg-green-50 border-green-200 text-green-800' :
                  selectedOrder.status === 'CANCELLED' ? 'bg-red-50 border-red-200 text-red-800' :
                  'bg-blue-50 border-blue-200 text-blue-800'
                }`}>
                   <div className="mt-0.5">
                     {selectedOrder.status === 'CANCELLED' ? <X size={20} /> : <ShieldCheck size={20} />}
                   </div>
                   <div>
                     <h3 className="font-black text-sm uppercase tracking-wide">
                        {selectedOrder.status === 'COMPLETED' ? 'Order Selesai' : 
                         selectedOrder.status === 'SHIPPED' ? 'Dalam Pengiriman' : 
                         selectedOrder.status === 'PAID' ? 'Pembayaran Berhasil' : 
                         selectedOrder.status === 'CANCELLED' ? 'Dibatalkan' : 'Menunggu Pembayaran'}
                     </h3>
                     <p className="text-xs mt-1 font-medium opacity-80">
                        {selectedOrder.status === 'CANCELLED' ? `Alasan: ${selectedOrder.cancelReason}` : 
                         selectedOrder.status === 'SHIPPED' && selectedOrder.trackingNumber ? `Resi: ${selectedOrder.trackingNumber}` : 
                         'Sistem telah merekam transaksi Anda.'}
                     </p>
                   </div>
                </div>

                {/* TIMELINE TRACKING */}
                <div className="py-2 flex flex-col gap-6 relative before:absolute before:left-[17px] before:top-2 before:bottom-2 before:w-[2px] before:bg-gray-100 mb-10">
                  
                  {/* STEP 1: ORDER PLACED */}
                  <div className="flex gap-4 items-start relative z-10">
                    <div className="w-9 h-9 bg-black text-white rounded-full flex items-center justify-center shrink-0 shadow-md">
                      <Package size={14} />
                    </div>
                    <div className="pt-2">
                      <h4 className="font-black text-[13px] uppercase tracking-wide">Pesanan Diterima</h4>
                      <p className="text-[11px] font-medium text-gray-500 mt-0.5">{new Date(selectedOrder.createdAt).toLocaleString('id-ID', {dateStyle:'medium', timeStyle:'short'})}</p>
                    </div>
                  </div>

                  {/* STEP 2: PAID */}
                  <div className="flex gap-4 items-start relative z-10">
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border-2 transition-colors ${
                      ['PAID', 'SHIPPED', 'COMPLETED'].includes(selectedOrder.status) ? 'bg-black text-white border-black' : 'bg-white text-gray-300 border-gray-200'
                    }`}>
                      <CreditCard size={14} />
                    </div>
                    <div className="pt-2">
                      <h4 className={`font-black text-[13px] uppercase tracking-wide ${['PAID', 'SHIPPED', 'COMPLETED'].includes(selectedOrder.status) ? 'text-black' : 'text-gray-400'}`}>Pembayaran Lunas</h4>
                      <p className="text-[11px] font-medium text-gray-500 mt-0.5">Sistem memverifikasi pembayaran Anda.</p>
                    </div>
                  </div>

                  {/* STEP 3: SHIPPED / PICKUP / IN-STORE */}
                  <div className="flex gap-4 items-start relative z-10">
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border-2 transition-colors ${
                      ['SHIPPED', 'COMPLETED'].includes(selectedOrder.status) ? 'bg-green-600 text-white border-green-600 shadow-md' : 'bg-white text-gray-300 border-gray-200'
                    }`}>
                      {selectedOrder.type === 'OFFLINE_POS' || selectedOrder.address?.street === 'AMBIL DI TOKO' ? <Store size={14} /> : <Truck size={14} />}
                    </div>
                    <div className="pt-2 flex-1">
                      <h4 className={`font-black text-[13px] uppercase tracking-wide ${['SHIPPED', 'COMPLETED'].includes(selectedOrder.status) ? 'text-green-700' : 'text-gray-400'}`}>
                        {selectedOrder.status === 'COMPLETED' 
                          ? (selectedOrder.type === 'OFFLINE_POS' || selectedOrder.address?.street === 'AMBIL DI TOKO' ? 'Telah Diterima di Toko' : 'Pesanan Diterima') 
                          : (selectedOrder.type === 'OFFLINE_POS' || selectedOrder.address?.street === 'AMBIL DI TOKO' ? 'Siap Diambil / Di Kasir' : 'Dikirim Oleh Kurir')}
                      </h4>
                      {['SHIPPED', 'COMPLETED'].includes(selectedOrder.status) && selectedOrder.trackingNumber && (
                        <div className="mt-3 bg-white p-3 rounded-xl border border-gray-100 shadow-sm">
                          <div className="flex justify-between items-center mb-3 border-b border-gray-50 pb-2">
                            <span className="text-[9px] text-gray-400 uppercase tracking-widest font-black">Informasi Pengiriman</span>
                            <span className="text-[9px] bg-blue-50 text-blue-700 px-2 py-0.5 rounded uppercase tracking-widest font-black">
                              Kurir: {selectedOrder.courier || 'JNE'}
                            </span>
                          </div>
                          <TrackingTimeline waybill={selectedOrder.trackingNumber} courier={selectedOrder.courier || "jne"} />
                        </div>
                      )}
                      {selectedOrder.status === 'SHIPPED' && selectedOrder.address?.street !== 'AMBIL DI TOKO' && (
                        <button
                          onClick={() => handleConfirmReceived(selectedOrder)}
                          className="mt-4 w-full bg-emerald-600 text-white py-3 rounded-xl font-bold text-[11px] uppercase tracking-widest hover:bg-emerald-700 transition shadow-sm flex items-center justify-center gap-2"
                        >
                          <CheckCircle2 size={15} /> Konfirmasi Barang Sudah Diterima
                        </button>
                      )}
                    </div>
                  </div>

                  {/* STEP 4: COMPLETED */}
                  {selectedOrder.status === 'COMPLETED' && selectedOrder.address?.street !== 'AMBIL DI TOKO' && selectedOrder.type !== 'OFFLINE_POS' && (
                    <div className="flex gap-4 items-start relative z-10">
                      <div className="w-9 h-9 bg-emerald-600 text-white rounded-full flex items-center justify-center shrink-0 shadow-md border-2 border-emerald-600">
                        <CheckCircle2 size={14} />
                      </div>
                      <div className="pt-2">
                        <h4 className="font-black text-[13px] uppercase tracking-wide text-emerald-700">Paket Berhasil Diterima</h4>
                        <p className="text-[11px] font-medium text-gray-500 mt-0.5">Pesanan selesai. Garansi 1 tahun sudah aktif.</p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="border-t border-gray-100 pt-8 mt-4">
                  <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-4">Purchased Items & Warranty</h3>
                  <div className="space-y-3">
                    {selectedOrder.items?.map((item: any, idx: number) => {
                      // [+] POIN 1: KALKULASI SISA WAKTU GARANSI MUNDUR (COUNTDOWN)
                      let warrantyDaysLeft = 0;
                      let isWarrantyActive = false;
                      if (selectedOrder.warrantyExpiry) {
                        const diffTime = new Date(selectedOrder.warrantyExpiry).getTime() - new Date().getTime();
                        warrantyDaysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                        isWarrantyActive = warrantyDaysLeft > 0;
                      }

                      return (
                        <div key={idx} className="flex flex-col gap-2 bg-gray-50 border border-gray-100 p-3 rounded-xl">
                          <div className="flex gap-4">
                            <div className="w-14 h-14 bg-white border border-gray-200 rounded-lg p-1 shrink-0"><img src={item.image} className="w-full h-full object-contain mix-blend-multiply"/></div>
                            <div className="flex-1">
                              <p className="font-bold text-[13px] line-clamp-1 leading-snug">{item.name}</p>
                              <p className="text-gray-500 text-[10px] font-bold uppercase tracking-widest mt-1">{item.color || 'Standard'} • Qty: {item.quantity}</p>
                            </div>
                            <div className="font-black text-[13px] pt-1">Rp {(item.price * item.quantity).toLocaleString('id-ID')}</div>
                          </div>
                          
                          {/* INDIKATOR GARANSI MUNCUL SAAT BARANG DITERIMA (COMPLETED) */}
                          {selectedOrder.status === 'COMPLETED' && selectedOrder.warrantyExpiry && (
                            <div className={`mt-2 p-2.5 rounded-lg border flex items-center justify-between ${isWarrantyActive ? 'bg-amber-50 border-amber-200' : 'bg-gray-100 border-gray-200'}`}>
                              <div className="flex items-center gap-2">
                                <ShieldCheck size={14} className={isWarrantyActive ? 'text-amber-500' : 'text-gray-400'} />
                                <span className={`text-[10px] font-bold uppercase tracking-widest ${isWarrantyActive ? 'text-amber-700' : 'text-gray-500'}`}>
                                  {isWarrantyActive ? 'Garansi Resmi Aktif' : 'Garansi Habis'}
                                </span>
                              </div>
                              <div className="text-right">
                                {isWarrantyActive ? (
                                  <span className="text-xs font-black text-amber-600 tracking-tighter">{warrantyDaysLeft} Hari Lagi</span>
                                ) : (
                                  <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Expired</span>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

              </div>

{/* STICKY FOOTER IN MODAL */}
              <div className="p-6 md:p-8 bg-[#fcfcfc] border-t border-gray-200 mt-auto flex flex-col sm:flex-row justify-between items-center gap-4">
                <div className="w-full sm:w-auto flex justify-between sm:block items-end">
                   <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Total Payment</p>
                   <p className="text-2xl font-black text-[#131317]">Rp {selectedOrder.totalAmount?.toLocaleString('id-ID')}</p>
                </div>
                <button 
                  onClick={() => window.open(`/invoice/${selectedOrder.orderId}`, '_blank')}
                  className="w-full sm:w-auto bg-[#131317] text-white px-8 py-3.5 rounded-xl text-[11px] font-bold uppercase tracking-widest hover:bg-black transition-colors shadow-md"
                >
                  Download Invoice
                </button>
              </div>

            </div>
          </div>
        )}

      </main>
      
      {/* Sembunyikan Footer Klasik di Layar HP saat di dalam menu App */}
      <div className="hidden md:block"><Footer /></div>

    </div>
  );
}