"use client";

import { Suspense, useState, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { db, auth } from "@/lib/firebase";
import { onAuthStateChanged } from 'firebase/auth';
import { collection, onSnapshot, doc, getDoc, query, where } from 'firebase/firestore';
import { activeTickets, listenWarm } from '@/lib/firestoreSaver';
import toast from 'react-hot-toast';
import type { SparepartMasterItem } from '@/lib/sparepartPo';
import { Plus_Jakarta_Sans } from 'next/font/google';
import { getServiceAccess, getServiceTabs } from '@/lib/adminNav';

// IMPORT KOMPONEN TAB
import TicketDashboard, { type DashboardSubTab } from '@/components/service-admin/TicketDashboard';
import TicketManagement from '@/components/service-admin/TicketManagement';
import TechDashboard from '@/components/service-admin/TechDashboard';
import CSDashboard from '@/components/service-admin/CSDashboard';
import TechKanban from '@/components/service-admin/TechKanban';
import TicketArchive from '@/components/service-admin/TicketArchive';
import AdminChatRoom from '@/components/service-admin/AdminChatRoom';
import AdminSettings from '@/components/service-admin/AdminSettings';
import WarrantyRequests from '@/components/service-admin/WarrantyRequests';
import TeamPerformance from '@/components/service-admin/TeamPerformance';
import RequestApprovals from '@/components/service-admin/RequestApprovals';
import SparepartApprovals from '@/components/service-admin/SparepartApprovals';
import StorePartLoans from '@/components/service-admin/StorePartLoans';
import AreaManagerView from '@/components/service-admin/AreaManagerView';

import { LayoutDashboard, Kanban, ShieldCheck, Headset, Wrench, Archive, MessageSquare, Settings, BadgeCheck, Gauge, ClipboardCheck, FileSpreadsheet, PackageCheck, Package, Menu, X, ArrowLeftRight, Zap, ExternalLink, Copy, RefreshCw, QrCode, Bot } from 'lucide-react';
import { Dropdown, MenuItem, MenuLabel, MenuDivider, Chevron } from '@/components/service-admin/ui';
import { hasAnyChatNotification } from '@/lib/ticketReplyPriority';
import { HUMAN_WAIT_TIMEOUT_MS } from '@/lib/serviceOperatingHours';
import SmartScanModal from '@/components/service-admin/SmartScanModal';
import ProcessTicketModal from '@/components/service-admin/ProcessTicketModal';

const svcFont = Plus_Jakarta_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-svc', display: 'swap' });

// Penanda chat pelanggan di navigasi admin: wajib dijawab manusia ATAU chat baru yang dibalas bot (belum dibuka admin).
// Reset hanya saat dibuka admin / dibalas staf manusia.
const chatNeedsReply = hasAnyChatNotification;

export default function AdminServicePage() {
  return <Suspense fallback={null}><AdminServicePortal /></Suspense>;
}

function AdminServicePortal() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const chatTicketParam = searchParams.get('chatTicketId');
  // 1. SEMUA HOOKS (STATE) WAJIB DI PALING ATAS
  const [agent, setAgent] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [dashboardSubTab, setDashboardSubTab] = useState<DashboardSubTab | undefined>(undefined);
  const [perfSubTab, setPerfSubTab] = useState<'team' | 'cs' | 'tech'>('team');
  const [warehouseSubTab, setWarehouseSubTab] = useState<'approvals' | 'loans' | 'catalog'>('approvals');
  const [archiveInitialMode, setArchiveInitialMode] = useState<'all' | 'mine'>('all');
  
  const [brands, setBrands] = useState<any[]>([]);
  const [tickets, setTickets] = useState<any[]>([]);
  
  const [activeBrandFilter, setActiveBrandFilter] = useState('All');
  const [selectedChatTicketId, setSelectedChatTicketId] = useState<string | null>(null);
  const [exportMonth, setExportMonth] = useState('');
  // Basis periode sync Google Sheets: default 'masuk' = bulan tiket dibuat (tiket masuk),
  // 'selesai' = bulan unit selesai diperbaiki / dibatalkan.
  const [exportDateBasis, setExportDateBasis] = useState<'selesai' | 'masuk'>('masuk');
  const [gsheetModalOpen, setGsheetModalOpen] = useState(false);
  const [gsheetStatus, setGsheetStatus] = useState<{
    configured: boolean;
    clientEmail: string | null;
    defaultSpreadsheetId: string;
    defaultGid: number;
    autoSyncSchedule?: string;
    lastAutoSyncAt?: string | null;
  } | null>(null);
  const [gsheetSpreadsheetId, setGsheetSpreadsheetId] = useState('10cKixBp9BbxO1CftQKwqzbMk_A0mTBR-TZhRKAlkQZA');
  const [gsheetSheetTitle, setGsheetSheetTitle] = useState('');
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);
  const [gsheetResult, setGsheetResult] = useState<{ ok?: boolean; error?: string; sheetTitle?: string; updatedCount?: number; insertedCount?: number; totalSynced?: number } | null>(null);
  const [smartScanOpen, setSmartScanOpen] = useState(false);
  const [scannedProcessTicket, setScannedProcessTicket] = useState<any | null>(null);
  // 2. PENENTUAN HAK AKSES — aturannya ada di lib/adminNav (satu sumber dengan menu admin).
  const {
    isTechnician, isAfterSales, isRetailAdmin, canAccessSpareparts, canAccessTeamPerformance,
    canAccessRequestApprovals, canAccessSparepartApproval, canAccessFrontliner, useDedicatedReception,
    frontDesk, techAccess, warehouseAccess, canAccessReports, canAccessSummaryService, canAccessKpi,
  } = getServiceAccess(agent);
  // Popup di-portal ke <body>, jadi gaya kaca (globals.css) ditandai di sana juga.
  useEffect(() => {
    document.body.dataset.svcGlass = '';
    document.body.classList.add(svcFont.variable);
    return () => { delete document.body.dataset.svcGlass; document.body.classList.remove(svcFont.variable); };
  }, []);
  const [pendingPartCount, setPendingPartCount] = useState(0);
  const [pendingRequestTakeCount, setPendingRequestTakeCount] = useState(0);
  const [activeLoanCount, setActiveLoanCount] = useState(0);
  const [prefillPOSparepart, setPrefillPOSparepart] = useState<SparepartMasterItem | null>(null);

  useEffect(() => {
    if (!canAccessRequestApprovals) return;
    const unsub = onSnapshot(
      query(collection(db, 'tickets'), where('requestTakeStatus', '==', 'Pending')),
      snap => setPendingRequestTakeCount(snap.size),
      () => {},
    );
    return () => unsub();
  }, [canAccessRequestApprovals]);

  useEffect(() => {
    if (!canAccessSparepartApproval) return;
    let ticketCount = 0, storeCount = 0;
    const noop = () => {};
    const u1 = onSnapshot(query(collection(db, 'tickets'), where('partApprovalPending', '==', true)), snap => { ticketCount = snap.size; setPendingPartCount(ticketCount + storeCount); }, noop);
    const u2 = onSnapshot(query(collection(db, 'store_part_requests'), where('status', '==', 'PENDING')), snap => { storeCount = snap.size; setPendingPartCount(ticketCount + storeCount); }, noop);
    return () => { u1(); u2(); };
  }, [canAccessSparepartApproval]);

  useEffect(() => {
    if (!canAccessSparepartApproval && !canAccessSpareparts) return;
    const unsub = onSnapshot(query(collection(db, 'store_part_loans'), where('status', '==', 'BORROWED')), snap => {
      setActiveLoanCount(snap.size);
    }, () => {});
    return () => unsub();
  }, [canAccessSparepartApproval, canAccessSpareparts]);

  const isTicketManagerReadOnly = canAccessFrontliner;

  // 3. EFFECT 1: CEK AUTENTIKASI
  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (user) {
        try {
          const userDoc = await getDoc(doc(db, "users", user.uid));
          const userData = userDoc.exists() ? userDoc.data() : {};
          setAgent({ ...user, ...userData, name: userData.fullName || userData.firstName });
        } catch (err) {
          console.error("Gagal tarik data user:", err);
        }
      } else {
        setAgent(null);
      }
      setLoading(false);
    });
    return () => unsubAuth();
  }, []);

  // 4. EFFECT 2: TARIK DATA FIRESTORE (Ada peredam error agar console bersih)
  useEffect(() => {
    const savedFilter = localStorage.getItem('globalBrandFilter');
    if (savedFilter) setActiveBrandFilter(savedFilter);

    // Guard: Kalau auth belum selesai, stop di sini
    if (!agent) return;

    // Ditambahkan (err) => {} agar jika Firebase menolak, tidak jadi Uncaught Error merah
    const unsubBrands = onSnapshot(collection(db, 'brands'), snap => {
      setBrands(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    }, (err) => console.warn("Supressed brand sync:", err.message));
    
    const unsubTickets = listenWarm(
      'active-tickets', activeTickets(),
      snap => { setTickets(snap.docs.map(d => ({ id: d.id, ...d.data() }))); },
      (err) => console.warn("Supressed ticket sync:", err.message)
    );

    return () => { unsubBrands(); unsubTickets(); };
  }, [agent]);

  // 5. EFFECT 3: DEFAULT TAB HANDLING
  const tabParam = searchParams.get('tab');
  useEffect(() => {
    if (!agent) return;
    if (useDedicatedReception && !tabParam) {
      router.replace('/admin9726/resepsionis');
      return;
    }
    if (isTechnician) setActiveTab('tech_kanban');
    else if (isRetailAdmin || isTicketManagerReadOnly) setActiveTab('kanban');
    else setActiveTab('dashboard');
  }, [agent, isTechnician, useDedicatedReception, tabParam, isRetailAdmin, isTicketManagerReadOnly, router]);

  // Dari menu admin (?tab=…). Mendukung ID tab baru (merged hub) maupun link legacy.
  useEffect(() => {
    if (!agent || !tabParam) return;
    if (tabParam === 'reception') {
      router.replace('/admin9726/resepsionis');
      return;
    }
    handleSetActiveTab(tabParam);
    router.replace('/admin9726/service');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, tabParam, router]);

  // Dari tombol "Buka di Chat Room" di panel notifikasi (layout admin).
  useEffect(() => {
    if (!agent || !chatTicketParam) return;
    setSelectedChatTicketId(chatTicketParam);
    setActiveTab('admin_chat');
    router.replace('/admin9726/service');
  }, [agent, chatTicketParam, router]);

  // Auto-sweep server timeout (>10 menit di Mode Staf tanpa balasan) supaya AI tetap membalas & mem-push ke After Sales
  // meskipun pelanggan sudah menutup halaman chat. Transaksi atomik di server menjamin tidak dobel.
  const sweptTimeoutReqRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (!agent || !isAfterSales || canAccessFrontliner || tickets.length === 0) return;
    const toMsLocal = (v: unknown): number => {
      if (!v) return 0;
      const obj = v as { toMillis?: () => number; _seconds?: number; seconds?: number };
      if (typeof obj?.toMillis === 'function') return obj.toMillis();
      if (typeof obj?._seconds === 'number') return obj._seconds * 1000;
      if (typeof obj?.seconds === 'number') return obj.seconds * 1000;
      const ms = Date.parse(String(v));
      return Number.isNaN(ms) ? 0 : ms;
    };

    const runSweep = async () => {
      const nowMs = Date.now();
      const stale = tickets.filter(t => {
        if (t.humanRequested !== true) return false;
        if (['Closed', 'Cancelled', 'Void'].includes(String(t.status || ''))) return false;
        const reqMs = toMsLocal(t.humanRequestedAt) || toMsLocal(t.updatedAt);
        if (!reqMs || nowMs - reqMs < HUMAN_WAIT_TIMEOUT_MS) return false;
        const handledMs = toMsLocal(t.humanTimeoutHandledAt);
        if (handledMs >= reqMs) return false;
        return sweptTimeoutReqRef.current.get(t.id) !== reqMs;
      }).slice(0, 3);

      if (stale.length === 0) return;
      const token = await auth.currentUser?.getIdToken().catch(() => null);
      if (!token) return;
      for (const t of stale) {
        const reqMs = toMsLocal(t.humanRequestedAt) || toMsLocal(t.updatedAt);
        sweptTimeoutReqRef.current.set(t.id, reqMs);
        fetch('/api/service/consultation-bot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ ticketId: t.id, mode: 'human_timeout' }),
        }).catch(() => {});
      }
    };

    runSweep();
    const id = setInterval(runSweep, 60_000);
    return () => clearInterval(id);
  }, [agent, isAfterSales, canAccessFrontliner, tickets]);

  const checkBrandNotification = (brandName: string) => {
    return tickets.some(t =>
      t.brand === brandName &&
      (chatNeedsReply(t) || t.status === 'Consultation' || t.status === 'In Queue')
    );
  };

  const formatMonthLabel = (monthKey: string) => {
    if (!monthKey) return 'Semua Waktu';
    const [year, month] = monthKey.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString('id-ID', { month: 'short', year: 'numeric' });
  };

  const openGoogleSheetModal = async () => {
    setGsheetResult(null);
    setGsheetModalOpen(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) return;
      const res = await fetch('/api/service/gsheet-sync', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setGsheetStatus(data);
        if (data.defaultSpreadsheetId) setGsheetSpreadsheetId(data.defaultSpreadsheetId);
      }
    } catch {
      // Tetap tampilkan modal walau cek status awal gagal
    }
  };

  const handleSyncGoogleSheets = async () => {
    setIsSyncingSheet(true);
    setGsheetResult(null);
    const toastId = toast.loading('Menyinkronkan data ke Google Sheets...');
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sesi login tidak ditemukan.');
      const res = await fetch('/api/service/gsheet-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          spreadsheetId: gsheetSpreadsheetId.trim(),
          sheetTitle: gsheetSheetTitle.trim() || undefined,
          brandFilter: activeBrandFilter,
          month: exportMonth || undefined,
          dateBasis: exportDateBasis,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGsheetResult({ ok: false, error: data.error || 'Gagal sync ke Google Sheets.' });
        toast.error(data.error || 'Gagal sync ke Google Sheets.', { id: toastId });
        return;
      }
      setGsheetResult(data);
      toast.success(
        `Sync berhasil ke tab "${data.sheetTitle}": ${data.insertedCount} baru, ${data.updatedCount} diperbarui.`,
        { id: toastId }
      );
    } catch (err: any) {
      const msg = err?.message || 'Gagal menghubungi server.';
      setGsheetResult({ ok: false, error: msg });
      toast.error(msg, { id: toastId });
    } finally {
      setIsSyncingSheet(false);
    }
  };

  // ===============================================================
  // 6. KONDISI RENDER (if loading / if !agent) WAJIB DI BAWAH HOOKS
  // ===============================================================
  if (loading) return <div className="h-[80vh] flex items-center justify-center bg-gray-50"><div className="w-8 h-8 border-4 border-slate-300 border-t-black rounded-full animate-spin"></div></div>;

  if (!agent) return <div className="h-[80vh] flex items-center justify-center font-bold">Akses Ditolak.</div>;

  // Notif tetap nyala sampai after sales BALAS — sekadar dibuka/dibaca (unreadAdmin jadi false) belum dianggap beres.
  const unreadCustomerChatsCount = tickets.filter(chatNeedsReply).length;
  const techUnreadChatsCount = tickets.filter(t => chatNeedsReply(t) && (t.agentEmail === agent?.email || !t.agentEmail)).length;
  const paidPendingHandoverCount = tickets.filter(t => !t.mergedIntoTicketId && (t.paymentConfirmed || t.paymentStatus === 'PAID')).length;

  // ===============================================================
  // NAVIGASI — satu model data dipakai tab desktop, dropdown "Lainnya", dan sheet HP
  // ===============================================================
  const totalWarehouseBadge = (canAccessSparepartApproval ? pendingPartCount : 0) + (warehouseAccess ? activeLoanCount : 0);
  const tabMeta: Record<string, { icon: any; badge?: number; alert?: boolean }> = {
    dashboard: { icon: LayoutDashboard, badge: frontDesk ? paidPendingHandoverCount : undefined },
    kanban: { icon: Kanban, badge: unreadCustomerChatsCount },
    admin_chat: { icon: MessageSquare, badge: unreadCustomerChatsCount },
    area_manager: { icon: Bot },
    master_archive: { icon: Archive }, warranty: { icon: BadgeCheck }, cs_dashboard: { icon: Headset },
    tech_kanban: { icon: Wrench, badge: techUnreadChatsCount }, tech_dashboard: { icon: ShieldCheck }, tech_archive: { icon: Archive },
    performance: { icon: Gauge },
    team_performance: { icon: Gauge },
    request_approvals: { icon: ClipboardCheck, badge: pendingRequestTakeCount, alert: true },
    warehouse: { icon: Package, badge: totalWarehouseBadge > 0 ? totalWarehouseBadge : undefined, alert: canAccessSparepartApproval && pendingPartCount > 0 },
    sparepart_approvals: { icon: PackageCheck, badge: pendingPartCount, alert: true },
    store_part_loans: { icon: ArrowLeftRight, badge: activeLoanCount }, warehouse_inventory: { icon: Package }, settings: { icon: Settings },
  };
  const navItems = getServiceTabs(agent).map(t => ({ ...t, ...tabMeta[t.id] }));

  const primaryItems = navItems.filter(i => i.primary);
  const moreItems = navItems.filter(i => !i.primary);
  const moreGroups = Array.from(new Set(moreItems.map(i => i.group)));
  const activeMore = moreItems.find(i => i.id === activeTab);
  const moreAlert = moreItems.some(i => i.alert && (i.badge || 0) > 0);
  const activeItem = navItems.find(i => i.id === activeTab);

  // Brand Scope & Sync hanya relevan di tab yang membaca data tiket.
  const brandTabs = ['dashboard', 'kanban', 'admin_chat', 'area_manager', 'master_archive', 'cs_dashboard', 'tech_dashboard', 'tech_kanban', 'tech_archive', 'team_performance', 'performance'];
  const syncTabs = ['dashboard', 'kanban', 'admin_chat'];
  const showBrand = brands.length > 0 && brandTabs.includes(activeTab);
  const showSyncAction = (isAfterSales || isRetailAdmin) && syncTabs.includes(activeTab);
  const brandHasNotif = brands.some(b => checkBrandNotification(b.name));
  const brandLabel = activeBrandFilter === 'All' ? 'Semua Brand' : activeBrandFilter;
  const chatTarget = isTechnician ? 'tech_kanban' : isAfterSales && !canAccessFrontliner ? 'admin_chat' : 'kanban';

  const pickBrand = (name: string) => { setActiveBrandFilter(name); try { localStorage.setItem('globalBrandFilter', name); } catch {} };

  const handleSetActiveTab = (tab: string) => {
    const allowed = new Set(getServiceTabs(agent).map(t => t.id));
    if (tab === 'payment_monitor' || tab === 'reports') {
      if (allowed.has('dashboard')) {
        setDashboardSubTab(tab);
        setActiveTab('dashboard');
      }
      return;
    }
    if (tab === 'master_archive' && allowed.has('master_archive')) {
      setArchiveInitialMode('all');
      setActiveTab('master_archive');
      return;
    }
    if (tab === 'tech_archive') {
      if (allowed.has('master_archive') && !allowed.has('tech_archive')) {
        setArchiveInitialMode('mine');
        setActiveTab('master_archive');
        return;
      }
      if (allowed.has('tech_archive')) {
        setArchiveInitialMode('all');
        setActiveTab('tech_archive');
      }
      return;
    }
    if (tab === 'performance' || tab === 'team_performance' || tab === 'cs_dashboard' || tab === 'tech_dashboard') {
      if (allowed.has('performance')) {
        if (tab === 'cs_dashboard') setPerfSubTab('cs');
        else if (tab === 'tech_dashboard') setPerfSubTab('tech');
        else setPerfSubTab(canAccessTeamPerformance ? 'team' : isAfterSales ? 'cs' : 'tech');
        setActiveTab('performance');
        return;
      }
      if (allowed.has(tab)) setActiveTab(tab);
      return;
    }
    if (tab === 'warehouse' || tab === 'sparepart_approvals' || tab === 'store_part_loans' || tab === 'warehouse_inventory') {
      if (allowed.has('warehouse')) {
        if (tab === 'store_part_loans') setWarehouseSubTab('loans');
        else if (tab === 'warehouse_inventory') setWarehouseSubTab('catalog');
        else if (tab === 'sparepart_approvals' && canAccessSparepartApproval) setWarehouseSubTab('approvals');
        else setWarehouseSubTab(canAccessSparepartApproval ? 'approvals' : 'loans');
        setActiveTab('warehouse');
      }
      return;
    }
    if (allowed.has(tab)) setActiveTab(tab);
  };

  // Tab bawah di HP: maksimal 4 menu utama sesuai akses, plus tombol Menu.
  const mobileTabs = [
    { id: 'kanban', tabs: ['kanban'], label: 'Manager', icon: Kanban, badge: unreadCustomerChatsCount, show: frontDesk && !useDedicatedReception },
    { id: 'tech_kanban', tabs: ['tech_kanban'], label: 'Workspace', icon: Wrench, badge: techUnreadChatsCount, show: techAccess },
    { id: 'admin_chat', tabs: ['admin_chat'], label: 'Chat', icon: MessageSquare, badge: unreadCustomerChatsCount, show: isAfterSales && !canAccessFrontliner },
    { id: 'dashboard', tabs: ['dashboard'], label: 'Dashboard', icon: LayoutDashboard, badge: frontDesk ? paidPendingHandoverCount : 0, show: isAfterSales || frontDesk || canAccessReports || canAccessSummaryService || canAccessKpi },
    { id: isTechnician ? 'tech_archive' : 'master_archive', tabs: ['master_archive', 'tech_archive'], label: 'Arsip', icon: Archive, badge: 0, show: true },
  ].filter(t => t.show).slice(0, 4);
  const menuTabActive = !mobileTabs.some(t => t.tabs.includes(activeTab));
  const exportPeriodText = exportMonth ? formatMonthLabel(exportMonth) : 'Semua waktu';

  return (
    <div className="svc-mobile svc-glass flex flex-col h-[calc(100dvh-56px)] bg-white overflow-hidden font-sans">

      {/* ── TOP BAR TUNGGAL: navigasi (desktop) · Brand · Aksi ── */}
      <header className="shrink-0 flex items-center gap-2 px-3 md:px-4 h-14 md:h-[52px] border-b border-gray-200/80 bg-white z-20">
        {/* Judul tab aktif (HP) */}
        <h1 className="md:hidden flex-1 min-w-0 truncate text-base font-bold text-black">{activeItem?.label || 'Service Center'}</h1>

        {/* Tab utama (desktop) */}
        <nav aria-label="Navigasi Service Center" className="max-md:hidden flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
          {primaryItems.map(item => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSetActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`shrink-0 flex items-center gap-2 h-[52px] px-3 border-b-[3px] text-[13px] font-bold transition ${active ? 'border-black text-black' : 'border-transparent text-gray-500 hover:text-black'}`}
              >
                <item.icon size={15} className="shrink-0" />
                <span>{item.label}</span>
                {!!item.badge && item.badge > 0 && (
                  <span className={`text-[11px] font-bold px-1.5 min-w-[20px] h-5 rounded-full flex items-center justify-center bg-black text-white`}>{item.badge > 99 ? '99+' : item.badge}</span>
                )}
              </button>
            );
          })}

          {moreItems.length > 0 && (
            <Dropdown
              label="Menu lainnya"
              align="left"
              panelClassName="min-w-[260px] max-h-[70vh] overflow-y-auto"
              triggerClassName={`relative shrink-0 flex items-center gap-2 h-[52px] px-3 border-b-[3px] text-[13px] font-bold transition ${activeMore ? 'border-black text-black' : 'border-transparent text-gray-500 hover:text-black'}`}
              trigger={(open) => (
                <>
                  <span>{activeMore ? activeMore.label : 'Lainnya'}</span>
                  <Chevron open={open} />
                  {moreAlert && !activeMore && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-black ring-2 ring-white" />}
                </>
              )}
            >
              {(close) => (
                <>
                  {moreGroups.map((g, gi) => (
                    <div key={g}>
                      {gi > 0 && <MenuDivider />}
                      <MenuLabel>{g}</MenuLabel>
                      {moreItems.filter(i => i.group === g).map(item => (
                        <MenuItem key={item.id} icon={item.icon} label={item.label} badge={item.badge} active={activeTab === item.id} onClick={() => { handleSetActiveTab(item.id); close(); }} />
                      ))}
                    </div>
                  ))}
                </>
              )}
            </Dropdown>
          )}
        </nav>

        <div className="flex items-center gap-2 ml-auto shrink-0">
          {/* SMART SCAN — hanya di Workspace Teknisi & Gudang (Resepsionis punya di /admin9726/resepsionis) */}
          {(activeTab === 'tech_kanban' || activeTab === 'warehouse') && (
            <button
              type="button"
              onClick={() => setSmartScanOpen(true)}
              title="Scan QR Stiker Tiket (Kamera HP / Webcam)"
              className="flex items-center gap-1.5 h-10 md:h-9 px-3 rounded-xl border border-gray-200 bg-white hover:border-black hover:bg-gray-50 text-[13px] font-bold text-black transition active:scale-95"
            >
              <QrCode size={15} />
              <span className="max-sm:hidden">Scan QR</span>
            </button>
          )}

          {/* BRAND — satu dropdown menggantikan deretan tombol */}
          {showBrand && (
            <Dropdown
              label="Pilih brand"
              panelClassName="min-w-[200px]"
              triggerClassName="relative flex items-center gap-2 h-10 md:h-9 px-3 rounded-xl border border-gray-200 bg-white hover:bg-gray-50 text-[13px] font-semibold text-gray-800 transition"
              trigger={(open) => (
                <>
                  <span className="max-w-[84px] sm:max-w-[110px] truncate">{brandLabel}</span>
                  <Chevron open={open} />
                  {brandHasNotif && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-black ring-2 ring-white" />}
                </>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>Brand</MenuLabel>
                  <MenuItem label="Semua Brand" active={activeBrandFilter === 'All'} onClick={() => { pickBrand('All'); close(); }} />
                  {brands.map(b => (
                    <MenuItem
                      key={b.id}
                      label={b.name}
                      active={activeBrandFilter === b.name}
                      badge={checkBrandNotification(b.name) ? 1 : undefined}
                      onClick={() => { pickBrand(b.name); close(); }}
                    />
                  ))}
                </>
              )}
            </Dropdown>
          )}

          {/* AKSI — satu tombol pintas untuk sync Google Sheets & jalan pintas */}
          {(showSyncAction || (unreadCustomerChatsCount > 0 && frontDesk)) && (
            <Dropdown
              label="Aksi"
              panelClassName="w-[300px]"
              triggerClassName="relative flex items-center gap-2 h-10 md:h-9 px-3.5 rounded-xl bg-black text-white text-[13px] font-semibold hover:bg-gray-800 active:scale-95 transition disabled:opacity-50"
              trigger={(open) => (
                <>
                  {isSyncingSheet ? <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : <Zap size={14} />}
                  <span className="max-md:hidden">Aksi</span>
                  <Chevron open={open} />
                </>
              )}
            >
              {(close) => (
                <>
                  {unreadCustomerChatsCount > 0 && (
                    <>
                      <MenuLabel>Pintasan</MenuLabel>
                      <MenuItem icon={MessageSquare} label="Buka chat belum dibalas" hint={`${unreadCustomerChatsCount} tiket menunggu balasan`} onClick={() => { setActiveTab(chatTarget); close(); }} />
                    </>
                  )}
                  {showSyncAction && (
                    <>
                      {unreadCustomerChatsCount > 0 && <MenuDivider />}
                      <MenuLabel>Sinkronisasi Google Sheets</MenuLabel>
                      <div className="px-3 pb-2 space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-xs text-gray-500 font-medium">
                            Berdasarkan
                            <select value={exportDateBasis} onChange={(e) => setExportDateBasis(e.target.value as 'selesai' | 'masuk')} className="mt-1 w-full h-10 md:h-9 px-2 border border-gray-200 bg-white text-sm font-semibold text-gray-800 outline-none focus:border-black">
                              <option value="selesai">Tgl selesai</option>
                              <option value="masuk">Tgl masuk</option>
                            </select>
                          </label>
                          <label className="text-xs text-gray-500 font-medium">
                            Bulan
                            <input type="month" value={exportMonth} onChange={(e) => setExportMonth(e.target.value)} className="mt-1 w-full h-10 md:h-9 px-2 border border-gray-200 bg-white text-sm font-semibold text-gray-800 outline-none focus:border-black" />
                          </label>
                        </div>
                        {exportMonth && (
                          <button type="button" onClick={() => setExportMonth('')} className="text-xs font-semibold text-gray-500 hover:text-black underline underline-offset-2">Reset ke semua waktu</button>
                        )}
                      </div>
                      <MenuItem
                        icon={FileSpreadsheet}
                        label="Sync Google Sheets"
                        hint="Template Laporan 2026 (upsert)"
                        disabled={isSyncingSheet}
                        onClick={() => { close(); openGoogleSheetModal(); }}
                      />
                    </>
                  )}
                </>
              )}
            </Dropdown>
          )}
        </div>
      </header>

      {/* ── KONTEN ── */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative bg-white">
        {activeTab === 'dashboard' && (
          <TicketDashboard
            agent={agent}
            activeBrandFilter={activeBrandFilter}
            setActiveTab={handleSetActiveTab}
            setSelectedChatTicketId={setSelectedChatTicketId}
            brands={brands}
            canAccessOverview={isAfterSales}
            canAccessSummary={canAccessSummaryService}
            canAccessKpi={canAccessKpi}
            canAccessPayment={frontDesk}
            canAccessReports={canAccessReports}
            paidPendingHandoverCount={paidPendingHandoverCount}
            initialSubTab={dashboardSubTab}
          />
        )}
        {activeTab === 'kanban' && <TicketManagement agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={handleSetActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} readOnly={isTicketManagerReadOnly} />}
        {activeTab === 'admin_chat' && <AdminChatRoom agent={agent} activeBrandFilter={activeBrandFilter} selectedChatTicketId={selectedChatTicketId} setActiveTab={handleSetActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />}
        {activeTab === 'area_manager' && (
          <AreaManagerView
            agent={agent}
            tickets={tickets}
            activeBrandFilter={activeBrandFilter}
            setActiveTab={handleSetActiveTab}
            setSelectedChatTicketId={setSelectedChatTicketId}
            defaultDivision={isTechnician && !isAfterSales ? 'TECH' : 'AFTER_SALES'}
          />
        )}
        {activeTab === 'master_archive' && (
          <TicketArchive
            key={`master-${archiveInitialMode}`}
            agent={agent}
            scope="master"
            activeBrandFilter={activeBrandFilter}
            allowMineToggle={techAccess}
            initialFilterMode={archiveInitialMode}
          />
        )}
        {activeTab === 'cs_dashboard' && <CSDashboard agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={handleSetActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />}
        {activeTab === 'settings' && <AdminSettings canAccessSpareparts={canAccessSpareparts} />}
        {activeTab === 'tech_dashboard' && <TechDashboard agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={handleSetActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />}
        {activeTab === 'tech_kanban' && <TechKanban agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={handleSetActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />}
        {activeTab === 'tech_archive' && <TicketArchive agent={agent} scope="tech" activeBrandFilter={activeBrandFilter} />}
        {activeTab === 'warranty' && <WarrantyRequests />}
        {activeTab === 'team_performance' && <TeamPerformance agent={agent} activeBrandFilter={activeBrandFilter} />}
        {activeTab === 'performance' && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#FAFAFA]">
            <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 flex items-center gap-1 overflow-x-auto no-scrollbar">
              {[
                { id: 'team' as const, label: 'Performa Tim', icon: Gauge, show: canAccessTeamPerformance },
                { id: 'cs' as const, label: 'Performa CS Saya', icon: Headset, show: isAfterSales && !canAccessFrontliner },
                { id: 'tech' as const, label: 'Performa Teknisi Saya', icon: ShieldCheck, show: techAccess },
              ].filter(t => t.show).map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setPerfSubTab(t.id)}
                  className={`shrink-0 h-11 px-3 border-b-2 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                    perfSubTab === t.id ? 'border-black text-black' : 'border-transparent text-black/45 hover:text-black'
                  }`}
                >
                  <t.icon size={13} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              {perfSubTab === 'cs' ? (
                <CSDashboard agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={handleSetActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />
              ) : perfSubTab === 'tech' ? (
                <TechDashboard agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={handleSetActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />
              ) : (
                <TeamPerformance agent={agent} activeBrandFilter={activeBrandFilter} />
              )}
            </div>
          </div>
        )}
        {activeTab === 'request_approvals' && <RequestApprovals agent={agent} />}
        {activeTab === 'warehouse' && warehouseAccess && (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#FAFAFA]">
            <div className="shrink-0 bg-white border-b border-black/10 px-4 md:px-6 flex items-center gap-1 overflow-x-auto no-scrollbar">
              {[
                { id: 'approvals' as const, label: 'ACC Sparepart', icon: PackageCheck, badge: pendingPartCount, show: canAccessSparepartApproval },
                { id: 'loans' as const, label: 'Pinjaman Toko', icon: ArrowLeftRight, badge: activeLoanCount, show: true },
                { id: 'catalog' as const, label: 'Katalog & PO Sparepart', icon: Package, badge: 0, show: true },
              ].filter(t => t.show).map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setWarehouseSubTab(t.id)}
                  className={`shrink-0 h-11 px-3 border-b-2 text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                    warehouseSubTab === t.id ? 'border-black text-black' : 'border-transparent text-black/45 hover:text-black'
                  }`}
                >
                  <t.icon size={13} />
                  <span>{t.label}</span>
                  {t.badge > 0 && (
                    <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-black text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                      {t.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              {warehouseSubTab === 'approvals' && canAccessSparepartApproval ? (
                <SparepartApprovals
                  onNavigateToInventory={() => {
                    setPrefillPOSparepart(null);
                    setWarehouseSubTab('catalog');
                  }}
                  onNavigateToCreatePO={sp => {
                    setPrefillPOSparepart(sp);
                    setWarehouseSubTab('catalog');
                  }}
                />
              ) : warehouseSubTab === 'catalog' ? (
                <AdminSettings
                  defaultTab="spareparts"
                  standaloneWarehouseMode={true}
                  canAccessSpareparts={true}
                  prefillPOSparepart={prefillPOSparepart}
                  onClearPrefillPO={() => setPrefillPOSparepart(null)}
                  onNavigate={tab => handleSetActiveTab(tab)}
                />
              ) : (
                <StorePartLoans />
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── HP: tab bawah ── */}
      <nav aria-label="Navigasi Service Center" className="md:hidden shrink-0 flex items-stretch bg-white border-t border-gray-200 pb-[env(safe-area-inset-bottom)]">
        {mobileTabs.map(tab => {
          const active = tab.tabs.includes(activeTab);
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSetActiveTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-[60px] transition-colors ${active ? 'text-black' : 'text-gray-500'}`}
            >
              <span className={`relative w-14 h-7 rounded-full flex items-center justify-center transition-colors ${active ? 'bg-gray-200/80' : ''}`}>
                <tab.icon size={20} strokeWidth={active ? 2.4 : 2} />
                {tab.badge > 0 && (
                  <span className="absolute -top-1 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-black text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white">
                    {tab.badge > 99 ? '99+' : tab.badge}
                  </span>
                )}
              </span>
              <span className={`text-xs truncate max-w-full ${active ? 'font-bold' : 'font-medium'}`}>{tab.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event('admin:open-menu'))}
          className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-[60px] transition-colors ${menuTabActive ? 'text-black' : 'text-gray-500'}`}
        >
          <span className={`relative w-14 h-7 rounded-full flex items-center justify-center transition-colors ${menuTabActive ? 'bg-gray-200/80' : ''}`}>
            <Menu size={20} />
            {pendingPartCount > 0 && <span className="absolute top-0 right-3 w-2.5 h-2.5 rounded-full bg-black ring-2 ring-white" />}
          </span>
          <span className="text-xs font-medium">Menu</span>
        </button>
      </nav>

      {/* ── MODAL SYNC GOOGLE SHEETS ── */}
      {gsheetModalOpen && (
        <div className="fixed inset-0 z-[130] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl border border-gray-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <FileSpreadsheet size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-black text-black">Sync ke Google Sheets</h3>
                  <p className="text-xs text-gray-500">Format template Laporan Service Bose 2026 (38 kolom)</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Tutup"
                onClick={() => setGsheetModalOpen(false)}
                className="w-8 h-8 rounded-lg text-gray-400 hover:text-black hover:bg-gray-100 flex items-center justify-center"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="rounded-xl bg-gray-50 border border-gray-200 p-3 flex items-center justify-between gap-2">
                <div>
                  <span className="text-gray-500 block">Filter Aktif</span>
                  <span className="font-bold text-black">
                    {brandLabel} · {exportPeriodText} ({exportDateBasis === 'selesai' ? 'Tgl selesai' : 'Tgl masuk'})
                  </span>
                </div>
                <a
                  href={`https://docs.google.com/spreadsheets/d/${gsheetSpreadsheetId || '10cKixBp9BbxO1CftQKwqzbMk_A0mTBR-TZhRKAlkQZA'}/edit${gsheetStatus?.defaultGid ? `#gid=${gsheetStatus.defaultGid}` : ''}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-gray-200 font-bold text-gray-700 hover:text-black shrink-0"
                >
                  Buka Sheet <ExternalLink size={12} />
                </a>
              </div>

              <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-900 flex items-center justify-between gap-2">
                <span>
                  <b>Auto-Sync Aktif:</b> tiap hari jam <b>23:00 WIB</b> (khusus delta tiket berubah · Tgl masuk).
                </span>
                {gsheetStatus?.lastAutoSyncAt && (
                  <span className="text-emerald-700 font-semibold shrink-0">
                    Terakhir: {new Date(gsheetStatus.lastAutoSyncAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">Spreadsheet ID</label>
                <input
                  type="text"
                  value={gsheetSpreadsheetId}
                  onChange={e => setGsheetSpreadsheetId(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl font-mono text-xs focus:outline-none focus:border-black"
                />
              </div>

              <div>
                <label className="block font-bold text-gray-700 mb-1">Nama Tab Tujuan (opsional)</label>
                <input
                  type="text"
                  value={gsheetSheetTitle}
                  onChange={e => setGsheetSheetTitle(e.target.value)}
                  placeholder={exportMonth ? "Kosongkan = otomatis buat/isi tab bulan (mis. Okt'26, Nov'26)" : 'Kosongkan = isi tab "Data Service App"'}
                  className="w-full px-3 py-2 border border-gray-200 rounded-xl text-xs focus:outline-none focus:border-black"
                />
                <p className="text-[11px] text-gray-500 mt-1">
                  Mode <b>upsert</b> via Ticket ID: tiket lama diperbarui, tiket baru ditambahkan di bawah tanpa menimpa catatan manual.
                </p>
              </div>

              {gsheetStatus && !gsheetStatus.configured && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-800 space-y-1">
                  <p className="font-bold">Kredensial Service Account belum tersedia</p>
                  <p className="text-[11px]">
                    Tambahkan <code>GOOGLE_SHEETS_CLIENT_EMAIL</code> &amp; <code>GOOGLE_SHEETS_PRIVATE_KEY</code> (atau gunakan Service Account Firebase/GA4 yang sudah ada) di environment server.
                  </p>
                </div>
              )}

              {gsheetStatus?.clientEmail && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-1.5">
                  <p className="font-bold text-amber-900">Akses Google Sheet (Wajib Share Editor):</p>
                  <div className="flex items-center justify-between gap-2 bg-white border border-amber-200 rounded-lg px-2.5 py-1.5">
                    <span className="font-mono text-[11px] text-gray-800 truncate">{gsheetStatus.clientEmail}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(gsheetStatus.clientEmail || '');
                        toast.success('Email Service Account disalin!');
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 hover:text-black shrink-0"
                    >
                      <Copy size={11} /> Salin
                    </button>
                  </div>
                  <p className="text-[11px] text-amber-800">
                    Bagikan spreadsheet target sebagai <b>Editor</b> ke email di atas dan pastikan <b>Google Sheets API</b> aktif di Google Cloud Console.
                  </p>
                </div>
              )}

              {gsheetResult && (
                <div className={`rounded-xl border p-3 ${gsheetResult.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
                  {gsheetResult.ok ? (
                    <p className="font-bold">
                      Berhasil sync {gsheetResult.totalSynced} tiket ke tab &ldquo;{gsheetResult.sheetTitle}&rdquo; ({gsheetResult.insertedCount} baru, {gsheetResult.updatedCount} diperbarui).
                    </p>
                  ) : (
                    <p className="font-semibold leading-relaxed">{gsheetResult.error}</p>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-gray-100 bg-gray-50/70 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setGsheetModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-bold text-gray-700 hover:bg-gray-50"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleSyncGoogleSheets}
                disabled={isSyncingSheet || !gsheetSpreadsheetId.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-black text-white text-xs font-bold hover:bg-gray-800 disabled:opacity-50"
              >
                <RefreshCw size={13} className={isSyncingSheet ? 'animate-spin' : ''} />
                {isSyncingSheet ? 'Menyinkronkan...' : 'Sync Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      <SmartScanModal
        isOpen={smartScanOpen}
        onClose={() => setSmartScanOpen(false)}
        agent={agent}
        tickets={tickets}
        onOpenTicketProcess={(tk) => setScannedProcessTicket(tk)}
        onOpenChat={(tk) => {
          setSelectedChatTicketId(tk.id);
          handleSetActiveTab('admin_chat');
        }}
        onNavigateTab={(tab) => handleSetActiveTab(tab)}
      />

      <ProcessTicketModal
        ticket={scannedProcessTicket}
        agent={agent}
        workspaceScope={isTechnician ? 'tech' : 'frontdesk'}
        readOnly={isTicketManagerReadOnly}
        onClose={() => setScannedProcessTicket(null)}
        onOpenChat={(tk) => {
          setScannedProcessTicket(null);
          setSelectedChatTicketId(tk.id);
          handleSetActiveTab('admin_chat');
        }}
      />
    </div>
  );
}
