"use client";

import { Suspense, useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { db, auth } from "@/lib/firebase";
import { onAuthStateChanged } from 'firebase/auth';
import { collection, onSnapshot, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { exportUnifiedTicketsExcel } from '@/lib/ticketExportHelper';
import { invoiceMonthKey } from '@/lib/serviceBilling';

// IMPORT KOMPONEN TAB
import TicketDashboard from '@/components/service-admin/TicketDashboard';
import TicketManagement from '@/components/service-admin/TicketManagement';
import TechDashboard from '@/components/service-admin/TechDashboard';
import TechKanban from '@/components/service-admin/TechKanban';
import TicketArchive from '@/components/service-admin/TicketArchive';
import AdminChatRoom from '@/components/service-admin/AdminChatRoom';
import AdminSettings from '@/components/service-admin/AdminSettings';
import WarrantyRequests from '@/components/service-admin/WarrantyRequests';
import TeamPerformance from '@/components/service-admin/TeamPerformance';
import RequestApprovals from '@/components/service-admin/RequestApprovals';
import SparepartApprovals from '@/components/service-admin/SparepartApprovals';
import StorePartLoans from '@/components/service-admin/StorePartLoans';

import { LayoutDashboard, Kanban, ShieldCheck, Wrench, Archive, MessageSquare, Settings, BadgeCheck, ChevronLeft, ChevronRight, Gauge, ClipboardCheck, Download, CalendarDays, PackageCheck, Package, Menu, X, ArrowLeftRight } from 'lucide-react';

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
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  useEffect(() => setMobileNavOpen(false), [activeTab]);
  
  const [brands, setBrands] = useState<any[]>([]);
  const [tickets, setTickets] = useState<any[]>([]);
  
  const [activeBrandFilter, setActiveBrandFilter] = useState('All');
  const [selectedChatTicketId, setSelectedChatTicketId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportMonth, setExportMonth] = useState('');
  // Basis periode export: 'selesai' = bulan unit selesai diperbaiki / dibatalkan (sama
  // dengan bulan di nomor invoice), 'masuk' = bulan tiket dibuat (laporan unit masuk).
  const [exportDateBasis, setExportDateBasis] = useState<'selesai' | 'masuk'>('selesai');
  // [+] Panel kiri bisa diciutkan — berguna di monitor kecil (resepsionis) biar konten kanan lebih lega
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => typeof window !== 'undefined' && localStorage.getItem('serviceSidebarCollapsed') === 'true');
  const toggleSidebar = () => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      localStorage.setItem('serviceSidebarCollapsed', String(next));
      return next;
    });
  };

  // 2. PENENTUAN ROLE (Aman dari null dengan optional chaining '?')
  const isTechnician = agent?.role === 'TECH';
  const isAfterSales = agent?.role === 'AFTER_SALES' || agent?.role === 'SUPERADMIN';
  const isRetailAdmin = agent?.role === 'ADMIN';

  // Permission granular — fallback ke role jika permissions belum diset
  const canAccessSpareparts = agent?.permissions
    ? !!agent.permissions.spareparts
    : ['SUPERADMIN', 'ADMIN', 'TECH'].includes(agent?.role);

  // FIX: `permissions.techwork` udah bisa di-toggle dari Directory & Authorities
  // (mis. buat kasih staff After Sales akses ke Tech Workspace), tapi tab-nya
  // sebelumnya digerbang HARDCODE ke `isTechnician` doang — permission yang
  // udah di-ON-in nggak pernah dibaca sama sekali, jadi tab-nya tetap nggak
  // muncul. Sekarang ngikutin pola permission lain di file ini: fallback ke
  // role TECH kalau permissions belum pernah diset (staff lama).
  const canAccessTechWorkspace = agent?.permissions ? !!agent.permissions.techwork : isTechnician;

  // Modul lintas-role buat atasan liat performa staff After Sales & Teknisi lain —
  // murni permission manual, nggak ada fallback role (harus di-ON-in eksplisit di Directory & Authorities).
  const canAccessTeamPerformance = agent?.role === 'SUPERADMIN' || !!agent?.permissions?.teamPerformance;

  // Daftar terpusat "Request Ambil Duluan" — Superadmin selalu punya akses, atau staff dengan izin eksplisit.
  const canAccessRequestApprovals = agent?.role === 'SUPERADMIN' || !!agent?.permissions?.requestApprovals;

  // Warehouse sparepart — ACC part dari teknisi & request toko. Superadmin selalu punya akses,
  // atau staff yang dicentang izinnya (Users & Staff → "ACC Sparepart (Warehouse)").
  const canAccessSparepartApproval = agent?.role === 'SUPERADMIN' || !!agent?.permissions?.sparepartApproval;
  const [pendingPartCount, setPendingPartCount] = useState(0);
  const [activeLoanCount, setActiveLoanCount] = useState(0);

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

  // Frontliner (Staff Retail/After Sales yang cuma jaga Front Desk) — permission
  // manual, nggak ada fallback role. Checkbox ini SELALU berlaku begitu di-ON-in di
  // Directory & Authorities, nggak peduli role dasarnya — biar admin bisa "downgrade"
  // Staff Retail/After Sales tertentu ke Ticket Manager MODE LIHAT SAJA (cek status +
  // bikin Walk-In, tapi nggak bisa chat/ubah status), atau kasih akses ke role lain
  // yang tadinya belum punya akses Ticket Manager sama sekali.
  const canAccessFrontliner = agent?.permissions ? !!agent.permissions.frontliner : false;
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
    
    const unsubTickets = onSnapshot(
      query(collection(db, 'tickets'), where('status', 'not-in', ['Closed', 'Cancelled'])),
      snap => { setTickets(snap.docs.map(d => ({ id: d.id, ...d.data() }))); },
      (err) => console.warn("Supressed ticket sync:", err.message)
    );

    return () => { unsubBrands(); unsubTickets(); };
  }, [agent]);

  // 5. EFFECT 3: DEFAULT TAB HANDLING
  useEffect(() => {
    if (agent) {
      if (isTechnician) setActiveTab('tech_kanban');
      else if (isRetailAdmin || isTicketManagerReadOnly) setActiveTab('kanban');
      else setActiveTab('dashboard');
    }
  }, [agent, isTechnician, isRetailAdmin, isTicketManagerReadOnly]);

  // Dari tombol "Buka di Chat Room" di panel notifikasi (layout admin).
  useEffect(() => {
    if (!agent || !chatTicketParam) return;
    setSelectedChatTicketId(chatTicketParam);
    setActiveTab('admin_chat');
    router.replace('/admin9726/service');
  }, [agent, chatTicketParam, router]);

  const checkBrandNotification = (brandName: string) => {
    return tickets.some(t =>
      t.brand === brandName &&
      (t.unreadAdmin || t.status === 'Consultation' || t.status === 'In Queue')
    );
  };

  // [+] Item nav sidebar — otomatis icon-only pas sidebarCollapsed aktif
  const SidebarLink = ({ active, onClick, icon: Icon, label, variant = 'default', badge }: { active: boolean; onClick: () => void; icon: any; label: string; variant?: 'default' | 'tech'; badge?: number }) => {
    const activeClasses = variant === 'tech' ? 'bg-blue-600 text-white shadow-xs' : 'bg-black text-white shadow-xs';
    const inactiveClasses = variant === 'tech' ? 'text-gray-500 hover:bg-blue-50 hover:text-blue-700' : 'text-gray-500 hover:bg-gray-100 hover:text-black';
    return (
      <button
        onClick={onClick}
        title={label}
        className={`w-full flex items-center gap-2.5 py-2.5 rounded-xl text-xs font-bold transition-all max-md:px-3.5 max-md:py-3.5 max-md:text-sm ${sidebarCollapsed ? 'md:justify-center md:px-0' : 'px-3.5'} ${active ? activeClasses : inactiveClasses}`}
      >
        <Icon size={16} className="shrink-0" />
        <span className={`truncate flex-1 text-left ${sidebarCollapsed ? 'md:hidden' : ''}`}>{label}</span>
        {badge !== undefined && badge > 0 && (
          <span className={`ml-auto ${sidebarCollapsed ? 'md:hidden' : ''} bg-rose-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full`}>
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </button>
    );
  };

  const formatMonthLabel = (monthKey: string) => {
    if (!monthKey) return 'Semua Waktu';
    const [year, month] = monthKey.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString('id-ID', { month: 'short', year: 'numeric' });
  };

  const handleGlobalExportExcel = async () => {
    setIsExporting(true);
    const monthText = exportMonth ? ` (${formatMonthLabel(exportMonth)})` : ' (Semua Waktu)';
    const toastId = toast.loading(`Menyiapkan data tiket ${activeBrandFilter === 'All' ? 'Semua Brand' : activeBrandFilter}${monthText}...`);
    try {
      const q = query(collection(db, "tickets"));
      const snapshot = await getDocs(q);
      let data = snapshot.docs.map(document => ({ id: document.id, ...document.data() as any }));

      // 1. Filter Brand aktif
      if (activeBrandFilter !== 'All') {
        data = data.filter(t => t.brand === activeBrandFilter);
      }

      // 2. Filter Bulan jika dipilih
      if (exportMonth && exportDateBasis === 'selesai') {
        data = data.filter(t => invoiceMonthKey(t) === exportMonth);
      } else if (exportMonth) {
        data = data.filter(t => {
          const d = t.createdAt || t.updatedAt;
          if (!d) return false;
          const dt = d?.toDate ? d.toDate() : new Date(d);
          if (isNaN(dt.getTime())) return false;
          const ticketMonthStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
          return ticketMonthStr === exportMonth;
        });
      }

      if (data.length === 0) {
        toast.error(`Tidak ada data tiket untuk ${activeBrandFilter === 'All' ? 'Semua Brand' : activeBrandFilter}${monthText}.`, { id: toastId });
        return;
      }

      data.sort((a, b) => {
        const getMs = (item: any) => {
          if (item.createdAt?.toMillis) return item.createdAt.toMillis();
          if (item.createdAt) {
            const ms = new Date(item.createdAt).getTime();
            if (!isNaN(ms)) return ms;
          }
          if (item.updatedAt?.toMillis) return item.updatedAt.toMillis();
          if (item.updatedAt) {
            const ms = new Date(item.updatedAt).getTime();
            if (!isNaN(ms)) return ms;
          }
          return 0;
        };
        return getMs(b) - getMs(a);
      });

      const brandLabel = activeBrandFilter === 'All' ? 'Semua_Brand' : activeBrandFilter;
      const monthLabel = exportMonth ? `${exportMonth}_${exportDateBasis === 'selesai' ? 'Selesai' : 'Masuk'}` : 'Semua_Waktu';
      const fileName = `Laporan_Service_${brandLabel}_${monthLabel}.xlsx`;

      exportUnifiedTicketsExcel({
        tickets: data,
        fileName,
        sheetName: "Detail Tiket Service"
      });

      toast.success(`${data.length} tiket (${brandLabel} · ${exportMonth ? formatMonthLabel(exportMonth) : 'Semua Waktu'}) berhasil diexport ke Excel!`, { id: toastId });
    } catch (error: any) {
      console.error("Export error:", error);
      toast.error("Gagal export Excel: " + (error?.message || "Terjadi kesalahan"), { id: toastId });
    } finally {
      setIsExporting(false);
    }
  };

  // ===============================================================
  // 6. KONDISI RENDER (if loading / if !agent) WAJIB DI BAWAH HOOKS
  // ===============================================================
  if (loading) return <div className="h-[80vh] flex items-center justify-center bg-gray-50"><div className="w-8 h-8 border-4 border-slate-300 border-t-black rounded-full animate-spin"></div></div>;

  if (!agent) return <div className="h-[80vh] flex items-center justify-center font-bold">Akses Ditolak.</div>;

  const unreadCustomerChatsCount = tickets.filter(t => t.unreadAdmin).length;
  const techUnreadChatsCount = tickets.filter(t => t.unreadAdmin && (t.agentEmail === agent?.email || !t.agentEmail)).length;

  // Tab bawah di HP: maksimal 4 menu utama sesuai akses, plus tombol Menu.
  const mobileTabs = [
    { id: 'kanban', tabs: ['kanban'], label: 'Manager', icon: Kanban, badge: unreadCustomerChatsCount, show: isAfterSales || isRetailAdmin || canAccessFrontliner },
    { id: 'tech_kanban', tabs: ['tech_kanban'], label: 'Workspace', icon: Wrench, badge: techUnreadChatsCount, show: canAccessTechWorkspace || agent?.role === 'SUPERADMIN' },
    { id: 'admin_chat', tabs: ['admin_chat'], label: 'Chat', icon: MessageSquare, badge: unreadCustomerChatsCount, show: isAfterSales && !canAccessFrontliner },
    { id: 'dashboard', tabs: ['dashboard'], label: 'Dashboard', icon: LayoutDashboard, badge: 0, show: isAfterSales },
    { id: isTechnician ? 'tech_archive' : 'master_archive', tabs: ['master_archive', 'tech_archive'], label: 'Arsip', icon: Archive, badge: 0, show: true },
  ].filter(t => t.show).slice(0, 4);
  const menuTabActive = !mobileTabs.some(t => t.tabs.includes(activeTab));

  return (
    <div className="svc-mobile flex flex-col h-[calc(100dvh-56px)] md:h-[calc(100vh-32px)] max-md:-mt-2 max-md:-ml-3 max-md:-mr-2.5 max-md:-mb-2.5 sm:max-md:-mx-4 sm:max-md:-mb-4 bg-white md:border md:border-gray-200/80 md:rounded-2xl md:shadow-xs overflow-hidden font-sans">
      <div className="flex flex-1 min-h-0 overflow-hidden">
        
        {/* SUB-SIDEBAR UNTUK SERVICE CENTER (Desktop: Sidebar, Mobile: Bottom Sheet dengan backdrop) */}
        {mobileNavOpen && (
          <div
            className="md:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
            onClick={() => setMobileNavOpen(false)}
          />
        )}
        <div className={`${sidebarCollapsed ? 'md:w-16' : 'md:w-60'} max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[85dvh] max-md:rounded-t-3xl max-md:z-50 ${mobileNavOpen ? 'max-md:translate-y-0' : 'max-md:translate-y-full max-md:invisible'} bg-white md:bg-gray-50 md:border-r border-gray-200/80 flex flex-col z-10 shrink-0 transition-all duration-300 shadow-2xl md:shadow-none`}>
          {/* Header Mobile Drawer */}
          <div className="md:hidden pl-5 pr-3 pt-3.5 pb-1 flex items-center justify-between shrink-0">
            <span className="text-base font-bold text-black">Menu Service Center</span>
            <button
              onClick={() => setMobileNavOpen(false)}
              aria-label="Tutup menu"
              className="w-10 h-10 rounded-full flex items-center justify-center text-gray-500 active:bg-gray-100 transition"
            >
              <X size={20} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 max-md:px-3 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-1 custom-scrollbar">

            {/* Tombol ciutkan panel hanya ada di desktop */}
            <div className="hidden md:block">
              <button
                onClick={toggleSidebar}
                title={sidebarCollapsed ? 'Perluas panel' : 'Ciutkan panel'}
                className={`w-full flex items-center gap-2.5 py-2 mb-2 rounded-xl text-[10px] font-black uppercase tracking-widest text-gray-400 hover:bg-gray-200/80 hover:text-black transition-all ${sidebarCollapsed ? 'justify-center px-0' : 'px-3.5'}`}
              >
                {sidebarCollapsed ? <ChevronRight size={15}/> : <ChevronLeft size={15}/>}
                {!sidebarCollapsed && <span>Ciutkan Panel</span>}
              </button>
            </div>

            {(isAfterSales || isRetailAdmin || canAccessFrontliner) && (
              <>
                <p className={`text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-2 ml-1 ${sidebarCollapsed ? 'md:hidden' : ''}`}>Front Desk & CS</p>
                {isAfterSales && (
                  <SidebarLink active={activeTab === 'dashboard'} onClick={() => setActiveTab('dashboard')} icon={LayoutDashboard} label="Master Dashboard" />
                )}
                <SidebarLink active={activeTab === 'kanban'} onClick={() => setActiveTab('kanban')} icon={Kanban} label={isTicketManagerReadOnly ? 'Ticket Manager (Lihat)' : 'Ticket Manager'} badge={unreadCustomerChatsCount} />
                {isAfterSales && (
                  <>
                    {!canAccessFrontliner && <SidebarLink active={activeTab === 'admin_chat'} onClick={() => setActiveTab('admin_chat')} icon={MessageSquare} label="Admin Chat Room" badge={unreadCustomerChatsCount} />}
                    <SidebarLink active={activeTab === 'master_archive'} onClick={() => setActiveTab('master_archive')} icon={Archive} label="Master Archive" />
                    <SidebarLink active={activeTab === 'warranty'} onClick={() => setActiveTab('warranty')} icon={BadgeCheck} label="Warranty Requests" />

                    <p className={`text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-6 ml-1 ${sidebarCollapsed ? 'md:hidden' : ''}`}>System & Data</p>
                    <SidebarLink active={activeTab === 'settings'} onClick={() => setActiveTab('settings')} icon={Settings} label="System Settings" />
                  </>
                )}
              </>
            )}

            {(canAccessTechWorkspace || agent.role === 'SUPERADMIN') && (
              <>
                <p className={`text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-6 ml-1 ${sidebarCollapsed ? 'md:hidden' : ''}`}>Technician Area</p>
                <SidebarLink variant="tech" active={activeTab === 'tech_dashboard'} onClick={() => setActiveTab('tech_dashboard')} icon={ShieldCheck} label="My Performance" />
                <SidebarLink variant="tech" active={activeTab === 'tech_kanban'} onClick={() => setActiveTab('tech_kanban')} icon={Wrench} label="Workspace" badge={techUnreadChatsCount} />
                <SidebarLink variant="tech" active={activeTab === 'tech_archive'} onClick={() => setActiveTab('tech_archive')} icon={Archive} label="My Archive" />
              </>
            )}

            {(canAccessTeamPerformance || canAccessRequestApprovals || canAccessSparepartApproval) && (
              <>
                <p className={`text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-6 ml-1 ${sidebarCollapsed ? 'md:hidden' : ''}`}>Cross-Team</p>
                {canAccessTeamPerformance && (
                  <SidebarLink active={activeTab === 'team_performance'} onClick={() => setActiveTab('team_performance')} icon={Gauge} label="Team Performance" />
                )}
                {canAccessRequestApprovals && (
                  <SidebarLink active={activeTab === 'request_approvals'} onClick={() => setActiveTab('request_approvals')} icon={ClipboardCheck} label="Approval Ambil Tiket" />
                )}
                {canAccessSparepartApproval && (
                  <SidebarLink active={activeTab === 'sparepart_approvals'} onClick={() => setActiveTab('sparepart_approvals')} icon={PackageCheck} label="ACC Sparepart" badge={pendingPartCount} />
                )}
                {(canAccessSparepartApproval || canAccessSpareparts) && (
                  <>
                    <SidebarLink active={activeTab === 'store_part_loans'} onClick={() => setActiveTab('store_part_loans')} icon={ArrowLeftRight} label="Pinjaman Toko" badge={activeLoanCount} />
                    <SidebarLink active={activeTab === 'warehouse_inventory'} onClick={() => setActiveTab('warehouse_inventory')} icon={Package} label="Katalog Sparepart" />
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* KONTEN UTAMA KANAN */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden relative bg-white">
          
          {/* SUB-HEADER UTAMA (Brand Scope, Notif Chat, Export) */}
          <div className="bg-white border-b border-gray-100 px-3 md:px-5 py-2 flex items-center justify-between shrink-0 z-10 gap-2 max-md:pb-0 max-md:border-b-0">
             <div className="flex items-center gap-2 shrink-0">
                <span className="max-md:hidden text-[9px] font-bold text-gray-400 uppercase tracking-widest bg-gray-50 px-2.5 py-1.5 rounded-lg border border-gray-100 shrink-0">
                  Brand Scope:
                </span>
                
                <div className="flex bg-gray-100/80 p-0.5 rounded-xl shrink-0 border border-gray-200/60">
                   <button 
                      onClick={() => { setActiveBrandFilter('All'); localStorage.setItem('globalBrandFilter', 'All'); }} 
                      className={`px-3 md:px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${activeBrandFilter === 'All' ? 'bg-black text-white shadow-xs' : 'text-gray-500 hover:text-black hover:bg-white/80'}`}
                   >
                      Semua
                   </button>
                   {brands.map(b => {
                     const hasNotif = checkBrandNotification(b.name);
                     return (
                       <button 
                          key={b.id}
                          onClick={() => { setActiveBrandFilter(b.name); localStorage.setItem('globalBrandFilter', b.name); }} 
                          className={`relative px-3 md:px-4 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${activeBrandFilter === b.name ? 'bg-black text-white shadow-xs' : 'text-gray-500 hover:text-black hover:bg-white/80'}`}
                       >
                          {b.name}
                          {hasNotif && (
                            <span className="relative flex h-2 w-2">
                              <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
                            </span>
                          )}
                       </button>
                     );
                   })}
                </div>
             </div>

             <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                {unreadCustomerChatsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab(isTechnician ? 'tech_kanban' : isAfterSales && !canAccessFrontliner ? 'admin_chat' : 'kanban')}
                    className="max-md:hidden flex items-center gap-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200/80 px-2.5 md:px-3 py-1.5 rounded-xl transition shrink-0"
                    title="Buka daftar chat pelanggan"
                  >
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
                    </span>
                    <span className="text-[10px] font-black text-rose-700 uppercase tracking-wider">
                      {unreadCustomerChatsCount} <span className="max-sm:hidden">Chat</span>
                    </span>
                  </button>
                )}

                {/* Halaman Arsip punya filter & export sendiri, biar nggak ada dua filter bulan yang beda. */}
                {(isAfterSales || isRetailAdmin || canAccessFrontliner) && !['master_archive', 'tech_archive'].includes(activeTab) && (
                  <div className="flex items-center gap-1 bg-gray-50 border border-gray-200/80 rounded-xl p-0.5 shadow-2xs">
                    <div className="max-md:hidden flex items-center gap-1.5 px-2 py-1" title="Filter Bulan Export (Kosongkan untuk Semua Waktu)">
                      <CalendarDays size={13} className="text-gray-400 shrink-0" />
                      <select
                        value={exportDateBasis}
                        onChange={(e) => setExportDateBasis(e.target.value as 'selesai' | 'masuk')}
                        className="bg-transparent text-[11px] font-bold text-gray-700 outline-none cursor-pointer"
                        title="Periode berdasarkan tanggal selesai (sesuai invoice) atau tanggal masuk"
                      >
                        <option value="selesai">Tgl Selesai</option>
                        <option value="masuk">Tgl Masuk</option>
                      </select>
                      <input
                        type="month"
                        value={exportMonth}
                        onChange={(e) => setExportMonth(e.target.value)}
                        className="bg-transparent text-[11px] font-bold text-gray-700 outline-none cursor-pointer"
                        title="Pilih Bulan Export"
                      />
                      {exportMonth && (
                        <button
                          type="button"
                          onClick={() => setExportMonth('')}
                          title="Reset ke Semua Waktu"
                          className="text-[10px] text-gray-400 hover:text-black font-bold px-1"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleGlobalExportExcel}
                      disabled={isExporting}
                      title={`Export data tiket ${activeBrandFilter === 'All' ? 'semua brand' : activeBrandFilter} ${exportMonth ? `periode ${formatMonthLabel(exportMonth)}` : '(semua waktu)'} ke Excel`}
                      className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white px-2.5 md:px-3 py-1.5 rounded-lg text-xs font-bold transition-all shadow-xs shrink-0 disabled:opacity-50 cursor-pointer"
                    >
                      <Download size={13} />
                      <span className="max-sm:hidden">Export Excel {activeBrandFilter !== 'All' ? `(${activeBrandFilter})` : '(Semua)'}</span>
                    </button>
                  </div>
                )}
             </div>
          </div>

          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {activeTab === 'dashboard' && <TicketDashboard agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={setActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />}
            {activeTab === 'kanban' && <TicketManagement agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={setActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} readOnly={isTicketManagerReadOnly} />}
            {activeTab === 'admin_chat' && <AdminChatRoom agent={agent} activeBrandFilter={activeBrandFilter} selectedChatTicketId={selectedChatTicketId} setActiveTab={setActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />}
            {activeTab === 'master_archive' && <TicketArchive agent={agent} scope="master" activeBrandFilter={activeBrandFilter} />}
            {activeTab === 'settings' && <AdminSettings canAccessSpareparts={canAccessSpareparts} />} 
            {activeTab === 'tech_dashboard' && <TechDashboard agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={setActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />}
            {activeTab === 'tech_kanban' && <TechKanban agent={agent} activeBrandFilter={activeBrandFilter} setActiveTab={setActiveTab} setSelectedChatTicketId={setSelectedChatTicketId} />}
            {activeTab === 'tech_archive' && <TicketArchive agent={agent} scope="tech" activeBrandFilter={activeBrandFilter} />}
            {activeTab === 'warranty' && <WarrantyRequests />}
            {activeTab === 'team_performance' && <TeamPerformance agent={agent} activeBrandFilter={activeBrandFilter} />}
            {activeTab === 'request_approvals' && <RequestApprovals agent={agent} />}
            {activeTab === 'sparepart_approvals' && canAccessSparepartApproval && (
              <SparepartApprovals onNavigateToInventory={() => setActiveTab('warehouse_inventory')} />
            )}
            {activeTab === 'store_part_loans' && (canAccessSpareparts || canAccessSparepartApproval) && (
              <StorePartLoans />
            )}
            {activeTab === 'warehouse_inventory' && (canAccessSpareparts || canAccessSparepartApproval) && (
              <AdminSettings defaultTab="spareparts" standaloneWarehouseMode={true} canAccessSpareparts={true} onNavigate={tab => setActiveTab(tab)} />
            )}
          </div>
        </div>
      </div>

      {/* TAB BAR BAWAH (HP) — menu utama dalam jangkauan jempol, sisanya di sheet Menu */}
      <nav aria-label="Navigasi Service Center" className="md:hidden shrink-0 flex items-stretch bg-white border-t border-gray-200 pb-[env(safe-area-inset-bottom)]">
        {mobileTabs.map(tab => {
          const active = tab.tabs.includes(activeTab);
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-[60px] transition-colors ${active ? 'text-black' : 'text-gray-500'}`}
            >
              <span className={`relative w-14 h-7 rounded-full flex items-center justify-center transition-colors ${active ? 'bg-gray-200/80' : ''}`}>
                <tab.icon size={20} strokeWidth={active ? 2.4 : 2} />
                {tab.badge > 0 && (
                  <span className="absolute -top-1 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white">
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
          onClick={() => setMobileNavOpen(true)}
          className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 h-[60px] transition-colors ${menuTabActive || mobileNavOpen ? 'text-black' : 'text-gray-500'}`}
        >
          <span className={`relative w-14 h-7 rounded-full flex items-center justify-center transition-colors ${menuTabActive || mobileNavOpen ? 'bg-gray-200/80' : ''}`}>
            <Menu size={20} />
            {pendingPartCount > 0 && <span className="absolute top-0 right-3 w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-white" />}
          </span>
          <span className="text-xs font-medium">Menu</span>
        </button>
      </nav>
    </div>
  );
}