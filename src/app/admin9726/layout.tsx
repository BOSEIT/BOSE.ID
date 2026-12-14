"use client";

import { Suspense, useEffect, useState, useRef } from 'react';
import Link from '@/components/AppLink';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { canAccessPath, getAdminGroups, getPersona, getServiceAccess, PERSONA_LABEL } from '@/lib/adminNav';
import { AdminNavContext } from '@/components/admin/AdminNavContext';
import { AdminTopBar, AdminMenuPanel, AdminBottomNav } from '@/components/admin/AdminNav';
import { ShoppingBag, Package, Wrench, X, MessageCircle, Bell } from 'lucide-react';
import { auth, db } from '@/lib/firebase';
import { signOut, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, collection, query, where, onSnapshot } from 'firebase/firestore';
import TicketDrawer from '@/components/service-admin/TicketDrawer';
import { canOpenChatRoom } from '@/lib/serviceRoles';
import { Toaster } from 'react-hot-toast';

const STAFF_ROLES = ['SUPERADMIN', 'ADMIN', 'AFTER_SALES', 'TECH', 'SALES', 'CASHIER'];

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

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  // Cek otoritas cukup diulang saat pindah antara halaman login/daftar dan area admin, bukan di tiap navigasi.
  const onAuthPage = pathname.startsWith('/admin9726/login') || pathname.startsWith('/admin9726/register');
  const [role, setRole] = useState<string>('');
  const [permissions, setPermissions] = useState<Record<string, boolean> | null>(null);
  const [userName, setUserName] = useState<string>('');
  const [storeName, setStoreName] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [hasUser, setHasUser] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  useEffect(() => setIsMenuOpen(false), [pathname]);
  // Halaman yang punya navigasi sendiri (Service Center di HP) membuka menu admin lewat event ini.
  useEffect(() => {
    const open = () => setIsMenuOpen(true);
    window.addEventListener('admin:open-menu', open);
    return () => window.removeEventListener('admin:open-menu', open);
  }, []);
  const [queueCounts, setQueueCounts] = useState({ requestTake: 0, partTickets: 0, partStores: 0, partLoans: 0 });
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
        if (!onAuthPage) {
          router.push('/admin9726/login');
        } else {
          setLoading(false);
        }
      } else if (onAuthPage) {
        // Halaman login/daftar mengecek role & persetujuan sendiri; jangan balapan dengan layout.
        setHasUser(false);
        setLoading(false);
      } else {
        setLoading(true);
        try {
          // Minta token fresh dulu sebelum baca Firestore (lihat catatan balapan token di bawah).
          await user.getIdToken();
          const userDoc = await getDoc(doc(db, "users", user.uid));
          const data = userDoc.exists() ? userDoc.data() : null;
          // Fail-closed: hanya staf berrole valid dan sudah disetujui yang boleh masuk.
          // Akun pelanggan (tanpa role), akun PENDING, atau dokumen yang tidak ada ditolak.
          const allowed = !!data && STAFF_ROLES.includes(data.role) && data.isApproved !== false;
          if (!allowed) {
            setHasUser(false);
            await signOut(auth);
            router.replace('/admin9726/login?denied=1');
            return;
          }
          setHasUser(true);
          setRole(data.role);
          setPermissions(data.permissions || null);
          setStoreName(data.storeId || 'Cabang');
          setUserName(user.displayName || user.email?.split('@')[0] || 'Admin');
        } catch (err) {
          // Gagal baca role: jangan diberi akses default. Kembali ke login supaya bisa dicoba lagi.
          console.error("Gagal membaca role user:", err);
          setHasUser(false);
          router.replace('/admin9726/login?denied=error');
          return;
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
  }, [onAuthPage, router]);

  const pathAllowed = !hasUser || !role || canAccessPath(role, permissions, pathname);
  useEffect(() => {
    if (!loading && hasUser && role && !pathAllowed) router.replace('/admin9726');
  }, [loading, hasUser, role, pathAllowed, router]);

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

  // Badge antrean (persetujuan & pinjaman) — hanya didengarkan kalau punya aksesnya.
  useEffect(() => {
    if (!hasUser || !role) return;
    const a = getServiceAccess({ role, permissions });
    const noop = () => {};
    const unsubs: (() => void)[] = [];
    const watch = (key: 'requestTake' | 'partTickets' | 'partStores' | 'partLoans', col: string, field: string, value: unknown) =>
      unsubs.push(onSnapshot(query(collection(db, col), where(field, '==', value)), (snap) => setQueueCounts(prev => ({ ...prev, [key]: snap.size })), noop));
    if (a.canAccessRequestApprovals) watch('requestTake', 'tickets', 'requestTakeStatus', 'Pending');
    if (a.canAccessSparepartApproval) {
      watch('partTickets', 'tickets', 'partApprovalPending', true);
      watch('partStores', 'store_part_requests', 'status', 'PENDING');
    }
    if (a.warehouseAccess) watch('partLoans', 'store_part_loans', 'status', 'BORROWED');
    return () => unsubs.forEach(u => u());
  }, [hasUser, role, permissions]);

  // Badge klaim ganti unit: koleksinya hanya dibaca server, jadi ditanyakan berkala.
  const [replacementPending, setReplacementPending] = useState(0);
  const [replacementOn, setReplacementOn] = useState(false);
  useEffect(() => {
    if (!hasUser) return;
    let alive = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const load = async () => {
      try {
        const res = await fetch('/api/admin/replacement?count=1', { headers: { Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` } });
        const data = await res.json();
        if (alive && data.ok) {
          setReplacementPending(data.pending);
          setReplacementOn(data.enabled === true);
          if (data.enabled !== true) clearInterval(timer); // fitur mati: tidak perlu ditanya berkala
        }
      } catch { /* badge saja */ }
    };
    load();
    // Hanya tab yang sedang dilihat, tiap 5 menit.
    timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 300_000);
    window.addEventListener('admin:replacement-changed', load);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('admin:replacement-changed', load); };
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

  if (!pathAllowed) return null;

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

  const groups = getAdminGroups(role, permissions, {
    orders: notifCounts.orders, stockAlerts: notifCounts.stockAlerts, warranty: notifCounts.warranty, serviceChats: notifCounts.serviceChats,
    requestTake: queueCounts.requestTake, partApproval: queueCounts.partTickets + queueCounts.partStores, partLoans: queueCounts.partLoans,
    replacement: replacementPending, replacementOn,
  });
  const persona = getPersona(role, permissions);
  const isViewerOnly = Boolean(permissions?.viewerOnly);
  const roleLabel = isViewerOnly
    ? 'Viewer (Read-Only)'
    : persona === 'management' || !storeName || storeName === 'Cabang'
      ? PERSONA_LABEL[persona]
      : `${PERSONA_LABEL[persona]} · ${storeName.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}`;
  const isService = pathname.startsWith('/admin9726/service');
  const isReception = pathname.startsWith('/admin9726/resepsionis');
  const isPos = pathname.startsWith('/admin9726/pos');
  const isPenawaran = pathname.startsWith('/admin9726/penawaran');
  const isDocument = pathname.startsWith('/admin9726/po/');
  const isHome = pathname === '/admin9726';
  const showBottomNav = !isService && !isReception && !isPos && !isDocument;

  return (
    <AdminNavContext.Provider value={{ groups, userName, subtitle: roleLabel, replacementOn, viewerOnly: isViewerOnly }}>
    <div className="admin-shell min-h-screen flex flex-col bg-white font-sans text-[#131317] relative">
      {/* [+] Toaster global — sebelumnya toast.success/error/loading di banyak halaman admin (Ticket Manager, Admin Chat Room, Tech Kanban, dst) gak pernah kelihatan karena gak ada <Toaster/> yang ke-mount */}
      <Toaster position="top-right" />

      <AdminTopBar atHome={isHome} userName={userName} notifCount={isViewerOnly ? 0 : totalNotifs} onMenu={() => { setIsNotifOpen(false); setIsMenuOpen(true); }} onNotif={() => { if (!isViewerOnly) setIsNotifOpen(v => !v); }} />

      {isViewerOnly && (
        <div className="print:hidden border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs font-semibold text-amber-900">
          Mode Viewer (Read-Only) — Data pelanggan disamarkan &amp; semua aksi edit/proses dinonaktifkan.
        </div>
      )}

      {isMenuOpen && (
        <AdminMenuPanel
          groups={groups}
          userName={userName || 'Admin'}
          roleLabel={roleLabel}
          showPushButton={pushPermission === 'default'}
          onEnablePush={handleEnablePush}
          onLogout={handleLogout}
          onClose={() => setIsMenuOpen(false)}
        />
      )}

      {/* ── NOTIFICATION PANEL (Mini-Inbox) ── */}
      {isNotifOpen && (
        <div
          data-notif-panel
          className="fixed top-16 right-4 max-md:left-2 max-md:right-2 z-[60] w-[320px] sm:w-[360px] max-md:w-auto max-md:max-h-[calc(100dvh-5rem)] max-md:overflow-y-auto bg-white rounded-2xl shadow-[0_20px_60px_rgba(0,0,0,0.18)] border border-gray-100/80 overflow-hidden"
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
      {!isViewerOnly && quickChatTicket && (() => {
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

      {/* ── MAIN CONTENT ── */}
      <main className={`flex-1 min-w-0 ${isService || isReception || isHome || isDocument || isPenawaran || pathname.startsWith('/admin9726/ganti-unit') ? '' : isPos ? 'admin-fit' : 'p-3 sm:p-4 lg:p-6'} ${showBottomNav ? 'max-md:pb-[calc(76px+env(safe-area-inset-bottom))]' : ''}`}>
        {children}
      </main>

      {showBottomNav && (
        <Suspense fallback={null}>
          <BottomNavWithParam groups={groups} pathname={pathname} onMenu={() => setIsMenuOpen(true)} />
        </Suspense>
      )}
    </div>
    </AdminNavContext.Provider>
  );
}

function BottomNavWithParam(props: Omit<React.ComponentProps<typeof AdminBottomNav>, 'groupParam'>) {
  return <AdminBottomNav {...props} groupParam={useSearchParams().get('g')} />;
}
