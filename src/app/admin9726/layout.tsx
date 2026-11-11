"use client";

import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard, ShoppingBag, Users, LogOut, Package, PlusCircle,
  Store, Monitor, Ticket, Wrench, Menu, X, MessageCircle, Bell, Star, BarChart3, PackagePlus, Printer
} from 'lucide-react';
import { auth, db } from '@/lib/firebase';
import { signOut, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, collection, query, where, onSnapshot } from 'firebase/firestore';
import TicketDrawer from '@/components/service-admin/TicketDrawer';
import { canOpenChatRoom } from '@/lib/serviceRoles';
import { Toaster } from 'react-hot-toast';

type NotifCounts = { orders: number; stockAlerts: number; warranty: number; serviceChats: number };

function playChatChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    
    // Tone 1: E5 (659.25 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, now);
    gain1.gain.setValueAtTime(0.12, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.25);

    // Tone 2: B5 (987.77 Hz)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(987.77, now + 0.08);
    gain2.gain.setValueAtTime(0.14, now + 0.08);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.08);
    osc2.stop(now + 0.4);
  } catch {
    // fallback
  }
}

function getTimeAgo(timestamp: any): string {
  if (!timestamp) return 'Baru saja';
  const ms = timestamp.toMillis ? timestamp.toMillis() : typeof timestamp === 'number' ? timestamp : Date.now();
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return 'Baru saja';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m lalu`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}j lalu`;
  return `${Math.floor(diffSec / 86400)}h lalu`;
}

function NavBadge({ count, active, pulse = false }: { count: number; active: boolean; pulse?: boolean }) {
  if (!count) return null;
  return (
    <span className={`ml-auto min-w-[20px] h-[18px] px-1.5 flex items-center justify-center rounded-full text-[9px] font-black tabular-nums leading-none transition-all
      ${pulse ? 'ring-2 ring-red-400/40' : ''}
      ${active ? 'bg-[#0c0c0e] text-white' : 'bg-red-500 text-white'}`}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [role, setRole] = useState<string>('ADMIN');
  const [permissions, setPermissions] = useState<Record<string, boolean> | null>(null);
  const [userName, setUserName] = useState<string>('');
  const [storeName, setStoreName] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [hasUser, setHasUser] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  // Default buka di desktop (>= 768px), tutup di mobile agar tidak memblokir tombol halaman
  useEffect(() => {
    if (typeof window !== 'undefined') {
      setIsSidebarOpen(window.innerWidth >= 768);
    }
  }, [pathname]);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [notifCounts, setNotifCounts] = useState<NotifCounts>({ orders: 0, stockAlerts: 0, warranty: 0, serviceChats: 0 });
  const [activeChatTickets, setActiveChatTickets] = useState<any[]>([]);
  const [headsupBanner, setHeadsupBanner] = useState<{ ticket: any; show: boolean } | null>(null);
  const [quickChatTicket, setQuickChatTicket] = useState<any | null>(null);
  const prevChatIdsRef = useRef<Set<string>>(new Set());
  const isInitialSnapshotRef = useRef(true);

  // Auto-dismiss WA-Style Heads-Up notification banner setelah 6.5 detik
  useEffect(() => {
    if (!headsupBanner?.show) return;
    const timer = setTimeout(() => {
      setHeadsupBanner(prev => prev ? { ...prev, show: false } : null);
    }, 6500);
    return () => clearTimeout(timer);
  }, [headsupBanner?.show, headsupBanner?.ticket?.id]);
  const [pushPermission, setPushPermission] = useState<NotificationPermission>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'default'
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setHasUser(false);
        if (!pathname.startsWith('/admin9726/login') && !pathname.startsWith('/admin9726/register')) {
          router.push('/admin9726/login');
        } else {
          setLoading(false);
        }
      } else {
        setHasUser(true);
        try {
          // Di browser yang beneran baru (belum pernah punya sesi Firestore), query
          // pertama abis login kadang nembak sebelum token auth yang fresh
          // ke-attach penuh ke koneksi Firestore-nya — query itu diam-diam gagal
          // (ke-catch, fallback ke default kosong), jadinya dashboard nongol tapi
          // datanya nol semua ("kerangka doang"), baru bener setelah logout-login
          // ulang (koneksinya udah kepalang "hangat"). Minta token fresh dulu
          // sebelum baca Firestore biar nggak balapan kayak gitu.
          await user.getIdToken();
          const userDoc = await getDoc(doc(db, "users", user.uid));
          if (userDoc.exists()) {
            const data = userDoc.data();
            setRole(data.role || 'ADMIN');
            setPermissions(data.permissions || null);
            setStoreName(data.storeId || 'Cabang');
          }
          setUserName(user.displayName || user.email?.split('@')[0] || 'Admin');
        } catch (err) {
          console.error("Gagal membaca role user:", err);
          setUserName(user.displayName || 'Admin');
        } finally {
          setLoading(false);
        }

        // Register service worker — only auto-subscribe if permission already granted
        if ('serviceWorker' in navigator && 'PushManager' in window && process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) {
          try {
            const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
            if (Notification.permission === 'granted') {
              const existing = await reg.pushManager.getSubscription();
              const sub = existing ?? await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
              });
              const token = await user.getIdToken();
              await fetch('/api/admin/push-subscribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ subscription: sub.toJSON() }),
              });
            }
          } catch {
            // Push setup is best-effort, do not block admin UI
          }
        }
      }
    });
    return () => unsubscribe();
  }, [pathname]);

  // Live notification counts via Firestore realtime listeners
  useEffect(() => {
    if (!hasUser) return;

    const noop = () => {};

    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), where('status', 'in', ['PAID', 'PENDING'])),
      (snap) => {
        const unrouted = snap.docs.filter(d => {
          const o = d.data();
          return o.type !== 'OFFLINE_POS'
            && o.address?.street !== 'AMBIL DI TOKO'
            && !(o.isRouted || !!o.storeId);
        }).length;
        setNotifCounts(prev => ({ ...prev, orders: unrouted }));
      },
      noop
    );

    const unsubStock = onSnapshot(
      query(collection(db, 'stock_alerts'), where('notified', '==', false)),
      (snap) => setNotifCounts(prev => ({ ...prev, stockAlerts: snap.size })),
      noop
    );

    const unsubWarranty = onSnapshot(
      query(collection(db, 'warranty_registrations'), where('status', '==', 'PENDING_REVIEW')),
      (snap) => setNotifCounts(prev => ({ ...prev, warranty: snap.size })),
      noop
    );

    const unsubTickets = onSnapshot(
      query(collection(db, 'tickets'), where('unreadAdmin', '==', true)),
      (snap) => {
        // Filter chat servis aktif dalam 24 jam terakhir (today's active triage, anti stale spam)
        const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
        const docs: any[] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        const validChats = docs.filter(t => {
          const updatedTime = t.updatedAt?.toMillis ? t.updatedAt.toMillis() : t.createdAt?.toMillis ? t.createdAt.toMillis() : Date.now();
          return updatedTime >= oneDayAgo;
        });

        // Deteksi chat baru masuk untuk trigger WA-style floating banner + chime
        if (!isInitialSnapshotRef.current) {
          const newIncoming = validChats.find(t => !prevChatIdsRef.current.has(t.id));
          if (newIncoming) {
            playChatChime();
            setHeadsupBanner({ ticket: newIncoming, show: true });
          }
        }
        isInitialSnapshotRef.current = false;
        prevChatIdsRef.current = new Set(validChats.map(t => t.id));

        setActiveChatTickets(validChats);
        setNotifCounts(prev => ({ ...prev, serviceChats: validChats.length }));
      },
      noop
    );

    return () => { unsubOrders(); unsubStock(); unsubWarranty(); unsubTickets(); };
  }, [hasUser]);

  // Close notification panel on outside click
  useEffect(() => {
    if (!isNotifOpen) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('[data-notif-panel]') && !t.closest('[data-notif-bell]')) {
        setIsNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [isNotifOpen]);

  if (loading) return (
    <div className="min-h-screen bg-[#0c0c0e] flex items-center justify-center text-sm font-bold uppercase tracking-[0.2em] text-[#3a3a42]">
      Memverifikasi Otoritas...
    </div>
  );

  const showFullPage = pathname.startsWith('/admin9726/login') || (pathname.startsWith('/admin9726/register') && !hasUser);
  if (showFullPage) return <div className="admin-shell min-h-screen bg-[#0c0c0e]">{children}</div>;

  const handleLogout = async () => {
    await signOut(auth);
    router.push('/admin9726/login');
  };

  const handleEnablePush = async () => {
    if (!('serviceWorker' in navigator) || !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) return;
    try {
      const permission = await Notification.requestPermission();
      setPushPermission(permission);
      if (permission !== 'granted') return;
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub = existing ?? await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
      });
      const token = await auth.currentUser!.getIdToken();
      await fetch('/api/admin/push-subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ subscription: sub.toJSON() }),
      });
    } catch {
      // best-effort
    }
  };

  const totalNotifs = notifCounts.orders + notifCounts.stockAlerts + notifCounts.warranty + notifCounts.serviceChats;

  const navItem = (href: string, icon: React.ReactNode, label: string, badge?: number, exact = false, pulse = false) => {
    const active = exact ? pathname === href : pathname.startsWith(href);
    return (
      <Link
        href={href}
        className={`group flex items-center gap-3 px-3 py-[9px] rounded-xl text-[13px] font-semibold transition-all duration-150
          ${active
            ? 'bg-white text-[#0c0c0e] shadow-[0_2px_16px_rgba(0,0,0,0.2)]'
            : 'text-[#6b6b75] hover:bg-white/[0.07] hover:text-white'
          }`}
      >
        <span className={`shrink-0 transition-colors ${active ? 'text-[#0c0c0e]' : 'text-[#4a4a52] group-hover:text-[#9a9aa2]'}`}>
          {icon}
        </span>
        <span className="flex-1 truncate">{label}</span>
        {badge !== undefined && <NavBadge count={badge} active={active} pulse={pulse} />}
      </Link>
    );
  };

  const sectionLabel = (text: string) => (
    <p className="px-3 pt-5 pb-1.5 text-[9px] font-black text-[#2e2e36] uppercase tracking-[0.2em] first:pt-2">{text}</p>
  );

  const isSuperOrAdmin = role === 'SUPERADMIN' || role === 'ADMIN';
  const canService = role === 'SUPERADMIN' || role === 'AFTER_SALES' || role === 'TECH' || role === 'ADMIN';
  // Request kiriman sparepart dari toko ke gudang (Users & Staff → "Request Sparepart Toko").
  const canPartRequest = permissions ? !!permissions.partRequest : role === 'SUPERADMIN' || role === 'ADMIN';

  return (
    <div className="admin-shell flex min-h-screen bg-[#f0f0f2] font-sans text-[#131317] relative">
      {/* [+] Toaster global — sebelumnya toast.success/error/loading di banyak halaman admin (Ticket Manager, Admin Chat Room, Tech Kanban, dst) gak pernah kelihatan karena gak ada <Toaster/> yang ke-mount */}
      <Toaster position="top-right" />

      {/* ── MOBILE BACKDROP OVERLAY ── */}
      {isSidebarOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* ── SIDEBAR ── */}
      <aside className={`fixed h-[calc(100vh-24px)] top-3 left-3 z-50 bg-[#0c0c0e] text-white border border-white/[0.06] shadow-[0_24px_80px_rgba(0,0,0,0.5)] flex flex-col rounded-[28px] overflow-hidden transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${isSidebarOpen ? 'w-[260px] md:w-[232px]' : 'w-0 opacity-0 -ml-[260px] md:-ml-[232px]'}`}>

        {/* Header */}
        <div className="px-5 pt-6 pb-4 flex items-start justify-between shrink-0">
          <div className="flex-1 min-w-0">
            {/* Wordmark */}
            <div className="flex items-center gap-2 mb-2.5">
              <div className="w-[18px] h-[18px] bg-white rounded-[4px] flex items-center justify-center shrink-0">
                <div className="w-2.5 h-[2px] bg-[#0c0c0e] rounded-full" />
              </div>
              <span className="text-[11px] font-black uppercase tracking-[0.3em] text-white">Bose</span>
            </div>
            {/* Role badge */}
            <span className={`inline-flex items-center text-[9px] font-black uppercase tracking-widest px-2 py-[3px] rounded-full
              ${role === 'SUPERADMIN'
                ? 'bg-amber-500/15 text-amber-400 border border-amber-500/25'
                : 'bg-white/8 text-white/40 border border-white/[0.08]'
              }`}>
              {role === 'SUPERADMIN' ? '✦ Management' : storeName.replace(/-/g, ' ')}
            </span>
          </div>

          <div className="flex items-center gap-0.5 ml-2 shrink-0">
            {/* Bell */}
            <div className="relative">
              <button
                data-notif-bell
                onClick={() => setIsNotifOpen(v => !v)}
                className={`w-8 h-8 flex items-center justify-center rounded-xl transition-all
                  ${isNotifOpen ? 'bg-white/[0.12] text-white' : 'text-[#4a4a52] hover:text-white hover:bg-white/[0.07]'}`}
              >
                <Bell size={14} />
              </button>
              {totalNotifs > 0 && (
                <span className="absolute -top-0.5 -right-0.5 w-[15px] h-[15px] bg-red-500 rounded-full flex items-center justify-center text-[8px] font-black text-white pointer-events-none">
                  {totalNotifs > 9 ? '9+' : totalNotifs}
                </span>
              )}
            </div>
            {/* Close */}
            <button onClick={() => setIsSidebarOpen(false)} className="w-8 h-8 flex items-center justify-center rounded-xl text-[#4a4a52] hover:text-white hover:bg-white/[0.07] transition-all">
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="mx-4 h-px bg-white/[0.05] shrink-0" />

        {/* Nav */}
        <nav className="flex-1 py-2 px-3 flex flex-col overflow-y-auto">

          {sectionLabel('Operations')}
          {navItem('/admin9726', <LayoutDashboard size={15} />, 'Dashboard', undefined, true)}

          {isSuperOrAdmin && (<>
            {navItem('/admin9726/orders', <ShoppingBag size={15} />, 'Order Management', notifCounts.orders)}
            {navItem('/admin9726/pos', <Monitor size={15} />, 'Retail POS')}
            {navItem('/admin9726/promos', <Ticket size={15} />, 'Voucher Campaign')}
            {navItem('/admin9726/reviews', <MessageCircle size={15} />, 'Reviews & Chat')}
            {navItem('/admin9726/qna', <MessageCircle size={15} />, 'Q&A Produk')}
            {navItem('/admin9726/inventory', <Package size={15} />, 'Inventory', notifCounts.stockAlerts)}
            {canPartRequest && navItem('/admin9726/part-requests', <PackagePlus size={15} />, 'Request Sparepart')}
            {navItem('/admin9726/store-reviews', <Star size={15} />, 'Store Reviews')}
            {navItem('/admin9726/analytics', <BarChart3 size={15} />, 'Web & Tag Analytics')}
          </>)}

          {canService && (<>
            {sectionLabel('After Sales')}
            {navItem(
              '/admin9726/service',
              <Wrench size={15} />,
              'Service Center',
              (notifCounts.warranty + notifCounts.serviceChats) || undefined,
              false,
              notifCounts.serviceChats > 0
            )}
            {navItem('/admin9726/printer', <Printer size={15} />, 'Pengaturan Printer')}
          </>)}

          {role === 'SUPERADMIN' && (<>
            {sectionLabel('Administration')}
            {navItem('/admin9726/stores', <Store size={15} />, 'Branch Management')}
            {navItem('/admin9726/customers', <Users size={15} />, 'Users & Staff')}
            {navItem('/admin9726/register', <PlusCircle size={15} />, 'Register Admin')}
          </>)}
        </nav>

        <div className="mx-4 h-px bg-white/[0.05] shrink-0" />

        {/* User section */}
        <div className="p-4 shrink-0">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-white/15 to-white/5 border border-white/[0.08] flex items-center justify-center shrink-0">
              <span className="text-[13px] font-black text-white/70 uppercase leading-none">
                {userName.charAt(0) || 'A'}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[12px] font-bold text-white/90 truncate leading-tight">{userName || 'Admin'}</p>
              <p className="text-[9px] font-bold text-[#3a3a42] uppercase tracking-widest truncate mt-0.5">{role}</p>
            </div>
          </div>
          {pushPermission === 'default' && (
            <button
              onClick={handleEnablePush}
              className="flex items-center justify-center gap-2 px-3 py-2 w-full rounded-xl text-[11px] font-bold text-amber-400/80 hover:text-amber-300 hover:bg-amber-500/8 transition-all border border-transparent hover:border-amber-500/15 mb-1"
            >
              <Bell size={13} /> Enable Notifikasi
            </button>
          )}
          <button
            onClick={handleLogout}
            className="flex items-center justify-center gap-2 px-3 py-2 w-full rounded-xl text-[11px] font-bold text-red-400/80 hover:text-red-300 hover:bg-red-500/8 transition-all border border-transparent hover:border-red-500/15"
          >
            <LogOut size={13} /> Sign Out
          </button>
        </div>
      </aside>

      {/* ── NOTIFICATION PANEL (Mini-Inbox) ── */}
      {isNotifOpen && (
        <div
          data-notif-panel
          className="fixed top-[14px] left-[254px] max-md:top-16 max-md:left-2 max-md:right-2 z-[60] w-[320px] sm:w-[360px] max-md:w-auto max-md:max-h-[calc(100dvh-5rem)] max-md:overflow-y-auto bg-white rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.18)] border border-gray-100/80 overflow-hidden"
        >
          {/* Panel header */}
          <div className="px-4 py-3.5 border-b border-gray-100 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-gray-400">Notifikasi</p>
              {totalNotifs > 0 && (
                <p className="text-[12px] font-bold text-[#131317] mt-0.5">{totalNotifs} item perlu perhatian</p>
              )}
            </div>
            <button onClick={() => setIsNotifOpen(false)} className="text-gray-300 hover:text-gray-500 transition-colors">
              <X size={14} />
            </button>
          </div>

          {totalNotifs === 0 ? (
            <div className="px-4 py-8 text-center">
              <div className="w-10 h-10 bg-gray-50 rounded-full flex items-center justify-center mx-auto mb-3">
                <Bell size={16} className="text-gray-300" />
              </div>
              <p className="text-[13px] font-semibold text-gray-400">Semua bersih</p>
              <p className="text-[11px] text-gray-300 mt-1">Tidak ada notifikasi pending</p>
            </div>
          ) : (
            <div className="py-1.5">
              {notifCounts.orders > 0 && (
                <Link
                  href="/admin9726/orders"
                  onClick={() => setIsNotifOpen(false)}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-orange-50/60 transition-colors group"
                >
                  <div className="w-9 h-9 bg-orange-50 rounded-xl flex items-center justify-center shrink-0 group-hover:bg-orange-100 transition-colors">
                    <ShoppingBag size={15} className="text-orange-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-bold text-[#131317] leading-tight">Order Belum Diroute</p>
                    <p className="text-[11px] text-gray-400 mt-0.5">{notifCounts.orders} order menunggu proses</p>
                  </div>
                  <span className="text-[11px] font-black text-white bg-orange-500 px-2 py-0.5 rounded-full shrink-0">
                    {notifCounts.orders}
                  </span>
                </Link>
              )}

              {notifCounts.stockAlerts > 0 && (
                <Link
                  href="/admin9726/inventory"
                  onClick={() => setIsNotifOpen(false)}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-blue-50/60 transition-colors group"
                >
                  <div className="w-9 h-9 bg-blue-50 rounded-xl flex items-center justify-center shrink-0 group-hover:bg-blue-100 transition-colors">
                    <Package size={15} className="text-blue-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-bold text-[#131317] leading-tight">Stock Alert</p>
                    <p className="text-[11px] text-gray-400 mt-0.5">{notifCounts.stockAlerts} pelanggan tunggu notif restock</p>
                  </div>
                  <span className="text-[11px] font-black text-white bg-blue-500 px-2 py-0.5 rounded-full shrink-0">
                    {notifCounts.stockAlerts}
                  </span>
                </Link>
              )}

              {notifCounts.warranty > 0 && (
                <Link
                  href="/admin9726/service"
                  onClick={() => setIsNotifOpen(false)}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-emerald-50/60 transition-colors group"
                >
                  <div className="w-9 h-9 bg-emerald-50 rounded-xl flex items-center justify-center shrink-0 group-hover:bg-emerald-100 transition-colors">
                    <Wrench size={15} className="text-emerald-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-bold text-[#131317] leading-tight">Garansi Pending</p>
                    <p className="text-[11px] text-gray-400 mt-0.5">{notifCounts.warranty} registrasi perlu review</p>
                  </div>
                  <span className="text-[11px] font-black text-white bg-emerald-500 px-2 py-0.5 rounded-full shrink-0">
                    {notifCounts.warranty}
                  </span>
                </Link>
              )}

              {/* Mini-Inbox Chat Pelanggan Hari Ini (<24 Jam) */}
              {activeChatTickets.length > 0 && (
                <div className="border-t border-gray-100 pt-2 pb-1">
                  <div className="px-4 py-1.5 flex items-center justify-between">
                    <p className="text-[10px] font-black uppercase tracking-[0.15em] text-rose-600 flex items-center gap-1.5">
                      <MessageCircle size={12} /> Chat Pelanggan Hari Ini ({activeChatTickets.length})
                    </p>
                    <span className="text-[9px] font-medium text-gray-400">Aktif &lt;24 Jam</span>
                  </div>
                  <div className="max-h-[260px] overflow-y-auto divide-y divide-gray-50">
                    {activeChatTickets.map(t => (
                      <div
                        key={t.id}
                        onClick={() => {
                          setQuickChatTicket(t);
                          setIsNotifOpen(false);
                        }}
                        className="px-4 py-2.5 hover:bg-rose-50/60 cursor-pointer transition flex items-start gap-2.5 group"
                      >
                        <div className="w-8 h-8 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center text-xs font-black shrink-0 mt-0.5">
                          {(t.userName || 'P')[0].toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <p className="text-[12px] font-bold text-gray-900 truncate group-hover:text-rose-600 transition-colors">
                              {t.userName || 'Pelanggan'}
                            </p>
                            <span className="text-[9px] font-medium text-gray-400 shrink-0">
                              {getTimeAgo(t.updatedAt || t.createdAt)}
                            </span>
                          </div>
                          <p className="text-[11px] text-gray-500 line-clamp-1 leading-snug">
                            "{t.lastMessage || 'Pesan baru'}"
                          </p>
                          <span className="text-[9px] font-mono text-gray-400 mt-0.5 block truncate">
                            #{t.id.replace(/-/g, '').slice(0, 10)} • {t.productName || 'Unit Servis'}
                          </span>
                        </div>
                        <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0 mt-1.5" />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── WHATSAPP-STYLE FLOATING TOP NOTIFICATION (Auto-dismiss 6.5s) ── */}
      {headsupBanner?.show && headsupBanner.ticket && (
        <div 
          className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] w-[92vw] max-w-[440px] bg-[#1a1a20]/95 backdrop-blur-md text-white p-3.5 rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.4)] border border-white/15 animate-in slide-in-from-top-6 duration-300 flex items-start gap-3 cursor-pointer hover:bg-[#202028] transition"
          onClick={() => {
            setQuickChatTicket(headsupBanner.ticket);
            setHeadsupBanner(null);
          }}
        >
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-rose-500 to-rose-600 flex items-center justify-center text-white shrink-0 shadow-sm relative">
            <MessageCircle size={20} />
            <span className="absolute -top-1 -right-1 w-3 h-3 bg-white rounded-full border-2 border-[#1a1a20] flex items-center justify-center">
              <span className="w-1.5 h-1.5 bg-rose-500 rounded-full" />
            </span>
          </div>

          <div className="flex-1 min-w-0 pr-1">
            <div className="flex items-center justify-between gap-1 mb-0.5">
              <p className="text-[12px] font-black uppercase tracking-wider text-rose-300 truncate">
                {headsupBanner.ticket.userName || 'Pelanggan'}
              </p>
              <span className="text-[9px] font-mono text-gray-400 shrink-0">Baru Saja</span>
            </div>
            <p className="text-[11px] font-medium text-gray-200 line-clamp-2 leading-relaxed">
              "{headsupBanner.ticket.lastMessage || 'Mengirim pesan servis baru'}"
            </p>
            <div className="flex items-center gap-2 mt-2">
              <span className="text-[9px] font-mono bg-white/10 px-2 py-0.5 rounded text-gray-300">
                #{headsupBanner.ticket.id.replace(/-/g, '').slice(0, 8)}
              </span>
              <span className="text-[9px] font-black uppercase tracking-widest text-rose-400 hover:underline flex items-center gap-1">
                Balas Sekarang →
              </span>
            </div>
          </div>

          <button
            onClick={(e) => {
              e.stopPropagation();
              setHeadsupBanner(null);
            }}
            className="text-gray-400 hover:text-white p-1 rounded-lg transition shrink-0"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── GLOBAL QUICK CHAT DRAWER FOR ADMIN ── */}
      {quickChatTicket && (() => {
        const drawerAgent = {
          uid: auth.currentUser?.uid || 'admin',
          email: auth.currentUser?.email || 'admin@bose.id',
          name: userName || 'Admin',
          role,
          permissions,
        };
        return (
          <TicketDrawer
            ticket={quickChatTicket}
            agent={drawerAgent}
            onClose={() => setQuickChatTicket(null)}
            onOpenFullChat={canOpenChatRoom(drawerAgent) ? () => {
              router.push(`/admin9726/service?chatTicketId=${quickChatTicket.id}`);
              setQuickChatTicket(null);
            } : undefined}
          />
        );
      })()}

      {/* ── DESKTOP RE-OPEN BUTTON (ketika sidebar tertutup di layar desktop) ── */}
      {!isSidebarOpen && (
        <button
          onClick={() => setIsSidebarOpen(true)}
          className="hidden md:flex fixed top-4 left-4 z-40 items-center gap-2 px-3.5 py-2 bg-[#0c0c0e]/95 backdrop-blur-md hover:bg-black text-white text-xs font-bold rounded-xl shadow-xl border border-white/15 active:scale-95 transition-all group"
          title="Buka Navigasi Admin"
        >
          <Menu size={16} className="text-gray-300 group-hover:text-white transition-colors" />
          <span className="tracking-wide font-black uppercase text-[10px]">Menu Admin</span>
        </button>
      )}

      {/* ── MOBILE TOP BAR (md:hidden) — Menggantikan tombol floating Menu yang dulu bertabrakan dengan konten ── */}
      <header className="md:hidden fixed top-0 inset-x-0 h-14 z-30 bg-[#0c0c0e]/95 backdrop-blur-md border-b border-white/[0.08] px-3.5 flex items-center justify-between text-white shadow-sm">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => setIsSidebarOpen(true)}
            aria-label="Buka Menu Admin"
            className="w-9 h-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 flex items-center justify-center text-white active:scale-95 transition shrink-0"
          >
            <Menu size={17} />
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-black uppercase tracking-[0.25em] text-white shrink-0">Bose</span>
            <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full bg-white/10 text-white/70 border border-white/10 truncate max-w-[130px]">
              {role === 'SUPERADMIN' ? '✦ Management' : storeName ? storeName.replace(/-/g, ' ') : 'Admin'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Bell Notifications */}
          <div className="relative">
            <button
              data-notif-bell
              onClick={() => setIsNotifOpen(v => !v)}
              className={`w-9 h-9 flex items-center justify-center rounded-xl transition ${isNotifOpen ? 'bg-white/20 text-white' : 'text-gray-300 hover:text-white bg-white/[0.06]'}`}
            >
              <Bell size={16} />
            </button>
            {totalNotifs > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 bg-red-500 rounded-full flex items-center justify-center text-[8px] font-black text-white pointer-events-none shadow-xs">
                {totalNotifs > 99 ? '99+' : totalNotifs}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* ── MAIN CONTENT ── */}
      <main className={`flex-1 min-w-0 transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] p-2.5 sm:p-4 lg:p-5 max-md:pt-16 ${isSidebarOpen ? 'md:pl-[248px]' : 'pl-3 sm:pl-4'}`}>
        {children}
      </main>
    </div>
  );
}
