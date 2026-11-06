"use client";

import { useState, useEffect, useRef, useMemo, useDeferredValue, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { db, auth, storage } from "@/lib/firebase";
import { collection, query, onSnapshot, doc, updateDoc, serverTimestamp, addDoc, getDocs, where, getDoc, writeBatch, limit } from 'firebase/firestore';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { MessageSquare, Wrench, Package, ChevronRight, ChevronLeft, ChevronDown, X, CheckCircle2, DollarSign, LayoutList, Kanban, RotateCcw, GripHorizontal, Activity, ShieldCheck, ShieldAlert, Flame, Ban, Plus, Search, UserCheck, Upload, Calendar, Download, AlertTriangle, Eye, Send, Info, Pencil, Archive, Glasses, MoreVertical, Copy, Barcode, Store, Clock, ExternalLink, Zap, Printer, FileText, Mail, Palette } from 'lucide-react';
import TicketDrawer from './TicketDrawer';
import { TicketActionIcon, useTicketActions } from './useTicketActions';
import { MARK_COLORS } from '@/lib/ticketMarks';
import { getTicketFlowActions, type TicketAction } from '@/lib/ticketActions';
import { sendRepairInvoiceEmail, togglePriorityWarranty } from '@/lib/ticketOps';
import { canOpenChatRoom } from '@/lib/serviceRoles';
import ColumnFilterChips from './ColumnFilterChips';
import { useBoardSwipe, MobileStageTabs, MobileSearchBar, MobileChip, MobileSheet, SheetField, SheetSegmented, SheetToggle } from './MobileBoard';
import BatchArrivalModal from './BatchArrivalModal';
import toast from 'react-hot-toast';
import { isPartApprovalPending } from '@/lib/partApproval';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { createClient } from 'next-sanity';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import * as XLSX from 'xlsx';
import { exportUnifiedTicketsExcel } from '@/lib/ticketExportHelper';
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

export default function TicketManagement({ agent, activeBrandFilter, setActiveTab, setSelectedChatTicketId, readOnly = false }: TicketManagementProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]); // [+] Buat resolve kode cabang jadi nama toko
  const [marks, setMarks] = useState<any[]>([]); // [+] Mark/label kustom buat tiket Walk-In, dikelola dari System Settings
  const [viewMode, setViewMode] = useState('kanban');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const [checkInIds, setCheckInIds] = useState<string[]>([]);
  const [legacyInvoiceNumber, setLegacyInvoiceNumber] = useState('');
  // Panel tiket: tab Info buat lihat detail, tab Pelanggan buat chat.
  const [panelTicket, setPanelTicket] = useState<{ ticket: any; tab: 'customer' | 'info' } | null>(null);
  const setDetailTicket = (ticket: any) => setPanelTicket({ ticket, tab: 'info' });
  const setQuickChatTicket = (ticket: any) => setPanelTicket({ ticket, tab: 'customer' });
  const [onlyUnreadFilter, setOnlyUnreadFilter] = useState(false); // [+] Filter tiket dengan pesan pelanggan baru
  const [colQuickFilter, setColQuickFilter] = useState<Record<string, string>>({}); // Filter cepat per kolom (Konfirmasi Biaya / Selesai Service)
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15; 

  // [+] Mode Nyaman / Penglihatan Mata Minus (kartu & tulisan lebih besar, sembunyikan info sekunder)
  const [comfortMode, setComfortMode] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem('kanban_comfort_mode');
    if (saved !== null) setComfortMode(saved === 'true');
  }, []);

  const toggleComfortMode = () => {
    setComfortMode(prev => {
      const next = !prev;
      localStorage.setItem('kanban_comfort_mode', String(next));
      return next;
    });
  }; 

  // [+] Mode Lite (UI Super Ringan & Cepat: matikan backdrop-blur, ambient orbs, dan bayangan berat)
  const [liteMode, setLiteMode] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem('kanban_lite_mode');
    if (saved !== null) setLiteMode(saved === 'true');
  }, []);

  const toggleLiteMode = () => {
    setLiteMode(prev => {
      const next = !prev;
      localStorage.setItem('kanban_lite_mode', String(next));
      return next;
    });
  };

  // [+] Mode Kalem: warna kanban diringkas jadi netral (hitam/abu) + satu aksen merah
  // khusus yang butuh perhatian (chat baru, ditolak, overdue). Default nyala.
  const [calmMode, setCalmMode] = useState(true);
  useEffect(() => {
    const saved = localStorage.getItem('kanban_calm_mode');
    if (saved !== null) setCalmMode(saved === 'true');
  }, []);

  const toggleCalmMode = () => {
    setCalmMode(prev => {
      const next = !prev;
      localStorage.setItem('kanban_calm_mode', String(next));
      return next;
    });
  };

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
  const [slaBreachOnly, setSlaBreachOnly] = useState(false); // [+] Toggle: tampilkan cuma tiket yang breach SLA
  // STATE WALK-IN TICKET
  const [walkInModal, setWalkInModal] = useState(false);
  const [isSubmittingWalkIn, setIsSubmittingWalkIn] = useState(false);
  // Staff wajib konfirmasi sudah menginformasikan ketentuan unit tidak diambil
  // (lib/unclaimedPolicy) — ini bukti persetujuan pelanggan yang tercatat di tiket.
  const [walkInPolicyAck, setWalkInPolicyAck] = useState(false);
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

  const syncProductCategories = (units: { name: string; category: ProductCategory }[]) => {
    const brand = walkInBrand;
    const seen = new Set<string>();
    units.forEach(({ name, category }) => {
      const key = name.trim().toLowerCase();
      if (!key || !category || seen.has(key)) return;
      seen.add(key);
      const existing = masterProducts.find(p => p.id && p.name.toLowerCase() === key);
      const write = existing
        ? (existing.category === category ? null : updateDoc(doc(db, 'service_products', existing.id), { category }))
        : addDoc(collection(db, 'service_products'), { brand, name: name.trim(), category, createdAt: serverTimestamp() }).then(ref => ref.id);
      if (!write) return;
      write.then(newId => {
        setMasterProducts(prev => {
          const others = prev.filter(p => p.name.toLowerCase() !== key);
          const id = typeof newId === 'string' ? newId : existing?.id;
          return [...others, { ...(existing || { name: name.trim() }), id, category }].sort((a, b) => a.name.localeCompare(b.name));
        });
      }).catch(err => console.warn('Gagal simpan kategori ke Master Produk:', err));
    });
  };

  // Ganti produk = kategori lama nggak berlaku lagi, biar nggak kebawa ke produk lain.
  const setWalkInProduct = (product: string, sn?: string) => {
    setCategoryAutoFilled(false);
    setWalkInForm(prev => ({ ...prev, product, productCategory: '', ...(sn !== undefined && { sn }) }));
  };

  const isFirstSnapshot = useRef(true);
  const unreadIdsRef = useRef<Set<string>>(new Set());
  const knownTicketIdsRef = useRef<Set<string>>(new Set());
  const mountTimeRef = useRef(Date.now());
  const initialLoadedRef = useRef(false);

  // Klik-tahan-geser buat scroll papan ke samping — kolomnya banyak, scrollbar
  // horizontal tipis/gampang kelewatan, mouse biasa nggak bisa scroll ke samping
  // tanpa Shift, jadi orang kepaksa zoom out browser. Ini alternatifnya.
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const { activeIndex, goToColumn, handleBoardScroll } = useBoardSwipe(boardScrollRef);
  const isPanning = useRef(false);
  const panStartX = useRef(0);
  const panScrollLeft = useRef(0);
  const handleBoardMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[draggable="true"]')) return;
    if (!boardScrollRef.current) return;
    isPanning.current = true;
    panStartX.current = e.pageX;
    panScrollLeft.current = boardScrollRef.current.scrollLeft;
    boardScrollRef.current.style.cursor = 'grabbing';
  };
  const handleBoardMouseMove = (e: React.MouseEvent) => {
    if (!isPanning.current || !boardScrollRef.current) return;
    e.preventDefault();
    boardScrollRef.current.scrollLeft = panScrollLeft.current - (e.pageX - panStartX.current);
  };
  const stopBoardPan = () => {
    isPanning.current = false;
    if (boardScrollRef.current) boardScrollRef.current.style.cursor = 'grab';
  };
  // Tombol panah buat geser papan — pelengkap drag-to-pan, biar nggak harus
  // ngejar scrollbar tipis di pojok bawah layar.
  const scrollBoard = (dir: 1 | -1) => {
    boardScrollRef.current?.scrollBy({ left: dir * 380, behavior: 'smooth' });
  };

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
    const q = query(collection(db, "tickets"), where("status", "not-in", ["Cancelled", "Closed"]));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setTickets(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));

      // [+] NOTIFIKASI TIKET BARU & CHAT CUSTOMER:
      // Grace period 3 detik pertama setelah refresh / buka halaman dilarang keras memicu toast spam
      const now = Date.now();
      const isGracePeriod = (now - mountTimeRef.current) < 3000;

      if (initialLoadedRef.current && !isGracePeriod) {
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
            }
          }
        });
      }

      // Catat semua ID tiket yang sudah ada di memori agar tidak pernah dianggap 'tiket baru' lagi saat reload
      snapshot.docs.forEach(d => knownTicketIdsRef.current.add(d.id));
      unreadIdsRef.current = new Set(snapshot.docs.filter(d => d.data().unreadAdmin).map(d => d.id));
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
        const warehouseProducts = warehouseSnap.docs.map(d => ({ id: d.id, name: d.data().name as string, category: (d.data().category || '') as string }));

        let sanityProducts: string[] = [];
        if (walkInBrand === 'Bose') {
          const sanityData = await sanityClient.fetch(`*[_type == "product"] { name }`);
          sanityProducts = sanityData.map((p: any) => p.name);
        }

        // Entry master (punya id + kategori) menang atas nama dari Sanity yang sama.
        const byName = new Map<string, { id?: string; name: string; category?: string }>();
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
            name: userData.fullName || userData.firstName || prev.name,
            phone: userData.mobile || prev.phone,
            product: units.length > 0 ? units[0].productName : '',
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
          name: latest.userName || prev.name,
          phone: latest.phone || prev.phone,
          product: units.length > 0 ? units[0].productName : (latest.productName || ''),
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
      const res = await fetch(`/api/orders/lookup?orderId=${encodeURIComponent(orderIdInput.trim())}`);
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
      if (order.customerName && !walkInForm.name) setWalkInForm(prev => ({ ...prev, name: order.customerName }));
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

  const handleAddAnotherWalkInUnit = () => {
    if (!walkInForm.product) return toast.error("Pilih produk dulu!");
    if (!walkInForm.issue) return toast.error("Isi kendala dulu!");
    if (!currentUnitCategory) return toast.error("Pilih kategori produk (CE / PRO) dulu!");
    if (warrantySource === 'LEGACY_RECEIPT' && (!purchaseDate || !warrantyProofUrl)) return toast.error("Nota lama wajib isi tanggal beli dan foto nota.");
    setWalkInUnits(prev => [...prev, {
      productName: walkInForm.product, productCategory: currentUnitCategory, sn: walkInForm.sn, issue: walkInForm.issue, kelengkapan: walkInForm.kelengkapan, unitOrigin: walkInForm.unitOrigin,
      warrantySource, warrantyInfo, purchaseDate, warrantyProofUrl, legacyInvoiceNumber,
    }]);
    setWalkInForm(prev => ({ ...prev, product: '', productCategory: '', sn: '', issue: '', kelengkapan: '', unitOrigin: 'DN' }));
    setUseManualProduct(false);
    setWarrantyInfo(null);
    setWarrantySource('UNKNOWN');
    setOrderIdInput('');
    setPurchaseDate('');
    setWarrantyProofUrl('');
    setLegacyInvoiceNumber('');
    toast.success("Unit ditambahkan ke antrean.");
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

  const resetWalkInForm = () => {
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

      // Semua unit yang di-antre + unit yang lagi diisi sekarang — jadi tiket TERPISAH
      // per unit, tapi berbagi 1 PIN & batchId biar cukup lacak/print sekali buat semuanya.
      const allUnits = [...walkInUnits, {
        productName: walkInForm.product, productCategory: currentUnitCategory, sn: walkInForm.sn, issue: walkInForm.issue, kelengkapan: walkInForm.kelengkapan, unitOrigin: walkInForm.unitOrigin,
        warrantySource, warrantyInfo, purchaseDate, warrantyProofUrl, legacyInvoiceNumber,
      }];
      // Customer yang masih punya tiket aktif tetap 1 PIN, walau unitnya beda dan datangnya
      // nggak barengan. Batch tetap baru biar surat & label cuma memuat unit hari ini.
      const pin = sharedPinFor(walkInActiveTickets) || generatePin();
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const createdTickets: { id: string; productName: string }[] = [];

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
        const isExistingUnit = foundUnits.some(u => u.productName === unit.productName);
        if (!isExistingUnit) {
          step = 'customer_units';
          batch.set(doc(collection(db, "customer_units")), {
            userId: finalUserId,
            pin: pin,
            productName: unit.productName,
            sn: unit.sn.trim() || '',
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
          userName: walkInForm.name,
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
            deviceReceivedBy: agent?.name || 'Front Desk'
          }),
          ...(initialStatus === 'In Transit to Center' && {
            deviceShippedAt: serverTimestamp(),
            inTransitAt: serverTimestamp(),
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
            ? `📦 Halo ${walkInForm.name}! Perangkat ${unit.productName} Anda telah kami terima di Service Center dan langsung masuk ke antrean teknisi kami.`
            : `📦 Halo ${walkInForm.name}! Perangkat ${unit.productName} Anda telah kami terima di Front Desk. Saat ini perangkat sedang dalam proses pengiriman internal menuju Service Center Pusat kami.`} Ketentuan: ${unclaimedPolicyShort()}`,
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

        createdTickets.push({ id: customId, productName: unit.productName });
      }

      step = 'commit batch';
      await batch.commit();

      toast.success(`${createdTickets.length} tiket berhasil dibuat!`, { id: toastId });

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
            customerName: walkInForm.name,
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

      const waCustomerName = walkInForm.name || 'Kak';
      const waPhone = walkInForm.phone ? normalizePhone(walkInForm.phone) : '';
      const waMessage = getWAWalkInCreatedMessage(waCustomerName, walkInBrand, pin, createdTickets);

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

  const handleDragStart = (e: any, ticketId: string) => {
    e.dataTransfer.setData("ticketId", ticketId);
  };

  const handleDrop = (e: any, targetColId: string) => {
    e.preventDefault();
    if (readOnly) return;
    const ticketId = e.dataTransfer.getData("ticketId");
    if (!ticketId) return;

    const ticket = tickets.find(t => t.id === ticketId);
    if (!ticket) return;

    let action = '';
    let message = '';
    let autoMessage = '';

    if (ticket.status === 'Consultation' && targetColId === 'Awaiting Device') {
       action = 'Awaiting Device';
       message = 'Terbitkan tiket untuk menunggu kedatangan perangkat?';
       autoMessage = `🛎️ Tiket perbaikan diterbitkan. Silakan kirimkan perangkat Anda.`;
    } else if (ticket.status === 'Awaiting Device' && ticket.origin === 'walk_in' && (targetColId === 'Tech Check' || targetColId === 'Area Service')) {
       // Walk-in dari cabang wajib lewat tombol "Kirim ke Service Center" dulu — nggak
       // bisa langsung digeser ke Area Teknisi, biar tetap ketrack unit ada di transit.
       toast.error("Unit Walk-In ini harus dikirim dulu ke Service Center. Pakai tombol 'Kirim ke Service Center' di kartu.");
       return;
    } else if (ticket.status === 'Awaiting Device' && (targetColId === 'Tech Check' || targetColId === 'Area Service')) {
       action = 'In Queue';
       message = 'Terima unit & teruskan ke antrean teknisi di Area Service?';
       autoMessage = `📦 Halo ${ticket.userName || 'Pelanggan'}! Perangkat Anda (${ticket.productName}) telah diterima di Service Center Pusat dan saat ini berada di Area Service (menunggu antrean pengecekan teknisi).`;
    } else if (ticket.status === 'In Transit to Center' && (targetColId === 'Tech Check' || targetColId === 'Area Service')) {
       action = 'In Queue';
       message = 'Konfirmasi unit sudah diterima di Service Center Pusat dan masuk ke antrean teknisi?';
       autoMessage = `📦 Halo ${ticket.userName || 'Pelanggan'}! Perangkat Anda (${ticket.productName}) telah tiba di Service Center Pusat dan saat ini berada di Area Service (menunggu antrean pengecekan teknisi). Kami akan segera mengabarkan perkembangan diagnosanya!`;
    }

    if (action) ticketActions.run(ticket, { effect: { kind: 'status', action, title: 'Konfirmasi', message, autoMessage } });
    else toast.error("Geser kartu hanya untuk alur Consultation -> Awaiting Device -> Pengecekan.");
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

  // Prioritas/garansi tetap didahulukan; aktivitas terbaru (updatedAt) cuma jadi
  // tie-breaker DI ANTARA tiket dengan level prioritas yang sama — biar kartu yang
  // baru ada chat/catatan teknisi naik ke atas tanpa nyerobot tiket prioritas lain.
  const sortByPriority = (arr: any[]) =>
    [...arr].sort((a, b) => {
      const score = (t: any) => (t.isWarranty ? 2 : 0) + (t.isPriority ? 1 : 0);
      const scoreDiff = score(b) - score(a);
      if (scoreDiff !== 0) return scoreDiff;
      return (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0);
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
    { id: 'Tech Check', title: 'Pengerjaan Teknisi', statuses: ['In Queue', 'On Check', 'Waiting Sparepart', 'Cancel Perbaikan', 'Approved - Ready to Repair', 'In Repair'], icon: Wrench, badge: 'bg-sky-100 text-sky-700', border: 'border-sky-200' },
    { id: 'Cost Approval', title: 'Konfirmasi Biaya', statuses: ['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'], icon: DollarSign, badge: 'bg-purple-100 text-purple-700', border: 'border-purple-200' },
    { id: 'Completed', title: 'Selesai Service', statuses: ['Completed'], icon: CheckCircle2, badge: 'bg-green-100 text-green-700', border: 'border-green-200' },
    { id: 'Pickup', title: 'Pickup / Pengiriman', statuses: ['Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Cancelled - Pending Payment'], icon: Send, badge: 'bg-teal-100 text-teal-700', border: 'border-teal-200' }
  ];

  // Helper untuk memetakan tiket ke kolom kanban & list filter admin:
  // Tiket yang biayanya butuh pricing / approval / negosiasi tolak harga tetap
  // diposisikan di "Konfirmasi Biaya", meskipun teknisi sudah tandai Completed di meja kerja.
  const isTicketInAdminColumn = (ticket: any, columnId: string): boolean => {
    if (ticket.status === 'Closed' || ticket.status === 'Cancelled') return false;

    const isCostPending = ['Needs Pricing', 'Awaiting Approval', 'Offer Rejected'].includes(ticket.costStatus);
    const isFinalStage = ['Cancel Perbaikan', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Cancelled - Pending Payment'].includes(ticket.status);

    if (columnId === 'Cost Approval') {
      if (isCostPending && !isFinalStage) return true;
      return ['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'].includes(ticket.status);
    }

    if (isCostPending && !isFinalStage) {
      return false;
    }

    if (columnId === 'Consultation') return ticket.status === 'Consultation';
    if (columnId === 'Awaiting Device') return ['Awaiting Device', 'In Transit to Center'].includes(ticket.status);
    if (columnId === 'Tech Check') return ['In Queue', 'On Check', 'Waiting Sparepart', 'Cancel Perbaikan', 'Approved - Ready to Repair', 'In Repair'].includes(ticket.status);
    if (columnId === 'Completed') return ticket.status === 'Completed';
    if (columnId === 'Pickup') return ['Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Cancelled - Pending Payment'].includes(ticket.status);

    return false;
  };

  // Filter cepat di bawah header kolom — tiap tiket masuk tepat satu kelompok.
  const COLUMN_QUICK_FILTERS: Record<string, { id: string; label: string; match: (t: any) => boolean }[]> = {
    'Cost Approval': [
      { id: 'rejected', label: 'Ditolak', match: t => t.costStatus === 'Offer Rejected' || t.costStatus === 'Rejected' || t.status === 'Waiting Cancel' },
      { id: 'awaiting', label: 'Tunggu ACC', match: t => !(t.costStatus === 'Offer Rejected' || t.costStatus === 'Rejected' || t.status === 'Waiting Cancel') && (t.costStatus === 'Awaiting Approval' || t.status === 'Waiting Approval') },
      { id: 'pricing', label: 'Perlu Harga', match: t => !(t.costStatus === 'Offer Rejected' || t.costStatus === 'Rejected' || t.status === 'Waiting Cancel') && !(t.costStatus === 'Awaiting Approval' || t.status === 'Waiting Approval') },
    ],
    'Completed': [
      { id: 'repair', label: 'Perbaikan', match: t => !t.isExchange && !t.voidCheck && !t.partDiscontinued },
      { id: 'noRepair', label: 'Void / Part Habis', match: t => !t.isExchange && !!(t.voidCheck || t.partDiscontinued) },
      { id: 'exchange', label: 'Tukar Baru', match: t => !!t.isExchange },
    ],
  };

  // [+] SLA Breach — tiket aktif yang total waktunya udah masuk zona merah (>= 48j) atau fase teknisi >= 24j.
  // Dikecualikan: Closed/Cancelled (arsip) + Pickup / Pengiriman + Completed yang biayanya sudah ACC
  const isSLABreached = (ticket: any) => {
    const doneStatuses = ['Closed', 'Cancelled', ...columns.find(c => c.id === 'Pickup')!.statuses];
    if (doneStatuses.includes(ticket.status)) return false;
    if (ticket.status === 'Completed' && ticket.costStatus === 'Approved') return false;
    const sla = getSLAInfo(ticket);
    return sla.totalClass.includes('red') || sla.techClass.includes('red');
  };

  const filteredTickets = useMemo(() => {
    return tickets.filter(t => {
      if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
      if (onlyUnreadFilter && !(t.unreadAdmin || t.waitingReply || t.lastMessageSender === 'customer')) return false;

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

      // [+] Filter kategori status — hanya berlaku di tampilan List (Papan sudah tersegmentasi lewat kolom)
      if (viewMode === 'list' && listStatusFilter !== 'All') {
        if (!isTicketInAdminColumn(t, listStatusFilter)) return false;
      }

      if (slaBreachOnly && !isSLABreached(t)) return false;

      if (deferredSearch.trim()) {
        const q = deferredSearch.toLowerCase().trim();
        const qNoDash = q.replace(/-/g, '');
        const inv = (t.invoiceNumber || '').toLowerCase();
        // Cari berdasarkan nominal — buat After Sales yang nerima transferan customer
        // tapi gak tau itu buat tiket yang mana (toko sering lupa infoin nomor tiketnya).
        // Minimal 3 digit biar gak kebanyakan match nomor pendek yang gak berarti apa-apa.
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
  }, [tickets, activeBrandFilter, onlyUnreadFilter, storeScopeFilter, agent, ticketTypeFilter, viewMode, listStatusFilter, slaBreachOnly, deferredSearch]);

  const columnTicketsMap = useMemo(() => {
    const map: Record<string, any[]> = {};
    columns.forEach(col => {
      map[col.id] = sortByPriority(filteredTickets.filter(t => isTicketInAdminColumn(t, col.id)));
    });
    return map;
  }, [filteredTickets]);

  // [+] Dihitung dari brand-scoped tickets (bukan filteredTickets) biar banner tetap kelihatan walau lagi difilter status/pencarian lain
  const breachedTickets = useMemo(() => {
    return tickets.filter(t => (activeBrandFilter === 'All' || t.brand === activeBrandFilter) && isSLABreached(t));
  }, [tickets, activeBrandFilter]);

  const handleExportExcel = () => {
    if (filteredTickets.length === 0) {
      toast.error("Tidak ada data untuk diexport.");
      return;
    }
    const fileName = `Dispatcher_Center_${activeBrandFilter}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    exportUnifiedTicketsExcel({
      tickets: filteredTickets,
      fileName,
      sheetName: "Detail Tiket Aktif"
    });
    toast.success(`${filteredTickets.length} data tiket aktif berhasil diexport ke Excel!`);
  };

  return (
    <div className="relative p-4 pb-2 max-md:p-0 max-md:bg-[#F8FAFC] h-full flex flex-col">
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
                  <h3 className="text-base sm:text-lg font-black uppercase tracking-tighter text-black leading-none truncate">Walk-In Ticket</h3>
                  <p className="text-[9px] sm:text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-1 truncate max-sm:hidden">Tiket servis unit yang dibawa langsung</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="bg-gray-100 p-1 rounded-xl flex gap-1 border border-gray-200">
                  <button type="button" onClick={() => { setWalkInBrand('Bose'); setWalkInProduct(''); }} className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[9px] sm:text-[10px] font-bold uppercase tracking-widest transition-all ${walkInBrand === 'Bose' ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}>Bose</button>
                  <button type="button" onClick={() => { setWalkInBrand('Breville'); setWalkInProduct(''); }} className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[9px] sm:text-[10px] font-bold uppercase tracking-widest transition-all ${walkInBrand === 'Breville' ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}>Breville</button>
                </div>
                <button onClick={() => { setWalkInModal(false); setWalkInPolicyAck(false); setWalkInUnits([]); setWalkInForm({ name: '', email: '', phone: '', product: '', productCategory: '', sn: '', issue: '', kelengkapan: '', originStore: agent.storeId || '', mark: '', unitOrigin: 'DN' }); setFoundUser(null); setFoundUnits([]); setUseManualProduct(false); setWarrantyInfo(null); setWarrantySource('UNKNOWN'); setOrderIdInput(''); setPurchaseDate(''); setWarrantyProofUrl(''); }} className="text-gray-400 hover:text-black transition-colors shrink-0"><X size={18} /></button>
              </div>
            </div>

            {/* Body (scrollable, 2 kolom di layar lebar biar ga terlalu tinggi) */}
            <form id="walkInForm" onSubmit={handleWalkInSubmit} className="flex-1 overflow-y-auto custom-scrollbar px-4 sm:px-8 py-5 sm:py-6">
              {walkInUnits.length > 0 && (
                <div className="bg-blue-50 border border-blue-100 rounded-xl p-3.5 mb-4 space-y-2">
                  <p className="text-[10px] font-black text-blue-600 uppercase tracking-widest">{walkInUnits.length} Unit Siap Diajukan</p>
                  {walkInUnits.map((u, i) => (
                    <div key={i} className="flex items-center justify-between bg-white rounded-lg px-3 py-2 border border-blue-100">
                      <span className="text-xs font-bold text-black line-clamp-1">{u.productName} <span className="text-[9px] font-black text-blue-600">· {u.productCategory}</span></span>
                      <button type="button" onClick={() => handleRemoveQueuedWalkInUnit(i)} className="text-[10px] font-bold text-red-400 hover:text-red-600 uppercase tracking-widest shrink-0 ml-2">Hapus</button>
                    </div>
                  ))}
                </div>
              )}
              <div className="mb-6">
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
                    <p className="text-[11px] text-gray-500 mt-1.5">
                      {readOnly
                        ? 'Otomatis mengikuti toko akun Anda.'
                        : 'Toko tempat unit secara fisik berada.'}
                    </p>
                  </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-10 gap-y-6">

                {/* KOLOM KIRI: Data Kustomer & Produk */}
                <div className="space-y-5">
                  <p className="text-[11px] font-black uppercase tracking-widest text-gray-900">1. Data Pelanggan</p>
                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Email</label>
                    <div className="flex gap-2">
                      <input type="email" inputMode="email" autoComplete="off" value={walkInForm.email} onChange={e => setWalkInForm({...walkInForm, email: e.target.value})} className="flex-1 min-w-0 border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-medium outline-none focus:border-blue-500" placeholder="email@domain.com" />
                      <button type="button" onClick={() => handleSearchCustomer('email')} disabled={isSearchingEmail} className="bg-black text-white px-4 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-gray-800 disabled:opacity-50 flex items-center gap-1 shrink-0">
                        <Search size={14}/> Cek
                      </button>
                    </div>
                    {foundUser && <span className="inline-flex items-center gap-1 mt-2 text-[9px] font-black uppercase tracking-widest bg-green-100 text-green-700 px-2 py-0.5 rounded"><UserCheck size={12}/> Member Found</span>}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Nama Kustomer</label>
                      <input type="text" required value={walkInForm.name} onChange={e => setWalkInForm({...walkInForm, name: e.target.value})} className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500" placeholder="John Doe" />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-gray-700 mb-1.5 block">No. WhatsApp</label>
                      <div className="flex gap-1.5">
                        <input type="tel" inputMode="numeric" autoComplete="off" value={walkInForm.phone} onChange={e => setWalkInForm({...walkInForm, phone: e.target.value.replace(/[^0-9]/g, '')})} className="flex-1 min-w-0 border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500" placeholder="0812..." />
                        <button type="button" onClick={() => handleSearchCustomer('phone')} disabled={isSearchingEmail} title="Cari kustomer by nomor HP — jalan meski dia belum pernah kasih email" className="bg-black text-white px-3 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-gray-800 disabled:opacity-50 shrink-0">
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
                                <span className="block text-[11px] text-gray-500 truncate">{t.id} · {t.status}{awaiting ? '' : ' · unit sudah diterima'}</span>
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
                          className="w-full mt-3 py-3 bg-black hover:bg-gray-800 text-white rounded-lg text-xs font-black uppercase tracking-wider transition disabled:opacity-40 cursor-pointer"
                        >
                          {walkInAwaitingTickets.length > 1 ? `Pakai Tiket Terpilih (${checkInIds.length})` : 'Pakai Tiket Ini'}
                        </button>
                      )}
                      <p className="text-[11px] text-amber-900 mt-2">Unitnya berbeda? Lanjutkan isi form di bawah. Tiket barunya otomatis memakai PIN yang sama.</p>
                    </div>
                  )}

                  <p className="text-[11px] font-black uppercase tracking-widest text-gray-900 pt-1">2. Unit</p>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-semibold text-gray-700 block">Produk / Model</label>
                      {foundUser && foundUnits.length > 0 && (
                        <button
                          type="button"
                          onClick={() => { setUseManualProduct(v => !v); setWalkInProduct(''); }}
                          className="text-[9px] font-bold uppercase tracking-widest text-blue-600 hover:text-blue-800 transition"
                        >
                          {useManualProduct ? '← Pilih dari unit terdaftar' : 'Produk lain? Cari manual'}
                        </button>
                      )}
                    </div>
                    {foundUser && foundUnits.length > 0 && !useManualProduct ? (
                      <select
                        required
                        value={walkInForm.product}
                        onChange={e => {
                          const unit = foundUnits.find((u: any) => u.productName === e.target.value);
                          setWalkInProduct(e.target.value, unit?.sn || walkInForm.sn);
                        }}
                        className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500 bg-white"
                      >
                        <option value="">-- Pilih Produk --</option>
                        {foundUnits.map((u: any) => <option key={u.id} value={u.productName}>{u.productName}</option>)}
                      </select>
                    ) : (
                      <ServiceProductAutocomplete
                        required
                        products={masterProducts}
                        value={walkInForm.product}
                        onChange={name => setWalkInProduct(name)}
                        placeholder="Ketik nama produk... (belum tentu beli di kita)"
                        inputClassName="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500 bg-white"
                      />
                    )}
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Kategori Produk</label>
                    {isBrevilleWalkIn ? (
                      <>
                        <div className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold bg-gray-50 text-black">Breville</div>
                        <p className="text-[11px] text-gray-500 mt-1.5">Otomatis — Breville cuma punya 1 kategori.</p>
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
                    <p className="text-[11px] text-gray-500 mt-1.5">
                      {categoryAutoFilled
                        ? 'Otomatis dari Master Produk, ganti kalau keliru.'
                        : 'Wajib dipilih, lalu otomatis terisi untuk walk-in berikutnya.'}
                    </p>
                    </>)}
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Serial Number (opsional)</label>
                    <input type="text" value={walkInForm.sn} onChange={e => setWalkInForm({...walkInForm, sn: e.target.value.toUpperCase()})} className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-mono font-bold uppercase tracking-widest outline-none focus:border-blue-500" placeholder="Kosongkan jika pudar/hilang" />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Keluhan</label>
                    <textarea required rows={3} value={walkInForm.issue} onChange={e => setWalkInForm({...walkInForm, issue: e.target.value})} className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-medium outline-none focus:border-blue-500 resize-none" placeholder="Deskripsikan kondisi unit saat diserahkan..."></textarea>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-gray-700 mb-1.5 block">Kelengkapan</label>
                    <input type="text" value={walkInForm.kelengkapan} onChange={e => setWalkInForm({...walkInForm, kelengkapan: e.target.value})} className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-medium outline-none focus:border-blue-500" placeholder="Cth: Charger, kabel USB-C, tanpa box" />
                  </div>
                </div>

                {/* KOLOM KANAN: Toko Asal + Verifikasi Garansi */}
                <div className="space-y-6 self-start">
                <div className="space-y-2.5">
                  <p className="text-[11px] font-black uppercase tracking-widest text-gray-900">3. Garansi</p>

                  {/* Option: Beli di website/kasir */}
                  <label className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-all ${warrantySource === 'OUR_ORDER' ? 'border-blue-400 bg-blue-50' : 'border-gray-200 bg-white hover:border-gray-300'}`}>
                    <input type="radio" name="warrantySource" value="OUR_ORDER" checked={warrantySource === 'OUR_ORDER'} onChange={() => { setWarrantySource('OUR_ORDER'); setWarrantyInfo(null); }} className="mt-0.5 shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-800">Beli di website / kasir (sudah di sistem)</p>
                      <p className="text-xs text-gray-500 mt-0.5">Cari dengan Order ID dari struk atau email</p>
                      {warrantySource === 'OUR_ORDER' && (
                        <div className="mt-2 flex gap-2">
                          <input type="text" value={orderIdInput} onChange={e => { setOrderIdInput(e.target.value.toUpperCase()); setWarrantyInfo(null); }} placeholder="Contoh: BOS-20240724-XXXX" className="flex-1 min-w-0 border border-gray-200 rounded-lg px-3 py-2 text-xs font-mono outline-none focus:border-blue-500" />
                          <button type="button" onClick={handleOrderLookup} disabled={checkingWarranty || !orderIdInput.trim()} className="bg-blue-600 text-white px-3 rounded-lg text-[9px] font-bold uppercase tracking-widest hover:bg-blue-700 disabled:opacity-40 shrink-0">
                            {checkingWarranty ? '...' : 'Cari'}
                          </button>
                        </div>
                      )}
                      {warrantySource === 'OUR_ORDER' && warrantyInfo && (
                        <div className={`mt-2 px-2.5 py-1.5 rounded-lg text-[10px] font-bold ${warrantyInfo.inWarranty ? 'bg-green-50 text-green-700 border border-green-200' : warrantyInfo.pendingActivation ? 'bg-blue-50 text-blue-700 border border-blue-200' : warrantyInfo.found ? 'bg-orange-50 text-orange-700 border border-orange-200' : 'bg-red-50 text-red-600 border border-red-200'}`}>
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
                          <input type="text" value={legacyInvoiceNumber} onChange={e => setLegacyInvoiceNumber(e.target.value.toUpperCase())} placeholder="Nomor nota lama (opsional)" className="w-full border border-gray-200 rounded-lg p-3 sm:p-2.5 text-base sm:text-sm font-bold outline-none focus:border-blue-500 bg-white" />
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
                    <span className="block text-[11px] font-medium text-gray-500 mt-0.5">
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
                        className={`py-2 rounded-md text-[11px] font-bold uppercase tracking-widest transition-all ${walkInForm.unitOrigin === 'DN' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}
                      >
                        Dalam Negeri
                      </button>
                      <button
                        type="button"
                        onClick={() => setWalkInForm({ ...walkInForm, unitOrigin: 'LN' })}
                        className={`py-2 rounded-md text-[11px] font-bold uppercase tracking-widest transition-all ${walkInForm.unitOrigin === 'LN' ? 'bg-orange-600 text-white shadow-sm' : 'text-gray-500 hover:text-black'}`}
                      >
                        Luar Negeri
                      </button>
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1.5">Teknisi memprioritaskan unit Dalam Negeri.</p>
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
                      <p className="text-[11px] text-gray-500 mt-1.5">Penanda kustom dari System Settings.</p>
                    </div>
                  )}

                  </div>
                </details>
                </div>

              </div>

              <button type="button" onClick={handleAddAnotherWalkInUnit} className="w-full mt-5 border-2 border-dashed border-gray-300 text-gray-500 rounded-xl py-3 text-[11px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition">
                + Tambah Unit Servis Lain
              </button>
            </form>

            {/* Footer (sticky) */}
            <div className="px-4 sm:px-8 py-3 sm:py-4 border-t border-gray-100 flex flex-col gap-3 shrink-0 bg-white">
              <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer select-none transition ${walkInPolicyAck ? 'border-green-300 bg-green-50' : 'border-amber-300 bg-amber-50'}`}>
                <input type="checkbox" checked={walkInPolicyAck} onChange={e => setWalkInPolicyAck(e.target.checked)} className="accent-green-600 w-4 h-4 mt-0.5 shrink-0" />
                <span className="text-[10px] leading-relaxed text-gray-700">
                  <b className="uppercase tracking-widest">Pelanggan sudah diinformasikan &amp; setuju:</b> {unclaimedPolicyShort()}
                </span>
              </label>
              <div className="flex gap-3">
                <button type="button" onClick={() => { setWalkInModal(false); setWalkInUnits([]); setWalkInForm({ name: '', email: '', phone: '', product: '', productCategory: '', sn: '', issue: '', kelengkapan: '', originStore: agent.storeId || '', mark: '', unitOrigin: 'DN' }); setFoundUser(null); setFoundUnits([]); setUseManualProduct(false); setWarrantyInfo(null); setWarrantySource('UNKNOWN'); setOrderIdInput(''); setPurchaseDate(''); setWarrantyProofUrl(''); }} className="w-full py-3 sm:py-3.5 bg-gray-100 font-bold rounded-xl text-[11px] uppercase tracking-widest hover:bg-gray-200 transition text-gray-600">Batal</button>
                <button type="button" onClick={() => handleWalkInSubmit({ preventDefault: () => {} } as React.FormEvent)} disabled={isSubmittingWalkIn} className="w-full py-3 sm:py-3.5 bg-blue-600 text-white font-bold rounded-xl text-[11px] uppercase tracking-widest hover:bg-blue-700 transition disabled:opacity-50 flex justify-center items-center gap-2 shadow-md">
                  {isSubmittingWalkIn ? 'Menyimpan...' : walkInUnits.length > 0 ? `Generate ${walkInUnits.length + 1} Ticket` : 'Generate Ticket'}
                </button>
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
                  <h3 className="text-sm font-black uppercase tracking-tight text-[#131317]">
                    Tiket Berhasil Dibuat!
                  </h3>
                  <p className="text-[11px] text-gray-500 font-medium">
                    Surat Serah Terima &amp; Label Unit
                  </p>
                </div>
              </div>
              <button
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
                <p className={`text-xs font-black uppercase tracking-wider ${createdHandoverPrinted ? 'text-emerald-800' : 'text-amber-900'}`}>
                  {createdHandoverPrinted ? '✓ Surat Serah Terima Tercetak' : 'Surat Serah Terima Belum Tercetak'}
                </p>
                <p className="text-[11px] text-gray-600 mt-1 leading-relaxed">
                  1 lembar A4 — minta tanda tangan customer, lalu suratnya dibawa customer.
                </p>
                {autoPrint.a4 === 'sent' && !createdHandoverPrinted && (
                  <button
                    onClick={confirmCreatedHandover}
                    disabled={confirmingHandover}
                    className="mt-3 w-full py-2.5 bg-[#131317] hover:bg-black text-white font-black text-xs uppercase tracking-wider rounded-xl transition disabled:opacity-50 cursor-pointer"
                  >
                    {confirmingHandover ? 'Menyimpan...' : 'Sudah Keluar, Tandai Tercetak'}
                  </button>
                )}
              </div>

              {(autoPrint.label || autoPrint.a4) && (
                <div className="w-full rounded-2xl border border-gray-200 bg-white p-4 space-y-1">
                  {(['label', 'a4'] as PrintKind[]).filter(kind => autoPrint[kind]).map(kind => (
                    <p key={kind} className={`text-[11px] font-semibold ${autoPrint[kind] === 'failed' ? 'text-red-600' : 'text-gray-700'}`}>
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
                      <p className="text-[12px] font-bold tracking-wider uppercase leading-none truncate min-w-0">{t.id}</p>
                      <p className="text-[15px] font-black leading-none shrink-0">PIN {createdLabelModal.pin}</p>
                    </div>
                    <p className="text-[15px] font-black uppercase leading-tight mt-1 line-clamp-1">
                      {createdLabelModal.customerName}
                    </p>
                  </div>
                  <p className="text-[11px] leading-snug line-clamp-4 flex-1 mt-1 text-gray-800">
                    {t.issueSummary || t.issue || '-'}
                  </p>
                  <div className="shrink-0 flex justify-between items-end text-[10px] font-bold uppercase border-t border-black pt-1 leading-none">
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
                className="w-full sm:flex-1 py-3 bg-white border border-gray-300 hover:bg-gray-50 text-gray-800 font-black text-xs uppercase tracking-wider rounded-xl transition flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <span className="flex items-center gap-2"><Printer size={15} /> Cetak Label</span>
                <span className="text-[9px] font-semibold normal-case tracking-normal opacity-70">{getSavedPrinter('label') || 'Pilih printer label'}</span>
              </button>

              <button
                onClick={() => window.open(`/serah-terima/${createdLabelModal.batchId}`, '_blank')}
                className="w-full sm:flex-1 py-3 bg-[#131317] hover:bg-black text-white shadow-md font-black text-xs uppercase tracking-wider rounded-xl transition flex flex-col items-center justify-center gap-0.5 cursor-pointer"
              >
                <span className="flex items-center gap-2"><Printer size={15} /> Cetak Surat A4</span>
                <span className="text-[9px] font-semibold normal-case tracking-normal opacity-70">{getSavedPrinter('a4') || 'Pilih printer A4'}</span>
              </button>

              {createdLabelModal.customerPhone ? (
                <a
                  href={`https://wa.me/${createdLabelModal.customerPhone}?text=${encodeURIComponent(createdLabelModal.waMessage)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full sm:flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs uppercase tracking-wider rounded-xl transition shadow-md flex items-center justify-center gap-2 text-center cursor-pointer"
                >
                  💬 Kirim WhatsApp
                </a>
              ) : null}

              <button
                onClick={closeCreatedLabelModal}
                className="w-full sm:w-auto px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs uppercase tracking-wider rounded-xl transition cursor-pointer"
              >
                Selesai
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HEADER HP: cari + filter, aksi cepat, lalu tab tahap */}
      <MobileSearchBar
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Cari ID, invoice, nama, SN..."
        activeFilters={(storeScopeFilter !== 'ALL' ? 1 : 0) + (ticketTypeFilter !== 'ALL' ? 1 : 0)}
        onOpenFilters={() => setMobileFiltersOpen(true)}
      >
        {readOnly && <span className="shrink-0 h-9 px-3 rounded-full bg-gray-100 text-gray-600 text-[13px] font-semibold flex items-center gap-1.5"><Eye size={14}/> Lihat Saja</span>}
        {(() => {
          const unreadCount = tickets.filter(t => t.unreadAdmin).length;
          return unreadCount > 0 ? <MobileChip label="Chat baru" count={unreadCount} tone={onlyUnreadFilter ? 'active' : 'alert'} onClick={() => setOnlyUnreadFilter(v => !v)} /> : null;
        })()}
        <MobileChip icon={<Package size={15}/>} label="Paket Cabang" count={tickets.filter(t => t.status === 'In Transit to Center').length} onClick={() => setBatchArrivalModalOpen(true)} />
        <MobileChip icon={<Copy size={15}/>} label="Cek Dobel" count={duplicateCount} onClick={() => setDuplicateModalOpen(true)} />
      </MobileSearchBar>

      {viewMode === 'kanban' && (
        <MobileStageTabs
          activeIndex={activeIndex}
          onSelect={goToColumn}
          tabs={columns.map(col => {
            const colTickets = columnTicketsMap[col.id] || [];
            return { id: col.id, title: col.title, icon: col.icon, count: colTickets.length, unread: colTickets.filter(t => t.unreadAdmin).length };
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
            <SheetSegmented value={viewMode} onChange={setViewMode} options={[{ id: 'kanban', label: 'Papan' }, { id: 'list', label: 'List' }]} />
          </SheetField>
          <div className="divide-y divide-gray-100">
            <SheetToggle label="Mode Nyaman" hint="Tulisan dan tombol lebih besar" checked={comfortMode} onChange={toggleComfortMode} />
            <SheetToggle label="Mode Kalem" hint="Warna minimal, merah hanya untuk yang penting" checked={calmMode} onChange={toggleCalmMode} />
            <SheetToggle label="Mode Lite" hint="Matikan efek visual agar lebih ringan" checked={liteMode} onChange={toggleLiteMode} />
          </div>
        </MobileSheet>
      )}

      {/* HEADER ULTRA-SLEEK & COMPACT (RAMPING & TIDAK TEBAL) */}
      <div className={`max-md:hidden flex flex-wrap items-center justify-between mb-2 gap-2 shrink-0 p-2 sm:p-2.5 rounded-2xl shadow-xs border ${
        liteMode
          ? 'bg-white border-slate-200'
          : 'bg-white/70 backdrop-blur-xl border-white/80'
      }`}>
        {/* Left: Brand Identity + Fast Actions */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-2 mr-1">
            <h1 className="text-sm sm:text-base font-black uppercase tracking-wider text-gray-900 flex items-center gap-1.5">
              <Activity size={16} className="text-blue-600"/> Dispatcher Center
            </h1>
            {readOnly && (
              <span className="flex items-center gap-1 bg-gray-100 text-gray-500 border border-gray-200 px-1.5 py-0.2 rounded-md text-[8px] font-black uppercase tracking-widest">
                <Eye size={10}/> Lihat Saja
              </span>
            )}
          </div>

          {/* Board navigation buttons (inline) */}
          {viewMode === 'kanban' && (
            <div className="flex items-center gap-0.5 shrink-0">
              <button type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(-1); }} title="Geser papan ke kiri" className="w-6 h-6 rounded-lg bg-white/80 hover:bg-white shadow-2xs border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black transition">
                <ChevronLeft size={13}/>
              </button>
              <button type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(1); }} title="Geser papan ke kanan" className="w-6 h-6 rounded-lg bg-white/80 hover:bg-white shadow-2xs border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black transition">
                <ChevronRight size={13}/>
              </button>
            </div>
          )}

          {/* Action Button: + Walk-In */}
          <button 
            type="button" 
            onClick={() => { setWalkInForm(f => ({ ...f, originStore: agent.storeId || '' })); setWalkInModal(true); }} 
            className="bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1 max-md:px-4 max-md:py-2 max-md:text-xs rounded-xl text-[10px] font-black uppercase tracking-wider transition shadow-xs flex items-center gap-1 shrink-0"
          >
            <Plus size={12} /> Walk-In
          </button>

          <button
            type="button"
            onClick={() => setDuplicateModalOpen(true)}
            title="Cari tiket aktif dari customer yang sama"
            className="px-2.5 py-1 max-md:py-2 rounded-xl text-[10px] font-bold transition flex items-center gap-1.5 border shadow-2xs shrink-0 bg-white/80 text-gray-700 border-gray-200 hover:bg-white"
          >
            <Copy size={12} className="text-gray-500" />
            <span>Cek Dobel</span>
            {duplicateCount > 0 && <span className="bg-red-600 text-white text-[9px] font-black px-1.5 rounded-full">{duplicateCount}</span>}
          </button>

          {/* Action Button: Penerimaan Paket Cabang / Ekspedisi */}
          {(() => {
            const inTransitCount = tickets.filter(t => t.status === 'In Transit to Center').length;
            return (
              <button
                type="button"
                onClick={() => setBatchArrivalModalOpen(true)}
                className={`px-2.5 py-1 rounded-xl text-[10px] font-bold transition flex items-center gap-1.5 border shadow-2xs shrink-0 ${
                  inTransitCount > 0
                    ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700 shadow-indigo-600/20'
                    : 'bg-white/80 text-gray-700 border-gray-200 hover:bg-white'
                }`}
                title="Penerimaan unit yang dikirim oleh cabang toko / kurir"
              >
                <Package size={12} className={inTransitCount > 0 ? 'text-white' : 'text-indigo-600'} />
                <span>Paket Cabang</span>
                {inTransitCount > 0 && (
                  <span className="bg-white text-indigo-700 text-[9px] font-black px-1.5 py-0.2 rounded-full">
                    {inTransitCount}
                  </span>
                )}
              </button>
            );
          })()}

          {/* Action Button: Chat Masuk Belum Dibalas */}
          {(() => {
            const unreadCount = tickets.filter(t => t.unreadAdmin).length;
            if (unreadCount === 0) return null;
            return (
              <button
                type="button"
                onClick={() => setOnlyUnreadFilter(v => !v)}
                className={`px-2.5 py-1 rounded-xl text-[10px] font-bold transition flex items-center gap-1.5 border shadow-2xs shrink-0 ${onlyUnreadFilter ? 'bg-rose-600 text-white border-rose-600' : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${onlyUnreadFilter ? 'bg-white' : 'bg-rose-500'}`} />
                <span>{unreadCount} Chat</span>
              </button>
            );
          })()}
        </div>

        {/* Right: Search + Filters + Mode Toggles */}
        <div className="flex items-center gap-1.5 flex-wrap shrink-0 max-md:w-full">
          {/* Pencarian */}
          <div className="relative max-md:w-full w-36 sm:w-44 lg:w-48 shrink-0">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Cari ID/Inv/Nama/SN..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-7 pr-2.5 py-1 max-md:py-2.5 max-md:text-base bg-white/90 border border-gray-200 rounded-xl text-xs font-medium focus:outline-none focus:border-black transition"
            />
          </div>

          {/* Filter Cabang */}
          {stores.length > 0 && (
            <select
              value={storeScopeFilter === 'MY_STORE' ? agent?.storeId || 'ALL' : storeScopeFilter}
              onChange={(e) => setStoreScopeFilter(e.target.value)}
              className="px-2 py-1 bg-white/90 border border-gray-200 rounded-xl text-[11px] font-bold text-gray-700 focus:outline-none focus:border-black transition max-w-[125px] truncate shrink-0"
              title="Filter Cabang"
            >
              <option value="ALL">Semua Cabang</option>
              {agent?.storeId && <option value="MY_STORE">📍 Cabang Saya</option>}
              {stores.map(s => (
                <option key={s.id} value={s.id}>{s.name || s.id}</option>
              ))}
            </select>
          )}

          {/* Tipe Tiket: Semua / Pelanggan / Stok */}
          <div className="bg-gray-100/90 p-0.5 rounded-xl flex gap-0.5 border border-gray-200/80 shrink-0">
            <button onClick={() => setTicketTypeFilter('ALL')} className={`px-2 py-0.5 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all ${ticketTypeFilter === 'ALL' ? 'bg-white shadow-2xs text-black' : 'text-gray-500 hover:text-black'}`}>Semua</button>
            <button onClick={() => setTicketTypeFilter('CUSTOMER')} className={`px-2 py-0.5 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all ${ticketTypeFilter === 'CUSTOMER' ? 'bg-white shadow-2xs text-black' : 'text-gray-500 hover:text-black'}`}>Pelanggan</button>
            <button onClick={() => setTicketTypeFilter('INTERNAL')} className={`px-2 py-0.5 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all ${ticketTypeFilter === 'INTERNAL' ? 'bg-white text-red-600 shadow-2xs font-black' : 'text-gray-500 hover:text-black'}`}>Stok</button>
          </div>

          {/* Switcher Tampilan: Papan / List */}
          <div className="bg-gray-100/90 p-0.5 rounded-xl flex gap-0.5 border border-gray-200/80 shrink-0">
            <button onClick={() => setViewMode('kanban')} className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all ${viewMode === 'kanban' ? 'bg-white shadow-2xs text-black' : 'text-gray-500 hover:text-black'}`}><Kanban size={11} className="inline mr-1"/> Papan</button>
            <button onClick={() => setViewMode('list')} className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all ${viewMode === 'list' ? 'bg-white shadow-2xs text-black' : 'text-gray-500 hover:text-black'}`}><LayoutList size={11} className="inline mr-1"/> List</button>
          </div>

          {/* Mode Nyaman Icon Button */}
          {viewMode === 'kanban' && (
            <button
              type="button"
              onClick={toggleComfortMode}
              title={comfortMode ? 'Matikan Mode Mata Minus / Nyaman' : 'Aktifkan Mode Mata Minus (Teks & tombol lebih besar)'}
              className={`p-1.5 rounded-xl text-xs font-bold transition-all border shrink-0 ${
                comfortMode
                  ? (calmMode ? 'bg-black text-white border-black shadow-2xs' : 'bg-blue-600 text-white border-blue-600 shadow-2xs')
                  : 'bg-white/80 text-gray-700 border-gray-200 hover:bg-white'
              }`}
            >
              <Glasses size={14} className={comfortMode ? 'text-white' : calmMode ? 'text-gray-500' : 'text-blue-600'} />
            </button>
          )}

          {/* Tombol Mode Lite (UI Super Ringan & Cepat) */}
          <button
            type="button"
            onClick={toggleLiteMode}
            title={liteMode ? 'Mode Lite Aktif (UI Super Ringan). Klik untuk mode visual standar.' : 'Aktifkan Mode Lite (Matikan blur, ambient orb & efek bayangan berat agar kinerja maksimal & ringan)'}
            className={`px-2 py-1 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all border flex items-center gap-1 shrink-0 ${
              liteMode
                ? (calmMode ? 'bg-black text-white border-black shadow-2xs font-black' : 'bg-amber-400 text-amber-950 border-amber-400 shadow-2xs font-black')
                : 'bg-white/80 text-gray-700 border-gray-200 hover:bg-white'
            }`}
          >
            <Zap size={12} className={liteMode ? (calmMode ? 'fill-white text-white' : 'fill-amber-950 text-amber-950') : calmMode ? 'text-gray-500' : 'text-amber-500'} />
            <span>Lite</span>
            {liteMode && <span className={`w-1.5 h-1.5 rounded-full ${calmMode ? 'bg-white' : 'bg-amber-950'}`} />}
          </button>

          {/* Tombol Mode Kalem (warna minimal) */}
          <button
            type="button"
            onClick={toggleCalmMode}
            title={calmMode ? 'Mode Kalem aktif (warna minimal). Klik untuk warna penuh.' : 'Aktifkan Mode Kalem — warna diringkas jadi hitam/abu, merah cuma untuk yang butuh perhatian'}
            className={`px-2 py-1 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all border flex items-center gap-1 shrink-0 ${
              calmMode
                ? 'bg-black text-white border-black shadow-2xs font-black'
                : 'bg-white/80 text-gray-700 border-gray-200 hover:bg-white'
            }`}
          >
            <Palette size={12} className={calmMode ? 'text-white' : 'text-gray-500'} />
            <span>Kalem</span>
          </button>
        </div>
      </div>

      {/* [+] Filter kategori status — cuma muncul di tampilan List, di Papan sudah kepisah lewat kolom */}
      {viewMode === 'list' && (
        <div className="flex gap-2 overflow-x-auto pb-3 custom-scrollbar shrink-0 max-md:bg-white max-md:px-3 max-md:pb-2.5">
          <button onClick={() => setListStatusFilter('All')} className={`px-4 py-2 rounded-full text-[10px] font-extrabold uppercase tracking-widest flex-shrink-0 transition-colors border ${listStatusFilter === 'All' ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
            Semua Kategori
          </button>
          {columns.map(col => (
            <button key={col.id} onClick={() => setListStatusFilter(col.id)} className={`px-4 py-2 rounded-full text-[10px] font-extrabold uppercase tracking-widest flex-shrink-0 flex items-center gap-2 transition-colors border ${listStatusFilter === col.id ? `${col.badge} border-transparent` : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
              <col.icon size={12}/> {col.title}
            </button>
          ))}
        </div>
      )}

      {viewMode === 'kanban' && (
        <div
          ref={boardScrollRef}
          onScroll={handleBoardScroll}
          onMouseDown={handleBoardMouseDown}
          onMouseMove={handleBoardMouseMove}
          onMouseUp={stopBoardPan}
          onMouseLeave={stopBoardPan}
          className={`relative flex gap-4 overflow-x-auto pb-4 custom-scrollbar flex-1 min-h-0 cursor-grab select-none scroll-smooth p-2.5 rounded-3xl max-md:gap-0 max-md:p-0 max-md:rounded-none max-md:snap-x max-md:snap-mandatory max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden ${
            liteMode
              ? 'bg-slate-100 border border-slate-200'
              : calmMode ? 'bg-slate-100/80' : 'bg-gradient-to-br from-slate-100 via-sky-50/50 via-slate-100 to-indigo-50/40'
          }`}
        >
          {/* Ambient Lighting Orbs for True iOS Glass Refraction (Dimatikan di Mode Lite untuk efisiensi GPU) */}
          {!liteMode && !calmMode && (
            <div className="max-md:hidden">
              <div className="absolute -top-12 left-1/4 w-96 h-96 bg-blue-400/25 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute top-1/3 left-2/3 w-96 h-96 bg-indigo-400/25 rounded-full blur-3xl pointer-events-none" />
              <div className="absolute -bottom-12 left-1/2 w-96 h-96 bg-purple-400/25 rounded-full blur-3xl pointer-events-none" />
            </div>
          )}

          {columns.map(col => {
            const allColTickets = columnTicketsMap[col.id] || [];
            const quickFilters = COLUMN_QUICK_FILTERS[col.id];
            const activeQuick = quickFilters?.find(f => f.id === colQuickFilter[col.id]);
            const colTickets = activeQuick ? allColTickets.filter(activeQuick.match) : allColTickets;
            const unreadColCount = colTickets.filter(t => t.unreadAdmin || t.waitingReply || t.lastMessageSender === 'customer').length;

            // [+] Progressive Loading: Tampilkan 10 kartu awal per kolom, muat 10 lagi saat scroll (Tokopedia style)
            const isSearching = deferredSearch.trim().length > 0;
            const currentLimit = columnCardLimits[col.id] || INITIAL_COL_LIMIT;
            const visibleTickets = isSearching ? colTickets : colTickets.slice(0, currentLimit);
            const hasMore = !isSearching && colTickets.length > currentLimit;
            const remainingCount = colTickets.length - currentLimit;

            return (
              <div
                key={col.id}
                className={`${comfortMode ? 'w-[420px]' : 'w-[320px]'} max-md:w-full max-md:snap-start max-md:snap-always max-md:!rounded-none max-md:!border-0 max-md:!shadow-none max-md:!bg-transparent max-md:!backdrop-blur-none shrink-0 flex flex-col rounded-3xl border overflow-hidden ${
                  liteMode
                    ? 'border-slate-300 bg-slate-100 shadow-2xs'
                    : 'border-white/60 shadow-[0_4px_30px_rgba(0,0,0,0.04)] bg-slate-200/30 backdrop-blur-xl'
                }`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => handleDrop(e, col.id)}
              >
                {/* Column header */}
                <div className={`max-md:hidden px-3.5 py-2.5 flex justify-between items-center border-b shrink-0 ${
                  liteMode
                    ? 'border-slate-200 bg-white'
                    : 'border-white/40 bg-white/35 backdrop-blur-xl'
                }`}>
                  <h2 className={`${comfortMode ? 'text-sm sm:text-base' : 'text-[11px]'} font-black uppercase tracking-wider text-gray-700 flex items-center gap-1.5`}>
                    <col.icon size={comfortMode ? 17 : 13}/> {col.title}
                  </h2>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {unreadColCount > 0 && (
                      <span className={`text-[9px] font-black px-2 py-0.5 rounded-full bg-rose-500 text-white flex items-center gap-1`}>
                        💬 {unreadColCount}
                      </span>
                    )}
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-md border ${calmMode ? 'bg-white text-gray-700 border-gray-200' : `${col.badge} ${col.border}`}`}>
                      {!isSearching && colTickets.length > currentLimit ? `${visibleTickets.length}/${allColTickets.length}` : allColTickets.length}
                    </span>
                  </div>
                </div>
                {quickFilters && (
                  <div className={`max-md:px-3 max-md:!bg-transparent max-md:!border-0 max-md:!backdrop-blur-none px-2.5 pt-2 border-b pb-2 shrink-0 ${
                    liteMode
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-white/25 backdrop-blur-xl border-white/30'
                  }`}>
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

                {/* Cards Container with Infinite Scroll */}
                <div
                  className="flex-1 overflow-y-auto p-2.5 max-md:p-3 max-md:pb-24 space-y-2.5 max-md:space-y-3 custom-scrollbar"
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    if (hasMore && el.scrollTop + el.clientHeight >= el.scrollHeight - 160) {
                      setColumnCardLimits(prev => ({
                        ...prev,
                        [col.id]: (prev[col.id] || INITIAL_COL_LIMIT) + 10
                      }));
                    }
                  }}
                >
                  {colTickets.length === 0 && (
                    <div className="text-center py-8">
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                        {activeQuick ? `Tidak ada tiket "${activeQuick.label}"` : isSearching || onlyUnreadFilter ? 'Tidak ada kecocokan' : 'Kosong'}
                      </p>
                    </div>
                  )}
                  {visibleTickets.map(ticket => {
                    const isInternal = ticket.ticketType === 'INTERNAL_STOCK_REPAIR';
                    const isUnread = !!ticket.unreadAdmin;
                    const isWaitingReply = !isUnread && (ticket.waitingReply === true || ticket.lastMessageSender === 'customer');
                    const transitOverdue = isTransitOverdue(ticket);
                    const isZeroCost = ticket.isCancelled ? outstandingCancelFee(ticket) === 0 : (ticket.voidCheck || ticket.partDiscontinued || (!ticket.totalCost && !ticket.repairCost && !ticket.cost));
                    const sla = getSLAInfo(ticket);

                    // Palet warna kartu Admin — Mode Lite (Flat & Ringan) vs Standar (iOS Glass Effect)
                    // Mode Kalem: kartu netral, cuma yang butuh perhatian dikasih aksen merah.
                    const needsAttention = isUnread || transitOverdue || ticket.costStatus === 'Offer Rejected' || ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel';
                    const chipCls = (colored: string, urgent = false) =>
                      !calmMode ? colored : urgent ? 'bg-rose-600 text-white' : 'bg-gray-100 text-gray-600 border border-gray-200';
                    const slaCls = (c: string) => !calmMode || !c ? c : c.includes('red') ? 'bg-rose-50 text-rose-600' : 'bg-gray-100 text-gray-500';

                    const glassCardTheme = calmMode
                      ? (liteMode
                        ? `bg-white shadow-2xs ${needsAttention ? 'border-rose-300 hover:border-rose-400' : 'border-gray-200 hover:border-gray-300'}`
                        : `backdrop-blur-xl backdrop-saturate-150 bg-white/70 hover:bg-white/85 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_10px_30px_rgba(0,0,0,0.06)] ${needsAttention ? 'border-rose-300/80' : 'border-white/80 hover:border-white'}`)
                      : liteMode
                      ? (
                        isUnread ? 'bg-rose-50 border-rose-300 hover:border-rose-400 shadow-2xs' :
                        isWaitingReply ? 'bg-amber-50 border-amber-300 hover:border-amber-400 shadow-2xs' :
                        ticket.costStatus === 'Offer Rejected' ? 'bg-red-50 border-red-300 hover:border-red-400 shadow-2xs' :
                        ticket.status === 'Cancel Perbaikan' ? 'bg-red-50/80 border-red-300 hover:border-red-400 shadow-2xs' :
                        ticket.costStatus === 'Approved' ? 'bg-emerald-50 border-emerald-300 hover:border-emerald-400 shadow-2xs' :
                        (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') ? 'bg-amber-50 border-amber-300 hover:border-amber-400 shadow-2xs' :
                        (ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') ? 'bg-red-50 border-red-300 hover:border-red-400 shadow-2xs' :
                        ticket.costStatus === 'Needs Pricing' ? 'bg-purple-50 border-purple-300 hover:border-purple-400 shadow-2xs' :
                        ticket.isExchange ? 'bg-amber-50 border-amber-300 hover:border-amber-400 shadow-2xs' :
                        isInternal ? 'bg-white border-red-300 hover:border-red-400 shadow-2xs' :
                        'bg-white border-slate-200 hover:border-slate-300 shadow-2xs'
                      )
                      : (
                        isUnread ? 'backdrop-blur-xl backdrop-saturate-150 bg-rose-50/50 hover:bg-rose-50/65 border-rose-200/80 ring-2 ring-rose-400/40 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(244,63,94,0.12)]' :
                        isWaitingReply ? 'backdrop-blur-xl backdrop-saturate-150 bg-amber-50/50 hover:bg-amber-50/65 border-amber-200/80 ring-2 ring-amber-400/30 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(245,158,11,0.12)]' :
                        ticket.costStatus === 'Offer Rejected' ? 'backdrop-blur-xl backdrop-saturate-150 bg-red-50/55 hover:bg-red-50/70 border-red-300/80 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(239,68,68,0.12)]' :
                        ticket.status === 'Cancel Perbaikan' ? 'backdrop-blur-xl backdrop-saturate-150 bg-red-50/45 hover:bg-red-50/60 border-red-300/70 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(239,68,68,0.08)]' :
                        ticket.costStatus === 'Approved' ? 'backdrop-blur-xl backdrop-saturate-150 bg-emerald-50/50 hover:bg-emerald-50/65 border-emerald-300/80 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(16,185,129,0.12)]' :
                        (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') ? 'backdrop-blur-xl backdrop-saturate-150 bg-amber-50/50 hover:bg-amber-50/65 border-amber-300/80 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(245,158,11,0.12)]' :
                        (ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') ? 'backdrop-blur-xl backdrop-saturate-150 bg-red-50/50 hover:bg-red-50/65 border-red-300/80 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(239,68,68,0.12)]' :
                        ticket.costStatus === 'Needs Pricing' ? 'backdrop-blur-xl backdrop-saturate-150 bg-purple-50/50 hover:bg-purple-50/65 border-purple-300/80 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(168,85,247,0.12)]' :
                        ticket.isExchange ? 'backdrop-blur-xl backdrop-saturate-150 bg-amber-50/50 hover:bg-amber-50/65 border-amber-300/80 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_8px_25px_rgba(245,158,11,0.12)]' :
                        isInternal ? 'backdrop-blur-xl backdrop-saturate-150 bg-white/45 hover:bg-white/60 border-red-200/80 hover:border-red-300 shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_10px_30px_rgba(0,0,0,0.06)]' :
                        'backdrop-blur-xl backdrop-saturate-150 bg-white/45 hover:bg-white/60 border-white/80 hover:border-white shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.95),0_10px_30px_rgba(0,0,0,0.06)]'
                      );

                    // Warna garis aksen atas
                    const topStripeColor = calmMode
                      ? (needsAttention ? 'bg-rose-500' : isWaitingReply ? 'bg-gray-900' : 'bg-gray-200') :
                      isUnread ? 'bg-rose-500' :
                      isWaitingReply ? 'bg-amber-500' :
                      ticket.costStatus === 'Offer Rejected' ? 'bg-red-600' :
                      ticket.status === 'Cancel Perbaikan' ? 'bg-red-500' :
                      ticket.costStatus === 'Approved' ? 'bg-emerald-500' :
                      (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') ? 'bg-amber-500' :
                      (ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') ? 'bg-red-500' :
                      ticket.costStatus === 'Needs Pricing' ? 'bg-purple-500' :
                      isInternal ? 'bg-red-400' :
                      ticket.isExchange ? 'bg-amber-500' :
                      ticket.isWarranty ? 'bg-amber-400' :
                      ticket.isPriority ? 'bg-rose-500' : 'bg-gray-200';

                    const storeName = ticket.location ? getStoreName(ticket.location) : '';
                    const flow = getTicketFlowActions(ticket, { storeName, readOnly, canBatchArrival: true });
                    const primaryAction: TicketAction | null = flow.primary;
                    const actions: {
                      primary: { label: string; icon: React.ReactNode; bgClass: string; onClick: () => void };
                      secondary: CardAction[];
                    } = {
                      primary: primaryAction ? {
                        label: primaryAction.label,
                        icon: <TicketActionIcon name={primaryAction.icon} size={11} />,
                        bgClass: 'bg-black hover:bg-gray-800 text-white',
                        onClick: () => ticketActions.run(ticket, primaryAction),
                      } : {
                        label: 'Detail',
                        icon: <Info size={11} />,
                        bgClass: 'bg-gray-100 hover:bg-gray-200 !text-gray-800',
                        onClick: () => setDetailTicket(ticket),
                      },
                      secondary: flow.secondary.map(a => ({
                        label: a.label,
                        sublabel: a.sublabel,
                        icon: <TicketActionIcon name={a.icon} size={13} className={a.variant === 'danger' ? 'text-red-500' : undefined} />,
                        variant: a.variant,
                        onClick: () => ticketActions.run(ticket, a),
                      })),
                    };

                    const menuSections: CardActionSection[] = ([
                      { title: 'Aksi', items: actions.secondary.filter(a => a.variant !== 'danger') },
                      { title: 'Tiket', items: [
                        { label: 'Info & Aksi Tiket', icon: <Info size={13} />, onClick: () => setDetailTicket(ticket) },
                        ...(!readOnly ? [
                          { label: 'Chat', sublabel: 'Buka chat pelanggan di panel tiket', icon: <MessageSquare size={13} />, onClick: () => setQuickChatTicket(ticket) },
                          ] : []),
                        ...(canOpenChatRoom(agent) ? [{ label: 'Buka di Chat Room', icon: <ExternalLink size={13} />, onClick: () => { setSelectedChatTicketId(ticket.id); setActiveTab('admin_chat'); } }] : []),
                        { label: 'Salin Format WhatsApp', icon: <Copy size={13} />, onClick: () => copyTicketWAUpdate(ticket) },
                        ...(!readOnly && !isInternal ? [{ label: ticket.isPriority ? 'Cabut Prioritas & Garansi' : 'Tandai Prioritas & Garansi', sublabel: 'Didahulukan di antrean teknisi', icon: <Flame size={13} />, onClick: () => togglePriorityWarranty(ticket, agent) }] : []),
                      ] },
                      { title: 'Dokumen', items: [
                        { label: 'Lihat Invoice', icon: <FileText size={13} />, onClick: () => window.open(`/service-invoice/${ticket.id}`, '_blank') },
                        ...(!readOnly && ticket.userEmail ? [{ label: 'Kirim Invoice ke Email', sublabel: ticket.userEmail, icon: <Mail size={13} />, onClick: () => sendRepairInvoiceEmail(ticket) }] : []),
                        { label: 'Cetak Surat Serah Terima', ...(needsHandoverPrint(ticket) ? { sublabel: 'Belum tercetak' } : {}), icon: <Printer size={13} />, onClick: () => window.open(handoverUrl(ticket), '_blank') },
                        { label: 'Cetak Label Unit', icon: <Printer size={13} />, onClick: () => window.open(labelUrl(ticket), '_blank') },
                      ] },
                      { title: '', items: actions.secondary.filter(a => a.variant === 'danger') },
                    ] as CardActionSection[]).filter(sec => sec.items.length > 0);

                    const isDetailFallback = actions.primary.label === 'Detail';
                    const primaryClass = calmMode && !isDetailFallback ? 'bg-black hover:bg-gray-800 text-white' : actions.primary.bgClass;

                    return (
                      <div
                        key={ticket.id}
                        draggable={!readOnly && ['Consultation', 'Awaiting Device', 'In Transit to Center'].includes(ticket.status)}
                        onDragStart={(e) => handleDragStart(e, ticket.id)}
                        className={`relative rounded-2xl border ${liteMode ? 'transition-none' : 'transition-all duration-150'} group ${
                          !readOnly && ['Consultation', 'Awaiting Device', 'In Transit to Center'].includes(ticket.status)
                            ? 'cursor-grab active:cursor-grabbing hover:shadow-md'
                            : 'cursor-default'
                        } ${glassCardTheme} ${activeActionMenuTicketId === ticket.id ? 'z-40 ring-2 ring-black/20' : 'z-10'}`}
                      >
                        {/* iOS Specular glass reflection highlight overlay (Dimatikan di Mode Lite) */}
                        {!liteMode && (
                          <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-white/60 via-white/10 to-transparent pointer-events-none" />
                        )}

                        {/* Top accent stripe */}
                        <div className={`relative h-1 w-full rounded-t-2xl ${topStripeColor} opacity-90`} />

                        <div className={`relative ${comfortMode ? "p-4 space-y-2.5" : "p-3 max-md:p-3.5 space-y-2 max-md:space-y-2.5"}`}>
                          {/* Row 1: Header (ID + Brand + Status Chips + Time + Action Menu) */}
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                              <span className={`${comfortMode ? 'text-xs' : 'text-[10px]'} font-black uppercase tracking-wider text-gray-400 font-mono shrink-0`}>
                                #{ticket.id.slice(0, 12)}
                              </span>
                              {ticket.customerPolicyResponse?.accepted === false && <span className="text-[8px] font-black uppercase bg-red-600 text-white px-1.5 py-0.5 rounded">Tolak 90 Hari</span>}
                              {ticket.invoiceNumber && (
                                <span className="text-[9px] font-bold font-mono text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-1.5 py-0.5 rounded shrink-0" title="No. Invoice">
                                  {ticket.invoiceNumber}
                                </span>
                              )}
                              
                              {/* Chat status pill (compact & clickable) */}
                              {isUnread ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setQuickChatTicket(ticket);
                                  }}
                                  title={`Chat baru: "${ticket.lastMessage || 'Pesan masuk'}"`}
                                  className="px-2 py-0.5 rounded-full text-[9px] font-black bg-rose-600 text-white flex items-center gap-1 hover:bg-rose-700 shadow-xs shrink-0"
                                >
                                  💬 Chat Baru
                                </button>
                              ) : isWaitingReply ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setQuickChatTicket(ticket);
                                  }}
                                  title="Menunggu jawaban front desk"
                                  className={`px-2 py-0.5 rounded-full text-[9px] font-black text-white flex items-center gap-1 shadow-xs shrink-0 ${calmMode ? 'bg-gray-900 hover:bg-black' : 'bg-amber-500 hover:bg-amber-600'}`}
                                >
                                  💬 Balas
                                </button>
                              ) : null}

                              {/* Overdue Transit Badge */}
                              {transitOverdue && (
                                <span className="px-1.5 py-0.5 rounded text-[8px] font-black bg-rose-600 text-white shrink-0">
                                  ⚠️ Transit &gt; 3 Hari
                                </span>
                              )}

                              {/* Critical status badge (maksimal 1-2 yang paling penting) */}
                              {ticket.costStatus === 'Offer Rejected' ? (
                                <span className={`px-1.5 py-0.5 rounded text-[8px] font-black ${chipCls('bg-red-600 text-white', true)} shrink-0`}>
                                  DITOLAK
                                </span>
                              ) : ticket.costStatus === 'Approved' ? (
                                <span className={`px-1.5 py-0.5 rounded text-[8px] font-black ${chipCls('bg-emerald-100 text-emerald-800 border border-emerald-300')} shrink-0`}>
                                  ACC
                                </span>
                              ) : (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') ? (
                                <span className={`px-1.5 py-0.5 rounded text-[8px] font-black ${chipCls('bg-amber-100 text-amber-800 border border-amber-300')} shrink-0`}>
                                  TUNGGU ACC
                                </span>
                              ) : ticket.costStatus === 'Needs Pricing' ? (
                                <span className={`px-1.5 py-0.5 rounded text-[8px] font-black ${chipCls('bg-purple-100 text-purple-800 border border-purple-300')} shrink-0`}>
                                  PERLU HARGA
                                </span>
                              ) : ticket.status === 'Cancel Perbaikan' ? (
                                <span className={`px-1.5 py-0.5 rounded text-[8px] font-black ${chipCls('bg-red-100 text-red-800 border border-red-300')} shrink-0`}>
                                  COPOT PART
                                </span>
                              ) : ticket.isExchange ? (
                                <span className={`px-1.5 py-0.5 rounded text-[8px] font-black ${chipCls('bg-amber-100 text-amber-800 border border-amber-300')} shrink-0`}>
                                  TUKAR
                                </span>
                              ) : ticket.isWarranty ? (
                                <span className={`px-1 py-0.5 rounded text-[8px] font-black ${chipCls('bg-amber-50 text-amber-600 border border-amber-200')} shrink-0`}>
                                  GARANSI
                                </span>
                              ) : ticket.isPriority ? (
                                <span className={`px-1 py-0.5 rounded text-[8px] font-black ${chipCls('bg-rose-50 text-rose-600 border border-rose-200')} shrink-0`}>
                                  PRIORITAS
                                </span>
                              ) : null}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <span className="text-[9px] font-semibold text-gray-400" title={getFullDate(ticket.createdAt)}>
                                {getTimeElapsed(ticket.createdAt)}
                              </span>

                              {/* Menu titik 3: satu-satunya tempat semua aksi tiket */}
                              <button
                                type="button"
                                data-action-menu
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  openCardMenu(e, ticket, menuSections);
                                }}
                                className={`w-7 h-7 max-md:w-10 max-md:h-10 max-md:-my-1.5 max-md:-mr-1.5 rounded-lg flex items-center justify-center transition ${activeActionMenuTicketId === ticket.id ? 'bg-black text-white' : 'text-gray-400 hover:bg-gray-100 hover:text-black'}`}
                                title="Semua Aksi"
                              >
                                <MoreVertical size={14} />
                              </button>
                            </div>
                          </div>

                          {/* Row 2: Product Name (Single bold line, clean) */}
                          <div>
                            <h4 onClick={() => setDetailTicket(ticket)} className={`font-black ${comfortMode ? 'text-sm sm:text-base leading-tight' : 'text-xs sm:text-[13px] leading-snug'} max-md:text-[15px] max-md:font-bold max-md:cursor-pointer md:pointer-events-none text-gray-900 truncate`}>
                              {ticket.productName}
                            </h4>
                            <div className="flex items-center gap-1.5 text-[10px] text-gray-500 font-medium truncate mt-0.5">
                              <span className="font-bold text-gray-800">{ticket.userName || 'Walk-In'}</span>
                              <span>·</span>
                              <span>📍 {getStoreName(ticket.location || ticket.originStore)}</span>
                              {ticket.serialNumber && ticket.serialNumber !== '-' && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono text-gray-400 truncate max-w-[110px]" title={ticket.serialNumber}>
                                    SN: {ticket.serialNumber}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          {/* Row 3: SLA & Timers (Minimalist) */}
                          {(sla.total || sla.tech) && (
                            <div className="flex items-center gap-2 text-[9px] font-bold text-gray-400">
                              {sla.total && <span className={`px-1.5 py-0.2 rounded ${slaCls(sla.totalClass)}`}>⏱ {sla.total}</span>}
                              {sla.tech && <span className={`px-1.5 py-0.2 rounded ${slaCls(sla.techClass)}`}>🔧 {sla.tech}</span>}
                            </div>
                          )}

                          {/* Row 4: Card Footer & Primary Action Button */}
                          <div className="pt-2 border-t border-gray-100/80 flex items-center justify-between gap-1.5">
                            {/* Left: Assignee or Cost Badge */}
                            <div className="min-w-0 flex items-center gap-1.5">
                              {ticket.agentEmail ? (
                                <div className={`flex items-center gap-1 text-[9px] font-bold truncate max-w-[100px] ${calmMode ? 'text-gray-700' : 'text-indigo-600'}`} title={ticket.agentEmail}>
                                  <span className={`w-4 h-4 rounded-full flex items-center justify-center font-black text-[8px] shrink-0 ${calmMode ? 'bg-gray-900 text-white' : 'bg-indigo-100 text-indigo-700'}`}>
                                    {ticket.agentEmail[0].toUpperCase()}
                                  </span>
                                  <span className="truncate">{ticket.agentName || ticket.agentEmail.split('@')[0]}</span>
                                </div>
                              ) : ticket.totalCost > 0 ? (
                                <span className="text-[10px] font-bold text-gray-700">
                                  Rp {Number(ticket.totalCost).toLocaleString('id-ID')}
                                </span>
                              ) : (
                                <span className="text-[9px] font-semibold text-gray-400">
                                  {ticket.location ? getStoreName(ticket.location) : '-'}
                                </span>
                              )}
                            </div>

                            {/* Right: Quick WA Copy + Split Action Button with Dropdown of Pruned Actions */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  copyTicketWAUpdate(ticket);
                                }}
                                title="Salin update pesan WhatsApp"
                                className="w-6 h-6 max-md:w-10 max-md:h-10 rounded-lg max-md:rounded-xl bg-white/60 hover:bg-emerald-50 hover:text-emerald-600 text-gray-500 border border-gray-200/60 flex items-center justify-center transition shadow-xs"
                              >
                                <Copy size={11} />
                              </button>

                              <button
                                type="button"
                                onClick={actions.primary.onClick}
                                className={`px-2.5 py-1 max-md:h-10 max-md:px-4 rounded-xl text-[9px] sm:text-[10px] max-md:!text-[13px] font-black uppercase max-md:normal-case max-md:font-bold tracking-wider max-md:tracking-normal flex items-center gap-1 max-md:gap-1.5 transition shadow-xs ${primaryClass}`}
                              >
                                {actions.primary.icon}
                                <span>{actions.primary.label}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Progressive Loading Footer (Tokopedia Style) */}
                  {hasMore && (
                    <div className="pt-2 pb-1 text-center shrink-0">
                      <button
                        type="button"
                        onClick={() => setColumnCardLimits(prev => ({ ...prev, [col.id]: (prev[col.id] || INITIAL_COL_LIMIT) + 10 }))}
                        className="w-full py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-gray-700 hover:text-black border border-slate-200 text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer active:scale-[0.99]"
                      >
                        <span>+10 Tiket Lagi</span>
                        <span className="text-[9px] text-gray-400 font-bold">({remainingCount} tersisa)</span>
                      </button>
                      <p className="text-[8px] text-gray-400 mt-1 font-medium">Scroll ke bawah untuk memuat otomatis</p>
                    </div>
                  )}
                  {!hasMore && colTickets.length > INITIAL_COL_LIMIT && (
                    <div className="py-2 text-center text-[9px] text-gray-400 font-bold uppercase tracking-wider">
                      Semua {colTickets.length} tiket telah dimuat ✓
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {viewMode === 'list' && (
        <div className="bg-white border border-gray-200 rounded-2xl max-md:rounded-none max-md:border-x-0 max-md:border-b-0 max-md:shadow-none flex-1 min-h-0 overflow-hidden shadow-sm flex flex-col">
          <div className="hidden md:grid grid-cols-12 gap-4 p-4 bg-gray-50 border-b border-gray-100 text-[10px] font-black uppercase tracking-widest text-gray-500">
            <div className="col-span-2">Ticket ID & User</div>
            <div className="col-span-3">Perangkat & Keluhan</div>
            <div className="col-span-2">Dibuat</div>
            <div className="col-span-3">Status Saat Ini</div>
            <div className="col-span-2 text-right">Aksi</div>
          </div>
          <div className="flex-1 overflow-y-auto max-md:pb-20">
            {filteredTickets.map(ticket => (
              <div key={ticket.id} className="grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-4 p-4 border-b border-gray-100 md:border-gray-50 md:items-center hover:bg-gray-50/50 transition">
                <div className="md:col-span-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-[10px] font-black">{ticket.id.slice(0,14)}</p>
                    {ticket.invoiceNumber && (
                      <span className="text-[9px] font-bold font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded" title="No. Invoice">
                        {ticket.invoiceNumber}
                      </span>
                    )}
                    {ticket.ticketType === 'INTERNAL_STOCK_REPAIR' && (
                      <span className="text-[8px] font-black uppercase bg-red-100 text-red-700 border border-red-200 px-1.5 py-0.5 rounded">INTERNAL</span>
                    )}
                  </div>
                  <p className="text-[11px] font-bold mt-1 text-gray-600">{ticket.ticketType === 'INTERNAL_STOCK_REPAIR' ? (ticket.snReference?.sn || ticket.serialNumber || 'SN Internal') : (ticket.userName || 'Pelanggan')}</p>
                  {ticket.ticketType !== 'INTERNAL_STOCK_REPAIR' && ticket.phone && <p className="text-[9px] font-semibold text-gray-400">📞 {ticket.phone}</p>}
                  <div className="flex items-center gap-1 mt-1 flex-wrap">
                    {ticket.isWarranty && <span className="text-[7px] font-black uppercase bg-amber-50 text-amber-600 border border-amber-200 px-1.5 py-0.5 rounded">⚑ GARANSI</span>}
                    {ticket.customerPolicyResponse?.accepted === false && <span className="text-[7px] font-black uppercase bg-red-600 text-white px-1.5 py-0.5 rounded">Tolak 90 Hari</span>}
                    {ticket.isPriority && <span className="text-[7px] font-black uppercase bg-red-50 text-red-600 border border-red-200 px-1.5 py-0.5 rounded">🔥 PRIORITAS</span>}
                    {isPartApprovalPending(ticket) && <span className="text-[7px] font-black uppercase bg-amber-50 text-amber-700 border border-amber-200 px-1.5 py-0.5 rounded">{ticket.partApproval?.status === 'OUT_OF_STOCK' ? 'Part Kosong' : 'Tunggu ACC Part'}</span>}
                    {ticket.ticketType !== 'INTERNAL_STOCK_REPAIR' && ticket.location && (
                      <>
                        <span className="text-[7px] font-black uppercase bg-blue-50 text-blue-600 border border-blue-200 px-1.5 py-0.5 rounded">📍 {getStoreName(ticket.location)}</span>
                        {ticket.mark && getMark(ticket.mark) && <span className={`text-[7px] font-black uppercase px-1.5 py-0.5 rounded border ${MARK_COLORS[getMark(ticket.mark)?.color] || MARK_COLORS.gray}`}>{getMark(ticket.mark)?.name}</span>}
                        {ticket.unitOrigin === 'LN' && <span className="text-[7px] font-black uppercase px-1.5 py-0.5 rounded border bg-orange-50 text-orange-600 border-orange-200">LN</span>}
                      </>
                    )}
                    {ticket.costStatus === 'Approved' && <span className="text-[7px] font-black uppercase bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.5 rounded">✅ BIAYA DI-ACC</span>}
                    {(ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') && <span className="text-[7px] font-black uppercase bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 rounded">⏳ MENUNGGU ACC</span>}
                    {(ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') && <span className="text-[7px] font-black uppercase bg-red-100 text-red-800 border border-red-300 px-1.5 py-0.5 rounded">❌ BIAYA DITOLAK</span>}
                    {ticket.costStatus === 'Needs Pricing' && <span className="text-[7px] font-black uppercase bg-purple-100 text-purple-800 border border-purple-300 px-1.5 py-0.5 rounded">⚡ BUTUH HARGA</span>}
                  </div>
                </div>
                <div className="md:col-span-3">
                  <p className="text-sm md:text-xs font-bold line-clamp-1">{ticket.productName}</p>
                  <p className="text-[10px] text-gray-500 line-clamp-1 mt-0.5">{ticket.issueSummary}</p>
                </div>
                <div className="md:col-span-2 flex md:block gap-1.5">
                  <p className="text-[10px] font-bold text-gray-700">{getShortDateTime(ticket.createdAt).date}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{getShortDateTime(ticket.createdAt).time} WIB</p>
                </div>
                <div className="md:col-span-3">
                  <span className="text-[9px] font-bold uppercase bg-gray-100 px-2 py-1 rounded border border-gray-200">{ticket.status}</span>
                </div>
                <div className="md:col-span-2 md:text-right flex items-center justify-end gap-1.5">
                  <button
                    onClick={() => setDetailTicket(ticket)}
                    title="Lihat detail tiket"
                    className="text-gray-300 hover:text-black hover:bg-gray-100 rounded-full p-1.5 transition shrink-0"
                  >
                    <Info size={14} />
                  </button>
                  {ticket.ticketType === 'INTERNAL_STOCK_REPAIR' ? (
                    <span className="text-[9px] font-bold text-gray-400 uppercase">📍 {(ticket.location || ticket.snReference?.storeId || '-').toUpperCase()}</span>
                  ) : readOnly ? (
                    <span className="text-[9px] font-bold text-gray-400 uppercase">Mode Lihat Saja</span>
                  ) : (
                    <button 
                      onClick={() => setQuickChatTicket(ticket)} 
                      className={`px-3 py-1.5 max-md:px-4 max-md:py-2.5 max-md:text-[11px] rounded-lg text-[9px] font-bold uppercase tracking-widest transition flex items-center gap-1.5 ${ticket.unreadAdmin ? 'bg-rose-500 text-white hover:bg-rose-600' : 'bg-black text-white hover:bg-gray-800'}`}
                    >
                      <MessageSquare size={12} />
                      {ticket.unreadAdmin ? '● Chat Baru' : 'Chat'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {duplicateModalOpen && (
        <DuplicateTicketsModal
          tickets={tickets}
          agent={agent}
          onClose={() => setDuplicateModalOpen(false)}
          onOpenTicket={(ticket) => { setDuplicateModalOpen(false); setDetailTicket(ticket); }}
        />
      )}

      <BatchArrivalModal
        isOpen={batchArrivalModalOpen}
        onClose={() => setBatchArrivalModalOpen(false)}
        tickets={tickets}
        stores={stores}
        agent={agent}
      />

      {panelTicket && (
        <TicketDrawer
          ticket={panelTicket.ticket}
          agent={agent}
          initialTab={panelTicket.tab}
          readOnly={readOnly}
          onClose={() => setPanelTicket(null)}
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
            <p className="font-mono text-[9px] text-gray-400">#{actionMenuState.ticketId.slice(0, 12)}</p>
          </div>
          <div className="relative z-10 overflow-y-auto max-md:!max-h-[65dvh] custom-scrollbar divide-y divide-black/5" style={{ maxHeight: actionMenuState.maxHeight }}>
            {actionMenuState.sections.map((sec, sIdx) => (
              <div key={sIdx} className="py-1 space-y-0.5">
                {sec.title && <p className="px-2.5 pt-0.5 pb-0.5 text-[8px] font-black uppercase tracking-widest text-gray-400">{sec.title}</p>}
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