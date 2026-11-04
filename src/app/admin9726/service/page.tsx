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

import { LayoutDashboard, Kanban, ShieldCheck, Wrench, Archive, MessageSquare, Settings, BadgeCheck, ChevronLeft, ChevronRight, Gauge, ClipboardCheck, Download, CalendarDays, PackageCheck, Menu, X } from 'lucide-react';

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
  const canAccessTeamPerformance = agent?.permissions ? !!agent.permissions.teamPerformance : agent?.role === 'SUPERADMIN';

  // Daftar terpusat "Request Ambil Duluan" — sama-sama permission manual, nggak ada
  // fallback role, biar cuma staff yang eksplisit dikasih akses yang bisa lihat.
  const canAccessRequestApprovals = agent?.permissions ? !!agent.permissions.requestApprovals : agent?.role === 'SUPERADMIN';

  // Warehouse sparepart — ACC part dari teknisi & request toko. Permission manual
  // (Users & Staff → "ACC Sparepart (Warehouse)"), fallback cuma SUPERADMIN.
  const canAccessSparepartApproval = agent?.permissions ? !!agent.permissions.sparepartApproval : agent?.role === 'SUPERADMIN';
  const [pendingPartCount, setPendingPartCount] = useState(0);
  useEffect(() => {
    if (!canAccessSparepartApproval) return;
    let ticketCount = 0, storeCount = 0;
    const noop = () => {};
    const u1 = onSnapshot(query(collection(db, 'tickets'), where('partApprovalPending', '==', true)), snap => { ticketCount = snap.size; setPendingPartCount(ticketCount + storeCount); }, noop);
    const u2 = onSnapshot(query(collection(db, 'store_part_requests'), where('status', '==', 'PENDING')), snap => { storeCount = snap.size; setPendingPartCount(ticketCount + storeCount); }, noop);
    return () => { u1(); u2(); };
  }, [canAccessSparepartApproval]);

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
        className={`w-full flex items-center gap-2.5 py-2.5 rounded-xl text-xs font-bold transition-all ${sidebarCollapsed ? 'justify-center px-0' : 'px-3.5'} ${active ? activeClasses : inactiveClasses}`}
      >
        <Icon size={16} className="shrink-0" />
        {!sidebarCollapsed && <span className="truncate flex-1 text-left">{label}</span>}
        {!sidebarCollapsed && badge !== undefined && badge > 0 && (
          <span className="ml-auto bg-rose-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full">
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

  return (
    <div className="flex flex-col h-[calc(100dvh-76px)] md:h-[calc(100vh-32px)] bg-white border border-gray-200/80 rounded-2xl shadow-xs overflow-hidden font-sans">
      <div className="flex flex-1 overflow-hidden">
        
        {/* SUB-SIDEBAR UNTUK SERVICE CENTER (Desktop: Sidebar, Mobile: Full Drawer dengan backdrop) */}
        {mobileNavOpen && (
          <div
            className="md:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
            onClick={() => setMobileNavOpen(false)}
          />
        )}
        <div className={`${sidebarCollapsed ? 'md:w-16' : 'md:w-60'} max-md:w-72 max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 ${mobileNavOpen ? 'max-md:translate-x-0' : 'max-md:-translate-x-full'} bg-white md:bg-gray-50 border-r border-gray-200/80 flex flex-col z-10 shrink-0 transition-transform md:transition-all duration-300 shadow-2xl md:shadow-none`}>
          {/* Header Mobile Drawer */}
          <div className="md:hidden px-4 py-3.5 border-b border-gray-100 flex items-center justify-between bg-gray-50 shrink-0">
            <div className="flex items-center gap-2">
              <Wrench size={16} className="text-black" />
              <span className="text-xs font-black uppercase tracking-wider text-black">Menu Service Center</span>
            </div>
            <button
              onClick={() => setMobileNavOpen(false)}
              className="w-8 h-8 rounded-xl bg-gray-200/60 flex items-center justify-center text-gray-500 hover:text-black transition"
            >
              <X size={15} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1 custom-scrollbar">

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
                {!sidebarCollapsed && <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-2 ml-1">Front Desk & CS</p>}
                {isAfterSales && (
                  <SidebarLink active={activeTab === 'dashboard'} onClick={() => setActiveTab('dashboard')} icon={LayoutDashboard} label="Master Dashboard" />
                )}
                <SidebarLink active={activeTab === 'kanban'} onClick={() => setActiveTab('kanban')} icon={Kanban} label={isTicketManagerReadOnly ? 'Ticket Manager (Lihat)' : 'Ticket Manager'} badge={unreadCustomerChatsCount} />
                {isAfterSales && (
                  <>
                    {!canAccessFrontliner && <SidebarLink active={activeTab === 'admin_chat'} onClick={() => setActiveTab('admin_chat')} icon={MessageSquare} label="Admin Chat Room" badge={unreadCustomerChatsCount} />}
                    <SidebarLink active={activeTab === 'master_archive'} onClick={() => setActiveTab('master_archive')} icon={Archive} label="Master Archive" />
                    <SidebarLink active={activeTab === 'warranty'} onClick={() => setActiveTab('warranty')} icon={BadgeCheck} label="Warranty Requests" />

                    {!sidebarCollapsed && <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-6 ml-1">System & Data</p>}
                    <SidebarLink active={activeTab === 'settings'} onClick={() => setActiveTab('settings')} icon={Settings} label="System Settings" />
                  </>
                )}
              </>
            )}

            {(canAccessTechWorkspace || agent.role === 'SUPERADMIN') && (
              <>
                {!sidebarCollapsed && <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-6 ml-1">Technician Area</p>}
                <SidebarLink variant="tech" active={activeTab === 'tech_dashboard'} onClick={() => setActiveTab('tech_dashboard')} icon={ShieldCheck} label="My Performance" />
                <SidebarLink variant="tech" active={activeTab === 'tech_kanban'} onClick={() => setActiveTab('tech_kanban')} icon={Wrench} label="Workspace" badge={techUnreadChatsCount} />
                <SidebarLink variant="tech" active={activeTab === 'tech_archive'} onClick={() => setActiveTab('tech_archive')} icon={Archive} label="My Archive" />
              </>
            )}

            {(canAccessTeamPerformance || canAccessRequestApprovals || canAccessSparepartApproval) && (
              <>
                {!sidebarCollapsed && <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2 mt-6 ml-1">Cross-Team</p>}
                {canAccessTeamPerformance && (
                  <SidebarLink active={activeTab === 'team_performance'} onClick={() => setActiveTab('team_performance')} icon={Gauge} label="Team Performance" />
                )}
                {canAccessRequestApprovals && (
                  <SidebarLink active={activeTab === 'request_approvals'} onClick={() => setActiveTab('request_approvals')} icon={ClipboardCheck} label="Approval Ambil Tiket" />
                )}
                {canAccessSparepartApproval && (
                  <SidebarLink active={activeTab === 'sparepart_approvals'} onClick={() => setActiveTab('sparepart_approvals')} icon={PackageCheck} label="ACC Sparepart" badge={pendingPartCount} />
                )}
              </>
            )}
          </div>
        </div>

        {/* KONTEN UTAMA KANAN */}
        <div className="flex-1 flex flex-col overflow-hidden relative bg-white">
          
          {/* MOBILE QUICK TAB PILLS (md:hidden) — Memudahkan staf pindah tab dengan 1 ketukan jempol tanpa harus buka drawer */}
          <div className="md:hidden bg-gray-50/90 border-b border-gray-200/60 px-2.5 py-2 flex items-center gap-1.5 overflow-x-auto custom-scrollbar shrink-0">
            {/* 1. Ticket Manager */}
            {(isAfterSales || isRetailAdmin || canAccessFrontliner) && (
              <button
                type="button"
                onClick={() => setActiveTab('kanban')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider shrink-0 transition-all ${
                  activeTab === 'kanban' ? 'bg-black text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200/80 hover:bg-gray-100'
                }`}
              >
                <Kanban size={13} />
                <span>Manager</span>
                {unreadCustomerChatsCount > 0 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                )}
              </button>
            )}

            {/* 2. Workspace (Teknisi) */}
            {(canAccessTechWorkspace || agent?.role === 'SUPERADMIN') && (
              <button
                type="button"
                onClick={() => setActiveTab('tech_kanban')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider shrink-0 transition-all ${
                  activeTab === 'tech_kanban' ? 'bg-black text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200/80 hover:bg-gray-100'
                }`}
              >
                <Wrench size={13} />
                <span>Workspace</span>
                {techUnreadChatsCount > 0 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                )}
              </button>
            )}

            {/* 3. Chat Room */}
            {isAfterSales && !canAccessFrontliner && (
              <button
                type="button"
                onClick={() => setActiveTab('admin_chat')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider shrink-0 transition-all ${
                  activeTab === 'admin_chat' ? 'bg-black text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200/80 hover:bg-gray-100'
                }`}
              >
                <MessageSquare size={13} />
                <span>Chat</span>
                {unreadCustomerChatsCount > 0 && (
                  <span className="bg-rose-500 text-white text-[9px] px-1.5 py-0.2 rounded-full font-black">
                    {unreadCustomerChatsCount}
                  </span>
                )}
              </button>
            )}

            {/* 4. Dashboard */}
            {isAfterSales && (
              <button
                type="button"
                onClick={() => setActiveTab('dashboard')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider shrink-0 transition-all ${
                  activeTab === 'dashboard' ? 'bg-black text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200/80 hover:bg-gray-100'
                }`}
              >
                <LayoutDashboard size={13} />
                <span>Dashboard</span>
              </button>
            )}

            {/* 5. Arsip */}
            <button
              type="button"
              onClick={() => setActiveTab(isTechnician ? 'tech_archive' : 'master_archive')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-black uppercase tracking-wider shrink-0 transition-all ${
                ['master_archive', 'tech_archive'].includes(activeTab) ? 'bg-black text-white shadow-xs' : 'bg-white text-gray-600 border border-gray-200/80 hover:bg-gray-100'
              }`}
            >
              <Archive size={13} />
              <span>Arsip</span>
            </button>

            {/* 6. Tombol Buka Menu Lengkap */}
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold text-gray-700 bg-gray-200/80 hover:bg-gray-300/80 shrink-0"
            >
              <Menu size={13} />
              <span>Semua Menu</span>
            </button>
          </div>

          {/* SUB-HEADER UTAMA (Brand Scope, Notif Chat, Export) */}
          <div className="bg-white border-b border-gray-100 px-3 md:px-5 py-2 flex items-center justify-between shrink-0 z-10 gap-2">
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
                    className="flex items-center gap-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200/80 px-2.5 md:px-3 py-1.5 rounded-xl transition shrink-0"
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

          <div className="flex-1 flex flex-col overflow-hidden">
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
            {activeTab === 'sparepart_approvals' && canAccessSparepartApproval && <SparepartApprovals />}
          </div>
        </div>
      </div>
    </div>
  );
}