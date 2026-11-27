"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useState, useEffect, useRef, useMemo, useDeferredValue, useCallback, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { db, auth, storage } from "@/lib/firebase";
import { collection, query, onSnapshot, doc, updateDoc, serverTimestamp, addDoc, getDocs, where, getDoc, writeBatch, limit } from 'firebase/firestore';
import { activeTickets } from '@/lib/firestoreSaver';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { SlidersHorizontal } from 'lucide-react';
import { MessageSquare, Wrench, Package, ChevronRight, ChevronLeft, ChevronDown, X, CheckCircle2, DollarSign, LayoutList, Kanban, RotateCcw, GripHorizontal, Activity, ShieldCheck, ShieldAlert, Flame, Ban, Plus, Search, UserCheck, Upload, Calendar, AlertTriangle, AlertCircle, Eye, Send, Info, Pencil, Archive, Glasses, MoreVertical, Copy, Barcode, Store, Clock, ExternalLink, Zap, Printer, FileText, Mail, Palette, Bell, Sparkles } from 'lucide-react';
import TicketDrawer from './TicketDrawer';
import ProcessTicketModal from './ProcessTicketModal';
import EnterpriseServiceDesk from './EnterpriseServiceDesk';
import type { TicketWorkspaceEdit, TicketWorkspaceTab } from './TicketWorkspace';
import ColumnGuideModal, { type ColumnGuide } from './ColumnGuideModal';
import { TicketActionIcon, useTicketActions } from './useTicketActions';
import { MARK_COLORS } from '@/lib/ticketMarks';
import { getTicketFlowActions, type TicketAction } from '@/lib/ticketActions';
import { sendRepairInvoiceEmail, togglePriorityWarranty } from '@/lib/ticketOps';
import { canOpenChatRoom } from '@/lib/serviceRoles';
import ColumnFilterChips from './ColumnFilterChips';
import { Dropdown, MenuItem, MenuLabel, MenuDivider, Chevron } from './ui';
import { useBoardSwipe, MobileStageTabs, MobileSearchBar, MobileChip, MobileSheet, SheetField, SheetSegmented, SheetToggle } from './MobileBoard';
import BatchArrivalModal from './BatchArrivalModal';
import toast from 'react-hot-toast';
import { isPartApprovalPending } from '@/lib/partApproval';
import { hasAnyChatNotification, isTicketWaitingHumanReply } from '@/lib/ticketReplyPriority';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { createClient } from 'next-sanity';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import { normalizePhone } from '@/lib/phone';
import { UNCLAIMED_DAYS, UNCLAIMED_POLICY_VERSION, unclaimedPolicyShort } from '@/lib/unclaimedPolicy';
import { handoverUrl, labelUrl, markHandoverPrinted, needsHandoverPrint } from '@/lib/serviceHandover';
import { getSavedPrinter, type PrintKind } from '@/lib/qzPrint';
import ServiceAutoPrint, { type AutoPrintStatus } from '@/components/service-admin/ServiceAutoPrint';
import DuplicateTicketsModal from '@/components/service-admin/DuplicateTicketsModal';
import { AWAITING_UNIT_STATUSES, findActiveTicketsForCustomer, findDuplicatePairs, sharedPinFor } from '@/lib/ticketMerge';
import { getWAWalkInCreatedMessage } from '@/lib/waMessage';
import { buildStageTimeFields } from '@/lib/ticketTiming';
import { outstandingCancelFee } from '@/lib/ticketCancel';
import { buildHandoffSignal, formatHandoffAgo, getAdminHandoff, handoffTimestampMs, isAdminCompletedReadyTicket, isCostApprovedTicket, isCostPendingTicket, isNoRepairOutcome, isUnreadHandoffFor } from '@/lib/ticketHandoff';
import { triggerTicketWa } from '@/lib/ticketWaClient';
import { getTicketAgeDays } from '@/lib/slaCheck';
import { createViewModeStore, type ServiceViewMode } from '@/lib/serviceDeskHelpers';
import { isTicketPendingPart } from '@/lib/serviceSummaryMetrics';

const adminViewModeStore = createViewModeStore('admin_ticket_view_mode_v1', 'admin-ticket-view-change', 'kanban');

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

export { MARK_COLORS };

interface TicketManagementProps {
  agent: any;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
  // Mode Frontliner — bisa lihat status & bikin Walk-In, tapi nggak bisa chat
  // atau ubah status tiket (drag, tagih fee, dsb).
  readOnly?: boolean;
}

type CardAction = { label: string; sublabel?: string; icon: React.ReactNode; variant?: 'danger' | 'warning' | 'accent'; onClick: () => void };
type CardActionSection = { title: string; items: CardAction[] };

// Label status yang terbaca Front Desk — kolom papan menggabungkan beberapa status, jadi kartu wajib menyebutnya.
const STATUS_LABELS: Record<string, string> = {
  'Consultation': 'Konsultasi',
  'Awaiting Device': 'Menunggu unit',
  'In Transit to Center': 'Dikirim ke pusat',
  'In Queue': 'Antre teknisi',
  'On Check': 'Sedang dicek',
  'Waiting Pricing': 'Menunggu harga',
  'Waiting Sparepart': 'Tunggu sparepart',
  'Waiting Approval': 'Tunggu ACC pelanggan',
  'Approved - Ready to Repair': 'Siap diperbaiki',
  'In Repair': 'Sedang diperbaiki',
  'Cancel Perbaikan': 'Copot part',
  'Void': 'Void',
  'Completed': 'Selesai service',
  'Ready to Pickup': 'Siap diambil',
  'Ready to Ship': 'Siap dikirim',
  'Shipped to Store': 'Dikirim ke toko',
  'Arrived at Store': 'Tiba di toko',
  'Shipped to Customer': 'Dikirim ke pelanggan',
  'Waiting Cancel': 'Menunggu batal',
  'Cancelled - Pending Payment': 'Batal - Tunggu bayar',
  'Closed': 'Diarsipkan',
  'Cancelled': 'Dibatalkan',
};
const statusLabel = (t: any) => (t.costStatus === 'Offer Rejected' && !['Cancel Perbaikan'].includes(t.status)) ? 'Negosiasi biaya' : (STATUS_LABELS[t.status] || t.status);

type ChipTone = 'neutral' | 'danger' | 'warn' | 'success' | 'info';
const CHIP_TONES: Record<ChipTone, string> = {
  neutral: 'bg-gray-100 text-gray-600',
  danger: 'bg-rose-50 text-rose-700',
  warn: 'bg-amber-50 text-amber-700',
  success: 'bg-emerald-50 text-emerald-700',
  info: 'bg-violet-50 text-violet-700',
};
function Chip({ tone = 'neutral', onClick, children }: { tone?: ChipTone; onClick?: () => void; children: React.ReactNode }) {
  const cls = `inline-flex items-center h-6 px-2 rounded-md text-xs font-semibold ${CHIP_TONES[tone]}`;
  if (!onClick) return <span className={cls}>{children}</span>;
  return <button type="button" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onClick(); }} className={`${cls} hover:brightness-95`}>{children}</button>;
}
function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-full bg-gray-100 text-xs font-semibold text-gray-700">
      {label}
      <button type="button" onClick={onClear} aria-label={`Hapus filter ${label}`} className="w-5 h-5 rounded-full hover:bg-gray-200 flex items-center justify-center"><X size={12} /></button>
    </span>
  );
}
const DOT_BY_COLUMN: Record<string, string> = {
  'Consultation': 'bg-blue-400', 'Awaiting Device': 'bg-orange-400', 'Tech Check': 'bg-sky-500',
  'Cost Approval': 'bg-purple-500', 'Completed': 'bg-emerald-500', 'Void': 'bg-slate-600', 'Ready': 'bg-teal-500', 'Delivery': 'bg-indigo-500',
};
const needsReply = hasAnyChatNotification;
const toMillis = (ts: any): number => {
  if (!ts) return 0;
  if (ts.toMillis) return ts.toMillis();
  if (ts.toDate) return ts.toDate().getTime();
  const n = new Date(ts).getTime();
  return isNaN(n) ? 0 : n;
};


export default function TicketManagement({ agent, activeBrandFilter, setActiveTab, setSelectedChatTicketId, readOnly = false }: TicketManagementProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]); // [+] Buat resolve kode cabang jadi nama toko
  const [marks, setMarks] = useState<any[]>([]); // [+] Mark/label kustom buat tiket Walk-In, dikelola dari System Settings
  const viewMode = useSyncExternalStore(adminViewModeStore.subscribe, adminViewModeStore.getSnapshot, adminViewModeStore.getServerSnapshot);
  const setViewMode = (mode: ServiceViewMode) => adminViewModeStore.setMode(mode);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const [checkInIds, setCheckInIds] = useState<string[]>([]);
  const [legacyInvoiceNumber, setLegacyInvoiceNumber] = useState('');
  // Center popup khusus PROSES perubahan status (terpisah dari side drawer Info/Pelanggan/Logs).
  const [processModalTicket, setProcessModalTicket] = useState<any | null>(null);
  // Panel samping kanan (Drawer): khusus Detail & Dokumen (Info), Chat (Pelanggan), Teknisi, Logs.
  const [panelTicket, setPanelTicket] = useState<{ ticket: any; tab: TicketWorkspaceTab; edit?: TicketWorkspaceEdit } | null>(null);
  const [activeColumnGuide, setActiveColumnGuide] = useState<ColumnGuide | null>(null);
  const setProcessTicket = (ticket: any) => setProcessModalTicket(ticket);
  const setDetailTicket = (ticket: any) => setPanelTicket({ ticket, tab: 'info' });
  const setQuickChatTicket = (ticket: any) => setPanelTicket({ ticket, tab: 'customer' });
  const openTicketEdit = (ticket: any, edit: TicketWorkspaceEdit) => setPanelTicket({ ticket, tab: 'info', edit });
  const [onlyUnreadFilter, setOnlyUnreadFilter] = useState(false); // [+] Filter tiket dengan pesan pelanggan baru
  const [focusFilter, setFocusFilter] = useState<'ALL' | 'NEEDS_ADMIN' | 'NEEDS_REPLY' | 'FROM_TECH' | 'COST_APPROVED' | 'COST_PENDING' | 'STALE_30D'>('ALL');
  const [colQuickFilter, setColQuickFilter] = useState<Record<string, string>>({}); // Filter cepat per kolom (Konfirmasi Biaya / Selesai Service)
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10; 

  // Kepadatan tampilan: Standar / Nyaman (tulisan & tombol lebih besar). Tersimpan per perangkat.
  const [comfortMode, setComfortMode] = useState(false);
  useEffect(() => {
    try { const saved = localStorage.getItem('kanban_comfort_mode'); if (saved !== null) setComfortMode(saved === 'true'); } catch {}
  }, []);
  const toggleComfortMode = () => {
    setComfortMode(prev => {
      const next = !prev;
      try { localStorage.setItem('kanban_comfort_mode', String(next)); } catch {}
      return next;
    });
  };
  const [listLimit, setListLimit] = useState(10);
  // Urutan kartu: prioritas/garansi selalu paling atas, lalu sesuai pilihan ini.
  const [sortMode, setSortMode] = useState<'oldest' | 'newest' | 'activity'>('oldest');
  useEffect(() => {
    try { const v = localStorage.getItem('kanban_sort_mode'); if (v === 'oldest' || v === 'newest' || v === 'activity') setSortMode(v); } catch {}
  }, []);
  const changeSortMode = (v: 'oldest' | 'newest' | 'activity') => { setSortMode(v); try { localStorage.setItem('kanban_sort_mode', v); } catch {} };

  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);

  // [+] Progressive Loading Kanban: tampilkan 10 kartu awal per kolom, muat otomatis 10 lagi saat scroll
  const INITIAL_COL_LIMIT = 10;
  const [columnCardLimits, setColumnCardLimits] = useState<Record<string, number>>({});

  const [ticketTypeFilter, setTicketTypeFilter] = useState<'ALL' | 'CUSTOMER' | 'INTERNAL'>('ALL');
  const [storeScopeFilter, setStoreScopeFilter] = useState<'ALL' | 'MY_STORE' | string>('ALL');
  const [activeMenuTicketId, setActiveMenuTicketId] = useState<string | null>(null);
  const [activeActionMenuTicketId, setActiveActionMenuTicketId] = useState<string | null>(null);
  const [actionMenuState, setActionMenuState] = useState<{
    ticketId: string;
    top: number;
    right: number;
    openUpward: boolean;
    maxHeight: number;
    sections: CardActionSection[];
    ticketTitle: string;
  } | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const [batchArrivalModalOpen, setBatchArrivalModalOpen] = useState(false);
  const ticketActions = useTicketActions({ agent, stores, onOpenChat: setQuickChatTicket, onBatchArrival: () => setBatchArrivalModalOpen(true) });

  // Tutup dropdown menu kartu jika user klik di luar
  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-card-menu]')) {
        setActiveMenuTicketId(null);
      }
      if (!(e.target as HTMLElement).closest('[data-action-menu]')) {
        setActiveActionMenuTicketId(null);
        setActionMenuState(null);
      }
    };
    document.addEventListener('click', handleGlobalClick);
    return () => document.removeEventListener('click', handleGlobalClick);
  }, []);

  // Tutup dropdown aksi jika halaman atau kolom di-scroll
  useEffect(() => {
    if (!actionMenuState) return;
    const handleScroll = (e: Event) => {
      // Scroll di dalam menu sendiri jangan menutup menunya.
      if ((e.target as HTMLElement).closest?.('[data-action-menu]')) return;
      setActiveActionMenuTicketId(null);
      setActionMenuState(null);
    };
    window.addEventListener('scroll', handleScroll, true);
    return () => window.removeEventListener('scroll', handleScroll, true);
  }, [actionMenuState]);

  const [listStatusFilter, setListStatusFilter] = useState('All'); // [+] Filter kategori khusus tampilan List
  // STATE WALK-IN TICKET
  const [walkInModal, setWalkInModal] = useState(false);
  const [isSubmittingWalkIn, setIsSubmittingWalkIn] = useState(false);
  // Staff wajib konfirmasi sudah menginformasikan ketentuan unit tidak diambil
  // (lib/unclaimedPolicy) — ini bukti persetujuan pelanggan yang tercatat di tiket.
  const [walkInPolicyAck, setWalkInPolicyAck] = useState(false);
  // Langkah form Walk-In: 0 Pelanggan, 1 Unit, 2 Garansi, 3 Konfirmasi.
  const [walkInStep, setWalkInStep] = useState(0);
  // Dari langkah Unit: pengguna memilih "tambah unit lain" — garansi unit ini diisi dulu, lalu disimpan ke antrean.
  const [walkInAddAfterWarranty, setWalkInAddAfterWarranty] = useState(false);
  // State untuk Modal Preview Label & Slip Tracking tepat setelah Generate Ticket
  const [createdLabelModal, setCreatedLabelModal] = useState<{
    isOpen: boolean;
    batchId: string;
    tickets: any[];
    pin: string;
    customerName: string;
    customerPhone: string;
    brand: string;
    storeName: string;
    waMessage: string;
  } | null>(null);

  const [createdHandoverPrinted, setCreatedHandoverPrinted] = useState(false);
  const [autoPrint, setAutoPrint] = useState<Partial<Record<PrintKind, AutoPrintStatus>>>({});
  const [confirmingHandover, setConfirmingHandover] = useState(false);
  const handleAutoPrintStatus = useCallback((kind: PrintKind, status: AutoPrintStatus) => {
    setAutoPrint(prev => ({ ...prev, [kind]: status }));
  }, []);
  const confirmCreatedHandover = async () => {
    if (!createdLabelModal) return;
    setConfirmingHandover(true);
    try {
      await markHandoverPrinted(createdLabelModal.tickets.map(t => t.id), auth.currentUser?.displayName || auth.currentUser?.email || 'Staf');
    } catch (error) {
      console.error('Gagal mencatat cetak surat:', error);
      toast.error('Gagal menyimpan. Periksa koneksi lalu coba lagi.');
    } finally {
      setConfirmingHandover(false);
    }
  };
  const createdTicketId = createdLabelModal?.tickets?.[0]?.id;
  useEffect(() => {
    if (!createdTicketId) return;
    setCreatedHandoverPrinted(false);
    return onSnapshot(doc(db, "tickets", createdTicketId), (snap) => {
      setCreatedHandoverPrinted(!!snap.data()?.handoverPrintedAt);
    }, () => {});
  }, [createdTicketId]);

  // Pengaman "lupa cetak" — surat ini yang jadi bukti persetujuan bertanda tangan.
  const closeCreatedLabelModal = async () => {
    if (!createdHandoverPrinted) {
      const result = await PremiumConfirm.fire({
        title: 'Surat Belum Tercetak',
        text: 'Surat serah terima belum ditandai tercetak. Tetap tutup? Nanti masih bisa dicetak ulang dari menu tiket.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Tetap Tutup',
        cancelButtonText: 'Kembali',
      });
      if (!result.isConfirmed) return;
    }
    setCreatedLabelModal(null);
  };

  const [isSearchingEmail, setIsSearchingEmail] = useState(false);

  const [masterProducts, setMasterProducts] = useState<any[]>([]);
  const [walkInBrand, setWalkInBrand] = useState<string>('Bose');
  const [foundUser, setFoundUser] = useState<any>(null);
  const [foundUnits, setFoundUnits] = useState<any[]>([]);
  // Unit yang mau diservis belum tentu beli dari kita / masih terdaftar di akun
  // customer — biarin staff pindah ke pencarian produk manual walau member ketemu.
  const [useManualProduct, setUseManualProduct] = useState(false);

  // Warranty states
  type WarrantySource = 'OUR_ORDER' | 'EXTERNAL' | 'UNKNOWN' | 'LEGACY_RECEIPT';
  interface WarrantyInfo {
    found: boolean;
    inWarranty: boolean;
    pendingActivation: boolean; // order ditemukan tapi warrantyExpiry belum di-set (belum COMPLETED)
    expiryDate: string | null;
    orderId: string | null;
    productName: string | null;
  }
  const [warrantySource, setWarrantySource] = useState<WarrantySource>('UNKNOWN');
  const [warrantyInfo, setWarrantyInfo] = useState<WarrantyInfo | null>(null);
  const [orderIdInput, setOrderIdInput] = useState('');
  const [checkingWarranty, setCheckingWarranty] = useState(false);
  const [purchaseDate, setPurchaseDate] = useState('');
  const [warrantyProofUrl, setWarrantyProofUrl] = useState('');
  const [isUploadingProof, setIsUploadingProof] = useState(false);
  const proofFileRef = useRef<HTMLInputElement>(null);

  // Unit yang udah "di-antre" lewat "+ Tambah Unit Lain" — walkInForm.product/sn/issue/
  // kelengkapan + state garansi di atas selalu representasiin unit yang LAGI diisi
  // sekarang (belum masuk antrean). Data customer (name/email/phone/foundUser) dipakai
  // bareng buat semua unit dalam satu pengajuan.
  // Kategori produk CE (Consumer Electronics) / PRO (Professional) — sengaja dropdown
  // kosong (bukan toggle) biar staff WAJIB milih sadar, nggak ke-default ke salah satu.
  // Breville cuma punya 1 kategori (Breville) — otomatis kepilih, dropdown disembunyiin.
  type ProductCategory = '' | 'CE' | 'PRO' | 'Breville';
  const [walkInUnits, setWalkInUnits] = useState<Array<{
    productName: string; productCategory: ProductCategory; sn: string; issue: string; kelengkapan: string; unitOrigin: 'DN' | 'LN';
    warrantySource: WarrantySource; warrantyInfo: WarrantyInfo | null; purchaseDate: string; warrantyProofUrl: string; legacyInvoiceNumber: string;
  }>>([]);

  const [walkInForm, setWalkInForm] = useState({
    name: '', email: '', phone: '', product: '', productCategory: '' as ProductCategory, sn: '', issue: '', kelengkapan: '', originStore: '', mark: '', unitOrigin: 'DN' as 'DN' | 'LN'
  });
  const [categoryAutoFilled, setCategoryAutoFilled] = useState(false);
  const isBrevilleWalkIn = walkInBrand === 'Breville';
  const currentUnitCategory: ProductCategory = isBrevilleWalkIn ? 'Breville' : walkInForm.productCategory;

  // Kategori CE/PRO disimpan per produk di Master Produk (service_products.category),
  // mirip harga sparepart yang ketulis balik ke master sparepart. Sekali dipilih,
  // walk-in berikutnya buat produk yang sama otomatis keisi. Urutan cek: master produk
  // → unit yang lagi diantre → tiket lama (data sebelum kategori disimpan di master).
  // Debounce karena autocomplete produk nembak onChange tiap ketikan.
  useEffect(() => {
    const productName = walkInForm.product.trim();
    if (!productName || isBrevilleWalkIn) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const master = masterProducts.find(p => p.name.toLowerCase() === productName.toLowerCase() && p.category);
        const queued = walkInUnits.find(u => u.productName === productName && u.productCategory);
        let hit = (master?.category || queued?.productCategory) as ProductCategory | undefined;
        if (!hit) {
          const snap = await getDocs(query(collection(db, 'tickets'), where('productName', '==', productName), limit(20)));
          hit = snap.docs.map(d => d.data().productCategory).find(c => c === 'CE' || c === 'PRO');
        }
        if (cancelled || !hit) return;
        setWalkInForm(prev => prev.product.trim() === productName ? { ...prev, productCategory: hit } : prev);
        setCategoryAutoFilled(true);
      } catch (err) {
        console.warn('Gagal cek kategori produk:', err);
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walkInForm.product]);

  // Hanya update kategori untuk produk yang SUDAH terdaftar di Master Produk (jangan pernah auto-insert input bebas dari Walk-In).
  const syncProductCategories = (units: { name: string; category: ProductCategory }[]) => {
    const seen = new Set<string>();
    units.forEach(({ name, category }) => {
      const key = name.trim().toLowerCase();
      if (!key || !category || seen.has(key)) return;
      seen.add(key);
      const existing = masterProducts.find(p => p.id && p.name.toLowerCase() === key);
      if (!existing || !existing.id || existing.category === category) return;
      updateDoc(doc(db, 'service_products', existing.id), { category })
        .then(() => {
          setMasterProducts(prev =>
            prev.map(p => (p.id === existing.id ? { ...p, category } : p))
          );
        })
        .catch(err => console.warn('Gagal simpan kategori ke Master Produk:', err));
    });
  };

  const isRegisteredMasterProduct = (name: string) => {
    const key = String(name || '').trim().toLowerCase();
    return !!key && masterProducts.some(p => p.name.trim().toLowerCase() === key);
  };

  // Ganti produk = kategori lama nggak berlaku lagi, biar nggak kebawa ke produk lain.
  const setWalkInProduct = (product: string, sn?: string) => {
    setCategoryAutoFilled(false);
    setWalkInForm(prev => ({ ...prev, product: product.toUpperCase(), productCategory: '', ...(sn !== undefined && { sn: sn.toUpperCase() }) }));
  };

  const isFirstSnapshot = useRef(true);
  const unreadIdsRef = useRef<Set<string>>(new Set());
  const adminHandoffIdsRef = useRef<Set<string>>(new Set());
  const knownTicketIdsRef = useRef<Set<string>>(new Set());
  const mountTimeRef = useRef(Date.now());
  const initialLoadedRef = useRef(false);

  // Klik-tahan-geser buat scroll papan ke samping — kolomnya banyak, scrollbar
  // horizontal tipis/gampang kelewatan, mouse biasa nggak bisa scroll ke samping
  // tanpa Shift, jadi orang kepaksa zoom out browser. Ini alternatifnya.
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const { activeIndex, goToColumn, handleBoardScroll } = useBoardSwipe(boardScrollRef);

  useEffect(() => {
    if (!agent) return;

    // Helper cek apakah tiket baru saja dibuat dalam 2 menit terakhir (bukan tiket lama yang baru kesinkron saat refresh)
    const isTicketBrandNew = (t: any) => {
      let createdMs = 0;
      if (t.createdAt?.toMillis) createdMs = t.createdAt.toMillis();
      else if (t.createdAt?.toDate) createdMs = t.createdAt.toDate().getTime();
      else if (typeof t.createdAt === 'number') createdMs = t.createdAt;
      else if (typeof t.createdAt === 'string') {
        const ms = new Date(t.createdAt).getTime();
        if (!isNaN(ms)) createdMs = ms;
      }
      return createdMs > (mountTimeRef.current - 120000);
    };

    // [+] EFISIENSI: dispatcher cuma butuh pipeline aktif, bukan histori Cancelled/Closed selamanya.
    const q = activeTickets();
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setTickets(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));

      // [+] NOTIFIKASI TIKET BARU & CHAT CUSTOMER:
      // Grace period 3 detik pertama setelah refresh / buka halaman dilarang keras memicu toast spam
      const now = Date.now();
      const isGracePeriod = (now - mountTimeRef.current) < 3000;

      if (initialLoadedRef.current && !isGracePeriod && adminViewModeStore.getSnapshot() !== 'desk') {
        snapshot.docChanges().forEach(change => {
          const t: any = { id: change.doc.id, ...change.doc.data() };
          if (change.type === 'added') {
            // Hanya notifikasi jika tiket ini BELUM pernah kita ketahui DAN memang baru dibuat saat sesi aktif
            if (!knownTicketIdsRef.current.has(t.id) && isTicketBrandNew(t)) {
              playNewTicketSound();
              toast(`Tiket baru: ${t.userName || 'Pelanggan'} — ${t.productName || ''}`, { icon: '🔔', duration: 5000 });
            }
          } else if (change.type === 'modified') {
            // Cuma pas pesannya baru masuk — update lain di tiket yang masih unread bukan chat baru.
            if (t.unreadAdmin && !unreadIdsRef.current.has(t.id)) {
              playNewTicketSound();
              toast(`💬 Chat Baru: ${t.userName || 'Pelanggan'} (${t.productName || ''})`, { icon: '💬', duration: 5000 });
            } else if (isUnreadHandoffFor(t, 'ADMIN') && !adminHandoffIdsRef.current.has(t.id)) {
              playNewTicketSound();
              toast(`Update ${t.lastHandoffNote || t.status}: ${t.productName || t.userName || t.id}`, { icon: '🔔', duration: 6000 });
            }
          }
        });
      }

      // Catat semua ID tiket yang sudah ada di memori agar tidak pernah dianggap 'tiket baru' lagi saat reload
      snapshot.docs.forEach(d => knownTicketIdsRef.current.add(d.id));
      unreadIdsRef.current = new Set(snapshot.docs.filter(d => d.data().unreadAdmin).map(d => d.id));
      adminHandoffIdsRef.current = new Set(snapshot.docs.filter(d => isUnreadHandoffFor({ id: d.id, ...d.data() }, 'ADMIN')).map(d => d.id));
      initialLoadedRef.current = true;
      isFirstSnapshot.current = false;
    }, (err) => console.warn("Tickets sync error:", err.message));

    return () => unsubscribe();
  }, [agent]);

  // [+] Bunyi notifikasi ringan pakai Web Audio API, ga perlu file audio eksternal
  const playNewTicketSound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      [880, 1175].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.15, ctx.currentTime + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.14 + 0.25);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.14);
        osc.stop(ctx.currentTime + i * 0.14 + 0.25);
      });
    } catch {
      // Non-fatal — beberapa browser butuh interaksi user dulu sebelum AudioContext aktif
    }
  };

  // Default brand toggle mengikuti filter brand admin yang sedang aktif
  useEffect(() => {
    if (activeBrandFilter && activeBrandFilter !== 'All') setWalkInBrand(activeBrandFilter);
  }, [activeBrandFilter]);

  useEffect(() => {
    const unsubStores = onSnapshot(collection(db, 'stores'), snap => setStores(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Stores sync error:", err.message));
    const unsubMarks = onSnapshot(collection(db, 'ticket_marks'), snap => setMarks(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Marks sync error:", err.message));
    return () => { unsubStores(); unsubMarks(); };
  }, []);

  // [+] Resolve kode cabang (mis. "gi") jadi nama toko yang bisa dibaca (mis. "Grand Indonesia")
  const getStoreName = (code: string) => stores.find(s => s.id === code)?.name || code;
  const getMark = (id: string) => marks.find(m => m.id === id);

  // [+] HYBRID FETCH: Produk warehouse (service_products per brand) + katalog Sanity khusus Bose
  useEffect(() => {
    const fetchMasterProducts = async () => {
      try {
        const qWarehouse = query(collection(db, "service_products"), where("brand", "==", walkInBrand));
        const warehouseSnap = await getDocs(qWarehouse);
        const warehouseProducts = warehouseSnap.docs
          .filter(d => !d.data().isPartBom)
          .map(d => ({ id: d.id, name: d.data().name as string, sku: (d.data().sku || '') as string, category: (d.data().category || '') as string }));

        let sanityProducts: string[] = [];
        if (walkInBrand === 'Bose') {
          const sanityData = await sanityClient.fetch(`*[_type == "product"] { name }`);
          sanityProducts = sanityData.map((p: any) => p.name);
        }

        // Entry master (punya id + kategori) menang atas nama dari Sanity yang sama.
        const byName = new Map<string, { id?: string; name: string; sku?: string; category?: string }>();
        sanityProducts.forEach(name => { if (name) byName.set(name.toLowerCase(), { name }); });
        warehouseProducts.forEach(p => { if (p.name) byName.set(p.name.toLowerCase(), p); });
        const merged = Array.from(byName.values());
        merged.sort((a, b) => a.name.localeCompare(b.name));
        setMasterProducts(merged);
      } catch (err) {
        console.warn("Gagal menarik master produk walk-in:", err);
      }
    };
    fetchMasterProducts();
  }, [walkInBrand]);

  // [+] FUNGSI: CARI KUSTOMER & PERANGKAT DARI DATABASE — by email ATAU nomor HP.
  // Email dulu dicek ke collection "users" (akun beneran terdaftar). Kalau nggak
  // ketemu di situ (atau dicari by HP), jatuh ke pencarian langsung ke histori
  // tiket — ini yang bikin walk-in customer yang NGGAK PUNYA akun tetap kekenali
  // di kunjungan berikutnya (soalnya mereka emang nggak pernah punya dokumen di
  // "users", cuma numpang lewat sebagai GUEST-* — dulu nggak pernah kekenali sama
  // sekali kalau lewat jalur ini).
  const handleSearchCustomer = async (byField: 'email' | 'phone') => {
    const rawValue = byField === 'email' ? walkInForm.email : walkInForm.phone;
    if (!rawValue) return toast.error(byField === 'email' ? "Masukkan email terlebih dahulu." : "Masukkan nomor HP terlebih dahulu.");
    setIsSearchingEmail(true);
    try {
      if (byField === 'email') {
        const qUser = query(collection(db, "users"), where("email", "==", walkInForm.email.toLowerCase()));
        const snapUser = await getDocs(qUser);
        if (!snapUser.empty) {
          const userData: any = { id: snapUser.docs[0].id, ...snapUser.docs[0].data() };
          setFoundUser(userData);
          setUseManualProduct(false);
          const qUnits = query(collection(db, "customer_units"), where("userId", "==", userData.id));
          const snapUnits = await getDocs(qUnits);
          const units: any[] = snapUnits.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
          setFoundUnits(units);
          setWalkInForm(prev => ({
            ...prev,
            name: String(userData.fullName || userData.firstName || prev.name).toUpperCase(),
            phone: userData.mobile || prev.phone,
            product: units.length > 0 ? String(units[0].productName || '').toUpperCase() : '',
          }));
          toast.success("Akun kustomer ditemukan!");
          return;
        }
      }

      // Cari langsung dari histori tiket (nggak butuh akun terdaftar) — cocok buat
      // walk-in yang nggak pernah bikin akun tapi udah pernah servis sebelumnya.
      const q = byField === 'phone'
        ? query(collection(db, "tickets"), where("phone", "==", normalizePhone(walkInForm.phone)))
        : query(collection(db, "tickets"), where("userEmail", "==", walkInForm.email.toLowerCase()));
      const snapTickets = await getDocs(q);

      if (!snapTickets.empty) {
        const sorted = snapTickets.docs
          .map(d => ({ id: d.id, ...(d.data() as any) }))
          .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
        const latest = sorted[0];
        setFoundUser({ id: latest.userId, fullName: latest.userName, mobile: latest.phone });
        setUseManualProduct(false);
        const qUnits = query(collection(db, "customer_units"), where("userId", "==", latest.userId));
        const snapUnits = await getDocs(qUnits);
        const units: any[] = snapUnits.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        setFoundUnits(units);
        setWalkInForm(prev => ({
          ...prev,
          name: String(latest.userName || prev.name).toUpperCase(),
          phone: latest.phone || prev.phone,
          product: units.length > 0 ? String(units[0].productName || '').toUpperCase() : String(latest.productName || '').toUpperCase(),
        }));
        toast.success(`Riwayat kustomer ditemukan (${sorted.length} tiket sebelumnya)!`);
        return;
      }

      setFoundUser(null);
      setFoundUnits([]);
      setUseManualProduct(false);
      setWalkInForm(prev => ({ ...prev, product: '', productCategory: '', sn: '' }));
      toast.success("Belum ada data sebelumnya. Melanjutkan sebagai kustomer baru.");
    } catch (e) {
      toast.error("Gagal mencari data kustomer.");
    } finally {
      setIsSearchingEmail(false);
    }
  };

  // FUNGSI: CEK GARANSI BERDASARKAN ORDER ID
  const handleOrderLookup = async () => {
    if (!orderIdInput.trim()) return toast.error("Masukkan Order ID terlebih dahulu.");
    setCheckingWarranty(true);
    try {
      const res = await fetch(`/api/orders/lookup?orderId=${encodeURIComponent(orderIdInput.trim())}`, { headers: { Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` } });
      if (!res.ok) {
        setWarrantyInfo({ found: false, inWarranty: false, pendingActivation: false, expiryDate: null, orderId: null, productName: null });
        toast.error("Order ID tidak ditemukan.");
        return;
      }
      const order = await res.json();
      const expiryDate = order.warrantyExpiry || null;
      const pendingActivation = !expiryDate; // order ditemukan tapi belum COMPLETED
      const inWarranty = expiryDate ? new Date(expiryDate) > new Date() : false;
      setWarrantyInfo({ found: true, inWarranty, pendingActivation, expiryDate, orderId: order.orderId, productName: order.items?.[0]?.name || null });
      // Auto-fill nama & email dari data order
      if (order.customerName && !walkInForm.name) setWalkInForm(prev => ({ ...prev, name: String(order.customerName).toUpperCase() }));
      if (order.customerEmail && !walkInForm.email) setWalkInForm(prev => ({ ...prev, email: order.customerEmail }));
    } catch {
      toast.error("Gagal menghubungi server.");
    } finally {
      setCheckingWarranty(false);
    }
  };

  // FUNGSI: UPLOAD FOTO STRUK KE FIREBASE STORAGE
  const handleProofUpload = async (file: File) => {
    setIsUploadingProof(true);
    try {
      const fileRef = storageRef(storage, `warranty-proofs/${Date.now()}-${file.name}`);
      await uploadBytes(fileRef, file);
      const url = await getDownloadURL(fileRef);
      setWarrantyProofUrl(url);
      toast.success("Foto struk berhasil diupload.");
    } catch {
      toast.error("Gagal upload foto struk.");
    } finally {
      setIsUploadingProof(false);
    }
  };

  // Nomor tiket urut per brand+bulan (cth BS0826001), reset otomatis tiap ganti bulan.
  // Reservasi lewat Admin SDK (transaction) biar aman kalau ada beberapa front desk
  // bikin tiket bersamaan — lihat src/app/api/service/reserve-ticket-id/route.ts.
  const reserveTicketIds = async (brand: string, count: number): Promise<string[]> => {
    const res = await fetch('/api/service/reserve-ticket-id', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brand, count })
    });
    if (!res.ok) throw new Error('Gagal membuat nomor tiket');
    const data = await res.json();
    return data.ids as string[];
  };

  // Satu PIN dipakai bareng buat SEMUA unit dalam satu pengajuan Walk-In (batch).
  const generatePin = () => Math.floor(100000 + Math.random() * 900000).toString();

  const goNextWalkInStep = () => {
    if (walkInStep === 0 && !walkInForm.name.trim()) return toast.error('Nama pelanggan wajib diisi.');
    if (walkInStep === 1) {
      if (!walkInForm.product) return toast.error('Pilih produk dulu!');
      if (!isRegisteredMasterProduct(walkInForm.product)) {
        return toast.error('Produk belum terdaftar di database! Pilih dari daftar database atau tambahkan dulu di Pengaturan > Master Produk.');
      }
      if (!currentUnitCategory) return toast.error('Pilih kategori produk (CE / PRO) dulu!');
      if (!walkInForm.issue.trim()) return toast.error('Isi keluhan dulu!');
    }
    if (walkInStep === 2 && warrantySource === 'LEGACY_RECEIPT' && (!purchaseDate || !warrantyProofUrl)) return toast.error('Nota lama wajib isi tanggal beli dan foto nota.');
    setWalkInStep(v => Math.min(v + 1, 3));
  };

  // Tombol di langkah Unit: cek isian unit, lalu lanjut ke Garansi untuk unit yang sama sebelum masuk antrean.
  const startAddAnotherUnit = () => {
    if (!walkInForm.product) return toast.error('Pilih produk dulu!');
    if (!isRegisteredMasterProduct(walkInForm.product)) {
      return toast.error('Produk belum terdaftar di database! Pilih dari daftar database atau tambahkan dulu di Pengaturan > Master Produk.');
    }
    if (!currentUnitCategory) return toast.error('Pilih kategori produk (CE / PRO) dulu!');
    if (!walkInForm.issue.trim()) return toast.error('Isi keluhan dulu!');
    setWalkInAddAfterWarranty(true);
    setWalkInStep(2);
    toast('Isi garansi unit ini, lalu simpan dan tambah unit berikutnya.', { icon: '➕' });
  };

  const handleAddAnotherWalkInUnit = () => {
    if (!walkInForm.product) return toast.error("Pilih produk dulu!");
    if (!isRegisteredMasterProduct(walkInForm.product)) {
      return toast.error('Produk belum terdaftar di database! Pilih dari daftar database atau tambahkan dulu di Pengaturan > Master Produk.');
    }
    if (!walkInForm.issue) return toast.error("Isi kendala dulu!");
    if (!currentUnitCategory) return toast.error("Pilih kategori produk (CE / PRO) dulu!");
    if (warrantySource === 'LEGACY_RECEIPT' && (!purchaseDate || !warrantyProofUrl)) return toast.error("Nota lama wajib isi tanggal beli dan foto nota.");
    setWalkInUnits(prev => [...prev, {
      productName: walkInForm.product.trim().toUpperCase(), productCategory: currentUnitCategory, sn: walkInForm.sn.trim().toUpperCase(), issue: walkInForm.issue.trim().toUpperCase(), kelengkapan: walkInForm.kelengkapan.trim().toUpperCase(), unitOrigin: walkInForm.unitOrigin,
      warrantySource, warrantyInfo, purchaseDate, warrantyProofUrl, legacyInvoiceNumber: legacyInvoiceNumber.trim().toUpperCase(),
    }]);
    setWalkInForm(prev => ({ ...prev, product: '', productCategory: '', sn: '', issue: '', kelengkapan: '', unitOrigin: 'DN' }));
    setUseManualProduct(false);
    setWarrantyInfo(null);
    setWarrantySource('UNKNOWN');
    setOrderIdInput('');
    setPurchaseDate('');
    setWarrantyProofUrl('');
    setLegacyInvoiceNumber('');
    setWalkInAddAfterWarranty(false);
    setWalkInStep(1);
    toast.success("Unit ditambahkan ke antrean. Isi unit berikutnya.");
  };

  const handleRemoveQueuedWalkInUnit = (index: number) => {
    setWalkInUnits(prev => prev.filter((_, i) => i !== index));
  };

  const purchaseProofFields = (
<div className="mt-2 space-y-2">
          <div className="flex gap-2 items-center">
            <Calendar size={13} className="text-gray-400 shrink-0" />
            <input type="date" value={purchaseDate} onChange={e => setPurchaseDate(e.target.value)} max={new Date().toISOString().split('T')[0]} className="flex-1 min-w-0 border border-gray-200 rounded-lg px-3 py-2 text-xs outline-none focus:border-amber-500" />
          </div>
          {purchaseDate && (
            <div className={`px-2.5 py-1.5 rounded-lg text-[10px] font-bold ${new Date(purchaseDate) > new Date(Date.now() - 365*24*60*60*1000) ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-orange-50 text-orange-700 border border-orange-200'}`}>
              {new Date(purchaseDate) > new Date(Date.now() - 365*24*60*60*1000)
                ? `✓ Dalam Garansi — s.d. ${new Date(new Date(purchaseDate).setFullYear(new Date(purchaseDate).getFullYear()+1)).toLocaleDateString('id-ID')}`
                : `⚠ Garansi Habis — Dibeli ${new Date(purchaseDate).toLocaleDateString('id-ID')}`}
            </div>
          )}
          <div>
            <input type="file" ref={proofFileRef} accept="image/*,.pdf" className="hidden" onChange={e => { if (e.target.files?.[0]) handleProofUpload(e.target.files[0]); }} />
            <button type="button" onClick={() => proofFileRef.current?.click()} disabled={isUploadingProof} className="flex items-center gap-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 border border-amber-200 px-3 py-1.5 rounded-lg hover:bg-amber-200 transition disabled:opacity-50">
              <Upload size={12} /> {isUploadingProof ? 'Mengupload...' : warrantyProofUrl ? '✓ Bukti Pembelian Terupload' : 'Upload Bukti Pembelian'}
            </button>
          </div>
        </div>
  );

  const walkInActiveTickets = useMemo(
    () => findActiveTicketsForCustomer(tickets, walkInForm.phone ? normalizePhone(walkInForm.phone) : '', walkInForm.email),
    [tickets, walkInForm.phone, walkInForm.email]
  );
  const walkInAwaitingTickets = walkInActiveTickets.filter(t => AWAITING_UNIT_STATUSES.includes(t.status));
  const duplicateCount = useMemo(() => findDuplicatePairs(tickets).filter(p => p.strong).length, [tickets]);

  // Draf otomatis: isian Walk-In disimpan di browser supaya tidak hilang saat reload / tab tertutup.
  const WALKIN_DRAFT_KEY = 'walkin-draft-v1';
  const draftRestoredRef = useRef(false);
  useEffect(() => {
    if (!walkInModal || draftRestoredRef.current) return;
    draftRestoredRef.current = true;
    try {
      const raw = localStorage.getItem(WALKIN_DRAFT_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (!d || Date.now() - (d.savedAt || 0) > 3 * 24 * 3600 * 1000) { localStorage.removeItem(WALKIN_DRAFT_KEY); return; }
      if (d.walkInBrand) setWalkInBrand(d.walkInBrand);
      if (d.walkInForm) setWalkInForm(f => ({
        ...f,
        ...d.walkInForm,
        name: String(d.walkInForm.name || '').toUpperCase(),
        product: String(d.walkInForm.product || '').toUpperCase(),
        sn: String(d.walkInForm.sn || '').toUpperCase(),
        issue: String(d.walkInForm.issue || '').toUpperCase(),
        kelengkapan: String(d.walkInForm.kelengkapan || '').toUpperCase(),
      }));
      if (Array.isArray(d.walkInUnits)) setWalkInUnits(d.walkInUnits);
      if (d.warrantySource) setWarrantySource(d.warrantySource);
      setOrderIdInput(String(d.orderIdInput || '').toUpperCase());
      setPurchaseDate(d.purchaseDate || '');
      setWarrantyProofUrl(d.warrantyProofUrl || '');
      setLegacyInvoiceNumber(String(d.legacyInvoiceNumber || '').toUpperCase());
      setWalkInStep(Math.min(Math.max(d.walkInStep || 0, 0), 3));
      toast('Draf Walk-In sebelumnya dipulihkan.', { icon: '📝' });
    } catch { /* storage tidak tersedia / draf rusak: abaikan */ }
  }, [walkInModal]);
  useEffect(() => {
    if (!walkInModal || !draftRestoredRef.current) return;
    const dirty = !!(walkInForm.name || walkInForm.email || walkInForm.phone || walkInForm.product || walkInForm.sn || walkInForm.issue || walkInUnits.length);
    const t = setTimeout(() => {
      try {
        if (!dirty) { localStorage.removeItem(WALKIN_DRAFT_KEY); return; }
        localStorage.setItem(WALKIN_DRAFT_KEY, JSON.stringify({ savedAt: Date.now(), walkInBrand, walkInForm, walkInUnits, warrantySource, orderIdInput, purchaseDate, warrantyProofUrl, legacyInvoiceNumber, walkInStep }));
      } catch { /* abaikan */ }
    }, 400);
    return () => clearTimeout(t);
  }, [walkInModal, walkInBrand, walkInForm, walkInUnits, warrantySource, orderIdInput, purchaseDate, warrantyProofUrl, legacyInvoiceNumber, walkInStep]);
  const clearWalkInDraft = () => {
    draftRestoredRef.current = false;
    setWalkInStep(0);
    setWalkInAddAfterWarranty(false);
    try { localStorage.removeItem(WALKIN_DRAFT_KEY); } catch { /* abaikan */ }
  };

  const resetWalkInForm = () => {
    clearWalkInDraft();
    setCheckInIds([]);
    setLegacyInvoiceNumber('');
    setWalkInModal(false);
    setWalkInUnits([]);
    setWalkInForm({ name: '', email: '', phone: '', product: '', productCategory: '', sn: '', issue: '', kelengkapan: '', originStore: agent.storeId || '', mark: '', unitOrigin: 'DN' });
    setWalkInPolicyAck(false);
    setFoundUser(null);
    setFoundUnits([]);
    setUseManualProduct(false);
    setWarrantyInfo(null);
    setWarrantySource('UNKNOWN');
    setOrderIdInput('');
    setPurchaseDate('');
    setWarrantyProofUrl('');
  };

  // Customer yang sudah bikin tiket online lalu datang bawa unitnya: tiket lama yang dipakai,
  // biar chat & PIN-nya nyambung. Unit dianggap diterima sama seperti Walk-In baru.
  const handleUseExistingTickets = async (existing: any[]) => {
    // Ditandai setuju di tiket, jadi staff wajib konfirmasi sama kayak Walk-In baru.
    if (!walkInPolicyAck) return toast.error(`Konfirmasi dulu bahwa pelanggan sudah diinformasikan ketentuan ${UNCLAIMED_DAYS} hari.`);
    const confirm = await PremiumConfirm.fire({
      title: 'Pakai Tiket Ini?',
      html: `Unit ${existing.map(t => `<b>${t.productName || t.id}</b>`).join(', ')} ditandai sudah diterima, lalu surat dan label bisa dicetak. Pastikan pelanggan sudah diberi tahu ketentuan ${UNCLAIMED_DAYS} hari.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Ya, Pakai Tiket Ini',
      cancelButtonText: 'Kembali',
    });
    if (!confirm.isConfirmed) return;

    setIsSubmittingWalkIn(true);
    const toastId = toast.loading('Memproses tiket...');
    try {
      const selectedStoreId = walkInForm.originStore || agent.storeId;
      const originStore = stores.find(s => s.id === selectedStoreId);
      const isAtServiceCenter = !!originStore?.isServiceCenter;
      const nextStatus = isAtServiceCenter ? 'In Queue' : 'In Transit to Center';
      const byName = agent?.name || 'Front Desk';
      // Batch baru biar surat & label cuma memuat unit yang benar-benar dibawa hari ini.
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const batch = writeBatch(db);
      existing.forEach(t => {
        const text = isAtServiceCenter
          ? `📦 Perangkat ${t.productName} sudah diterima di Service Center (${originStore?.name || selectedStoreId}) dan masuk antrean teknisi.`
          : `📦 Perangkat ${t.productName} sudah diterima di cabang ${originStore?.name || selectedStoreId} dan akan dikirim ke Service Center.`;
        batch.update(doc(db, 'tickets', t.id), {
          status: nextStatus,
          origin: 'walk_in',
          batchId,
          previousBatchId: t.batchId || null,
          walkInCheckInAt: serverTimestamp(),
          location: selectedStoreId || 'Pusat',
          originStoreId: selectedStoreId || agent.storeId || null,
          createdByStoreId: selectedStoreId || agent.storeId || null,
          unclaimedPolicyAccepted: true,
          unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
          unclaimedPolicyAcceptedVia: 'walk_in_staff',
          unclaimedPolicyAcceptedBy: byName,
          unreadCustomer: true,
          lastMessage: text,
          updatedAt: serverTimestamp(),
          ...buildStageTimeFields(t, nextStatus),
          ...(isAtServiceCenter
            ? { techQueuedAt: serverTimestamp(), deviceArrivedAt: serverTimestamp(), deviceReceivedBy: byName }
            : { deviceShippedAt: serverTimestamp(), inTransitAt: serverTimestamp() }),
        });
        batch.set(doc(collection(db, `tickets/${t.id}/messages`)), {
          text,
          senderId: auth.currentUser?.uid || 'staff',
          senderName: byName,
          isAdmin: true,
          createdAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, `tickets/${t.id}/logs`)), {
          text: `${byName} menerima unit di resepsionis memakai tiket yang sudah ada (${t.status} ke ${nextStatus}).`,
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();

      const first = existing[0];
      const customerName = first.userName || first.guestName || 'Kak';
      if (first.phone && !first.createdWaSentAt) {
        triggerTicketWa({
          event: 'TICKET_CREATED',
          ticketId: first.id,
          ticketIds: existing.map(t => t.id),
        }).catch(err => console.warn('Gagal kirim auto WA tiket lama:', err));
      }
      resetWalkInForm();
      setAutoPrint({});
      setCreatedLabelModal({
        isOpen: true,
        batchId,
        tickets: existing.map(t => ({ id: t.id, productName: t.productName })),
        pin: first.trackingPin,
        customerName,
        customerPhone: first.phone || '',
        brand: first.brand || walkInBrand,
        storeName: originStore?.name || originStore?.id || agent.storeId || '',
        waMessage: getWAWalkInCreatedMessage(customerName, first.brand || walkInBrand, first.trackingPin, existing),
      });
      toast.success('Unit diterima di tiket yang sudah ada.', { id: toastId });
    } catch (error: any) {
      console.error('Gagal memakai tiket yang ada:', error);
      toast.error(`Gagal memproses tiket: ${error?.code || error?.message || 'Unknown error'}`, { id: toastId, duration: 8000 });
    } finally {
      setIsSubmittingWalkIn(false);
    }
  };

  const handleWalkInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkInForm.name || !walkInForm.product || !walkInForm.issue) {
      return toast.error("Nama kustomer, produk, dan kendala wajib diisi!");
    }
    if (!isRegisteredMasterProduct(walkInForm.product)) {
      return toast.error("Nama produk tidak ada di database! Pilih dari daftar produk resmi atau tambahkan dulu di Pengaturan > Master Produk.");
    }
    if (!currentUnitCategory) {
      return toast.error("Pilih kategori produk (CE / PRO) dulu!");
    }
    if (warrantySource === 'LEGACY_RECEIPT' && (!purchaseDate || !warrantyProofUrl)) return toast.error("Nota lama wajib isi tanggal beli dan foto nota.");
    if (!walkInPolicyAck) {
      return toast.error(`Konfirmasi dulu bahwa pelanggan sudah diinformasikan ketentuan ${UNCLAIMED_DAYS} hari.`);
    }

    setIsSubmittingWalkIn(true);
    const toastId = toast.loading("Membuat tiket Walk-In...");

    // Buka window kosong DI SINI (bukan setelah await) — begitu ada async gap, browser
    // udah nggak nganggep ini "user gesture" lagi dan window.open bakal ke-block popup.
    // Nandain lagi nulis ke collection mana pas error, soalnya alur ini nulis
    // ke 4 tempat berbeda dan "permission-denied" doang nggak bilang yang mana.
    let step = 'inisialisasi';

    try {
      const finalUserId = foundUser ? foundUser.id : `GUEST-${Date.now()}`;
      const conciergeName = walkInBrand === 'Breville' ? 'Breville Care' : 'Bose Concierge';

      // Toko yang jadi Service Center (misal Pantai Indah Kapuk) bengkel teknisinya
      // fisik ada di situ juga — walk-in di toko ini langsung masuk antrean teknisi,
      // skip alur "kirim ke pusat -> terima di pusat" yang cuma perlu buat cabang lain.
      // Pakai toko asal yang dipilih staff (bisa beda dari toko login staff, misal
      // staff pusat input-in unit yang fisiknya masih ketinggalan di cabang).
      // Walk-in di cabang unitnya udah dipegang toko, tinggal dikirim — langsung
      // In Transit biar muncul di "Penerimaan Paket Cabang" pusat, bukan nyangkut
      // di "Menunggu Unit" (itu buat pelanggan online yang belum kirim unit).
      const selectedStoreId = walkInForm.originStore || agent.storeId;
      const originStore = stores.find(s => s.id === selectedStoreId);
      const isAtServiceCenter = !!originStore?.isServiceCenter;
      const initialStatus = isAtServiceCenter ? 'In Queue' : 'In Transit to Center';

      const upperCustomerName = walkInForm.name.trim().toUpperCase();
      // Semua unit yang di-antre + unit yang lagi diisi sekarang — jadi tiket TERPISAH
      // per unit, tapi berbagi 1 PIN & batchId biar cukup lacak/print sekali buat semuanya.
      const allUnits = [...walkInUnits, {
        productName: walkInForm.product, productCategory: currentUnitCategory, sn: walkInForm.sn, issue: walkInForm.issue, kelengkapan: walkInForm.kelengkapan, unitOrigin: walkInForm.unitOrigin,
        warrantySource, warrantyInfo, purchaseDate, warrantyProofUrl, legacyInvoiceNumber,
      }].map(u => ({
        ...u,
        productName: String(u.productName || '').trim().toUpperCase(),
        sn: String(u.sn || '').trim().toUpperCase(),
        issue: String(u.issue || '').trim().toUpperCase(),
        kelengkapan: String(u.kelengkapan || '').trim().toUpperCase(),
        legacyInvoiceNumber: String(u.legacyInvoiceNumber || '').trim().toUpperCase(),
      }));
      // Customer yang masih punya tiket aktif tetap 1 PIN, walau unitnya beda dan datangnya
      // nggak barengan. Batch tetap baru biar surat & label cuma memuat unit hari ini.
      const pin = sharedPinFor(walkInActiveTickets) || generatePin();
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const createdTickets: { id: string; productName: string; issueSummary: string }[] = [];

      // Semua unit ditulis lewat 1 writeBatch — commit-nya all-or-nothing. Sebelumnya
      // tiap unit di-await satu-satu di luar batch: kalau unit ke-3 dari 5 gagal, unit
      // 1-2 udah kepalang jadi tiket asli di database padahal staff cuma lihat 1 pesan
      // error umum, dan submit ulang bisa nge-dobelin unit yang sebenernya udah kebuat.
      // Dengan batch, gagal = nggak ada satu pun yang nyangkut, aman buat diulang.
      const batch = writeBatch(db);

      step = 'reserve nomor tiket';
      const ticketIds = await reserveTicketIds(walkInBrand, allUnits.length);

      for (let unitIndex = 0; unitIndex < allUnits.length; unitIndex++) {
        const unit = allUnits[unitIndex];
        const customId = ticketIds[unitIndex];

        // Daftarkan unit ke customer_units jika belum ada
        const isExistingUnit = foundUnits.some(u => String(u.productName || '').toUpperCase() === unit.productName);
        if (!isExistingUnit) {
          step = 'customer_units';
          batch.set(doc(collection(db, "customer_units")), {
            userId: finalUserId,
            pin: pin,
            productName: unit.productName,
            sn: unit.sn || '',
            createdAt: serverTimestamp()
          });
        }

        // Hitung status warranty berdasarkan sumber
        let finalWarrantyStatus = 'PENDING_VERIFICATION';
        let finalWarrantyExpiry: string | null = null;
        let finalLinkedOrderId: string | null = null;

        if (unit.warrantySource === 'OUR_ORDER' && unit.warrantyInfo?.found) {
          finalWarrantyStatus = unit.warrantyInfo.inWarranty
            ? 'IN_WARRANTY'
            : unit.warrantyInfo.expiryDate
            ? 'OUT_OF_WARRANTY'
            : 'PENDING_ACTIVATION'; // Order ditemukan tapi belum COMPLETED
          finalWarrantyExpiry = unit.warrantyInfo.expiryDate;
          finalLinkedOrderId = unit.warrantyInfo.orderId;
        } else if ((unit.warrantySource === 'EXTERNAL' || unit.warrantySource === 'LEGACY_RECEIPT') && unit.purchaseDate) {
          const expiry = new Date(unit.purchaseDate);
          expiry.setFullYear(expiry.getFullYear() + 1);
          finalWarrantyExpiry = expiry.toISOString();
          finalWarrantyStatus = expiry > new Date() ? 'IN_WARRANTY' : 'OUT_OF_WARRANTY';
        }

        step = 'tickets (buat tiket utama)';
        batch.set(doc(db, "tickets", customId), {
          userId: finalUserId,
          userName: upperCustomerName,
          userEmail: walkInForm.email.toLowerCase() || 'walkin@store.local',
          phone: walkInForm.phone ? normalizePhone(walkInForm.phone) : '',
          productName: unit.productName,
          productCategory: unit.productCategory,
          serialNumber: unit.sn.trim() || '-',
          issueSummary: unit.issue,
          kelengkapan: unit.kelengkapan,
          brand: walkInBrand,
          trackingPin: pin,
          batchId,
          status: initialStatus,
          origin: 'walk_in',
          location: selectedStoreId || 'Pusat',
          createdByEmail: agent?.email || null,
          createdByName: agent?.name || null,
          createdByStoreId: selectedStoreId || agent?.storeId || null,
          originStoreId: selectedStoreId || agent?.storeId || null,
          mark: walkInForm.mark || null,
          unitOrigin: unit.unitOrigin || 'DN',
          unclaimedPolicyAccepted: true,
          unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
          unclaimedPolicyAcceptedVia: 'walk_in_staff',
          unclaimedPolicyAcceptedBy: agent?.name || agent?.email || null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          ...(initialStatus === 'In Queue' && {
            techQueuedAt: serverTimestamp(),
            deviceArrivedAt: serverTimestamp(),
            deviceReceivedBy: agent?.name || 'Front Desk',
            ...buildHandoffSignal({
              target: 'TECH',
              byRole: 'ADMIN',
              byName: agent?.name || agent?.email || 'Front Desk',
              note: 'Walk-In masuk antrean servis',
              timestampValue: serverTimestamp(),
            }),
          }),
          ...(initialStatus === 'In Transit to Center' && {
            deviceShippedAt: serverTimestamp(),
            inTransitAt: serverTimestamp(),
            ...buildHandoffSignal({
              target: 'ADMIN',
              byRole: 'ADMIN',
              byName: agent?.name || agent?.email || 'Cabang',
              note: 'Unit cabang dikirim ke Pusat',
              timestampValue: serverTimestamp(),
            }),
          }),
          totalCost: 0,
          unreadAdmin: false,
          unreadCustomer: true,
          lastMessage: initialStatus === 'In Queue' ? "Perangkat diterima di Service Center & masuk antrean teknisi." : "Perangkat diterima di toko cabang & dalam pengiriman ke Service Center Pusat.",
          warrantySource: unit.warrantySource,
          ...(unit.warrantySource === 'LEGACY_RECEIPT' && unit.legacyInvoiceNumber.trim() && { legacyInvoiceNumber: unit.legacyInvoiceNumber.trim() }),
          warrantyStatus: finalWarrantyStatus,
          warrantyExpiry: finalWarrantyExpiry,
          linkedOrderId: finalLinkedOrderId,
          ...(unit.warrantyProofUrl && { warrantyProofUrl: unit.warrantyProofUrl }),
          ...(unit.purchaseDate && { warrantyPurchaseDate: unit.purchaseDate }),
        });

        step = 'tickets/messages (pesan pembuka)';
        batch.set(doc(collection(db, `tickets/${customId}/messages`)), {
          text: `${isAtServiceCenter
            ? `📦 Halo ${upperCustomerName}! Perangkat ${unit.productName} Anda telah kami terima di Service Center dan langsung masuk ke antrean teknisi kami.`
            : `📦 Halo ${upperCustomerName}! Perangkat ${unit.productName} Anda telah kami terima di Front Desk. Saat ini perangkat sedang dalam proses pengiriman internal menuju Service Center Pusat kami.`} Ketentuan: ${unclaimedPolicyShort()}`,
          senderId: 'system',
          senderName: conciergeName,
          isSystem: true,
          createdAt: serverTimestamp()
        });

        step = 'tickets/internalMessages (catatan internal)';
        batch.set(doc(collection(db, `tickets/${customId}/internalMessages`)), {
          text: isAtServiceCenter
            ? `📦 [WALK-IN SERVICE CENTER] Perangkat ${unit.productName} diserahkan langsung oleh pelanggan di Service Center (${originStore?.name || 'Pusat'}) dan langsung masuk ke antrean teknisi.`
            : `📦 [WALK-IN TOKO CABANG] Perangkat ${unit.productName} diterima di cabang ${originStore?.name || selectedStoreId} oleh ${agent.name || 'Staff'}. Masuk daftar Penerimaan Paket Cabang — menunggu diterima di Service Center Pusat.`,
          senderId: auth.currentUser?.uid || 'staff',
          senderName: agent.name || 'Staff',
          isAdmin: true,
          createdAt: serverTimestamp()
        });

        step = 'tickets/logs (log internal)';
        batch.set(doc(collection(db, `tickets/${customId}/logs`)), {
          text: `Admin/Front Desk (${agent.name}) membuat tiket Walk-In. Perangkat berstatus ${initialStatus}${isAtServiceCenter ? ' (dibuat langsung di Service Center).' : ' (dikirim ke Service Center Pusat, menunggu diterima).'}`,
          createdAt: serverTimestamp()
        });

        createdTickets.push({ id: customId, productName: unit.productName, issueSummary: unit.issue });
      }

      step = 'commit batch';
      await batch.commit();

      // Tulis balik kategori CE/PRO ke Master Produk (buat baru kalau produknya belum
      // ada di master, mis. nama dari katalog Sanity). Di luar batch & nggak di-await
      // gagalnya — tiketnya udah kebuat, ini cuma pelengkap master data.
      syncProductCategories(allUnits.map(u => ({ name: u.productName, category: u.productCategory })));

      // Email konfirmasi ke customer — PIN, rincian tiap unit (produk/kendala/kelengkapan),
      // dan panduan cara cek status. Cuma dikirim kalau email beneran diisi (bukan
      // fallback walkin@store.local) — nggak di-await, jangan sampai bikin staff nunggu.
      if (walkInForm.email.trim()) {
        fetch('/api/send-service-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
          body: JSON.stringify({
            email: walkInForm.email.trim(),
            ticketId: batchId,
            action: 'WALKIN_CREATED',
            customerName: upperCustomerName,
            brand: walkInBrand,
            pin,
            units: allUnits.map((u, i) => ({
              ticketId: createdTickets[i]?.id,
              productName: u.productName,
              issue: u.issue,
              kelengkapan: u.kelengkapan,
            })),
          })
        }).catch(emailErr => console.warn("Gagal mengirim email konfirmasi Walk-In:", emailErr));
      }

      const waCustomerName = upperCustomerName || 'KAK';
      const waPhone = walkInForm.phone ? normalizePhone(walkInForm.phone) : '';
      const waMessage = getWAWalkInCreatedMessage(waCustomerName, walkInBrand, pin, createdTickets);

      if (waPhone && createdTickets.length > 0) {
        triggerTicketWa({
          event: 'TICKET_CREATED',
          ticketId: createdTickets[0].id,
          ticketIds: createdTickets.map(t => t.id),
        }).catch(err => console.warn('Gagal kirim auto WA Walk-In:', err));
      }

      resetWalkInForm();

      // Modal ini tetap ada sebagai jalur cetak ulang & pengingat surat belum tercetak.
      setAutoPrint({});
      setCreatedLabelModal({
        isOpen: true,
        batchId,
        tickets: createdTickets,
        pin,
        customerName: waCustomerName,
        customerPhone: waPhone,
        brand: walkInBrand,
        storeName: originStore?.name || originStore?.id || agent.storeId || '',
        waMessage,
      });

      toast.success(`${createdTickets.length} tiket berhasil dibuat!`, { id: toastId });

    } catch (error: any) {
      console.error(`Walk-In Ticket Error (step: ${step}):`, error);
      const detail = error?.code || error?.message || 'Unknown error';
      toast.error(`Gagal di tahap "${step}": ${detail}`, { id: toastId, duration: 8000 });
    } finally {
      setIsSubmittingWalkIn(false);
    }
  };

  const openCardMenu = (e: React.MouseEvent<HTMLElement>, ticket: any, sections: CardActionSection[]) => {
    if (activeActionMenuTicketId === ticket.id) {
      setActiveActionMenuTicketId(null);
      setActionMenuState(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < 360 && rect.top > spaceBelow;
    setActionMenuState({
      ticketId: ticket.id,
      top: openUpward ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(8, window.innerWidth - rect.right),
      openUpward,
      maxHeight: Math.max(200, (openUpward ? rect.top : spaceBelow) - 24),
      sections,
      ticketTitle: ticket.productName || ticket.id,
    });
    setActiveActionMenuTicketId(ticket.id);
  };

  const getTimeElapsed = (timestamp: any) => {
    if (!timestamp) return '';
    const ms = typeof timestamp === 'string' ? new Date(timestamp).getTime() : (timestamp.toDate ? timestamp.toDate().getTime() : new Date(timestamp).getTime());
    const diffMins = Math.floor((Date.now() - ms) / 60000);
    if (diffMins < 1) return 'Baru saja';
    if (diffMins < 60) return `${diffMins}m lalu`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}j lalu`;
    return `${Math.floor(diffHrs / 24)}h lalu`;
  };

  // [+] Tanggal & jam lengkap tiket dibuat — dipakai sebagai tooltip di kartu kanban
  const getFullDate = (timestamp: any) => {
    if (!timestamp) return '-';
    const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return d.toLocaleString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB';
  };

  // [+] Versi ringkas (tanggal + jam) — dipakai di kolom "Dibuat" tampilan List
  const getShortDateTime = (timestamp: any) => {
    if (!timestamp) return { date: '-', time: '' };
    const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return {
      date: d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }),
      time: d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    };
  };

  // Update baru dari Teknisi/Customer selalu paling atas agar tidak tenggelam di antrean;
  // lalu prioritas/garansi dan urutan FIFO/pilihan admin.
  const sortByPriority = (arr: any[]) =>
    [...arr].sort((a, b) => {
      const unreadDiff = (isUnreadHandoffFor(b, 'ADMIN') ? 1 : 0) - (isUnreadHandoffFor(a, 'ADMIN') ? 1 : 0);
      if (unreadDiff !== 0) return unreadDiff;
      if (isUnreadHandoffFor(a, 'ADMIN') && isUnreadHandoffFor(b, 'ADMIN')) {
        const handoffDiff = handoffTimestampMs(b.lastHandoffAt) - handoffTimestampMs(a.lastHandoffAt);
        if (handoffDiff !== 0) return handoffDiff;
      }
      const score = (t: any) => (t.isWarranty ? 2 : 0) + (t.isPriority ? 1 : 0);
      const scoreDiff = score(b) - score(a);
      if (scoreDiff !== 0) return scoreDiff;
      const created = (t: any) => toMillis(t.createdAt) || toMillis(t.updatedAt);
      if (sortMode === 'newest') return created(b) - created(a);
      if (sortMode === 'activity') return (toMillis(b.updatedAt) || created(b)) - (toMillis(a.updatedAt) || created(a));
      return created(a) - created(b);
    });

  const getSLAInfo = (ticket: any) => {
    const toMs = (ts: any): number | null => {
      if (!ts) return null;
      if (ts.toDate) return ts.toDate().getTime();
      const d = new Date(ts);
      return isNaN(d.getTime()) ? null : d.getTime();
    };
    const fmt = (ms: number) => {
      const h = (Date.now() - ms) / 3600000;
      if (h < 1) return `${Math.floor(h * 60)}m`;
      if (h < 24) return `${Math.floor(h)}j`;
      const days = Math.floor(h / 24);
      const rem = Math.floor(h % 24);
      return rem > 0 ? `${days}h ${rem}j` : `${days}h`;
    };
    const colorTotal = (h: number | null) =>
      h === null ? '' : h < 24 ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : h < 48 ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-red-50 text-red-600 border-red-100';
    const colorTech = (h: number | null) =>
      h === null ? '' : h < 8 ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : h < 24 ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-red-50 text-red-600 border-red-100';
    const createdMs = toMs(ticket.createdAt);
    const techMs = toMs(ticket.techQueuedAt) || toMs(ticket.assignedAt);
    // Waktu nunggu keputusan CUSTOMER approve/reject harga dikeluarin dari jam SLA —
    // di luar kendali staff, jangan sampai bikin badge kelihatan merah cuma gara-gara
    // customernya lama mikir. Sama persis prinsipnya kayak src/lib/slaCheck.ts.
    const waitMs = (ticket.waitingApprovalMs || 0)
      + (ticket.status === 'Waiting Approval' && toMs(ticket.waitingApprovalStartedAt) ? Date.now() - toMs(ticket.waitingApprovalStartedAt)! : 0);
    const totalHrs = createdMs ? (Date.now() - createdMs - waitMs) / 3600000 : null;
    const techHrs = techMs ? (Date.now() - techMs - waitMs) / 3600000 : null;
    return {
      total: createdMs ? fmt(createdMs) : null,
      tech: techMs ? fmt(techMs) : null,
      totalClass: colorTotal(totalHrs),
      techClass: colorTech(techHrs)
    };
  };

  // Cek apakah unit dalam transit sudah melewati SLA 3 hari (> 72 jam)
  const isTransitOverdue = (ticket: any) => {
    if (ticket.status !== 'In Transit to Center') return false;
    const ts = ticket.deviceShippedAt || ticket.updatedAt;
    if (!ts) return false;
    const ms = ts.toDate ? ts.toDate().getTime() : (typeof ts === 'string' ? new Date(ts).getTime() : ts.toMillis ? ts.toMillis() : new Date(ts).getTime());
    if (isNaN(ms)) return false;
    return (Date.now() - ms) > 72 * 3600 * 1000;
  };

  // Salin template pesan update WhatsApp untuk pelanggan / koordinasi cabang toko
  const copyTicketWAUpdate = (ticket: any) => {
    const storeName = ticket.location ? getStoreName(ticket.location) : '';
    const text = `Halo Kak ${ticket.userName || 'Pelanggan'}! Update mengenai perbaikan perangkat *${ticket.productName}* (${ticket.id}) di Bose Service Center:
Status: *${ticket.status}*
${ticket.serialNumber && ticket.serialNumber !== '-' ? `Serial Number: ${ticket.serialNumber}\n` : ''}${storeName ? `Cabang Asal: ${storeName}\n` : ''}
PIN Pelacakan: *${ticket.trackingPin || '-'}*
Lacak status & chat langsung: https://bose.id/service

Terima kasih atas kepercayaan Anda kepada Bose Indonesia.`;
    navigator.clipboard.writeText(text);
    toast.success("Pesan update WhatsApp berhasil disalin!");
  };

  const columns = [
    { id: 'Consultation', title: 'Konsultasi', statuses: ['Consultation'], icon: MessageSquare, badge: 'bg-blue-100 text-blue-700', border: 'border-blue-200' },
    { id: 'Awaiting Device', title: 'Menunggu Unit', statuses: ['Awaiting Device', 'In Transit to Center'], icon: Package, badge: 'bg-orange-100 text-orange-700', border: 'border-orange-200' },
    { id: 'Tech Check', title: 'Area Teknisi', statuses: ['In Queue', 'On Check', 'Waiting Sparepart', 'Cancel Perbaikan', 'Approved - Ready to Repair', 'In Repair'], icon: Wrench, badge: 'bg-sky-100 text-sky-700', border: 'border-sky-200' },
    { id: 'Cost Approval', title: 'Konfirmasi Biaya', statuses: ['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'], icon: DollarSign, badge: 'bg-purple-100 text-purple-700', border: 'border-purple-200' },
    { id: 'Completed', title: 'Selesai · Set Ready', statuses: ['Completed'], icon: CheckCircle2, badge: 'bg-emerald-100 text-emerald-700', border: 'border-emerald-200' },
    { id: 'Void', title: 'Void', statuses: ['Void'], icon: Ban, badge: 'bg-slate-200 text-slate-800', border: 'border-slate-300' },
    { id: 'Ready', title: 'Siap di Pusat', statuses: ['Ready to Pickup', 'Ready to Ship', 'Cancelled - Pending Payment'], icon: CheckCircle2, badge: 'bg-teal-100 text-teal-700', border: 'border-teal-200' },
    { id: 'Delivery', title: 'Cabang & Ekspedisi', statuses: ['Shipped to Store', 'Arrived at Store', 'Shipped to Customer'], icon: Send, badge: 'bg-indigo-100 text-indigo-700', border: 'border-indigo-200' },
  ];

  const ADMIN_COLUMN_GUIDES: Record<string, ColumnGuide> = {
    Consultation: {
      id: 'Consultation',
      title: 'Konsultasi',
      owner: 'After Sales & Pelanggan',
      statuses: ['Consultation'],
      summary: 'Tiket baru dari pengajuan web sebelum unit fisik diserahkan atau dikirim ke Service Center.',
      items: [
        { title: 'Cek Keluhan & Verifikasi Awal', description: 'Tanyakan kronologi kerusakan, pastikan unit sesuai, dan cek klaim garansi (jika ada).' },
        { title: 'Terbitkan Tiket → Menunggu Unit', description: 'Klik Proses → Terbitkan Tiket setelah pelanggan sepakat mengirim atau membawa unit ke Service Center.' },
        { title: 'Selesai Konsultasi (Tutup)', description: 'Jika keluhan terselesaikan lewat panduan chat tanpa perbaikan unit, langsung arsipkan ke Closed.' },
      ],
    },
    'Awaiting Device': {
      id: 'Awaiting Device',
      title: 'Menunggu Unit',
      owner: 'Pelanggan / Cabang & Admin Pusat',
      statuses: ['Awaiting Device', 'In Transit to Center'],
      summary: 'Tiket sudah terbit dan menunggu perangkat tiba secara fisik di Service Center Pusat.',
      items: [
        { title: 'Menunggu Pengiriman Pelanggan (Awaiting Device)', description: 'Pelanggan belum menyerahkan unit. Saat barang datang di Pusat, klik Terima Unit agar masuk ke Antrean Teknisi.' },
        { title: 'Kirim Internal Cabang ke Pusat (In Transit to Center)', description: 'Unit Walk-In dari cabang sedang dikirim ke Pusat (target transit ≤ 3 hari). Gunakan Terima di Pusat atau Penerimaan Batch saat fisik tiba.' },
      ],
    },
    'Tech Check': {
      id: 'Tech Check',
      title: 'Area Teknisi',
      owner: 'Tim Teknisi (+ Gudang Sparepart)',
      statuses: ['In Queue', 'On Check', 'Waiting Sparepart', 'Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan'],
      summary: 'Unit sedang berada di area bengkel teknisi. Admin tetap dapat memantau SLA, mengedit biaya, atau membatalkan bila diminta pelanggan.',
      items: [
        { title: 'Antre & Pengecekan (In Queue / On Check)', description: 'Teknisi mengambil unit sesuai antrean FIFO / Prioritas lalu mendiagnosa kerusakan.' },
        { title: 'Sudah ACC Biaya (Siap Repair / In Repair)', description: 'Pelanggan sudah menyetujui estimasi harga atau unit garansi — teknisi mengerjakan perbaikan hingga QC.' },
        { title: 'Tunggu Part ACC & Copot Part (Cancel Perbaikan)', description: 'Tiket menunggu konfirmasi stok sparepart dari Gudang, atau teknisi sedang mencopot part akibat perbaikan dibatalkan.' },
      ],
    },
    'Cost Approval': {
      id: 'Cost Approval',
      title: 'Konfirmasi Biaya',
      owner: 'After Sales & Pelanggan',
      statuses: ['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel', 'Completed (Perlu Harga)'],
      summary: 'Memisahkan tiket yang membutuhkan pengajuan harga, persetujuan biaya pelanggan, atau negosiasi penawaran ditolak.',
      items: [
        { title: 'Perlu Harga (Needs Pricing)', description: 'Teknisi sudah mengirim diagnosa atau daftar sparepart. After Sales wajib membuka Proses → Ajukan Harga agar penawaran terkirim ke pelanggan.' },
        { title: 'Menunggu ACC Pelanggan (Waiting Approval)', description: 'Penawaran harga sudah dikirim ke halaman tracking. Pantau chat/WA atau lakukan Revisi / Tarik Pengajuan jika ada koreksi.' },
        { title: 'Penawaran Ditolak (Offer Rejected)', description: 'Pelanggan menolak estimasi biaya. Negosiasi & Revisi Harga, proses Tukar Baru (jika garansi), atau klik Copot Part (Fix Batal) ke teknisi.' },
      ],
    },
    Completed: {
      id: 'Completed',
      title: 'Selesai · Set Ready',
      owner: 'After Sales (Lemparan Teknisi)',
      statuses: ['Completed'],
      summary: 'Hasil akhir pekerjaan teknisi (Selesai Repair, Unit Aman, maupun Part Discontinued) yang siap ditentukan jalur serah terimanya oleh After Sales.',
      items: [
        { title: 'Siap Diambil di Pusat (Ready to Pickup)', description: 'Unit diambil langsung di Service Center Pusat — otomatis mengirim Auto WA + info batas pengambilan 3 bulan / 90 hari.' },
        { title: 'Kirim ke Toko Asal (Ready to Ship)', description: 'Untuk unit cabang agar disiapkan pengiriman balik ke toko asal — otomatis mengirim Auto WA ke pelanggan.' },
        { title: 'Proses Tukar Baru / Arsipkan Tiket', description: 'Khusus klaim garansi/prioritas yang diganti unit baru, atau arsipkan langsung (Closed) bila serah terima sudah selesai.' },
      ],
    },
    Void: {
      id: 'Void',
      title: 'Void',
      owner: 'After Sales (Lemparan Teknisi / Admin)',
      statuses: ['Void'],
      summary: 'Tiket pemeriksaan Void (tidak ada perbaikan / batal tanpa biaya perbaikan) yang perlu diproses serah terimanya ke pelanggan.',
      items: [
        { title: 'Set Siap Ambil / Kirim ke Toko Asal', description: 'Atur pengembalian unit Void ke pelanggan di Pusat (Ready to Pickup) atau dikirim ke cabang asal (Ready to Ship).' },
        { title: 'Tukar Baru / Arsipkan Tiket', description: 'Arsipkan (Closed) jika unit sudah diserahkan atau pengajuan selesai tanpa pengiriman.' },
      ],
    },
    Ready: {
      id: 'Ready',
      title: 'Siap di Pusat',
      owner: 'Front Desk / Kasir Pusat',
      statuses: ['Ready to Pickup', 'Ready to Ship', 'Cancelled - Pending Payment'],
      summary: 'Unit siap diserahkan ke pelanggan di Pusat atau dikemas untuk pengiriman. Timer batas pengambilan 90 hari aktif di tahap ini.',
      items: [
        { title: 'Diambil Pelanggan (Ready to Pickup)', description: 'Tunggu pelanggan datang ke Pusat. Klik Proses → Serah Terima / Ambil & Bayar untuk foto bukti & konfirmasi pembayaran.' },
        { title: 'Siap Dikirim (Ready to Ship)', description: 'Klik Kirim ke Toko untuk unit cabang, atau Jadwalkan Kurir Toko / input resi pengiriman ke pelanggan.' },
        { title: 'Pengembalian Unit Batal (Cancelled - Pending Payment)', description: 'Unit batal servis yang menunggu diambil atau diselesaikan cancel fee-nya sebelum masuk arsip Cancelled.' },
      ],
    },
    Delivery: {
      id: 'Delivery',
      title: 'Cabang & Ekspedisi',
      owner: 'Tim Cabang Toko & Kurir',
      statuses: ['Shipped to Store', 'Arrived at Store', 'Shipped to Customer'],
      summary: 'Memantau unit yang sedang dikirim balik ke toko cabang atau langsung melalui ekspedisi ke alamat pelanggan.',
      items: [
        { title: 'Dalam Pengiriman ke Toko (Shipped to Store)', description: 'Unit dikirim dari Pusat ke cabang asal. Staf cabang wajib klik Sampai Toko begitu paket diterima (otomatis kirim Auto WA).' },
        { title: 'Tiba di Toko Cabang (Arrived at Store)', description: 'Unit berada di toko cabang menunggu diambil pelanggan. Lakukan Serah Terima / Ambil & Bayar di kasir cabang.' },
        { title: 'Dikirim Kurir ke Pelanggan (Shipped to Customer)', description: 'Paket dalam perjalanan via ekspedisi; klik Tutup Tiket setelah konfirmasi diterima pelanggan.' },
      ],
    },
  };

  // Memetakan tiket ke kolom Admin secara tegas:
  // - Tiket dengan biaya belum ACC / butuh harga / ditolak selalu masuk Konfirmasi Biaya (kecuali sudah di tahap final / Void / Discontinued).
  // - Waiting Sparepart yang biayanya SUDAH ACC pindah ke Area Teknisi agar terpisah jelas dari yang belum ACC.
  // - Selesai · Set Ready hanya menampung Completed yang sudah siap diserahkan/set Ready (bukan yang masih nunggu harga).
  const isTicketInAdminColumn = (ticket: any, columnId: string): boolean => {
    if (ticket.status === 'Closed' || ticket.status === 'Cancelled') return false;

    const isCostPending = isCostPendingTicket(ticket);
    const isFinalStage = ['Cancel Perbaikan', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Cancelled - Pending Payment'].includes(ticket.status);

    if (columnId === 'Cost Approval') {
      if (isCostPending && !isFinalStage) return true;
      return !isNoRepairOutcome(ticket) && ['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'].includes(ticket.status);
    }

    if (isCostPending && !isFinalStage) {
      return false;
    }

    if (columnId === 'Consultation') return ticket.status === 'Consultation';
    if (columnId === 'Awaiting Device') return ['Awaiting Device', 'In Transit to Center'].includes(ticket.status);
    if (columnId === 'Tech Check') return ['In Queue', 'On Check', 'Waiting Sparepart', 'Cancel Perbaikan', 'Approved - Ready to Repair', 'In Repair'].includes(ticket.status);
    if (columnId === 'Completed') return isAdminCompletedReadyTicket(ticket);
    if (columnId === 'Void') return ticket.status === 'Void' || (ticket.status === 'Completed' && !!ticket.voidCheck);
    if (columnId === 'Ready') return ['Ready to Pickup', 'Ready to Ship', 'Cancelled - Pending Payment'].includes(ticket.status);
    if (columnId === 'Delivery') return ['Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(ticket.status);

    return false;
  };

  // Filter cepat di bawah header kolom — setiap kolom relevan punya kelompok jelas.
  const COLUMN_QUICK_FILTERS: Record<string, { id: string; label: string; match: (t: any) => boolean }[]> = {
    'Awaiting Device': [
      { id: 'transit', label: 'Kirim Cabang', match: t => t.status === 'In Transit to Center' },
      { id: 'waiting', label: 'Belum Dikirim', match: t => t.status === 'Awaiting Device' },
    ],
    'Tech Check': [
      { id: 'part', label: 'Tunggu Part', match: t => isTicketPendingPart(t) },
      { id: 'acc', label: 'Sudah ACC', match: t => isCostApprovedTicket(t) },
      { id: 'cancelPart', label: 'Copot Part', match: t => t.status === 'Cancel Perbaikan' },
      { id: 'queue', label: 'Antre / Dicek', match: t => ['In Queue', 'On Check', 'In Repair'].includes(t.status) && !isCostApprovedTicket(t) },
    ],
    'Cost Approval': [
      { id: 'pricing', label: 'Perlu Harga', match: t => !(t.costStatus === 'Offer Rejected' || t.costStatus === 'Rejected' || t.status === 'Waiting Cancel') && !(t.costStatus === 'Awaiting Approval' || t.status === 'Waiting Approval') },
      { id: 'awaiting', label: 'Tunggu ACC', match: t => !(t.costStatus === 'Offer Rejected' || t.costStatus === 'Rejected' || t.status === 'Waiting Cancel') && (t.costStatus === 'Awaiting Approval' || t.status === 'Waiting Approval') },
      { id: 'rejected', label: 'Ditolak', match: t => t.costStatus === 'Offer Rejected' || t.costStatus === 'Rejected' || t.status === 'Waiting Cancel' },
    ],
    'Completed': [
      { id: 'repair', label: 'Perbaikan', match: t => !t.isExchange && !t.voidCheck && !t.partDiscontinued },
      { id: 'noRepair', label: 'Part Discontinued', match: t => !t.isExchange && !!t.partDiscontinued },
      { id: 'exchange', label: 'Tukar Baru', match: t => !!t.isExchange },
    ],
    'Ready': [
      { id: 'pickup', label: 'Siap Ambil', match: t => t.status === 'Ready to Pickup' && !t.scheduledShipDate },
      { id: 'ship', label: 'Siap Kirim / Jadwal', match: t => t.status === 'Ready to Ship' || !!t.scheduledShipDate },
    ],
    'Delivery': [
      { id: 'arrived', label: 'Tiba di Toko', match: t => t.status === 'Arrived at Store' },
      { id: 'storeShip', label: 'Kirim Toko', match: t => t.status === 'Shipped to Store' },
      { id: 'custShip', label: 'Kurir Customer', match: t => t.status === 'Shipped to Customer' },
    ],
  };

  // [+] SLA Breach — tiket aktif yang total waktunya udah masuk zona merah (>= 48j) atau fase teknisi >= 24j.
  // Dikecualikan: Closed/Cancelled (arsip) + Ready / Delivery + Completed yang biayanya sudah ACC
  const isSLABreached = (ticket: any) => {
    const readyStatuses = columns.find(c => c.id === 'Ready')?.statuses || [];
    const deliveryStatuses = columns.find(c => c.id === 'Delivery')?.statuses || [];
    const doneStatuses = ['Closed', 'Cancelled', 'Void', ...readyStatuses, ...deliveryStatuses];
    if (doneStatuses.includes(ticket.status)) return false;
    if (ticket.status === 'Completed' && ticket.costStatus === 'Approved') return false;
    const sla = getSLAInfo(ticket);
    return sla.totalClass.includes('red') || sla.techClass.includes('red');
  };

  const baseScopedTickets = useMemo(() => {
    return tickets.filter(t => {
      if (t.status === 'Closed' || t.status === 'Cancelled') return false;
      if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
      if (onlyUnreadFilter && !needsReply(t)) return false;

      if (ticketTypeFilter === 'CUSTOMER') {
        if (t.ticketType && t.ticketType !== 'CUSTOMER') return false;
      } else if (ticketTypeFilter === 'INTERNAL') {
        if (t.ticketType !== 'INTERNAL_STOCK_REPAIR') return false;
      }

      // [+] Filter Cabang Toko ('ALL' | 'MY_STORE' | storeId)
      if (storeScopeFilter === 'MY_STORE' && agent?.storeId) {
        if (t.location !== agent.storeId && t.originStore !== agent.storeId && t.createdByStoreId !== agent.storeId) return false;
      } else if (storeScopeFilter !== 'ALL' && storeScopeFilter !== 'MY_STORE') {
        if (t.location !== storeScopeFilter && t.originStore !== storeScopeFilter && t.createdByStoreId !== storeScopeFilter) return false;
      }

      if (deferredSearch.trim()) {
        const q = deferredSearch.toLowerCase().trim();
        const qNoDash = q.replace(/-/g, '');
        const inv = (t.invoiceNumber || '').toLowerCase();
        const digitsOnly = deferredSearch.replace(/\D/g, '');
        const matchAmount = digitsOnly.length >= 3 && [t.totalCost, t.repairCost, t.cost, t.paymentConfirmedAmount]
          .some(v => v != null && String(Math.round(Number(v))).includes(digitsOnly));
        return (
          t.id.toLowerCase().includes(q) ||
          (inv && (inv.includes(q) || (qNoDash && inv.replace(/-/g, '').includes(qNoDash)))) ||
          (t.linkedOrderId && t.linkedOrderId.toLowerCase().includes(q)) ||
          (t.orderId && t.orderId.toLowerCase().includes(q)) ||
          (t.snReference?.orderId && t.snReference.orderId.toLowerCase().includes(q)) ||
          (t.userName && t.userName.toLowerCase().includes(q)) ||
          (t.userEmail && t.userEmail.toLowerCase().includes(q)) ||
          (t.productName && t.productName.toLowerCase().includes(q)) ||
          (t.trackingPin && t.trackingPin.toLowerCase().includes(q)) ||
          (t.serialNumber && t.serialNumber.toLowerCase().includes(q)) ||
          (t.snReference?.sn && t.snReference.sn.toLowerCase().includes(q)) ||
          (t.phone && t.phone.toLowerCase().includes(q)) ||
          (t.customerPhone && t.customerPhone.toLowerCase().includes(q)) ||
          matchAmount
        );
      }
      return true;
    });
  }, [tickets, activeBrandFilter, onlyUnreadFilter, storeScopeFilter, agent, ticketTypeFilter, deferredSearch]);

  const matchesFocusFilter = (t: any): boolean => {
    if (focusFilter === 'ALL') return true;
    if (focusFilter === 'NEEDS_ADMIN') {
      const h = getAdminHandoff(t);
      return (h.owner === 'ADMIN' || h.owner === 'BRANCH') && h.actionNeeded;
    }
    if (focusFilter === 'NEEDS_REPLY') {
      return isTicketWaitingHumanReply(t);
    }
    if (focusFilter === 'FROM_TECH') {
      return t.status === 'Waiting Pricing' || t.status === 'Completed' || t.status === 'Void' || (t.status === 'Waiting Sparepart' && t.costStatus === 'Needs Pricing');
    }
    if (focusFilter === 'COST_APPROVED') {
      return isCostApprovedTicket(t);
    }
    if (focusFilter === 'COST_PENDING') {
      return isCostPendingTicket(t);
    }
    if (focusFilter === 'STALE_30D') {
      return getTicketAgeDays(t) >= 30;
    }
    return true;
  };

  const filteredTickets = useMemo(() => {
    return baseScopedTickets.filter(t => {
      if (!matchesFocusFilter(t)) return false;
      if (viewMode === 'list' && listStatusFilter !== 'All') {
        if (!isTicketInAdminColumn(t, listStatusFilter)) return false;
      }
      return true;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseScopedTickets, focusFilter, viewMode, listStatusFilter]);

  const columnTicketsMap = useMemo(() => {
    const map: Record<string, any[]> = {};
    columns.forEach(col => {
      map[col.id] = sortByPriority(filteredTickets.filter(t => isTicketInAdminColumn(t, col.id)));
    });
    return map;
  }, [filteredTickets, sortMode]);

  const replyCount = useMemo(() => tickets.filter(t => (activeBrandFilter === 'All' || t.brand === activeBrandFilter) && needsReply(t)).length, [tickets, activeBrandFilter]);
  const inTransitCount = useMemo(() => tickets.filter(t => t.status === 'In Transit to Center').length, [tickets]);
  const badgeToneCls = (tone: string) =>
    tone === 'violet' ? 'bg-violet-50 text-violet-800 border-violet-200'
    : tone === 'emerald' ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
    : tone === 'rose' ? 'bg-rose-50 text-rose-700 border-rose-200'
    : tone === 'teal' ? 'bg-teal-50 text-teal-800 border-teal-200'
    : tone === 'orange' ? 'bg-orange-50 text-orange-800 border-orange-200'
    : tone === 'amber' ? 'bg-amber-50 text-amber-800 border-amber-200'
    : tone === 'sky' ? 'bg-sky-50 text-sky-700 border-sky-200'
    : 'bg-gray-100 text-gray-600 border-gray-200';
  const activeFilterCount = (storeScopeFilter !== 'ALL' ? 1 : 0) + (ticketTypeFilter !== 'ALL' ? 1 : 0) + (onlyUnreadFilter ? 1 : 0) + (focusFilter !== 'ALL' ? 1 : 0);
  const resetFilters = () => { setStoreScopeFilter('ALL'); setTicketTypeFilter('ALL'); setOnlyUnreadFilter(false); setFocusFilter('ALL'); setListStatusFilter('All'); };
  const listTickets = useMemo(() => sortByPriority(filteredTickets), [filteredTickets, sortMode]);

  // Satu model per tiket: dipakai kartu Papan & baris List supaya tombol dan menunya selalu sama.
  const getCardModel = (ticket: any) => {
    const isInternal = ticket.ticketType === 'INTERNAL_STOCK_REPAIR';
    const storeName = ticket.location ? getStoreName(ticket.location) : '';
    const locStore = stores.find(s => s.id === ticket.location);
    const fromBranch = !!locStore && !locStore.isServiceCenter;
    const flow = getTicketFlowActions(ticket, { storeName, readOnly, canBatchArrival: true, fromBranch });
    const pa: TicketAction | null = flow.primary;
    const primary = pa ? { label: pa.label, icon: <TicketActionIcon name={pa.icon} size={13} />, onClick: () => ticketActions.run(ticket, pa) } : null;
    const secondary: CardAction[] = flow.secondary.map(a => ({
      label: a.label,
      sublabel: a.sublabel,
      icon: <TicketActionIcon name={a.icon} size={14} className={a.variant === 'danger' ? 'text-red-500' : undefined} />,
      variant: a.variant,
      onClick: () => ticketActions.run(ticket, a),
    }));
    const menuSections: CardActionSection[] = ([
      ...(pa ? [{ title: 'Langkah berikutnya', items: [{ label: pa.label, sublabel: pa.sublabel, icon: <TicketActionIcon name={pa.icon} size={14} />, onClick: () => ticketActions.run(ticket, pa) }] }] : []),
      { title: 'Langkah lain', items: secondary.filter(a => a.variant !== 'danger') },
      { title: 'Tiket', items: [
        { label: 'Buka detail tiket', icon: <Info size={14} />, onClick: () => setDetailTicket(ticket) },
        ...(!readOnly ? [{ label: 'Chat pelanggan', sublabel: 'Buka di panel tiket', icon: <MessageSquare size={14} />, onClick: () => setQuickChatTicket(ticket) }] : []),
        ...(canOpenChatRoom(agent) ? [{ label: 'Buka di Chat Room', icon: <ExternalLink size={14} />, onClick: () => { setSelectedChatTicketId(ticket.id); setActiveTab('admin_chat'); } }] : []),
        { label: 'Salin update WhatsApp', icon: <Copy size={14} />, onClick: () => copyTicketWAUpdate(ticket) },
        ...(!readOnly && !isInternal ? [{ label: ticket.isPriority ? 'Cabut prioritas & garansi' : 'Tandai prioritas & garansi', sublabel: 'Didahulukan di antrean teknisi', icon: <Flame size={14} />, onClick: () => togglePriorityWarranty(ticket, agent) }] : []),
      ] },
      { title: 'Dokumen', items: [
        { label: 'Lihat invoice', icon: <FileText size={14} />, onClick: () => window.open(`/service-invoice/${ticket.id}`, '_blank') },
        ...(!readOnly && ticket.userEmail ? [{ label: 'Kirim invoice ke email', sublabel: ticket.userEmail, icon: <Mail size={14} />, onClick: () => sendRepairInvoiceEmail(ticket) }] : []),
        { label: 'Cetak surat serah terima', ...(needsHandoverPrint(ticket) ? { sublabel: 'Belum tercetak' } : {}), icon: <Printer size={14} />, onClick: () => window.open(handoverUrl(ticket), '_blank') },
        { label: 'Cetak label unit', icon: <Printer size={14} />, onClick: () => window.open(labelUrl(ticket), '_blank') },
      ] },
      { title: '', items: secondary.filter(a => a.variant === 'danger') },
    ] as CardActionSection[]).filter(sec => sec.items.length > 0);

    const isUnread = !!ticket.unreadAdmin;
    const isWaitingReply = !isUnread && needsReply(ticket);
    const transitOverdue = isTransitOverdue(ticket);
    const rejected = ticket.costStatus === 'Offer Rejected' || ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel';
    const isVoid = !!(ticket.voidCheck || ticket.status === 'Void');
    const isPartDiscontinued = !!ticket.partDiscontinued;
    const isCancelled = !!(ticket.isCancelled || ticket.status === 'Cancelled' || ticket.status === 'Cancelled - Pending Payment' || ticket.status === 'Cancel Perbaikan');
    const customMark = ticket.mark ? getMark(ticket.mark) : null;
    const openChat = () => setQuickChatTicket(ticket);
    const handoff = getAdminHandoff(ticket);
    const chips: { text: string; tone: ChipTone; onClick?: () => void }[] = [];
    if (transitOverdue) chips.push({ text: 'Transit > 3 hari', tone: 'danger' });
    if (ticket.paymentConfirmed && Number(ticket.paymentConfirmedAmount) > 0) chips.push({ text: 'Lunas', tone: 'success' });
    else if (ticket.paymentPreference === 'PAY_AT_PICKUP' && ticket.costStatus === 'Approved' && Number(ticket.totalCost || ticket.repairCost || 0) > 0) chips.push({ text: 'Bayar di Toko', tone: 'info' });
    if (ticket.isExchange) chips.push({ text: 'Tukar baru', tone: 'warn' });
    if (isTicketPendingPart(ticket)) {
      chips.push({ text: ticket.partApproval?.status === 'OUT_OF_STOCK' ? 'Part Kosong' : 'Tunggu Part', tone: 'warn' });
    }
    if (ticket.isWarranty) chips.push({ text: 'Garansi', tone: 'warn' });
    else if (ticket.isPriority) chips.push({ text: 'Prioritas', tone: 'danger' });
    if (ticket.customerPolicyResponse?.accepted === false) chips.push({ text: 'Tolak 90 hari', tone: 'danger' });
    if (isInternal) chips.push({ text: 'Stok internal', tone: 'neutral' });

    const col = columns.find(c => isTicketInAdminColumn(ticket, c.id));
    return {
      primary,
      menuSections,
      handoff,
      chips: chips.slice(0, 2),
      isVoid,
      isPartDiscontinued,
      isCancelled,
      customMark,
      chat: (isUnread || isWaitingReply) ? { fresh: isUnread, text: String(ticket.lastMessage || '').trim(), onClick: openChat } : null,
      needsAttention: isUnread || isWaitingReply || transitOverdue || rejected || handoff.actionNeeded,
      dot: DOT_BY_COLUMN[col?.id || ''] || 'bg-gray-300',
    };
  };

  const closeWalkIn = () => { clearWalkInDraft(); setWalkInModal(false); setWalkInPolicyAck(false); setWalkInUnits([]); setWalkInForm({ name: '', email: '', phone: '', product: '', productCategory: '', sn: '', issue: '', kelengkapan: '', originStore: agent.storeId || '', mark: '', unitOrigin: 'DN' }); setFoundUser(null); setFoundUnits([]); setUseManualProduct(false); setWarrantyInfo(null); setWarrantySource('UNKNOWN'); setOrderIdInput(''); setPurchaseDate(''); setWarrantyProofUrl(''); };
  const requestCloseWalkIn = async () => {
    const dirty = !!(walkInForm.name || walkInForm.email || walkInForm.phone || walkInForm.product || walkInForm.sn || walkInForm.issue || walkInUnits.length);
    if (dirty) {
      const r = await PremiumConfirm.fire({ title: 'Tutup form Walk-In?', text: 'Isian yang belum disimpan akan hilang.', icon: 'warning', confirmButtonText: 'Ya, tutup', cancelButtonText: 'Lanjut isi' });
      if (!r.isConfirmed) return;
    }
    closeWalkIn();
  };

  return (
    <div className={viewMode === 'desk' ? 'relative h-full flex flex-col bg-white overflow-hidden' : 'relative p-4 pb-2 max-md:p-0 max-md:bg-[#F8FAFC] h-full flex flex-col'}>
      {/* MODALS */}
      {ticketActions.modals}

      {/* [+] MODAL WALK-IN TICKET */}
      {walkInModal && (
        <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center sm:p-4 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white sm:rounded-3xl w-full max-w-5xl h-dvh sm:h-auto sm:max-h-[90vh] shadow-2xl relative flex flex-col overflow-hidden">

            {/* Header (sticky) */}
            <div className="flex items-center justify-between gap-3 px-5 sm:px-7 py-4 border-b border-gray-100 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 sm:w-11 sm:h-11 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center border border-blue-100 shrink-0"><Wrench size={20}/></div>
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-black leading-none truncate">Walk-In Ticket</h3>
                  <p className="text-xs text-gray-500 mt-1 truncate max-sm:hidden">Tiket servis unit yang dibawa langsung</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="bg-gray-100 p-1 rounded-xl flex gap-1 border border-gray-200">
                  <button type="button" onClick={() => { setWalkInBrand('Bose'); setWalkInProduct(''); }} className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold  transition-all ${walkInBrand === 'Bose' ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}>Bose</button>
                  <button type="button" onClick={() => { setWalkInBrand('Breville'); setWalkInProduct(''); }} className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold  transition-all ${walkInBrand === 'Breville' ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}>Breville</button>
                </div>
                <button onClick={requestCloseWalkIn} aria-label="Tutup form Walk-In" className="text-gray-400 hover:text-black transition-colors shrink-0 w-9 h-9 flex items-center justify-center"><X size={18} /></button>
              </div>
            </div>

            {/* Body (scrollable, 2 kolom di layar lebar biar ga terlalu tinggi) */}
            <form id="walkInForm" onSubmit={handleWalkInSubmit} className="flex-1 overflow-y-auto custom-scrollbar px-4 sm:px-8 py-5 sm:py-6">
              {walkInUnits.length > 0 && (
                <div className="bg-blue-50 border border-blue-100 rounded-xl p-3.5 mb-4 space-y-2">
                  <p className="text-xs font-bold text-blue-600 ">{walkInUnits.length} Unit Siap Diajukan</p>
                  {walkInUnits.map((u, i) => (
                    <div key={i} className="flex items-center justify-between bg-white rounded-lg px-3 py-2 border border-blue-100">
                      <span className="text-xs font-bold text-black line-clamp-1">{u.productName} <span className="text-xs font-bold text-blue-600">· {u.productCategory}</span></span>
                      <button type="button" onClick={() => handleRemoveQueuedWalkInUnit(i)} className="text-xs font-bold text-red-400 hover:text-red-600  shrink-0 ml-2">Hapus</button>
                    </div>
                  ))}
                </div>
              )}
              <div className="max-w-2xl mx-auto">
              {/* Indikator langkah */}
              <ol className="flex items-center gap-2 mb-6" aria-label="Langkah form Walk-In">
                {['Pelanggan', 'Unit', 'Garansi', 'Konfirmasi'].map((label, i) => (
                  <li key={label} className="flex-1 min-w-0">
                    <button type="button" onClick={() => { if (i <= walkInStep) setWalkInStep(i); }} aria-current={i === walkInStep ? 'step' : undefined} className="w-full text-left">
                      <span className={`block h-1 rounded-full mb-1.5 ${i <= walkInStep ? 'bg-black' : 'bg-gray-200'}`} />
                      <span className={`block text-xs truncate ${i === walkInStep ? 'font-bold text-black' : 'text-gray-500'}`}>{i + 1}. {label}</span>
                    </button>
                  </li>
                ))}
              </ol>
              <div className="space-y-6">

                {/* KOLOM KIRI: Data Kustomer & Produk */}
                <div className={walkInStep === 0 ? 'space-y-5' : 'hidden'}>
              <div className="mb-2">
                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Toko Asal Barang</label>
                    <select
                      value={walkInForm.originStore}
                      onChange={e => setWalkInForm({ ...walkInForm, originStore: e.target.value })}
                      disabled={readOnly}
                      className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500 bg-white disabled:bg-gray-100 disabled:text-gray-500 disabled:cursor-not-allowed"
                    >
                      {stores.map(store => (
                        <option key={store.id} value={store.id}>{store.name}{store.isServiceCenter ? ' (Service Center)' : ''}</option>
                      ))}
                    </select>
                    {/* Staff Frontliner (permission terbatas) cuma jaga 1 toko — jadi
                        toko asalnya otomatis ngikutin akun sendiri, ngga bisa
                        diganti-ganti manual. Front Desk/CS full-access tetap bebas
                        pilih (kadang nginput titipan buat toko lain). */}
                    <p className="text-xs text-gray-500 mt-1.5">
                      {readOnly
                        ? 'Otomatis mengikuti toko akun Anda.'
                        : 'Toko tempat unit secara fisik berada.'}
                    </p>
                  </div>
              </div>

                  <p className="text-sm font-bold text-black">Data Pelanggan</p>
                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Email</label>
                    <div className="flex gap-2">
                      <input type="email" inputMode="email" autoComplete="off" value={walkInForm.email} onChange={e => setWalkInForm({...walkInForm, email: e.target.value})} className="flex-1 min-w-0 border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-medium outline-none focus:border-blue-500" placeholder="email@domain.com" />
                      <button type="button" onClick={() => handleSearchCustomer('email')} disabled={isSearchingEmail} className="bg-black text-white px-4 rounded-lg text-xs font-bold  hover:bg-gray-800 disabled:opacity-50 flex items-center gap-1 shrink-0">
                        <Search size={14}/> Cek
                      </button>
                    </div>
                    {foundUser && <span className="inline-flex items-center gap-1 mt-2 text-xs font-bold  bg-green-100 text-green-700 px-2 py-0.5 rounded"><UserCheck size={12}/> Member Found</span>}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Nama Kustomer</label>
                      <input type="text" required value={walkInForm.name} onChange={e => setWalkInForm({...walkInForm, name: e.target.value.toUpperCase()})} className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold uppercase outline-none focus:border-blue-500" placeholder="JOHN DOE" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-gray-700 mb-1.5 block">No. WhatsApp</label>
                      <div className="flex gap-1.5">
                        <input type="tel" inputMode="numeric" autoComplete="off" value={walkInForm.phone} onChange={e => setWalkInForm({...walkInForm, phone: e.target.value.replace(/[^0-9]/g, '')})} className="flex-1 min-w-0 border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500" placeholder="0812..." />
                        <button aria-label="Cari kustomer by nomor HP — jalan meski dia belum pernah kasih email" type="button" onClick={() => handleSearchCustomer('phone')} disabled={isSearchingEmail} title="Cari kustomer by nomor HP — jalan meski dia belum pernah kasih email" className="bg-black text-white px-3 rounded-lg text-xs font-bold  hover:bg-gray-800 disabled:opacity-50 shrink-0">
                          <Search size={14}/>
                        </button>
                      </div>
                    </div>
                  </div>

                  {walkInActiveTickets.length > 0 && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
                      <p className="text-sm font-bold text-amber-950">Customer ini punya {walkInActiveTickets.length} tiket aktif</p>
                      <p className="text-xs text-amber-900 mt-0.5">Kalau unitnya sama, pakai tiket yang ada supaya chat dan PIN-nya tetap nyambung.</p>
                      <div className="mt-3 space-y-2">
                        {walkInActiveTickets.map(t => {
                          const awaiting = AWAITING_UNIT_STATUSES.includes(t.status);
                          return (
                            <label key={t.id} className={`flex items-start gap-2.5 bg-white rounded-lg border border-amber-200 p-3 ${awaiting && walkInAwaitingTickets.length > 1 ? 'cursor-pointer' : ''}`}>
                              {awaiting && walkInAwaitingTickets.length > 1 && (
                                <input
                                  type="checkbox"
                                  checked={checkInIds.includes(t.id)}
                                  onChange={e => setCheckInIds(prev => e.target.checked ? [...prev, t.id] : prev.filter(id => id !== t.id))}
                                  className="w-4 h-4 mt-0.5 shrink-0 accent-black"
                                />
                              )}
                              <span className="min-w-0">
                                <span className="block text-sm font-bold text-gray-900 truncate">{t.productName || '-'}</span>
                                <span className="block text-xs text-gray-500 truncate">{t.id} · {t.status}{awaiting ? '' : ' · unit sudah diterima'}</span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      {walkInAwaitingTickets.length > 0 && (
                        <button
                          type="button"
                          disabled={isSubmittingWalkIn || (walkInAwaitingTickets.length > 1 && checkInIds.length === 0)}
                          onClick={() => handleUseExistingTickets(walkInAwaitingTickets.length === 1 ? walkInAwaitingTickets : walkInAwaitingTickets.filter(t => checkInIds.includes(t.id)))}
                          className="w-full mt-3 py-3 bg-black hover:bg-gray-800 text-white rounded-lg text-xs font-bold  transition disabled:opacity-40 cursor-pointer"
                        >
                          {walkInAwaitingTickets.length > 1 ? `Pakai Tiket Terpilih (${checkInIds.length})` : 'Pakai Tiket Ini'}
                        </button>
                      )}
                      <p className="text-xs text-amber-900 mt-2">Unitnya berbeda? Lanjutkan isi form di bawah. Tiket barunya otomatis memakai PIN yang sama.</p>
                    </div>
                  )}

                </div>
                <div className={walkInStep === 1 ? 'space-y-5' : 'hidden'}>
                  <p className="text-sm font-bold text-black">Unit</p>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-gray-700 block">Produk / Model</label>
                      {foundUser && foundUnits.length > 0 && (
                        <button
                          type="button"
                          onClick={() => { setUseManualProduct(v => !v); setWalkInProduct(''); }}
                          className="text-xs font-bold  text-blue-600 hover:text-blue-800 transition"
                        >
                          {useManualProduct ? '← Pilih dari unit terdaftar' : 'Produk lain? Cari manual'}
                        </button>
                      )}
                    </div>
                    {foundUser && foundUnits.length > 0 && !useManualProduct ? (
                      <>
                        <select
                          required
                          value={walkInForm.product}
                          onChange={e => {
                            const unit = foundUnits.find((u: any) => String(u.productName || '').toUpperCase() === e.target.value);
                            setWalkInProduct(e.target.value, unit?.sn || walkInForm.sn);
                          }}
                          className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold uppercase outline-none focus:border-blue-500 bg-white"
                        >
                          <option value="">-- PILIH PRODUK --</option>
                          {foundUnits.map((u: any) => {
                            const upperProd = String(u.productName || '').toUpperCase();
                            return <option key={u.id} value={upperProd}>{upperProd}</option>;
                          })}
                        </select>
                        {walkInForm.product && !isRegisteredMasterProduct(walkInForm.product) && (
                          <p className="mt-1 text-[11px] font-bold text-rose-600">
                            ✕ Nama produk historis ini belum sesuai database. Klik &ldquo;Produk lain? Cari manual&rdquo; lalu pilih produk resmi dari database.
                          </p>
                        )}
                      </>
                    ) : (
                      <ServiceProductAutocomplete
                        required
                        strict
                        products={masterProducts}
                        value={walkInForm.product}
                        onChange={name => setWalkInProduct(name)}
                        placeholder="CARI & PILIH PRODUK DARI DATABASE..."
                        inputClassName="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold uppercase outline-none focus:border-blue-500 bg-white"
                      />
                    )}
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Kategori Produk</label>
                    {isBrevilleWalkIn ? (
                      <>
                        <div className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold bg-gray-50 text-black">Breville</div>
                        <p className="text-xs text-gray-500 mt-1.5">Otomatis — Breville cuma punya 1 kategori.</p>
                      </>
                    ) : (<>
                    <select
                      required
                      value={walkInForm.productCategory}
                      onChange={e => { setWalkInForm({ ...walkInForm, productCategory: e.target.value as ProductCategory }); setCategoryAutoFilled(false); }}
                      className={`w-full border rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500 bg-white ${walkInForm.productCategory ? 'border-gray-200' : 'border-amber-300 text-gray-400'}`}
                    >
                      <option value="">-- Pilih Kategori --</option>
                      <option value="CE">CE (Consumer Electronics)</option>
                      <option value="PRO">PRO (Professional)</option>
                    </select>
                    <p className="text-xs text-gray-500 mt-1.5">
                      {categoryAutoFilled
                        ? 'Otomatis dari Master Produk, ganti kalau keliru.'
                        : 'Wajib dipilih, lalu otomatis terisi untuk walk-in berikutnya.'}
                    </p>
                    </>)}
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Serial Number (opsional)</label>
                    <input type="text" value={walkInForm.sn} onChange={e => setWalkInForm({...walkInForm, sn: e.target.value.toUpperCase()})} className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-mono font-bold uppercase outline-none focus:border-blue-500" placeholder="KOSONGKAN JIKA PUDAR/HILANG" />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Keluhan</label>
                    <textarea required rows={3} value={walkInForm.issue} onChange={e => setWalkInForm({...walkInForm, issue: e.target.value.toUpperCase()})} className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-medium uppercase outline-none focus:border-blue-500 resize-none" placeholder="DESKRIPSIKAN KONDISI UNIT SAAT DISERAHKAN..."></textarea>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Kelengkapan</label>
                    <input type="text" value={walkInForm.kelengkapan} onChange={e => setWalkInForm({...walkInForm, kelengkapan: e.target.value.toUpperCase()})} className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-medium uppercase outline-none focus:border-blue-500" placeholder="CTH: CHARGER, KABEL USB-C, TANPA BOX" />
                  </div>

                  <button type="button" onClick={startAddAnotherUnit} className="w-full border border-dashed border-gray-300 text-gray-600 rounded-xl py-3 text-sm font-semibold hover:border-black hover:text-black transition">
                    + Tambah unit lain
                  </button>
                </div>

                {/* KOLOM KANAN: Toko Asal + Verifikasi Garansi */}
                <div className={walkInStep === 2 ? 'space-y-6' : 'hidden'}>
                <div className="space-y-2.5">
                  <p className="text-sm font-bold text-black">Garansi</p>
                  {walkInAddAfterWarranty && (
                    <div className="rounded-xl bg-blue-50 border border-blue-100 px-3.5 py-2.5 text-xs text-blue-900 flex items-center justify-between gap-3">
                      <span>Mengisi garansi untuk unit yang akan masuk antrean.</span>
                      <button type="button" onClick={() => setWalkInAddAfterWarranty(false)} className="font-semibold underline shrink-0">Batal</button>
                    </div>
                  )}

                  {/* Option: Beli di website/kasir */}
                  <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${warrantySource === 'OUR_ORDER' ? 'border-blue-400 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    <input type="radio" name="warrantySource" value="OUR_ORDER" checked={warrantySource === 'OUR_ORDER'} onChange={() => { setWarrantySource('OUR_ORDER'); setWarrantyInfo(null); }} className="mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-800">Beli di website / kasir (sudah di sistem)</p>
                      <p className="text-xs text-gray-500 mt-0.5">Cari dengan Order ID dari struk atau email</p>
                      {warrantySource === 'OUR_ORDER' && (
                        <div className="mt-2 flex gap-2">
                          <input type="text" value={orderIdInput} onChange={e => { setOrderIdInput(e.target.value.toUpperCase()); setWarrantyInfo(null); }} placeholder="CONTOH: BOS-20240724-XXXX" className="flex-1 min-w-0 border border-gray-200 rounded-lg px-3 py-2 text-xs font-mono uppercase outline-none focus:border-blue-500" />
                          <button type="button" onClick={handleOrderLookup} disabled={checkingWarranty || !orderIdInput.trim()} className="bg-blue-600 text-white px-3 rounded-lg text-xs font-bold  hover:bg-blue-700 disabled:opacity-40 shrink-0">
                            {checkingWarranty ? '...' : 'Cari'}
                          </button>
                        </div>
                      )}
                      {warrantySource === 'OUR_ORDER' && warrantyInfo && (
                        <div className={`mt-2 px-2.5 py-1.5 rounded-lg text-xs font-bold ${warrantyInfo.inWarranty ? 'bg-green-50 text-green-700 border border-green-200' : warrantyInfo.pendingActivation ? 'bg-blue-50 text-blue-700 border border-blue-200' : warrantyInfo.found ? 'bg-orange-50 text-orange-700 border border-orange-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
                          {warrantyInfo.inWarranty
                            ? `✓ Dalam Garansi — s.d. ${new Date(warrantyInfo.expiryDate!).toLocaleDateString('id-ID')}`
                            : warrantyInfo.pendingActivation
                            ? `ℹ Order ditemukan — garansi belum aktif (pesanan belum selesai)`
                            : warrantyInfo.found
                            ? `⚠ Garansi Habis — Expired ${warrantyInfo.expiryDate ? new Date(warrantyInfo.expiryDate).toLocaleDateString('id-ID') : '-'}`
                            : '✗ Order tidak ditemukan'}
                        </div>
                      )}
                      {warrantySource === 'OUR_ORDER' && warrantyInfo && !warrantyInfo.found && (
                        <button type="button" onClick={() => { setWarrantySource('LEGACY_RECEIPT'); setWarrantyInfo(null); setLegacyInvoiceNumber(orderIdInput); }} className="mt-2 text-xs font-bold text-blue-700 underline cursor-pointer">
                          Pembelian sebelum sistem ini? Pakai nota lama
                        </button>
                      )}
                    </div>
                  </label>

                  {/* Option: Nota lama — pembelian sebelum web ini jalan belum ada di data order */}
                  <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${warrantySource === 'LEGACY_RECEIPT' ? 'border-blue-400 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    <input type="radio" name="warrantySource" value="LEGACY_RECEIPT" checked={warrantySource === 'LEGACY_RECEIPT'} onChange={() => { setWarrantySource('LEGACY_RECEIPT'); setWarrantyInfo(null); }} className="mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-800">Beli di toko kami, nota lama</p>
                      <p className="text-xs text-gray-500 mt-0.5">Pembelian sebelum sistem ini berjalan. Wajib isi tanggal beli dan foto nota.</p>
                      {warrantySource === 'LEGACY_RECEIPT' && (
                        <div className="mt-2 space-y-2">
                          <input type="text" value={legacyInvoiceNumber} onChange={e => setLegacyInvoiceNumber(e.target.value.toUpperCase())} placeholder="NOMOR NOTA LAMA (OPSIONAL)" className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold uppercase outline-none focus:border-blue-500 bg-white" />
                          {purchaseProofFields}
                        </div>
                      )}
                    </div>
                  </label>

                  {/* Option: Beli di tempat lain */}
                  <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${warrantySource === 'EXTERNAL' ? 'border-amber-400 bg-amber-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    <input type="radio" name="warrantySource" value="EXTERNAL" checked={warrantySource === 'EXTERNAL'} onChange={() => { setWarrantySource('EXTERNAL'); setWarrantyInfo(null); }} className="mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-800">Beli di tempat lain</p>
                      <p className="text-xs text-gray-500 mt-0.5">Upload bukti beli. Garansi 1 tahun dihitung dari tanggal beli.</p>
                      {warrantySource === 'EXTERNAL' && (
                        purchaseProofFields
                      )}
                    </div>
                  </label>

                  {/* Option: Tidak ada bukti */}
                  <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${warrantySource === 'UNKNOWN' ? 'border-gray-400 bg-gray-100' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    <input type="radio" name="warrantySource" value="UNKNOWN" checked={warrantySource === 'UNKNOWN'} onChange={() => { setWarrantySource('UNKNOWN'); setWarrantyInfo(null); }} className="mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-bold text-gray-800">Tidak ada bukti pembelian</p>
                      <p className="text-xs text-gray-500 mt-0.5">Status Perlu Verifikasi, after-sales akan follow up.</p>
                    </div>
                  </label>
                </div>

                <details className="rounded-xl border border-gray-200 group">
                  <summary className="cursor-pointer select-none p-4 text-sm font-bold text-gray-900">
                    Detail Tambahan
                    <span className="block text-xs font-medium text-gray-500 mt-0.5">
                      {walkInForm.unitOrigin === 'LN' ? 'Luar Negeri' : 'Dalam Negeri'}{walkInForm.mark ? ' · ada Mark' : ''}
                    </span>
                  </summary>
                  <div className="px-4 pb-4 space-y-5">

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Unit Dibeli Dimana?</label>
                    <div className="grid grid-cols-2 gap-1.5 bg-white border border-gray-200 rounded-lg p-1">
                      <button
                        type="button"
                        onClick={() => setWalkInForm({ ...walkInForm, unitOrigin: 'DN' })}
                        className={`py-2 rounded-md text-xs font-bold  transition-all ${walkInForm.unitOrigin === 'DN' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}
                      >
                        Dalam Negeri
                      </button>
                      <button
                        type="button"
                        onClick={() => setWalkInForm({ ...walkInForm, unitOrigin: 'LN' })}
                        className={`py-2 rounded-md text-xs font-bold  transition-all ${walkInForm.unitOrigin === 'LN' ? 'bg-orange-600 text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}
                      >
                        Luar Negeri
                      </button>
                    </div>
                    <p className="text-xs text-gray-500 mt-1.5">Teknisi memprioritaskan unit Dalam Negeri.</p>
                  </div>

                  {marks.length > 0 && (
                    <div>
                      <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Mark (Opsional)</label>
                      <select
                        value={walkInForm.mark}
                        onChange={e => setWalkInForm({ ...walkInForm, mark: e.target.value })}
                        className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500 bg-white"
                      >
                        <option value="">— Tidak Ada —</option>
                        {marks.map(m => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                      <p className="text-xs text-gray-500 mt-1.5">Penanda kustom dari System Settings.</p>
                    </div>
                  )}

                  </div>
                </details>
                </div>

              </div>

              <div className={walkInStep === 3 ? 'space-y-4' : 'hidden'}>
                <p className="text-sm font-bold text-black">Konfirmasi</p>
                <dl className="rounded-xl border border-gray-200 divide-y divide-gray-100 text-sm">
                  {[
                    ['Pelanggan', [walkInForm.name.toUpperCase(), walkInForm.phone].filter(Boolean).join(' · ') || '-'],
                    ['Toko asal', (stores.find(st => st.id === walkInForm.originStore)?.name || '-').toUpperCase()],
                    ['Unit', [walkInForm.product.toUpperCase(), currentUnitCategory, walkInForm.sn ? `SN ${walkInForm.sn.toUpperCase()}` : ''].filter(Boolean).join(' · ') || '-'],
                    ['Keluhan', walkInForm.issue ? walkInForm.issue.toUpperCase() : '-'],
                    ['Kelengkapan', walkInForm.kelengkapan ? walkInForm.kelengkapan.toUpperCase() : '-'],
                    ['Garansi', ({ OUR_ORDER: 'ORDER DI SISTEM', LEGACY_RECEIPT: 'NOTA LAMA', EXTERNAL: 'BELI DI TEMPAT LAIN', UNKNOWN: 'TANPA BUKTI BELI' } as Record<string, string>)[warrantySource] || '-'],
                  ].map(([k, v]) => (
                    <div key={k} className="flex gap-3 px-4 py-2.5">
                      <dt className="w-24 shrink-0 text-gray-500">{k}</dt>
                      <dd className="min-w-0 flex-1 font-semibold uppercase text-black break-words">{v}</dd>
                    </div>
                  ))}
                </dl>
                <button type="button" onClick={handleAddAnotherWalkInUnit} className="w-full border border-dashed border-gray-300 text-gray-600 rounded-xl py-3 text-sm font-semibold hover:border-black hover:text-black transition">
                  + Tambah unit servis lain
                </button>
                <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer select-none transition ${walkInPolicyAck ? 'border-green-300 bg-green-50' : 'border-amber-300 bg-amber-50'}`}>
                  <input type="checkbox" checked={walkInPolicyAck} onChange={e => setWalkInPolicyAck(e.target.checked)} className="accent-green-600 w-4 h-4 mt-0.5 shrink-0" />
                  <span className="text-xs leading-relaxed text-gray-700">
                    <b>Pelanggan sudah diinformasikan &amp; setuju:</b> {unclaimedPolicyShort()}
                  </span>
                </label>
              </div>
              </div>
            </form>

            {/* Footer (sticky) */}
            <div className="px-4 sm:px-8 py-3 sm:py-4 border-t border-gray-100 flex flex-col gap-3 shrink-0 bg-white">
              <div className="flex gap-3">
                <button type="button" onClick={walkInStep === 0 ? requestCloseWalkIn : () => setWalkInStep(walkInStep - 1)} className="w-full py-3 sm:py-3.5 bg-gray-100 font-semibold rounded-xl text-sm hover:bg-gray-200 transition text-gray-600">{walkInStep === 0 ? 'Batal' : 'Kembali'}</button>
                {walkInStep === 2 && walkInAddAfterWarranty ? (
                  <button type="button" onClick={handleAddAnotherWalkInUnit} className="w-full py-3 sm:py-3.5 bg-black text-white font-semibold rounded-xl text-sm hover:bg-gray-800 transition shadow-md">Simpan unit &amp; tambah lain</button>
                ) : walkInStep < 3 ? (
                  <button type="button" onClick={goNextWalkInStep} className="w-full py-3 sm:py-3.5 bg-black text-white font-semibold rounded-xl text-sm hover:bg-gray-800 transition shadow-md">Lanjut</button>
                ) : (
                <button type="button" onClick={() => handleWalkInSubmit({ preventDefault: () => {} } as React.FormEvent)} disabled={isSubmittingWalkIn || !walkInPolicyAck} className="w-full py-3 sm:py-3.5 bg-blue-600 text-white font-semibold rounded-xl text-sm hover:bg-blue-700 transition disabled:opacity-50 flex justify-center items-center gap-2 shadow-md">
                  {isSubmittingWalkIn ? 'Menyimpan...' : walkInUnits.length > 0 ? `Generate ${walkInUnits.length + 1} Ticket` : 'Generate Ticket'}
                </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* [+] MODAL PREVIEW LABEL & SLIP TRACKING SETELAH GENERATE TICKET */}
      {createdLabelModal && (
        <div className="fixed inset-0 z-[120] bg-black/75 flex items-center justify-center p-3 sm:p-4 backdrop-blur-md animate-in fade-in duration-200">
          <ServiceAutoPrint
            key={createdLabelModal.batchId}
            batchId={createdLabelModal.batchId}
            storeName={createdLabelModal.storeName}
            onStatus={handleAutoPrintStatus}
          />
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl relative flex flex-col overflow-hidden max-h-[92vh]">
            {/* Header */}
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-gradient-to-r from-gray-50 to-white shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center font-bold text-sm">
                  ✓
                </div>
                <div>
                  <h3 className="text-sm font-bold  tracking-tight text-[#131317]">
                    Tiket Berhasil Dibuat!
                  </h3>
                  <p className="text-xs text-gray-500 font-medium">
                    Surat Serah Terima &amp; Label Unit
                  </p>
                </div>
              </div>
              <button aria-label="Tutup"
                onClick={closeCreatedLabelModal}
                className="w-8 h-8 rounded-xl bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 hover:text-black transition cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Content: Visual Card Preview persis seperti di foto */}
            <div className="p-6 overflow-y-auto flex-1 bg-gray-100 flex flex-col items-center gap-4">
              {/* Status surat — dibaca live, begitu staf konfirmasi di tab cetak langsung berubah */}
              <div className={`w-full rounded-2xl border p-4 ${createdHandoverPrinted ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
                <p className={`text-xs font-bold  ${createdHandoverPrinted ? 'text-emerald-800' : 'text-amber-900'}`}>
                  {createdHandoverPrinted ? '✓ Surat Serah Terima Tercetak' : 'Surat Serah Terima Belum Tercetak'}
                </p>
                <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                  1 lembar A4 — minta tanda tangan customer, lalu suratnya dibawa customer.
                </p>
                {autoPrint.a4 === 'sent' && !createdHandoverPrinted && (
                  <button
                    onClick={confirmCreatedHandover}
                    disabled={confirmingHandover}
                    className="mt-3 w-full py-2.5 bg-[#131317] hover:bg-black text-white font-bold text-xs  rounded-xl transition disabled:opacity-50 cursor-pointer"
                  >
                    {confirmingHandover ? 'Menyimpan...' : 'Sudah Keluar, Tandai Tercetak'}
                  </button>
                )}
              </div>

              {(autoPrint.label || autoPrint.a4) && (
                <div className="w-full rounded-2xl border border-gray-200 bg-white p-4 space-y-1">
                  {(['label', 'a4'] as PrintKind[]).filter(kind => autoPrint[kind]).map(kind => (
                    <p key={kind} className={`text-xs font-semibold ${autoPrint[kind] === 'failed' ? 'text-red-600' : 'text-gray-700'}`}>
                      {kind === 'label' ? 'Label' : 'Surat A4'}:{' '}
                      {autoPrint[kind] === 'sending' ? 'mengirim ke printer...'
                        : autoPrint[kind] === 'sent' ? `terkirim ke ${getSavedPrinter(kind)}`
                        : 'gagal terkirim, cetak manual dengan tombol di bawah'}
                    </p>
                  ))}
                </div>
              )}

              {/* Unit Labels */}
              {createdLabelModal.tickets.map((t, i) => (
                <div
                  key={t.id || i}
                  className="bg-white border border-gray-300 shadow-md w-[280px] h-[190px] p-3.5 flex flex-col justify-between font-mono text-black overflow-hidden rounded-xs"
                >
                  <div className="shrink-0">
                    <div className="flex justify-between items-baseline gap-2">
                      <p className="text-[12px] font-bold  leading-none truncate min-w-0">{t.id}</p>
                      <p className="text-[15px] font-bold leading-none shrink-0">PIN {createdLabelModal.pin}</p>
                    </div>
                    <p className="text-[15px] font-bold uppercase leading-tight mt-1 line-clamp-1">
                      {createdLabelModal.customerName}
                    </p>
                  </div>
                  <p className="text-xs uppercase leading-snug line-clamp-4 flex-1 mt-1 text-gray-800">
                    {t.issueSummary || t.issue || '-'}
                  </p>
                  <div className="shrink-0 flex justify-between items-end text-xs font-bold  border-t border-black pt-1 leading-none">
                    <span className="truncate max-w-[60%]">{createdLabelModal.storeName || '-'}</span>
                    <span className="shrink-0">{new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Footer with Big Action Buttons */}
            <div className="p-4 bg-white border-t border-gray-100 flex flex-col sm:flex-row items-center gap-2 shrink-0">
              {/* Tanpa QZ Tray sengaja nggak ada yang kecetak otomatis — browser nawarin printer terakhir yang
                  dipakai, jadi surat A4 gampang nyasar ke printer label dan jadi sekecil stiker. */}
              <button
                onClick={() => window.open(`/label/service-batch/${createdLabelModal.batchId}`, '_blank')}
                className="w-full sm:flex-1 py-3 bg-white border border-gray-300 hover:bg-gray-50 text-gray-800 font-bold text-xs  rounded-xl transition flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <span className="flex items-center gap-2"><Printer size={15} /> Cetak Label</span>
                <span className="text-xs font-semibold normal-case tracking-normal opacity-70">{getSavedPrinter('label') || 'Pilih printer label'}</span>
              </button>

              <button
                onClick={() => window.open(`/serah-terima/${createdLabelModal.batchId}`, '_blank')}
                className="w-full sm:flex-1 py-3 bg-[#131317] hover:bg-black text-white shadow-md font-bold text-xs  rounded-xl transition flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <span className="flex items-center gap-2"><Printer size={15} /> Cetak Surat A4</span>
                <span className="text-xs font-semibold normal-case tracking-normal opacity-70">{getSavedPrinter('a4') || 'Pilih printer A4'}</span>
              </button>

              {createdLabelModal.customerPhone ? (
                <a
                  href={`https://wa.me/${createdLabelModal.customerPhone}?text=${encodeURIComponent(createdLabelModal.waMessage)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full sm:flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition shadow-md flex flex-col items-center justify-center gap-0.5 text-center cursor-pointer"
                >
                  <span>💬 WA Manual (Cadangan)</span>
                  <span className="text-[10px] font-medium opacity-85">Auto-WA diproses otomatis</span>
                </a>
              ) : null}

              <button
                onClick={closeCreatedLabelModal}
                className="w-full sm:w-auto px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs  rounded-xl transition cursor-pointer"
              >
                Selesai
              </button>
            </div>
          </div>
        </div>
      )}

      {viewMode === 'desk' ? (
        <EnterpriseServiceDesk
          agent={agent}
          activeBrandFilter={activeBrandFilter}
          setActiveTab={setActiveTab}
          setSelectedChatTicketId={setSelectedChatTicketId}
          readOnly={readOnly}
          onSwitchMode={setViewMode}
          onOpenWalkIn={() => { setWalkInForm(f => ({ ...f, originStore: agent.storeId || '' })); setWalkInModal(true); }}
          onOpenDuplicate={() => setDuplicateModalOpen(true)}
          duplicateCount={duplicateCount}
        />
      ) : (
        <>
      {/* HEADER HP: cari + filter, aksi cepat, lalu tab tahap */}
      <MobileSearchBar
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Cari ID, invoice, nama, SN..."
        activeFilters={activeFilterCount}
        onOpenFilters={() => setMobileFiltersOpen(true)}
      >
        {readOnly && <span className="shrink-0 h-9 px-3 rounded-full bg-gray-100 text-gray-600 text-[13px] font-semibold flex items-center gap-1.5"><Eye size={14}/> Lihat Saja</span>}
        {(replyCount > 0 || onlyUnreadFilter) && <MobileChip label="Chat menunggu" count={replyCount} tone={onlyUnreadFilter ? 'active' : 'alert'} onClick={() => setOnlyUnreadFilter(v => !v)} />}
        <MobileChip icon={<Package size={15}/>} label="Paket Cabang" count={inTransitCount} onClick={() => setBatchArrivalModalOpen(true)} />
        <MobileChip icon={<Copy size={15}/>} label="Cek Dobel" count={duplicateCount} onClick={() => setDuplicateModalOpen(true)} />
      </MobileSearchBar>

      {viewMode === 'kanban' && (
        <MobileStageTabs
          activeIndex={activeIndex}
          onSelect={goToColumn}
          tabs={columns.map(col => {
            const colTickets = columnTicketsMap[col.id] || [];
            return { id: col.id, title: col.title, icon: col.icon, count: colTickets.length, unread: colTickets.filter(needsReply).length };
          })}
        />
      )}

      {/* Walk-In selalu dalam jangkauan jempol */}
      <button
        type="button"
        onClick={() => { setWalkInForm(f => ({ ...f, originStore: agent.storeId || '' })); setWalkInModal(true); }}
        className="md:hidden absolute bottom-4 right-4 z-30 h-12 pl-4 pr-5 rounded-full bg-black text-white text-sm font-bold flex items-center gap-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.3)] active:scale-95 transition"
      >
        <Plus size={18} /> Walk-In
      </button>

      {mobileFiltersOpen && (
        <MobileSheet title="Filter & Tampilan" onClose={() => setMobileFiltersOpen(false)}>
          {stores.length > 0 && (
            <SheetField label="Cabang">
              <select
                value={storeScopeFilter === 'MY_STORE' ? agent?.storeId || 'ALL' : storeScopeFilter}
                onChange={(e) => setStoreScopeFilter(e.target.value)}
                className="w-full h-12 px-3.5 bg-gray-100 rounded-2xl font-semibold text-black focus:outline-none"
              >
                <option value="ALL">Semua Cabang</option>
                {agent?.storeId && <option value="MY_STORE">Cabang Saya</option>}
                {stores.map(s => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
              </select>
            </SheetField>
          )}
          <SheetField label="Tipe tiket">
            <SheetSegmented value={ticketTypeFilter} onChange={(v) => setTicketTypeFilter(v as typeof ticketTypeFilter)} options={[{ id: 'ALL', label: 'Semua' }, { id: 'CUSTOMER', label: 'Pelanggan' }, { id: 'INTERNAL', label: 'Stok' }]} />
          </SheetField>
          <SheetField label="Tampilan">
            <SheetSegmented value={viewMode} onChange={(v) => setViewMode(v as ServiceViewMode)} options={[{ id: 'kanban', label: 'Papan' }, { id: 'list', label: 'List' }, { id: 'desk', label: 'Flow Baru' }]} />
          </SheetField>
          <div className="divide-y divide-gray-100">
            <SheetToggle label="Mode Nyaman" hint="Tulisan dan tombol lebih besar" checked={comfortMode} onChange={toggleComfortMode} />
          </div>
        </MobileSheet>
      )}

      {/* ── TOOLBAR DESKTOP: Clean single-container command bar (Linear/Stripe style) ── */}
      <div className="max-md:hidden shrink-0 mb-3 bg-white border border-gray-200/80 rounded-2xl px-3.5 py-2.5 shadow-2xs space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 shrink-0 mr-1">
            <h1 className="text-base font-extrabold text-gray-900 tracking-tight">Ticket Manager</h1>
            <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 text-[11px] font-bold tabular-nums">
              {baseScopedTickets.length} open
            </span>
          </div>
          {readOnly && (
            <span className="flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-gray-100 text-gray-600 text-xs font-semibold shrink-0"><Eye size={13}/> Lihat saja</span>
          )}

          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <EnterSearchInput
              value={searchQuery}
              onSearch={(term) => setSearchQuery(term)}
              placeholder="Cari ID, invoice, nama, SN, HP ↵"
              className="w-full h-9 pl-9 pr-8 bg-gray-50/80 border border-gray-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:bg-white focus:border-black transition"
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} aria-label="Hapus pencarian" className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full text-gray-400 hover:text-black hover:bg-gray-200/60 flex items-center justify-center"><X size={13}/></button>
            )}
          </div>

          {/* FILTER */}
          <Dropdown
            label="Filter tiket"
            align="left"
            panelClassName="w-[300px] p-3"
            triggerClassName={`flex items-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-semibold transition ${activeFilterCount > 0 ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}
            trigger={(open) => (<><SlidersHorizontal size={14} /><span>Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span><Chevron open={open} /></>)}
          >
            {() => (
              <div className="space-y-3">
                {stores.length > 0 && (
                  <label className="block text-xs font-semibold text-gray-500">
                    Cabang
                    <select value={storeScopeFilter} onChange={(e) => setStoreScopeFilter(e.target.value)} className="mt-1 w-full h-10 px-2.5 border border-gray-200 bg-white text-sm font-medium text-gray-800 outline-none focus:border-black">
                      <option value="ALL">Semua cabang</option>
                      {agent?.storeId && <option value="MY_STORE">Cabang saya</option>}
                      {stores.map(s => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
                    </select>
                  </label>
                )}
                <div>
                  <p className="text-xs font-semibold text-gray-500 mb-1">Tipe tiket</p>
                  <div className="grid grid-cols-3 gap-1 bg-gray-100 p-1 rounded-xl">
                    {([['ALL', 'Semua'], ['CUSTOMER', 'Pelanggan'], ['INTERNAL', 'Stok']] as const).map(([id, label]) => (
                      <button key={id} type="button" onClick={() => setTicketTypeFilter(id)} className={`h-8 rounded-lg text-xs font-semibold transition ${ticketTypeFilter === id ? 'bg-white shadow-xs text-black' : 'text-gray-500 hover:text-black'}`}>{label}</button>
                    ))}
                  </div>
                </div>
                <label className="block text-xs font-semibold text-gray-500">
                  Urutkan (prioritas/garansi selalu di atas)
                  <select value={sortMode} onChange={(e) => changeSortMode(e.target.value as 'oldest' | 'newest' | 'activity')} className="mt-1 w-full h-10 px-2.5 border border-gray-200 bg-white text-sm font-medium text-gray-800 outline-none focus:border-black">
                    <option value="oldest">Terlama dulu (antrean)</option>
                    <option value="newest">Terbaru dulu</option>
                    <option value="activity">Aktivitas terbaru</option>
                  </select>
                </label>
                <label className="flex items-center justify-between gap-3 text-sm font-medium text-gray-800 cursor-pointer">
                  <span>Hanya chat belum dibalas <span className="text-gray-400">({replyCount})</span></span>
                  <input type="checkbox" checked={onlyUnreadFilter} onChange={(e) => setOnlyUnreadFilter(e.target.checked)} className="w-4 h-4 accent-black" />
                </label>
                {activeFilterCount > 0 && (
                  <button type="button" onClick={resetFilters} className="w-full h-9 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50">Reset semua filter</button>
                )}
              </div>
            )}
          </Dropdown>

          <div className="ml-auto flex items-center gap-2 shrink-0">
            {/* Papan / List / Flow Baru */}
            <div className="flex bg-gray-100 p-0.5 rounded-xl border border-gray-200/60" role="group" aria-label="Tampilan">
              {([['kanban', 'Papan'], ['list', 'List']] as const).map(([id, label]) => (
                <button key={id} type="button" onClick={() => setViewMode(id)} aria-pressed={viewMode === id} className={`h-8 px-2.5 rounded-[10px] text-xs font-bold transition ${viewMode === id ? 'bg-white shadow-2xs text-black' : 'text-gray-500 hover:text-black'}`}>{label}</button>
              ))}
              <button
                type="button"
                onClick={() => setViewMode('desk')}
                aria-pressed={false}
                className="h-8 px-2.5 rounded-[10px] text-xs font-bold transition flex items-center gap-1 text-gray-600 hover:text-indigo-700 hover:bg-white/80"
                title="Ubah ke tampilan Enterprise Flow Baru (bisa balik kapan saja)"
              >
                <Sparkles size={12} className="text-indigo-600" />
                <span>Flow Baru</span>
              </button>
            </div>

            {/* AKSI */}
            <Dropdown
              label="Aksi"
              panelClassName="w-[280px]"
              triggerClassName="relative flex items-center gap-1.5 h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 transition"
              trigger={(open) => (
                <>
                  <span>Aksi</span><Chevron open={open} />
                  {(inTransitCount > 0 || duplicateCount > 0) && <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white" />}
                </>
              )}
            >
              {(close) => (
                <>
                  <MenuLabel>Penerimaan & pengecekan</MenuLabel>
                  <MenuItem icon={Package} label="Paket cabang" hint="Terima unit kiriman cabang / kurir" badge={inTransitCount} onClick={() => { setBatchArrivalModalOpen(true); close(); }} />
                  <MenuItem icon={Copy} label="Cek tiket dobel" hint="Tiket aktif dari pelanggan yang sama" badge={duplicateCount} onClick={() => { setDuplicateModalOpen(true); close(); }} />
                  <MenuDivider />
                  <MenuLabel>Kepadatan tampilan</MenuLabel>
                  <MenuItem icon={Glasses} label="Mode nyaman" hint="Tulisan dan tombol lebih besar" active={comfortMode} onClick={() => { toggleComfortMode(); close(); }} />
                </>
              )}
            </Dropdown>

            <button
              type="button"
              onClick={() => { setWalkInForm(f => ({ ...f, originStore: agent.storeId || '' })); setWalkInModal(true); }}
              className="flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-black hover:bg-gray-800 text-white text-xs font-bold transition active:scale-95 shrink-0"
            >
              <Plus size={14} /> Walk-In
            </button>
          </div>
        </div>

        {/* Saved Views Strip (Linear style: minimal chrome, dot status indicators, & quick chat alert) */}
        {(() => {
          const needsAdminCount = baseScopedTickets.filter(t => { const h = getAdminHandoff(t); return (h.owner === 'ADMIN' || h.owner === 'BRANCH') && h.actionNeeded; }).length;
          const needsHumanReplyCount = baseScopedTickets.filter(isTicketWaitingHumanReply).length;
          const fromTechCount = baseScopedTickets.filter(t => t.status === 'Waiting Pricing' || t.status === 'Completed' || t.status === 'Void' || (t.status === 'Waiting Sparepart' && t.costStatus === 'Needs Pricing')).length;
          const approvedCount = baseScopedTickets.filter(isCostApprovedTicket).length;
          const pendingCostCount = baseScopedTickets.filter(isCostPendingTicket).length;
          const stale30Count = baseScopedTickets.filter(t => getTicketAgeDays(t) >= 30).length;

          const focusTabs: Array<{ id: typeof focusFilter; label: string; count: number; dotColor?: string; show?: boolean }> = [
            { id: 'ALL', label: 'Semua', count: baseScopedTickets.length, show: true },
            { id: 'NEEDS_REPLY', label: 'Wajib Dijawab', count: needsHumanReplyCount, dotColor: 'bg-rose-500', show: true },
            { id: 'NEEDS_ADMIN', label: 'Perlu Aksi Admin', count: needsAdminCount, dotColor: 'bg-indigo-500', show: true },
            { id: 'FROM_TECH', label: 'Dari Teknisi', count: fromTechCount, dotColor: 'bg-violet-500', show: true },
            { id: 'COST_PENDING', label: 'Belum ACC Biaya', count: pendingCostCount, dotColor: 'bg-purple-500', show: true },
            { id: 'COST_APPROVED', label: 'Sudah ACC · Teknisi', count: approvedCount, dotColor: 'bg-emerald-500', show: true },
            { id: 'STALE_30D', label: '>30 Hari', count: stale30Count, dotColor: 'bg-amber-500', show: stale30Count > 0 },
          ];

          return (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100 flex-wrap">
              <div className="flex items-center gap-1 flex-wrap">
                {focusTabs.filter(tab => tab.show).map(tab => {
                  const active = focusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFocusFilter(f => (tab.id !== 'ALL' && f === tab.id ? 'ALL' : tab.id))}
                      className={`h-7 px-2.5 rounded-lg text-xs font-semibold transition inline-flex items-center gap-1.5 ${
                        active
                          ? 'bg-gray-900 text-white shadow-2xs'
                          : 'text-gray-600 hover:text-black hover:bg-gray-100/80'
                      }`}
                    >
                      {tab.dotColor && (
                        <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : tab.dotColor}`} />
                      )}
                      <span>{tab.label}</span>
                      <span className={`tabular-nums text-[11px] font-bold ${active ? 'text-gray-300' : 'text-gray-400'}`}>
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {(replyCount > 0 || onlyUnreadFilter) && (
                <button
                  type="button"
                  onClick={() => setOnlyUnreadFilter(v => !v)}
                  aria-pressed={onlyUnreadFilter}
                  className={`flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-xs font-bold transition ${
                    onlyUnreadFilter
                      ? 'bg-rose-600 text-white'
                      : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${onlyUnreadFilter ? 'bg-white' : 'bg-rose-500'}`} />
                  {replyCount} chat menunggu
                </button>
              )}
            </div>
          );
        })()}

        {/* Chip filter aktif */}
        {activeFilterCount > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold text-gray-400">Filter aktif:</span>
            {storeScopeFilter !== 'ALL' && <FilterChip label={`Cabang: ${storeScopeFilter === 'MY_STORE' ? 'saya' : getStoreName(storeScopeFilter)}`} onClear={() => setStoreScopeFilter('ALL')} />}
            {ticketTypeFilter !== 'ALL' && <FilterChip label={`Tipe: ${ticketTypeFilter === 'CUSTOMER' ? 'Pelanggan' : 'Stok'}`} onClear={() => setTicketTypeFilter('ALL')} />}
            {onlyUnreadFilter && <FilterChip label="Chat belum dibalas" onClear={() => setOnlyUnreadFilter(false)} />}
            {activeBrandFilter !== 'All' && <span className="text-xs text-gray-400">· Brand: {activeBrandFilter} (ubah di bar atas)</span>}
            <button type="button" onClick={resetFilters} className="text-xs font-semibold text-gray-500 hover:text-black underline underline-offset-2">Reset</button>
          </div>
        )}
      </div>

      {/* Kategori status — hanya List (Papan sudah terpisah lewat kolom) */}
      {viewMode === 'list' && (
        <div className="flex gap-2 overflow-x-auto pb-3 no-scrollbar shrink-0 max-md:bg-white max-md:px-3 max-md:pb-2.5">
          <button onClick={() => setListStatusFilter('All')} className={`h-9 px-4 rounded-full text-sm font-semibold flex-shrink-0 transition-colors border ${listStatusFilter === 'All' ? 'bg-black text-white border-black' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'}`}>
            Semua
          </button>
          {columns.map(col => (
            <button key={col.id} onClick={() => setListStatusFilter(col.id)} className={`h-9 px-4 rounded-full text-sm font-semibold flex-shrink-0 flex items-center gap-2 transition-colors border ${listStatusFilter === col.id ? 'bg-black text-white border-black' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'}`}>
              <col.icon size={14}/> {col.title}
            </button>
          ))}
        </div>
      )}

      {viewMode === 'kanban' && (
        <div
          ref={boardScrollRef}
          onScroll={handleBoardScroll}
          className="relative flex gap-3 overflow-x-auto pb-3 custom-scrollbar flex-1 min-h-0 scroll-smooth p-2.5 rounded-2xl bg-slate-100 max-md:gap-0 max-md:p-0 max-md:rounded-none max-md:bg-transparent max-md:snap-x max-md:snap-mandatory max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden"
        >
          {columns.map(col => {
            const allColTickets = columnTicketsMap[col.id] || [];
            const quickFilters = COLUMN_QUICK_FILTERS[col.id];
            const activeQuick = quickFilters?.find(f => f.id === colQuickFilter[col.id]);
            const colTickets = activeQuick ? allColTickets.filter(activeQuick.match) : allColTickets;
            const unreadColCount = colTickets.filter(needsReply).length;

            // Progressive loading: 10 kartu awal per kolom, muat 10 lagi saat scroll
            const isSearching = deferredSearch.trim().length > 0;
            const currentLimit = columnCardLimits[col.id] || INITIAL_COL_LIMIT;
            const visibleTickets = isSearching ? colTickets : colTickets.slice(0, currentLimit);
            const hasMore = !isSearching && colTickets.length > currentLimit;
            const remainingCount = colTickets.length - currentLimit;

            return (
              <section
                key={col.id}
                aria-label={col.title}
                className={`${comfortMode ? 'w-[400px]' : 'w-[320px]'} max-md:w-full max-md:snap-start max-md:snap-always shrink-0 flex flex-col rounded-2xl bg-slate-50 border border-slate-200 overflow-hidden max-md:!rounded-none max-md:!border-0 max-md:!bg-transparent`}
              >
                <div className="max-md:hidden px-4 py-3 flex justify-between items-center border-b border-slate-200 bg-white shrink-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <col.icon size={comfortMode ? 18 : 15} className="text-gray-400 shrink-0" />
                    <h2 className={`${comfortMode ? 'text-base' : 'text-sm'} font-bold text-gray-800 truncate`}>
                      {col.title}
                    </h2>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveColumnGuide(ADMIN_COLUMN_GUIDES[col.id] || null); }}
                      aria-label={`Panduan kolom ${col.title}`}
                      title={`Penjelasan fungsi & flow ${col.title}`}
                      className="p-1 rounded-full text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition shrink-0"
                    >
                      <AlertCircle size={14} />
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {unreadColCount > 0 && (
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-rose-500 text-white" title="Chat menunggu balasan">{unreadColCount}</span>
                    )}
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                      {!isSearching && colTickets.length > currentLimit ? `${visibleTickets.length}/${allColTickets.length}` : allColTickets.length}
                    </span>
                  </div>
                </div>
                <div className="md:hidden px-3 pt-2.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-gray-600 truncate">{col.title}</span>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setActiveColumnGuide(ADMIN_COLUMN_GUIDES[col.id] || null); }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white border border-gray-200 text-[11px] font-bold text-gray-600 hover:text-amber-700"
                  >
                    <AlertCircle size={12} /> Info Status
                  </button>
                </div>
                {quickFilters && (
                  <div className="px-3 py-2 border-b border-slate-200 bg-white shrink-0 max-md:px-3 max-md:!bg-transparent max-md:!border-0">
                    <ColumnFilterChips
                      comfort={comfortMode}
                      value={activeQuick?.id || 'all'}
                      onChange={(v) => setColQuickFilter(prev => ({ ...prev, [col.id]: v }))}
                      options={[
                        { id: 'all', label: 'Semua', count: allColTickets.length },
                        ...quickFilters.map(f => ({ id: f.id, label: f.label, count: allColTickets.filter(f.match).length })),
                      ]}
                    />
                  </div>
                )}

                <div
                  className="flex-1 overflow-y-auto p-2.5 max-md:p-3 max-md:pb-24 space-y-2.5 custom-scrollbar"
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    if (hasMore && el.scrollTop + el.clientHeight >= el.scrollHeight - 160) {
                      setColumnCardLimits(prev => ({ ...prev, [col.id]: (prev[col.id] || INITIAL_COL_LIMIT) + 10 }));
                    }
                  }}
                >
                  {colTickets.length === 0 && (
                    <div className="text-center py-10 px-4">
                      <col.icon size={22} className="mx-auto text-gray-300 mb-2" />
                      <p className="text-sm text-gray-400">
                        {activeQuick ? `Tidak ada tiket "${activeQuick.label}"` : isSearching || activeFilterCount > 0 ? 'Tidak ada tiket yang cocok' : 'Belum ada tiket'}
                      </p>
                      {activeFilterCount > 0 && !isSearching && (
                        <button type="button" onClick={resetFilters} className="mt-2 text-xs font-semibold text-gray-600 underline underline-offset-2 hover:text-black">Reset filter</button>
                      )}
                    </div>
                  )}

                  {visibleTickets.map(ticket => {
                    const m = getCardModel(ticket);
                    const sla = getSLAInfo(ticket);
                    const h = m.handoff;
                    const unreadHandoff = isUnreadHandoffFor(ticket, 'ADMIN');
                    const ctaStrong = h.actionNeeded || !!m.chat?.fresh || unreadHandoff || isTransitOverdue(ticket);
                    return (
                      <article
                        key={ticket.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setProcessTicket(ticket)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setProcessTicket(ticket); }}
                        className={`relative rounded-2xl border border-l-4 ${h.accentBorder} bg-white cursor-pointer transition hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-black/30 ${
                          m.chat?.fresh ? 'border-rose-300 ring-1 ring-rose-200' : unreadHandoff ? 'border-amber-300 ring-1 ring-amber-200/70' : 'border-gray-200 hover:border-gray-300'
                        } ${activeActionMenuTicketId === ticket.id ? 'z-40 ring-2 ring-black/20' : ''}`}
                      >
                        <div className={`${comfortMode ? 'p-4 space-y-3' : 'p-3.5 space-y-2.5'}`}>
                          {unreadHandoff && (
                            <div className="flex items-center justify-between gap-1.5 rounded-xl bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] font-bold text-amber-900">
                              <span className="flex items-center gap-1 min-w-0">
                                <Bell size={11} className="text-amber-600 shrink-0" />
                                <span className="truncate">BARU{ticket.lastHandoffNote ? `: ${ticket.lastHandoffNote}` : ''}</span>
                              </span>
                              {ticket.lastHandoffAt && <span className="text-[10px] text-amber-700 shrink-0">{formatHandoffAgo(ticket.lastHandoffAt)}</span>}
                            </div>
                          )}

                          {/* Chat pelanggan belum dibalas — tipis & jelas */}
                          {m.chat && (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); m.chat!.onClick(); }}
                              className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left transition border ${m.chat.fresh ? 'bg-rose-50 border-rose-200 hover:bg-rose-100 text-rose-700' : 'bg-amber-50 border-amber-200 hover:bg-amber-100 text-amber-800'}`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0 text-xs font-bold">
                                <MessageSquare size={13} className="shrink-0" />
                                <span className="truncate">{m.chat.fresh ? 'Chat baru:' : 'Belum dibalas:'} {m.chat.text || 'Pesan pelanggan'}</span>
                              </span>
                              <span className="text-[11px] font-bold shrink-0">Balas</span>
                            </button>
                          )}

                          {/* Tier 1: Pemicu Bola / Status + Umur + Menu */}
                          <div className="flex items-center justify-between gap-2">
                            <span className={`inline-flex items-center gap-1.5 min-w-0 px-2 py-0.5 rounded-full border ${comfortMode ? 'text-xs' : 'text-[11px]'} font-bold truncate ${badgeToneCls(h.badgeTone)}`}>
                              {(h.justUpdatedFromOther || unreadHandoff) && <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" />}
                              <span className="truncate">{h.badgeLabel}</span>
                            </span>
                            <span className="flex items-center gap-1 shrink-0">
                              <span className="text-[11px] text-gray-400 font-medium" title={getFullDate(ticket.createdAt)}>{getTimeElapsed(ticket.createdAt)}</span>
                              <button
                                type="button"
                                data-action-menu
                                onClick={(e) => { e.preventDefault(); e.stopPropagation(); openCardMenu(e, ticket, m.menuSections); }}
                                aria-label="Menu pintas"
                                aria-haspopup="menu"
                                className={`w-7 h-7 max-md:w-9 max-md:h-9 -mr-1 rounded-lg flex items-center justify-center transition ${activeActionMenuTicketId === ticket.id ? 'bg-black text-white' : 'text-gray-400 hover:bg-gray-100 hover:text-black'}`}
                              >
                                <MoreVertical size={15} />
                              </button>
                            </span>
                          </div>

                          {/* Tier 2: Produk + Pelanggan · Toko · #ID */}
                          <div className="select-text">
                            <h3 className={`font-bold text-gray-900 truncate leading-snug ${comfortMode ? 'text-base' : 'text-sm'} max-md:text-[15px]`}>
                              {ticket.productName}
                            </h3>
                            <p className={`${comfortMode ? 'text-xs' : 'text-[11px]'} text-gray-500 truncate mt-0.5`}>
                              <span className="font-medium text-gray-700">{ticket.userName || 'Walk-In'}</span>
                              <span> · {getStoreName(ticket.location || ticket.originStore)}</span>
                              <span className="font-mono text-gray-400"> · #{ticket.id.slice(0, 10)}</span>
                            </p>
                          </div>

                          {/* Penanda kritis maksimal 2 agar kartu tetap lega */}
                          {(m.isVoid || m.isPartDiscontinued || (!m.isVoid && m.isCancelled) || m.customMark || m.chips.length > 0) && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {m.isVoid && <span className="inline-flex items-center h-5 px-1.5 rounded bg-slate-900 text-white text-[10px] font-bold tracking-wider">VOID</span>}
                              {m.isPartDiscontinued && <span className="inline-flex items-center h-5 px-1.5 rounded bg-rose-600 text-white text-[10px] font-bold tracking-wider">DISCONT</span>}
                              {!m.isVoid && m.isCancelled && (
                                <span className="inline-flex items-center h-5 px-1.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                                  {ticket.status === 'Cancel Perbaikan' ? 'COPOT PART' : 'BATAL'}
                                </span>
                              )}
                              {m.customMark && (
                                <span className={`inline-flex items-center h-5 px-2 rounded-md text-[10px] font-bold border ${MARK_COLORS[m.customMark.color] || MARK_COLORS.gray}`}>
                                  {m.customMark.name}
                                </span>
                              )}
                              {m.chips.map((c, i) => <Chip key={i} tone={c.tone} onClick={c.onClick}>{c.text}</Chip>)}
                            </div>
                          )}

                          {/* Tier 3: Biaya / PIC · SLA + 1 Tombol "Proses" */}
                          <div className="pt-2.5 border-t border-gray-100 flex items-center justify-between gap-2">
                            <div className="min-w-0 text-[11px] text-gray-500 space-y-0.5">
                              {ticket.totalCost > 0 ? (
                                <p className="font-bold text-gray-800 truncate">Rp {Number(ticket.totalCost).toLocaleString('id-ID')}</p>
                              ) : ticket.agentEmail ? (
                                <p className="truncate"><span className="text-gray-400">Tech</span> <span className="font-semibold text-gray-700">{ticket.agentName || ticket.agentEmail.split('@')[0]}</span></p>
                              ) : null}
                              {(sla.total || sla.tech) && (
                                <p className="truncate" title="Total umur tiket · waktu di teknisi">
                                  {sla.total && <span className={sla.totalClass.includes('red') ? 'text-rose-600 font-bold' : sla.totalClass.includes('amber') ? 'text-amber-600 font-semibold' : ''}>Total {sla.total}</span>}
                                  {sla.tech && <span className={sla.techClass.includes('red') ? 'text-rose-600 font-bold' : sla.techClass.includes('amber') ? 'text-amber-600 font-semibold' : ''}>{sla.total ? ' · ' : ''}Tech {sla.tech}</span>}
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setProcessTicket(ticket); }}
                              className={`shrink-0 flex items-center gap-1 rounded-xl font-bold transition active:scale-95 ${
                                ctaStrong
                                  ? 'bg-gray-900 hover:bg-black text-white shadow-xs'
                                  : 'bg-white border border-gray-300 hover:border-black text-gray-800'
                              } ${comfortMode ? 'h-10 px-4 text-xs sm:text-sm' : 'h-8 px-3.5 text-xs'}`}
                            >
                              <span>Proses</span>
                              <ChevronRight size={13} />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}

                  {hasMore && (
                    <div className="pt-1 text-center shrink-0">
                      <button
                        type="button"
                        onClick={() => setColumnCardLimits(prev => ({ ...prev, [col.id]: (prev[col.id] || INITIAL_COL_LIMIT) + 10 }))}
                        className="w-full h-10 rounded-xl bg-white hover:bg-gray-50 text-gray-700 border border-gray-200 text-sm font-semibold transition"
                      >
                        Tampilkan 10 lagi <span className="text-gray-400 font-normal">({remainingCount} tersisa)</span>
                      </button>
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {viewMode === 'list' && (
        <div className="bg-white border border-gray-200 rounded-2xl max-md:rounded-none max-md:border-x-0 max-md:border-b-0 flex-1 min-h-0 overflow-hidden flex flex-col">
          <div className="hidden md:grid grid-cols-12 gap-4 px-4 py-3 bg-gray-50 border-b border-gray-100 text-xs font-semibold text-gray-500">
            <div className="col-span-3">Tiket & pelanggan</div>
            <div className="col-span-3">Perangkat & keluhan</div>
            <div className="col-span-2">Dibuat</div>
            <div className="col-span-2">Status</div>
            <div className="col-span-2 text-right">Aksi</div>
          </div>
          <div className="flex-1 overflow-y-auto custom-scrollbar max-md:pb-20">
            {listTickets.length === 0 && (
              <div className="text-center py-16 text-sm text-gray-400">
                Tidak ada tiket yang cocok.
                {activeFilterCount > 0 && <button type="button" onClick={resetFilters} className="ml-2 font-semibold text-gray-600 underline underline-offset-2 hover:text-black">Reset filter</button>}
              </div>
            )}
            {listTickets.slice(0, listLimit).map(ticket => {
              const m = getCardModel(ticket);
              const created = getShortDateTime(ticket.createdAt);
              const isInternal = ticket.ticketType === 'INTERNAL_STOCK_REPAIR';
              return (
                <div
                  key={ticket.id}
                  onClick={() => setProcessTicket(ticket)}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-4 px-4 py-3.5 border-b border-gray-100 md:items-center hover:bg-gray-50 transition cursor-pointer"
                >
                  <div className="md:col-span-3 min-w-0 select-text">
                    <p className="text-sm font-semibold text-gray-900 truncate">{isInternal ? (ticket.snReference?.sn || ticket.serialNumber || 'SN Internal') : (ticket.userName || 'Pelanggan')}</p>
                    <p className="text-xs text-gray-400 font-mono truncate">#{ticket.id.slice(0, 14)}{ticket.invoiceNumber ? ` · ${ticket.invoiceNumber}` : ''}</p>
                    {!isInternal && ticket.phone && <p className="text-xs text-gray-500">{ticket.phone}</p>}
                  </div>
                  <div className="md:col-span-3 min-w-0">
                    <p className="text-sm font-medium text-gray-800 truncate">{ticket.productName}</p>
                    <p className="text-xs text-gray-500 line-clamp-1 mt-0.5">{ticket.issueSummary}</p>
                    <p className="text-xs text-gray-400 truncate mt-0.5">{getStoreName(ticket.location || ticket.originStore)}{ticket.mark && getMark(ticket.mark) ? ` · ${getMark(ticket.mark)?.name}` : ''}{ticket.unitOrigin === 'LN' ? ' · LN' : ''}</p>
                  </div>
                  <div className="md:col-span-2 text-xs text-gray-500">
                    <p className="font-medium text-gray-700">{created.date}</p>
                    <p className="text-gray-400">{created.time} WIB · {getTimeElapsed(ticket.createdAt)}</p>
                  </div>
                  <div className="md:col-span-2 space-y-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-700"><span className={`w-2 h-2 rounded-full ${m.dot}`} />{statusLabel(ticket)}</span>
                      {m.isVoid && <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold tracking-wider">VOID</span>}
                      {m.isPartDiscontinued && <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold tracking-wider">DISCONTINUED</span>}
                      {!m.isVoid && m.isCancelled && <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold">{ticket.status === 'Cancel Perbaikan' ? 'COPOT PART' : 'BATAL'}</span>}
                    </div>
                    {m.chips.length > 0 && <div className="flex flex-wrap gap-1">{m.chips.slice(0, 3).map((c, i) => <Chip key={i} tone={c.tone}>{c.text}</Chip>)}</div>}
                  </div>
                  <div className="md:col-span-2 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setProcessTicket(ticket); }}
                      className={`h-9 px-3.5 rounded-xl text-xs font-bold flex items-center gap-1 transition active:scale-95 max-md:h-10 ${m.handoff.actionNeeded ? 'bg-gray-900 hover:bg-black text-white' : 'bg-white border border-gray-300 hover:border-black text-gray-800'}`}
                    >
                      <span>Proses</span>
                      <ChevronRight size={13} />
                    </button>
                    <button
                      type="button"
                      data-action-menu
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); openCardMenu(e, ticket, m.menuSections); }}
                      aria-label="Semua aksi tiket"
                      className={`w-9 h-9 rounded-lg flex items-center justify-center transition ${activeActionMenuTicketId === ticket.id ? 'bg-black text-white' : 'text-gray-400 hover:bg-gray-100 hover:text-black'}`}
                    >
                      <MoreVertical size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
            {listTickets.length > listLimit && (
              <div className="p-4 text-center">
                <button type="button" onClick={() => setListLimit(l => l + 10)} className="h-10 px-5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50">
                  Tampilkan 10 lagi <span className="text-gray-400 font-normal">({listTickets.length - listLimit} tersisa)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
        </>
      )}

      {duplicateModalOpen && (
        <DuplicateTicketsModal
          tickets={tickets}
          agent={agent}
          onClose={() => setDuplicateModalOpen(false)}
          onOpenTicket={(ticket) => { setDuplicateModalOpen(false); setProcessTicket(ticket); }}
        />
      )}

      <ColumnGuideModal guide={activeColumnGuide} onClose={() => setActiveColumnGuide(null)} />

      <BatchArrivalModal
        isOpen={batchArrivalModalOpen}
        onClose={() => setBatchArrivalModalOpen(false)}
        tickets={tickets}
        stores={stores}
        agent={agent}
      />

      <ProcessTicketModal
        ticket={processModalTicket}
        agent={agent}
        readOnly={readOnly}
        onClose={() => setProcessModalTicket(null)}
        onOpenInfo={(tk) => setDetailTicket(tk)}
        onOpenChat={(tk) => setQuickChatTicket(tk)}
      />

      {panelTicket && (
        <TicketDrawer
          ticket={panelTicket.ticket}
          agent={agent}
          initialTab={panelTicket.tab}
          initialEdit={panelTicket.edit}
          readOnly={readOnly}
          onClose={() => setPanelTicket(null)}
          onOpenProcess={() => {
            const tk = panelTicket.ticket;
            setPanelTicket(null);
            setProcessModalTicket(tk);
          }}
          onOpenFullChat={canOpenChatRoom(agent) ? () => {
            setSelectedChatTicketId(panelTicket.ticket.id);
            setActiveTab('admin_chat');
            setPanelTicket(null);
          } : undefined}
        />
      )}

      {/* Portalled Floating Action Dropdown: Kebal dari overflow-hidden / border atas kolom */}
      {mounted && actionMenuState && typeof document !== 'undefined' && createPortal(
        <>
        <div className="md:hidden fixed inset-0 z-[99998] bg-black/50 animate-in fade-in duration-200" />
        <div
          data-action-menu
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: actionMenuState.openUpward ? undefined : `${actionMenuState.top}px`,
            bottom: actionMenuState.openUpward ? `${window.innerHeight - actionMenuState.top}px` : undefined,
            right: `${actionMenuState.right}px`,
            zIndex: 99999,
          }}
          className="svc-mobile max-md:font-sans w-64 max-md:!inset-x-0 max-md:!top-auto max-md:!bottom-0 max-md:w-full max-md:bg-white max-md:rounded-t-3xl max-md:rounded-b-none max-md:p-2.5 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-white/70 backdrop-blur-2xl backdrop-saturate-180 border border-white/80 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_20px_50px_rgba(0,0,0,0.18)] rounded-2xl p-1.5 text-left animate-in fade-in zoom-in-95 duration-150 ring-1 ring-black/5 relative overflow-hidden"
        >
          {/* iOS Specular Glass Sheen */}
          <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-white/45 via-white/5 to-transparent pointer-events-none" />

          <div className="relative z-10 px-2.5 pt-1 pb-1.5 border-b border-black/5 mb-1">
            <p className="text-[11px] font-black text-gray-900 truncate">{actionMenuState.ticketTitle}</p>
            <p className="font-mono text-[10px] text-gray-400">#{actionMenuState.ticketId.slice(0, 12)}</p>
          </div>
          <div className="relative z-10 overflow-y-auto max-md:!max-h-[65dvh] custom-scrollbar divide-y divide-black/5" style={{ maxHeight: actionMenuState.maxHeight }}>
            {actionMenuState.sections.map((sec, sIdx) => (
              <div key={sIdx} className="py-1 space-y-0.5">
                {sec.title && <p className="px-2.5 pt-0.5 pb-0.5 text-[10px] font-black uppercase tracking-widest text-gray-400">{sec.title}</p>}
                {sec.items.map((act, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setActiveActionMenuTicketId(null);
                      setActionMenuState(null);
                      act.onClick();
                    }}
                    className={`w-full px-2.5 py-1.5 max-md:py-3 max-md:text-sm text-xs font-semibold rounded-xl flex items-center gap-2.5 max-md:gap-3 text-left transition ${
                      act.variant === 'danger'
                        ? 'text-red-600 hover:bg-red-500/10'
                        : 'text-gray-800 hover:bg-black/5 hover:text-black'
                    }`}
                  >
                    {/* Ikon dibuat seragam abu — warna cuma dipakai buat aksi berbahaya */}
                    <span className={`shrink-0 [&_svg]:!text-current ${act.variant === 'danger' ? 'text-red-500' : 'text-gray-400'}`}>{act.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="font-bold leading-tight">{act.label}</div>
                      {act.sublabel && (
                        <div className="text-[10px] text-gray-400 font-normal leading-tight mt-0.5 truncate">{act.sublabel}</div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
        </>,
        document.body
      )}
    </div>
  );
}