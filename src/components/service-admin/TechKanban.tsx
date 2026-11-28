"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useState, useEffect, useRef, useMemo, useDeferredValue, useSyncExternalStore } from 'react';
import { db, auth } from "@/lib/firebase";
import { collection, query, onSnapshot, doc, updateDoc, serverTimestamp, addDoc, getDoc, increment, where, runTransaction } from 'firebase/firestore';
import { listenWarm, spareparts as sparepartsRef, activeTickets } from '@/lib/firestoreSaver';
import { Wrench, Package, ChevronRight, ChevronLeft, X, Search, Clock, CheckCircle2, Activity, LayoutList, Kanban, ShieldAlert, Flame, ArrowUp, ArrowDown, Pencil, Info, MessageSquare, Glasses, Send, AlertCircle, Bell, Sparkles, Ban, Calendar } from 'lucide-react';
import TicketDrawer from './TicketDrawer';
import type { TicketWorkspaceTab } from './TicketWorkspace';
import ColumnGuideModal, { type ColumnGuide } from './ColumnGuideModal';
import ProcessTicketModal from './ProcessTicketModal';
import TechWorkbench from './TechWorkbench';
import { canOverrideTechOwnership } from '@/lib/serviceRoles';
import TicketByDateModal, { formatDateFilterLabel, PRE_PHYSICAL_STATUSES, toLocalDateKey, type DateFilterSelection } from './TicketByDateModal';
import { createViewModeStore, ticketTimestampMs, type ServiceViewMode } from '@/lib/serviceDeskHelpers';
import { createSnapshotToastGate, type SnapshotAlertItem } from '@/lib/serviceNotificationGuard';

const techViewModeStore = createViewModeStore('tech_ticket_view_mode_v1', 'tech-ticket-view-change', 'kanban');
import { SparepartTagPicker } from './SparepartTagPicker';
import ColumnFilterChips from './ColumnFilterChips';
import { useBoardSwipe, MobileStageTabs, MobileSearchBar, MobileChip, MobileSheet, SheetField, SheetSegmented, SheetToggle } from './MobileBoard';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { cancelFlagsForTransition } from '@/lib/ticketCancel';
import { SLA_DONE_STATUSES } from '@/lib/slaCheck';
import toast from 'react-hot-toast';
import { partApprovalFieldsFor, partApprovalGate, isPartApprovalPending } from '@/lib/partApproval';
import TechOutcomeModal, { type TechModalMode } from './TechOutcomeModal';
import { buildHandoffSignal, clearHandoffUnreadFor, formatHandoffAgo, getTechHandoff, handoffTimestampMs, isTechReadyForRepair, isTechWaitingAdminTicket, isUnreadHandoffFor } from '@/lib/ticketHandoff';
import { triggerTicketWa } from '@/lib/ticketWaClient';
import { DIFFICULTY_OPTIONS } from '@/lib/techOutcome';
import { executeTechQuickFinish } from '@/lib/techQuickFinish';

interface TechKanbanProps {
  agent: any;
  activeBrandFilter: string;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId: (id: string) => void;
}

export default function TechKanban({ agent, activeBrandFilter, setActiveTab, setSelectedChatTicketId }: TechKanbanProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [stores, setStores] = useState<any[]>([]); // [+] Buat resolve kode cabang jadi nama toko
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearch = useDeferredValue(searchQuery);

  // [+] Progressive Loading: tampilkan 10 kartu awal per kolom, muat otomatis 10 lagi saat scroll
  const INITIAL_COL_LIMIT = 10;
  const [columnCardLimits, setColumnCardLimits] = useState<Record<string, number>>({});

  const viewMode = useSyncExternalStore(techViewModeStore.subscribe, techViewModeStore.getSnapshot, techViewModeStore.getServerSnapshot);
  const setViewMode = (mode: ServiceViewMode) => techViewModeStore.setMode(mode);
  const [processTicket, setProcessTicket] = useState<any | null>(null);
  const [panelTicket, setPanelTicket] = useState<{ ticket: any; tab?: TicketWorkspaceTab } | null>(null);
  const [activeColumnGuide, setActiveColumnGuide] = useState<ColumnGuide | null>(null);
  const setDetailTicket = (ticket: any) => setPanelTicket({ ticket, tab: 'info' });
  const setQuickChatTicket = (ticket: any) => setPanelTicket({ ticket });
  const [onlyUnreadFilter, setOnlyUnreadFilter] = useState(false); // [+] Toggle filter tiket dengan chat customer belum dibaca
  const [statusFilter, setStatusFilter] = useState('All'); 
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

  // Filter cepat per kolom: 'mine' (Tiket Saya) / 'takeable' (Bisa Diambil, khusus
  // Antrean Masuk) / 'all'. Diingat per perangkat biar teknisi nggak set ulang tiap buka.
  const [colFilter, setColFilter] = useState<Record<string, string>>({});
  useEffect(() => {
    try {
      const saved = localStorage.getItem('tech_kanban_col_filter');
      if (saved) setColFilter(JSON.parse(saved));
    } catch {}
  }, []);
  const setColumnFilter = (colId: string, value: string) => {
    setColFilter(prev => {
      const next = { ...prev, [colId]: value };
      try { localStorage.setItem('tech_kanban_col_filter', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const prevTicketsRef = useRef<any[]>([]);

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10; 

  const [confirmModal, setConfirmModal] = useState<{ isOpen: boolean; ticketId: string; action: string; message: string; autoMessage: string; silent?: boolean }>({ isOpen: false, ticketId: '', action: '', message: '', autoMessage: '' });
  // isEditMode: revisi catatan yang udah pernah dikirim — submit-nya cuma update
  // teksnya doang, nggak ikut mindahin status/costStatus kayak submit pertama kali.
  const [reportModal, setReportModal] = useState<{ isOpen: boolean; ticketId: string; techNotes: string; isEditMode: boolean; parts: { sparepartId: string; name: string }[] }>({ isOpen: false, ticketId: '', techNotes: '', isEditMode: false, parts: [] });
  const [verdictModal, setVerdictModal] = useState<{ isOpen: boolean; ticket: any | null }>({ isOpen: false, ticket: null });
  const [submittingVerdict, setSubmittingVerdict] = useState(false);
  const [techOutcomeModal, setTechOutcomeModal] = useState<{ isOpen: boolean; ticket: any | null; mode: TechModalMode }>({ isOpen: false, ticket: null, mode: 'REPAIR' });
  const [focusFilter, setFocusFilter] = useState<'ALL' | 'NEEDS_ME' | 'APPROVED_READY'>('ALL');
  const [byDateModalOpen, setByDateModalOpen] = useState(false);
  const [dateFilter, setDateFilter] = useState<DateFilterSelection | null>(null);
  // Urutan kolom "Antrean Masuk" — true = terlama dulu (default, FIFO), false = terbaru dulu.
  const [queueSortAsc, setQueueSortAsc] = useState(true);

  // Klik-tahan-geser buat scroll papan ke samping — kolomnya banyak (5), scrollbar
  // horizontal tipis/gampang kelewatan dan mouse biasa nggak bisa scroll ke samping
  // tanpa Shift, jadi orang kepaksa zoom out browser. Ini alternatifnya.
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const { activeIndex, goToColumn, handleBoardScroll } = useBoardSwipe(boardScrollRef);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const isPanning = useRef(false);
  const panStartX = useRef(0);
  const panScrollLeft = useRef(0);
  const handleBoardMouseDown = (e: React.MouseEvent) => {
    // Jangan ganggu drag-and-drop kartu tiket yang udah ada.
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

  // Kesulitan kasus (1=Gampang, 2=Sedang, 3=Lama) untuk internal repair verdict modal.
  const [selectedDifficulty, setSelectedDifficulty] = useState<1 | 2 | 3 | null>(null);

  const [sparepartList, setSparepartList] = useState<any[]>([]);
  const [usedSpareparts, setUsedSpareparts] = useState<{ id: string; name: string; qty: number }[]>([]);
  const [showSparepartPicker, setShowSparepartPicker] = useState(false);
  const [selectedSparepartId, setSelectedSparepartId] = useState('');
  const [sparepartQty, setSparepartQty] = useState(1);

  useEffect(() => {
    const unsub = listenWarm('spareparts', sparepartsRef(), snap => {
      setSparepartList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const unsubStores = onSnapshot(collection(db, 'stores'), snap => setStores(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Stores sync error:", err.message));
    return () => unsubStores();
  }, []);

  // [+] Resolve kode cabang (mis. "gi") jadi nama toko yang bisa dibaca (mis. "Grand Indonesia")
  const getStoreName = (code: string) => stores.find(s => s.id === code)?.name || code;

  // [+] Bunyi chime lembut untuk notifikasi pesan baru pelanggan
  const playChatChime = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [784, 1046].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.12, ctx.currentTime + i * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.12 + 0.22);
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.12);
        osc.stop(ctx.currentTime + i * 0.12 + 0.22);
      });
    } catch {
      // AudioContext butuh user gesture pertama kali
    }
  };

  useEffect(() => {
    if (!agent) return; // [+] GUARD AUTHENTICATION

    const toastGate = createSnapshotToastGate();
    const q = activeTickets();
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const newDocs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));

      // Deteksi pesan chat baru ATAU handoff baru setelah sinkronisasi awal selesai (hindari double toast saat Flow Baru aktif)
      if (toastGate.canEmitForSnapshot(snapshot.metadata.fromCache) && techViewModeStore.getSnapshot() !== 'desk') {
        const alerts: SnapshotAlertItem[] = [];
        snapshot.docChanges().forEach(change => {
          if (change.type !== 'modified') return;
          const t: any = { id: change.doc.id, ...change.doc.data() };
          const prev = prevTicketsRef.current.find(p => p.id === t.id);
          if (t.unreadAdmin && (!prev || !prev.unreadAdmin) && toastGate.isFreshTimestamp(t.lastCustomerMessageAt || t.updatedAt)) {
            alerts.push({
              id: `chat:${t.id}`,
              message: `💬 Chat Baru: ${t.userName || 'Pelanggan'} (${t.productName || ''})`,
              icon: '💬',
              duration: 5000,
            });
          } else if (isUnreadHandoffFor(t, 'TECH') && (!prev || !prev.handoffUnreadForTech) && toastGate.isFreshTimestamp(t.lastHandoffAt)) {
            alerts.push({
              id: `handoff:${t.id}`,
              message: `🔔 Update After Sales: ${t.productName || t.id} — ${t.lastHandoffNote || t.status}`,
              icon: '🔔',
              duration: 5500,
            });
          }
        });
        toastGate.emitBatch(alerts, toast, playChatChime);
      }
      prevTicketsRef.current = newDocs;
      setTickets(newDocs);
    }, (err) => console.warn("Kanban sync error:", err.message));
    return () => unsubscribe();
  }, [agent]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, viewMode, activeBrandFilter]);

  const assignToMe = async (ticketId: string) => {
    const myId = agent?.email || agent?.uid || '';
    if (!myId) return toast.error('Identitas teknisi tidak terbaca.');
    const isTechSupervisor = canOverrideTechOwnership(agent);
    // Hitung tiket yang masih di In Queue atau On Check — batas 2
    const activeTickets = tickets.filter(t =>
      t.agentEmail === myId &&
      ['In Queue', 'On Check'].includes(t.status)
    );

    if (!isTechSupervisor && activeTickets.length >= 2) {
      return toast.error("Batas 2 tiket di antrean/pengecekan. Majukan tiket yang ada ke tahap berikutnya sebelum mengambil tiket baru.");
    }

    const agentName = agent.name || (agent.email ? agent.email.split('@')[0] : 'Teknisi');
    const ticketRef = doc(db, "tickets", ticketId);
    // Ambil tiket = langsung mulai cek, satu aksi — sebelumnya ada step terpisah
    // "Mulai Pengecekan" yang berasa kayak konfirmasi dobel buat satu tindakan
    // logis yang sama (klaim tiket = mau langsung dicek, bukan diklaim terus
    // didiemin dulu).
    const autoMessage = '⚙️ Teknisi mengambil tiket ini dan langsung mulai melakukan pengecekan menyeluruh pada perangkat Anda.';
    try {
      // Transaksi, bukan updateDoc biasa — 2 teknisi yang nge-klik "Ambil Tiket"
      // nyaris bersamaan sebelumnya bisa dua-duanya sukses, yang belakangan nulis
      // nimpa yang duluan tanpa keduanya sadar. Baca dulu di dalam transaksi biar
      // yang kedua otomatis gagal kalau tiketnya udah keburu diambil.
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.agentEmail && data.agentEmail !== myId) throw new Error('ALREADY_TAKEN');
        // Tiket yang request ambil duluan-nya lagi diproses/udah di-ACC buat teknisi lain
        // nggak boleh diserobot lewat jalur "tiket terlama".
        if (!isTechSupervisor && data.requestTakeBy && data.requestTakeBy !== myId && ['Pending', 'Approved'].includes(data.requestTakeStatus)) throw new Error('RESERVED');
        tx.update(ticketRef, {
          agentEmail: myId,
          agentName: agentName,
          requestTakeBy: null,
          requestTakeName: null,
          requestTakeStatus: null,
          status: 'On Check',
          // Dulu nggak pernah kestempel di titik ini — metrik "Rata-rata Waktu
          // Penyelesaian" (My Performance/Team Performance) jadi lebih akurat
          // sekarang karena beneran ngukur dari saat teknisi mulai pegang tiket.
          techQueuedAt: serverTimestamp(),
          assignedAt: serverTimestamp(),
          ...clearHandoffUnreadFor('TECH'),
          unreadCustomer: true,
          lastMessage: autoMessage,
          updatedAt: serverTimestamp()
        });
      });
      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `Teknisi ${agentName} mengambil alih tiket ini dan langsung memulai pengecekan.`,
        createdAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${ticketId}/messages`), {
        text: autoMessage, senderId: 'system', senderName: 'System', isSystem: true, createdAt: serverTimestamp()
      });
      toast.success("Tiket diambil & pengecekan dimulai!");

      // Email notifikasi — non-blocking, sama pola kayak transisi status lain di file ini.
      (async () => {
        try {
          const tSnap = await getDoc(ticketRef);
          if (tSnap.exists() && tSnap.data().userEmail) {
            const ticketData = tSnap.data();
            await fetch('/api/send-service-email', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
              body: JSON.stringify({
                email: ticketData.userEmail,
                ticketId,
                status: 'On Check',
                brand: ticketData.brand,
                customerName: ticketData.userName,
                productName: ticketData.productName,
                message: autoMessage
              })
            });
          }
        } catch (emailErr) {
          console.warn("Gagal menembak API email notifikasi:", emailErr);
        }
      })();
    } catch (e: any) {
      if (e?.message === 'ALREADY_TAKEN') toast.error("Gagal — tiket ini baru saja diambil teknisi lain.");
      else if (e?.message === 'RESERVED') toast.error("Gagal — tiket ini sedang di-request teknisi lain.");
      else toast.error("Gagal mengambil tiket.");
    }
  };

  const [requestingTakeId, setRequestingTakeId] = useState<string | null>(null);

  const requestTakeTicket = async (ticketId: string) => {
    const myId = agent?.email || agent?.uid || '';
    if (!myId || requestingTakeId === ticketId) return;
    const agentName = agent.name || (agent.email ? agent.email.split('@')[0] : 'Teknisi');
    setRequestingTakeId(ticketId);
    const toastId = toast.loading("Mengirim request ambil duluan ke Admin...");
    const ticketRef = doc(db, "tickets", ticketId);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.agentEmail) throw new Error('ALREADY_TAKEN');
        if (data.status !== 'In Queue') throw new Error('NOT_IN_QUEUE');
        if (data.requestTakeStatus === 'Pending' && data.requestTakeBy !== myId) throw new Error('ALREADY_REQUESTED');
        if (data.requestTakeStatus === 'Pending' && data.requestTakeBy === myId) throw new Error('ALREADY_MY_REQUEST');
        tx.update(ticketRef, {
          requestTakeBy: myId,
          requestTakeName: agentName,
          requestTakeStatus: 'Pending',
          unreadAdminInternal: true,
          updatedAt: serverTimestamp()
        });
      });

      await addDoc(collection(db, `tickets/${ticketId}/internalMessages`), {
        text: `[REQUEST AMBIL TIKET] Teknisi ${agentName} meminta izin untuk memproses tiket ini lebih dulu (Bypass Antrean). Mohon ACC di menu Approval Ambil Tiket.`,
        senderId: auth.currentUser?.uid || agent?.uid || 'tech',
        senderName: agentName,
        senderRole: 'TECH',
        isAdmin: true,
        createdAt: serverTimestamp()
      });
      toast.success("Request ambil duluan terkirim, menunggu ACC Admin.", { id: toastId });
    } catch (e: any) {
      if (e?.message === 'ALREADY_TAKEN') toast.error("Tiket sudah keburu diambil teknisi lain.", { id: toastId });
      else if (e?.message === 'NOT_IN_QUEUE') toast.error("Tiket sudah tidak berada di Antrean Masuk.", { id: toastId });
      else if (e?.message === 'ALREADY_REQUESTED') toast.error("Sudah ada teknisi lain yang request duluan.", { id: toastId });
      else if (e?.message === 'ALREADY_MY_REQUEST') toast.success("Request Anda sudah tercatat & menunggu ACC Admin.", { id: toastId });
      else toast.error("Gagal mengirim request ambil duluan.", { id: toastId });
    } finally {
      setRequestingTakeId(null);
    }
  };

  const executeStatusUpdate = async () => {
    if(!confirmModal.ticketId || !confirmModal.action) return;
    const { ticketId, action, autoMessage, silent } = confirmModal;

    const toastId = toast.loading("Memperbarui status...");
    try {
      const currentTicket = tickets.find(t => t.id === ticketId);
      if (action === 'Completed' && !currentTicket?.techNotes?.trim() && !currentTicket?.voidCheck && !currentTicket?.partDiscontinued && !currentTicket?.noFaultFound) {
        toast.error("Diagnosa teknisi wajib diisi sebelum menandai tiket selesai!", { id: toastId });
        setConfirmModal({ isOpen: false, ticketId: '', action: '', message: '', autoMessage: '' });
        return;
      }
      // Jaga-jaga kalau ada tiket lama yang somehow masih lompat On Check -> In
      // Repair lewat sini (bukan lewat pickupModal) — tetap catat akhir fase
      // pengecekan buat timer "Waktu Cek" biar nggak kepotong nol.
      const leavingOnCheck = currentTicket?.status === 'On Check' && action === 'In Repair';
      const partGate = partApprovalGate(currentTicket, action);
      if (partGate) {
        toast.error(partGate, { id: toastId });
        setConfirmModal({ isOpen: false, ticketId: '', action: '', message: '', autoMessage: '' });
        return;
      }

      await updateDoc(doc(db, "tickets", ticketId), {
        status: action,
        updatedAt: serverTimestamp(),
        ...buildWaitingTimeFields(currentTicket, action),
        ...cancelFlagsForTransition(currentTicket, action, agent?.name || agent?.email || 'Teknisi'),
        ...(['In Queue', 'On Check', 'In Repair'].includes(action) && (currentTicket?.status === 'Void' || currentTicket?.voidCheck || currentTicket?.partDiscontinued || currentTicket?.noFaultFound)
          ? { voidCheck: false, partDiscontinued: false, noFaultFound: false }
          : {}),
        ...(action === 'Completed'
          ? buildHandoffSignal({ target: 'ADMIN', byRole: 'TECH', byName: agent?.name || agent?.email || 'Teknisi', note: 'Selesai di teknisi · Lempar After Sales', timestampValue: serverTimestamp() })
          : action === 'Void'
          ? buildHandoffSignal({ target: 'ADMIN', byRole: 'TECH', byName: agent?.name || agent?.email || 'Teknisi', note: 'Void · Diteruskan ke After Sales', timestampValue: serverTimestamp() })
          : ['On Check', 'In Repair'].includes(action)
          ? clearHandoffUnreadFor('TECH')
          : {}),
        ...(silent ? {} : { unreadCustomer: true, lastMessage: autoMessage }),
        ...(leavingOnCheck ? { checkPhaseEndedAt: serverTimestamp() } : {})
      });

      // Silent (misal drag ke "Completed"): jangan kabari pelanggan dulu —
      // notif "siap diambil" baru dikirim pas Front Desk beneran set Ready Pickup.
      if (!silent) {
        await addDoc(collection(db, `tickets/${ticketId}/messages`), {
          text: autoMessage, senderId: 'system', senderName: 'System', isSystem: true, createdAt: serverTimestamp()
        });
      }
      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `Teknisi mengubah status menjadi: ${action}`, createdAt: serverTimestamp()
      });

      if (currentTicket?.status === 'Cancel Perbaikan' && action === 'Ready to Pickup') {
        const agentName = agent.name || agent.email.split('@')[0];
        await addDoc(collection(db, `tickets/${ticketId}/internalMessages`), {
          text: `[PART SELESAI DICOPOT] Sparepart telah selesai dicopot oleh teknisi ${agentName}. Unit telah dikembalikan ke kondisi awal dan siap diambil pelanggan.`,
          senderId: auth.currentUser?.uid || 'tech',
          senderName: agentName,
          isAdmin: true,
          createdAt: serverTimestamp()
        });
      }

      // [+] POIN 14: TEMBAK API EMAIL NOTIFIKASI DARI KANBAN TEKNISI — nggak di-await,
      // kirim email lewat SMTP bisa makan beberapa detik dan itu jangan sampai bikin
      // staff nunggu cuma buat pindah status 1 tiket. Jalan di background.
      if (!silent) {
        if (['Ready to Pickup', 'Ready to Ship'].includes(action)) {
          triggerTicketWa({ event: 'TICKET_FINISHED', ticketId, targetStatus: action })
            .catch(err => console.warn('Gagal kirim auto WA selesai:', err));
        }
        (async () => {
          try {
             const tSnap = await getDoc(doc(db, "tickets", ticketId));
             if (tSnap.exists() && tSnap.data().userEmail) {
                const ticketData = tSnap.data();
                await fetch('/api/send-service-email', {
                   method: 'POST',
                   headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
                   body: JSON.stringify({
                      email: ticketData.userEmail,
                      ticketId: ticketId,
                      status: ticketData.isCancelled && ['Ready to Pickup', 'Ready to Ship'].includes(action) ? 'Perbaikan Dibatalkan — Unit Dikembalikan' : action,
                      customerName: ticketData.userName,
                      productName: ticketData.productName,
                      message: autoMessage || "Teknisi memperbarui status perangkat Anda."
                   })
                });
                // Review request saat teknisi mark sebagai Completed/Ready to Pickup
                if (['Completed', 'Ready to Pickup', 'Ready to Ship'].includes(action) && !ticketData.reviewEmailSent) {
                   const storeMapsLink = stores.find(s => s.id === ticketData.location)?.mapsLink || '';
                   await fetch('/api/send-service-email', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
                      body: JSON.stringify({
                         email: ticketData.userEmail,
                         ticketId: ticketId,
                         action: 'REVIEW_REQUEST',
                         customerName: ticketData.userName,
                         productName: ticketData.productName,
                         mapsLink: storeMapsLink,
                      })
                   });
                   await updateDoc(doc(db, 'tickets', ticketId), { reviewEmailSent: true });
                }
             }
          } catch (emailErr) {
             console.warn("Gagal menembak API email notifikasi:", emailErr);
          }
        })();
      }

      toast.success(silent ? "Status diperbarui." : "Status diperbarui. Pelanggan ternotifikasi!", { id: toastId });
    } catch (error) {
      toast.error("Gagal memperbarui status", { id: toastId });
    } finally {
      setConfirmModal({ isOpen: false, ticketId: '', action: '', message: '', autoMessage: '' });
    }
  };

  const submitTechReport = async () => {
    const agentName = agent.name || agent.email.split('@')[0];

    // Mode edit: revisi catatan yang udah pernah dikirim — cuma update teksnya,
    // nggak ikut mindahin status/costStatus (itu udah kejadian di submit pertama).
    if (reportModal.isEditMode) {
      const toastId = toast.loading("Menyimpan catatan...");
      try {
        await updateDoc(doc(db, "tickets", reportModal.ticketId), {
          techNotes: reportModal.techNotes,
          neededSpareparts: reportModal.parts,
          ...partApprovalFieldsFor(tickets.find(t => t.id === reportModal.ticketId), reportModal.parts, agent),
          unreadAdminInternal: true,
          updatedAt: serverTimestamp()
        });
        await addDoc(collection(db, `tickets/${reportModal.ticketId}/logs`), {
          text: reportModal.techNotes.trim()
            ? `Teknisi ${agentName} mengubah catatan diagnosa.`
            : `Teknisi ${agentName} menghapus catatan diagnosa.`,
          createdAt: serverTimestamp()
        });
        toast.success("Catatan tersimpan!", { id: toastId });
      } catch (e) {
        toast.error("Gagal menyimpan catatan", { id: toastId });
      } finally {
        setReportModal({ isOpen: false, ticketId: '', techNotes: '', isEditMode: false, parts: [] });
      }
      return;
    }

    if(!reportModal.techNotes.trim()) return toast.error("Catatan sparepart yang dibutuhkan wajib diisi!");
    const toastId = toast.loading("Mengirim laporan ke Admin...");

    try {
      const currentTicket = tickets.find(t => t.id === reportModal.ticketId);
      // "Butuh Sparepart" — beda dari NEEDS_PRICING di pickupModal: di sini unitnya
      // BELUM dibenerin (part-nya belum ada di tangan), jadi tetap lewat siklus lama
      // (Waiting Sparepart -> diharga Admin -> ACC customer -> teknisi baru mulai
      // perbaikan beneran begitu part+ACC siap).
      await updateDoc(doc(db, "tickets", reportModal.ticketId), {
        techNotes: reportModal.techNotes,
        costStatus: 'Needs Pricing',
        status: 'Waiting Sparepart',
        neededSpareparts: reportModal.parts,
        ...partApprovalFieldsFor(currentTicket, reportModal.parts, agent),
        checkPhaseEndedAt: serverTimestamp(),
        unreadAdminInternal: true,
        ...buildWaitingTimeFields(currentTicket, 'Waiting Sparepart'),
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'TECH',
          byName: agentName,
          note: 'Butuh sparepart & pengajuan harga',
          timestampValue: serverTimestamp(),
        }),
        updatedAt: serverTimestamp()
      });

      const taggedPartsLine = reportModal.parts.length ? `\n\nSparepart yang ditag: ${reportModal.parts.map(p => p.name).join(', ')}` : '';
      await addDoc(collection(db, `tickets/${reportModal.ticketId}/internalMessages`), {
        text: `[BUTUH SPAREPART]\nUnit belum bisa diperbaiki, sparepart yang dibutuhkan:\n${reportModal.techNotes}${taggedPartsLine}\n\nMohon Admin untuk meninjau dan mengajukan penawaran harga ke pelanggan.`,
        senderId: auth.currentUser?.uid || 'tech', senderName: agentName, isAdmin: true, createdAt: serverTimestamp()
      });

      await addDoc(collection(db, `tickets/${reportModal.ticketId}/logs`), {
        text: `Teknisi ${agentName} menandai tiket butuh sparepart & mengirimkan catatan ke Admin untuk pengajuan harga.`, createdAt: serverTimestamp()
      });

      toast.success("Laporan terkirim ke Admin!", { id: toastId });
    } catch(e) {
      toast.error("Gagal mengirim laporan", { id: toastId });
    } finally {
      setReportModal({ isOpen: false, ticketId: '', techNotes: '', isEditMode: false, parts: [] });
    }
  };

  const handleInternalRepairVerdict = async (verdict: 'REPAIRED' | 'WRITTEN_OFF') => {
    if (!verdictModal.ticket) return;
    const ticket = verdictModal.ticket;
    const snRef = ticket.snReference;
    if (!snRef) return toast.error("Tidak ada referensi SN di tiket ini.");
    if (!selectedDifficulty) return toast.error('Pilih kategori kesulitan dulu!');

    setSubmittingVerdict(true);
    const toastId = toast.loading("Memproses hasil repair...");
    try {
      if (verdict === 'REPAIRED') {
        const productRef = doc(db, "products", snRef.productId);
        await updateDoc(productRef, {
          [`stocks.${snRef.storeId}.${snRef.variant}`]: increment(1),
        });
      }

      await addDoc(collection(db, 'stock_mutations'), {
        type: 'RETURNED_FROM_SERVICE',
        productId: snRef.productId,
        storeId: snRef.storeId,
        variant: snRef.variant,
        sn: snRef.sn,
        verdict,
        ticketId: ticket.id,
        performedBy: agent.email,
        createdAt: serverTimestamp()
      });

      await updateDoc(doc(db, 'tickets', ticket.id), {
        status: 'Completed',
        repairVerdict: verdict,
        difficulty: selectedDifficulty,
        completedAt: serverTimestamp(),
        ...buildWaitingTimeFields(ticket, 'Completed'),
        updatedAt: serverTimestamp()
      });

      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Teknisi ${agent.name || agent.email} menyelesaikan repair internal. Hasil: ${verdict === 'REPAIRED' ? 'BERHASIL DIPERBAIKI — unit kembali ke stok.' : 'TIDAK DAPAT DIPERBAIKI — unit masuk antrean RMA.'}`,
        createdAt: serverTimestamp()
      });

      // Deduct sparepart stock and write usage log — sparepart Unlimited dilewati
      // dari pengecekan/pemotongan stok, sisanya (yang udah diisi angka) tetap kepotong normal.
      for (const item of usedSpareparts) {
        const spRef = doc(db, 'spareparts', item.id);
        const spSnap = await getDoc(spRef);
        if (spSnap.exists() && !spSnap.data()?.unlimitedStock) {
          const currentStock = spSnap.data()?.stock ?? 0;
          if (currentStock < item.qty) {
            toast.error(`Stok sparepart "${item.name}" tidak mencukupi (tersisa ${currentStock}).`, { id: toastId });
            setSubmittingVerdict(false);
            return;
          }
          await updateDoc(spRef, { stock: increment(-item.qty) });
        }
        await addDoc(collection(db, 'sparepart_usage_log'), {
          sparepartId: item.id,
          sparepartName: item.name,
          quantity: item.qty,
          ticketId: ticket.id,
          productName: ticket.productName || '',
          usedBy: agent?.name || agent?.email || 'Unknown Tech',
          usedByUid: agent?.uid || '',
          usedAt: serverTimestamp(),
          verdict,
        });
      }
      setUsedSpareparts([]);

      toast.success(
        verdict === 'REPAIRED' ? 'Unit kembali ke stok dengan status REPAIRED!' : 'Unit ditandai WRITTEN_OFF, siap untuk proses RMA.',
        { id: toastId }
      );
      setVerdictModal({ isOpen: false, ticket: null });
      setSelectedDifficulty(null);
    } catch {
      toast.error('Gagal memproses verdict.', { id: toastId });
    } finally {
      setSubmittingVerdict(false);
    }
  };

  

  const handleDragStart = (e: any, ticketId: string) => {
    e.dataTransfer.setData("ticketId", ticketId);
  };

  const handleDrop = (e: any, targetStatus: string) => {
    e.preventDefault();
    const ticketId = e.dataTransfer.getData("ticketId");
    if (!ticketId) return;

    const ticket = tickets.find(t => t.id === ticketId);
    if (!ticket || ticket.status === targetStatus) return;

    if (ticket.agentEmail !== agent.email && !canOverrideTechOwnership(agent)) {
      toast.error("Ambil tiket terlebih dahulu sebelum memindahkannya.");
      return;
    }

    let message = `Pindahkan tiket ke kolom ${targetStatus}?`;
    let autoMessage = `Update: Status tiket Anda dipindahkan ke ${targetStatus}.`;
    let silent = false;

    if (targetStatus === 'Completed' || targetStatus === 'Done') {
      setTechOutcomeModal({ isOpen: true, ticket, mode: 'REPAIR' });
      return;
    }
    if (targetStatus === 'Void') {
      setTechOutcomeModal({ isOpen: true, ticket, mode: 'VOID' });
      return;
    }
    if (targetStatus === 'Waiting Admin') {
      toast('Gunakan tombol Proses → Lapor Diagnosa untuk meneruskan ke Admin.', { icon: 'ℹ️' });
      return;
    }

    if (targetStatus === 'On Check') {
      message = 'Mulai proses pengecekan?';
      autoMessage = '⚙️ Teknisi mulai melakukan pengecekan menyeluruh pada perangkat Anda.';
    } else if (targetStatus === 'In Repair') {
      message = 'Langsung mulai perbaikan?';
      autoMessage = '🔧 Perangkat Anda sedang dalam proses perbaikan oleh teknisi.';
    } else if (targetStatus === 'Waiting Sparepart') {
      if (!ticket.techNotes) {
        setReportModal({ isOpen: true, ticketId: ticket.id, techNotes: '', isEditMode: false, parts: ticket.neededSpareparts || [] });
        return;
      }
      message = 'Ubah ke status Menunggu Sparepart / ACC?';
      autoMessage = '⏳ Tiket sedang dalam status menunggu persetujuan harga atau ketersediaan sparepart.';
    } else if (targetStatus === 'Approved - Ready to Repair') {
      message = 'Tandai biaya sudah disetujui dan siap dikerjakan?';
      autoMessage = '✅ Persetujuan biaya sudah dikonfirmasi. Perbaikan akan segera dimulai.';
    } else if (targetStatus === 'In Queue') {
      message = 'Kembalikan tiket ke Antrean Masuk?';
      autoMessage = 'Tiket dikembalikan ke antrean pengecekan.';
    }

    setConfirmModal({ isOpen: true, ticketId, action: targetStatus, message, autoMessage, silent });
  };

  const getPreviousStatus = (status: string) => {
    if (status === 'On Check') return 'In Queue';
    if (status === 'Approved - Ready to Repair') return 'On Check';
    if (status === 'Waiting Sparepart') return 'On Check';
    if (status === 'In Repair') return 'Approved - Ready to Repair';
    // Sekarang 'On Check' -> 'Completed' langsung (Lapor Diagnosa/Langsung
    // Perbaiki/Void/Part Discontinued semua lewat situ) buat mayoritas tiket —
    // 'In Repair' cuma jalur pengecualian sparepart yang lebih jarang. Mundur ke
    // 'On Check' aman buat dua-duanya (nggak ada data yang hilang, teknisi
    // tinggal pencet ulang tombol yang sesuai).
    if (status === 'Completed' || status === 'Void') return 'On Check';
    return null;
  };

  const getDaysOpen = (ticket: any): number => {
    if (!ticket.createdAt) return 0;
    const ms = ticket.createdAt.toDate ? ticket.createdAt.toDate().getTime() : new Date(ticket.createdAt).getTime();
    if (isNaN(ms)) return 0;
    return Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24));
  };

  const getUrgencyScore = (ticket: any): number => {
    const days = getDaysOpen(ticket);
    if (days >= 6) return 3;
    if (days >= 3) return 2;
    return 1;
  };

  const getAgeBadge = (ticket: any) => {
    const days = getDaysOpen(ticket);
    if (days >= 6) return {
      label: 'Overdue',
      days,
      cls: 'bg-red-50 text-red-600 border-red-200',
    };
    if (days >= 3) return {
      label: 'Perlu Perhatian',
      days,
      cls: 'bg-amber-50 text-amber-600 border-amber-200',
    };
    return {
      label: 'Baru',
      days,
      cls: 'bg-emerald-50 text-emerald-600 border-emerald-200',
    };
  };

  const sortByPriority = (arr: any[]) =>
    [...arr].sort((a, b) => {
      const aUnread = isUnreadHandoffFor(a, 'TECH') ? 1 : 0;
      const bUnread = isUnreadHandoffFor(b, 'TECH') ? 1 : 0;
      if (aUnread !== bUnread) return bUnread - aUnread;
      if (aUnread && bUnread) {
        const hDiff = handoffTimestampMs(b.lastHandoffAt) - handoffTimestampMs(a.lastHandoffAt);
        if (hDiff !== 0) return hDiff;
      }
      const urgencyDiff = getUrgencyScore(b) - getUrgencyScore(a);
      if (urgencyDiff !== 0) return urgencyDiff;
      // Unit Dalam Negeri (DN) diutamakan di atas Luar Negeri (LN) buat urgensi & prioritas yang sama.
      const score = (t: any) => (t.isWarranty ? 2 : 0) + (t.isPriority ? 1 : 0) + (t.unitOrigin === 'LN' ? -0.5 : 0);
      return score(b) - score(a);
    });

  // Perbarui jam berjalan SLA tiap 1 menit tanpa re-fetch Firestore
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const getSLAInfo = (ticket: any) => {
    const toMs = (ts: any): number | null => {
      if (!ts) return null;
      if (ts.toDate) return ts.toDate().getTime();
      const d = new Date(ts);
      return isNaN(d.getTime()) ? null : d.getTime();
    };
    const fmtHours = (h: number) => {
      if (h < 1) return `${Math.max(1, Math.floor(h * 60))}m`;
      if (h < 24) return `${Math.floor(h)}j`;
      const days = Math.floor(h / 24);
      const rem = Math.floor(h % 24);
      return rem > 0 ? `${days}h ${rem}j` : `${days}h`;
    };
    const fmtDeadline = (ms: number) => {
      const d = new Date(ms);
      const nowD = new Date(nowMs);
      const dayKey = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
      const hm = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
      const tom = new Date(nowMs + 86_400_000);
      if (dayKey(d) === dayKey(nowD)) return `Hari ini ${hm}`;
      if (dayKey(d) === dayKey(tom)) return `Besok ${hm}`;
      return `${d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' })} ${hm}`;
    };
    const colorTotal = (h: number | null) =>
      h === null ? '' : h < 24 ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : h < 48 ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-red-50 text-red-600 border-red-100';
    const colorTech = (h: number | null) =>
      h === null ? '' : h < 8 ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : h < 24 ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-red-50 text-red-600 border-red-100';

    const createdMs = toMs(ticket.createdAt);
    const techMs = toMs(ticket.techQueuedAt) || toMs(ticket.assignedAt);
    // Selaras dengan slaCheck.ts: kurangi waktu tunggu keputusan customer (waitingApprovalMs + durasi berjalan).
    const committedWaitMs = ticket.waitingApprovalMs || 0;
    const approvalStart = ticket.status === 'Waiting Approval' ? toMs(ticket.waitingApprovalStartedAt) : null;
    const waitMs = committedWaitMs + (approvalStart ? Math.max(0, nowMs - approvalStart) : 0);

    const totalHrs = createdMs ? Math.max(0, nowMs - createdMs - waitMs) / 3600000 : null;
    const techHrs = techMs ? Math.max(0, nowMs - techMs - waitMs) / 3600000 : null;
    const isDone = SLA_DONE_STATUSES.includes(ticket.status);
    const isPaused = ticket.status === 'Waiting Approval';

    const techDeadlineMs = techMs !== null ? techMs + 24 * 3600000 + waitMs : null;
    const totalDeadlineMs = createdMs !== null ? createdMs + 48 * 3600000 + waitMs : null;
    const targetDeadlineMs =
      techDeadlineMs !== null && totalDeadlineMs !== null
        ? Math.min(techDeadlineMs, totalDeadlineMs)
        : (techDeadlineMs ?? totalDeadlineMs);
    const remainingHrs = targetDeadlineMs !== null ? (targetDeadlineMs - nowMs) / 3600000 : null;

    const total = totalHrs !== null ? fmtHours(totalHrs) : null;
    const tech = techHrs !== null ? fmtHours(techHrs) : null;
    const elapsedLabel = tech && total ? `Teknisi ${tech} · Total ${total}` : total ? `Total ${total}` : tech ? `Teknisi ${tech}` : '';

    let targetLabel = '';
    let barClass = 'bg-slate-50 text-slate-600 border-slate-200';
    let targetBadgeClass = 'bg-slate-100 text-slate-600 border-slate-200';
    const deadlineText = targetDeadlineMs ? fmtDeadline(targetDeadlineMs) : '';

    if (isDone) {
      targetLabel = '✓ Selesai';
      barClass = 'bg-emerald-50/60 text-emerald-700 border-emerald-200/80';
      targetBadgeClass = barClass;
    } else if (isPaused) {
      targetLabel = 'Dijeda (Tunggu ACC)';
      barClass = 'bg-amber-50/70 text-amber-800 border-amber-200';
      targetBadgeClass = barClass;
    } else if (remainingHrs !== null) {
      if (remainingHrs <= 0) {
        targetLabel = `Lewat ${fmtHours(-remainingHrs)} · ${deadlineText}`;
        barClass = 'bg-rose-50 text-rose-700 border-rose-200';
      } else if (remainingHrs <= 6) {
        targetLabel = `Sisa ${fmtHours(remainingHrs)} · ${deadlineText}`;
        barClass = 'bg-amber-50 text-amber-800 border-amber-200';
      } else {
        targetLabel = `Sisa ${fmtHours(remainingHrs)} · ${deadlineText}`;
        barClass = 'bg-emerald-50/70 text-emerald-700 border-emerald-200/80';
      }
      targetBadgeClass = barClass;
    }

    const tooltip = isDone
      ? `Tiket sudah selesai (${elapsedLabel})`
      : isPaused
      ? `Timer SLA dijeda menunggu persetujuan harga pelanggan (${elapsedLabel})`
      : deadlineText
      ? `${elapsedLabel} | Target wajib selesai sebelum SLA: ${deadlineText} (24j fase teknisi / 48j total, di luar waktu ACC customer)`
      : elapsedLabel;

    return {
      show: Boolean(elapsedLabel),
      total,
      tech,
      totalClass: colorTotal(totalHrs),
      techClass: colorTech(techHrs),
      elapsedLabel,
      targetLabel,
      barClass,
      targetBadgeClass,
      tooltip,
    };
  };

  const getQueueTimeMs = (ticket: any): number => {
    const ts = ticket.techQueuedAt || ticket.createdAt;
    if (!ts) return 0;
    const ms = ts.toDate ? ts.toDate().getTime() : new Date(ts).getTime();
    return isNaN(ms) ? 0 : ms;
  };

  // Timer "waktu pengecekan" — dari saat diambil (assignedAt) sampai fase On Check
  // berakhir (checkPhaseEndedAt, ditulis pas Lapor Diagnosa/Langsung Perbaiki/Void).
  // Kalau belum berakhir, durasinya jalan terus (dihitung ulang tiap render).
  const getCheckPhaseInfo = (ticket: any) => {
    if (!ticket.assignedAt) return null;
    const toMs = (ts: any): number | null => {
      if (!ts) return null;
      if (ts.toDate) return ts.toDate().getTime();
      const d = new Date(ts);
      return isNaN(d.getTime()) ? null : d.getTime();
    };
    const startMs = toMs(ticket.assignedAt);
    if (!startMs) return null;
    const isFinal = !!ticket.checkPhaseEndedAt;
    const endMs = isFinal ? toMs(ticket.checkPhaseEndedAt) : Date.now();
    if (!endMs) return null;
    const h = (endMs - startMs) / 3600000;
    const fmt = (hrs: number) => {
      if (hrs < 1) return `${Math.max(0, Math.floor(hrs * 60))}m`;
      if (hrs < 24) return `${Math.floor(hrs)}j`;
      const days = Math.floor(hrs / 24);
      const rem = Math.floor(hrs % 24);
      return rem > 0 ? `${days}h ${rem}j` : `${days}h`;
    };
    const cls = isFinal
      ? 'bg-slate-100 text-slate-600 border-slate-200'
      : h < 1 ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : h < 4 ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-red-50 text-red-600 border-red-100';
    return { label: fmt(h), cls, isFinal };
  };

  const getTimeLabel = (timestamp: any) => {
    if (!timestamp) return 'Baru';
    const timeMs = timestamp.toDate ? timestamp.toDate().getTime() : new Date(timestamp).getTime();
    const diffMins = Math.floor((Date.now() - timeMs) / 60000);
    if (diffMins < 0) return '0 mnt';
    if (diffMins < 60) return `${diffMins} mnt`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs} jam`;
    const days = Math.floor(diffHrs / 24);
    const remainHrs = diffHrs % 24;
    return remainHrs > 0 ? `${days}h ${remainHrs}j` : `${days} hari`;
  };

  // Kolom Papan Kerja Teknisi — memisahkan jelas:
  // 1) Antrean Masuk, 2) Sedang Dicek / Copot Part, 3) Menunggu Part/ACC,
  // 4) Siap Repair (ACC sudah masuk!), 5) Dioper ke Admin/ACC, 6) Selesai & Siap Pickup.
  const columns = [
    { id: 'In Queue', title: 'Antrean Masuk', statuses: ['In Queue'], icon: LayoutList, badge: 'bg-gray-100 text-gray-600', border: 'border-gray-200' },
    { id: 'On Check', title: 'Sedang Dicek', statuses: ['On Check', 'Cancel Perbaikan'], icon: Activity, badge: 'bg-blue-100 text-blue-700', border: 'border-blue-200' },
    { id: 'Waiting Sparepart', title: 'Menunggu Part', statuses: ['Waiting Sparepart'], icon: Clock, badge: 'bg-amber-100 text-amber-700', border: 'border-amber-200' },
    { id: 'In Repair', title: 'Siap Repair (ACC)', statuses: ['Approved - Ready to Repair', 'In Repair'], icon: Wrench, badge: 'bg-purple-100 text-purple-700', border: 'border-purple-200' },
    { id: 'Waiting Admin', title: 'Dioper · Tunggu Admin', statuses: ['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'], icon: Send, badge: 'bg-violet-100 text-violet-700', border: 'border-violet-200' },
    { id: 'Done', title: 'Selesai · Ke After Sales', statuses: ['Completed', 'Ready to Pickup', 'Ready to Ship'], icon: CheckCircle2, badge: 'bg-emerald-100 text-emerald-700', border: 'border-emerald-200' },
    { id: 'Void', title: 'Void', statuses: ['Void'], icon: Ban, badge: 'bg-slate-200 text-slate-800', border: 'border-slate-300' }
  ];

  const TECH_COLUMN_GUIDES: Record<string, ColumnGuide> = {
    'In Queue': {
      id: 'In Queue',
      title: 'Antrean Masuk',
      owner: 'Tim Teknisi (Urutan FIFO)',
      statuses: ['In Queue'],
      summary: 'Unit yang sudah diterima fisik di Service Center Pusat dan menunggu giliran diambil teknisi.',
      items: [
        { title: 'Ambil & Cek Sesuai Antrean (FIFO / Prioritas)', description: 'Klik Ambil & Cek pada unit terlama di antrean atau unit bertanda Garansi / Prioritas (batas maksimal 2 tiket pengecekan aktif per teknisi).' },
        { title: 'Request Ambil Duluan (Wajib ACC Admin)', description: 'Untuk memproses tiket di luar urutan antrean terlama, klik Request Ambil Duluan di kartu/baris (atau popup Proses) agar disetujui Admin.' },
      ],
    },
    'On Check': {
      id: 'On Check',
      title: 'Sedang Dicek',
      owner: 'Teknisi Pemegang Tiket',
      statuses: ['On Check', 'Cancel Perbaikan'],
      summary: 'Tahap pemeriksaan kerusakan unit serta penanganan unit batal perbaikan.',
      items: [
        { title: 'Pengecekan Unit (On Check)', description: 'Setelah cek, buka Proses dan pilih hasil: 1) Selesai · Lempar After Sales (garansi/tanpa biaya), 2) Lapor Diagnosa (Butuh Harga), 3) Butuh Sparepart, atau 4) Tidak Bisa Diperbaiki (Void / Part Habis).' },
        { title: 'Copot Part Pembatalan (Cancel Perbaikan)', description: 'Jika perbaikan dibatalkan setelah part terpasang, lepas sparepart terpasang dan rakit ulang unit, lalu konfirmasi Part Dicopot.' },
      ],
    },
    'Waiting Sparepart': {
      id: 'Waiting Sparepart',
      title: 'Menunggu Part',
      owner: 'Warehouse & Admin / After Sales',
      statuses: ['Waiting Sparepart'],
      summary: 'Perbaikan ditahan sementara menunggu stok sparepart dari Gudang dan/atau konfirmasi biaya pelanggan.',
      items: [
        { title: 'Menunggu Konfirmasi Gudang / Stok Part', description: 'Tag sparepart yang dibutuhkan akan dicek ketersediaannya oleh tim Warehouse.' },
        { title: 'Menunggu Pengajuan & ACC Biaya', description: 'Begitu part siap DAN pelanggan menyetujui biaya, tiket otomatis berpindah ke kolom Siap Repair (ACC).' },
      ],
    },
    'In Repair': {
      id: 'In Repair',
      title: 'Siap Repair (ACC)',
      owner: 'Teknisi Pemegang Tiket',
      statuses: ['Approved - Ready to Repair', 'In Repair', 'Waiting Sparepart (ACC)'],
      summary: 'Unit yang biayanya sudah disetujui pelanggan (ACC) dan sparepartnya siap dikerjakan.',
      items: [
        { title: 'Biaya ACC — Mulai Perbaikan', description: 'Untuk kartu berlabel Biaya ACC · Siap Repair, klik Proses → Mulai Perbaikan.' },
        { title: 'Sedang Diperbaiki → Selesai Lulus QC', description: 'Setelah unit diperbaiki dan lulus QC, klik Proses → Selesai · Lempar After Sales (atau Tidak Bisa Diperbaiki jika ada kendala part).' },
      ],
    },
    'Waiting Admin': {
      id: 'Waiting Admin',
      title: 'Dioper · Tunggu Admin',
      owner: 'Admin / After Sales & Pelanggan',
      statuses: ['Waiting Pricing', 'Waiting Approval', 'Completed (Perlu Harga)'],
      summary: 'Tiket hasil diagnosa teknisi yang sedang menunggu proses harga atau persetujuan pelanggan.',
      items: [
        { title: 'Menunggu Pengajuan Harga (Needs Pricing)', description: 'Diagnosa teknisi sudah masuk ke After Sales; Admin sedang menyusun penawaran harga.' },
        { title: 'Menunggu ACC Pelanggan (Waiting Approval)', description: 'Penawaran harga sedang dikonfirmasi ke pelanggan. Jika disetujui, tiket masuk kembali ke Siap Repair (ACC) atau Selesai.' },
      ],
    },
    Done: {
      id: 'Done',
      title: 'Selesai · Ke After Sales',
      owner: 'After Sales (Pantau Teknisi)',
      statuses: ['Completed', 'Ready to Pickup', 'Ready to Ship'],
      summary: 'Hasil kerja teknisi sudah beres dan diteruskan ke tim After Sales untuk proses serah terima ke pelanggan.',
      items: [
        { title: 'Baru Selesai dari Teknisi (Completed)', description: 'Termasuk hasil Repair, Unit Aman, maupun Part Discontinued. Tim After Sales yang memilih Siap Diambil, Kirim ke Toko Asal, Tukar Baru, atau Arsip + Auto WA.' },
        { title: 'Sudah Siap Ambil / Siap Kirim (Ready)', description: 'After Sales telah memproses status akhir dan menghubungi pelanggan; tampil di sini hanya sebagai pemantauan teknisi.' },
      ],
    },
    Void: {
      id: 'Void',
      title: 'Void',
      owner: 'Teknisi → After Sales',
      statuses: ['Void'],
      summary: 'Unit yang diperiksa dan ditandai Void (tidak dilakukan perbaikan / bebas biaya), dipisahkan agar tidak bercampur dengan unit selesai perbaikan.',
      items: [
        { title: 'Seret ke Kolom Void atau Pilih dari Proses', description: 'Saat unit ditandai Void, wajib mengisi alasan agar jelas bagi After Sales.' },
        { title: 'Tindak Lanjut After Sales', description: 'Tim After Sales memproses pengembalian unit (Siap Diambil / Kirim ke Toko Asal / Arsip) ke pelanggan.' },
      ],
    },
  };

  const isVoidTechTicket = (t: any): boolean =>
    t.status === 'Void' || (!!t.voidCheck && ['Completed', 'Ready to Pickup', 'Ready to Ship'].includes(t.status));

  const isTicketInTechColumn = (t: any, colId: string): boolean => {
    if (colId === 'In Queue') return t.status === 'In Queue';
    if (colId === 'On Check') return ['On Check', 'Cancel Perbaikan'].includes(t.status);
    if (colId === 'Waiting Sparepart') {
      return (t.status === 'Waiting Sparepart' && !isTechReadyForRepair(t))
        || (t.status === 'Approved - Ready to Repair' && !!t.partApprovalPending);
    }
    if (colId === 'In Repair') {
      return t.status === 'In Repair'
        || (t.status === 'Approved - Ready to Repair' && !t.partApprovalPending)
        || (t.status === 'Waiting Sparepart' && isTechReadyForRepair(t));
    }
    if (colId === 'Waiting Admin') return !isVoidTechTicket(t) && isTechWaitingAdminTicket(t);
    if (colId === 'Void') return isVoidTechTicket(t);
    if (colId === 'Done') return !isVoidTechTicket(t) && ['Completed', 'Ready to Pickup', 'Ready to Ship'].includes(t.status) && !isTechWaitingAdminTicket(t);
    return false;
  };

  const getStatusBadge = (status: string, t?: any) => {
    const col = t ? columns.find(c => isTicketInTechColumn(t, c.id)) : columns.find(c => c.statuses.includes(status));
    return col ? `${col.badge} ${col.border}` : 'bg-gray-100 text-gray-500 border-gray-200';
  };

  const brandScopedTechTickets = useMemo(
    () => tickets.filter(t => {
      if (['Consultation', 'Awaiting Device', 'In Transit to Center', 'Closed', 'Cancelled'].includes(t.status)) return false;
      if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
      return true;
    }),
    [tickets, activeBrandFilter]
  );

  const baseActiveTechTickets = useMemo(() => {
    if (!dateFilter) return brandScopedTechTickets;
    return brandScopedTechTickets.filter(t => {
      if (!dateFilter.includePreService && PRE_PHYSICAL_STATUSES.has(String(t.status || ''))) return false;
      const dayKey = toLocalDateKey(ticketTimestampMs(t.createdAt || t.updatedAt));
      if (!dayKey) return false;
      return dateFilter.key.length === 7 ? dayKey.startsWith(`${dateFilter.key}-`) : dayKey === dateFilter.key;
    });
  }, [brandScopedTechTickets, dateFilter]);

  // Tiket teknisi lain tetap tampil (view-only) — focusFilter memudahkan melihat apa yang perlu ditangani sekarang.
  const filteredTickets = useMemo(() => {
    return baseActiveTechTickets.filter(t => {
      if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
      if (onlyUnreadFilter && !(t.unreadAdmin || t.waitingReply || t.lastMessageSender === 'customer')) return false;
      if (focusFilter === 'NEEDS_ME') {
        const h = getTechHandoff(t, agent.email);
        const takeable = t.status === 'In Queue' && !t.agentEmail && (t.isPriority || t.requestTakeBy === agent.email || t.id);
        if (!h.actionNeeded && !takeable) return false;
      }
      if (focusFilter === 'APPROVED_READY' && !isTechReadyForRepair(t)) return false;
      if (viewMode === 'list' && statusFilter !== 'All') {
        if (!isTicketInTechColumn(t, statusFilter)) return false;
      }
      if (!deferredSearch.trim()) return true;
      const q = deferredSearch.toLowerCase().trim();
      const qNoDash = q.replace(/-/g, '');
      const inv = (t.invoiceNumber || '').toLowerCase();
      return (
        t.id.toLowerCase().includes(q) ||
        (inv && (inv.includes(q) || (qNoDash && inv.replace(/-/g, '').includes(qNoDash)))) ||
        t.linkedOrderId?.toLowerCase().includes(q) ||
        t.orderId?.toLowerCase().includes(q) ||
        t.snReference?.orderId?.toLowerCase().includes(q) ||
        t.userName?.toLowerCase().includes(q) ||
        t.productName?.toLowerCase().includes(q) ||
        t.serialNumber?.toLowerCase().includes(q) ||
        t.snReference?.sn?.toLowerCase().includes(q)
      );
    });
  }, [baseActiveTechTickets, activeBrandFilter, onlyUnreadFilter, focusFilter, viewMode, statusFilter, deferredSearch, agent.email]);

  const sortedListTickets = useMemo(() => {
    return [...filteredTickets].sort((a, b) => (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0));
  }, [filteredTickets]);

  const columnTicketsMap = useMemo(() => {
    const map: Record<string, any[]> = {};
    columns.forEach(col => {
      const colItems = sortedListTickets.filter(t => isTicketInTechColumn(t, col.id));
      map[col.id] = col.id === 'In Queue'
        ? [...colItems].sort((a, b) => queueSortAsc ? getQueueTimeMs(a) - getQueueTimeMs(b) : getQueueTimeMs(b) - getQueueTimeMs(a))
        : sortByPriority(colItems);
    });
    return map;
  }, [sortedListTickets, queueSortAsc]);

  const totalPages = Math.ceil(sortedListTickets.length / itemsPerPage) || 1;
  const paginatedTickets = useMemo(() => {
    return sortedListTickets.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);
  }, [sortedListTickets, currentPage, itemsPerPage]);

  // Tiket antrean terlama yang belum dipegang siapa pun (dan nggak lagi di-request
  // teknisi lain) — cuma ini (plus prioritas / yang di-ACC buat kita) yang boleh diambil.
  const myAgentIdentity = agent?.email || agent?.uid || '';
  const isReservedForOther = (t: any) =>
    !!t.requestTakeBy && t.requestTakeBy !== myAgentIdentity && ['Pending', 'Approved'].includes(t.requestTakeStatus);
  const oldestQueueTicketId = useMemo(() => tickets
    .filter(t => t.status === 'In Queue' && !t.agentEmail && !isReservedForOther(t))
    .sort((a, b) => (a.createdAt?.toMillis() || 0) - (b.createdAt?.toMillis() || 0))[0]?.id,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tickets, myAgentIdentity]);
  const isTechSupervisor = canOverrideTechOwnership(agent);
  const canTakeNow = (t: any) => {
    if (t.status !== 'In Queue' || t.agentEmail) return false;
    if (isTechSupervisor) return true;
    const approvedForMe = t.requestTakeBy === myAgentIdentity && t.requestTakeStatus === 'Approved';
    if (approvedForMe) return true;
    if (isReservedForOther(t)) return false;
    return t.id === oldestQueueTicketId || !!t.isPriority;
  };

  // Satu tombol "Proses" bersih pada kartu (membuka panel aksi & detail lengkap),
  // kecuali Antrean Masuk yang langsung menampilkan aksi klaim FIFO / Request Ambil Duluan.
  const renderActionButtons = (ticket: any, isCompact = false, isComfort = comfortMode) => {
    const isMine = ticket.agentEmail === myAgentIdentity;
    const isUnassigned = !ticket.agentEmail;
    const handoff = getTechHandoff(ticket, myAgentIdentity);
    const padClass = isCompact ? 'py-1.5 px-3 rounded-lg text-[11px]' : isComfort ? 'py-2.5 px-4 rounded-xl text-xs sm:text-sm' : 'py-2 px-3.5 rounded-xl text-xs';

    if (ticket.status === 'In Queue' && isUnassigned) {
      const approvedForMe = ticket.requestTakeBy === myAgentIdentity && ticket.requestTakeStatus === 'Approved';
      const hasPendingRequest = ticket.requestTakeBy === myAgentIdentity && ticket.requestTakeStatus === 'Pending';
      const isRequestedByOther = !!ticket.requestTakeBy && ticket.requestTakeBy !== myAgentIdentity && ticket.requestTakeStatus === 'Pending';

      if (canTakeNow(ticket)) {
        return (
          <div className={`flex items-center gap-1.5 ${isCompact ? 'justify-end' : 'w-full'}`}>
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); assignToMe(ticket.id); }}
              className={`bg-black hover:bg-gray-800 text-white font-bold transition active:scale-95 ${padClass} ${isCompact ? '' : 'flex-1'}`}
            >
              {approvedForMe ? 'Ambil (ACC)' : 'Ambil & Cek'}
            </button>
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDetailTicket(ticket); }}
              className={`bg-white border border-gray-200 hover:border-black text-gray-700 font-bold transition ${padClass}`}
            >
              Detail
            </button>
          </div>
        );
      }

      if (hasPendingRequest) {
        return (
          <div className={`flex items-center gap-1.5 ${isCompact ? 'justify-end' : 'w-full'}`}>
            <button
              type="button"
              disabled
              className={`bg-cyan-50 border border-cyan-200 text-cyan-700 font-bold cursor-not-allowed truncate ${padClass} ${isCompact ? '' : 'flex-1'}`}
            >
              Menunggu ACC Admin
            </button>
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDetailTicket(ticket); }}
              className={`bg-white border border-gray-200 hover:border-black text-gray-700 font-bold transition shrink-0 ${padClass}`}
            >
              Detail
            </button>
          </div>
        );
      }

      if (isRequestedByOther) {
        return (
          <div className={`flex items-center gap-1.5 ${isCompact ? 'justify-end' : 'w-full'}`}>
            <button
              type="button"
              disabled
              className={`bg-orange-50 border border-orange-200 text-orange-600 font-bold cursor-not-allowed truncate ${padClass} ${isCompact ? '' : 'flex-1'}`}
            >
              Di-Request Teknisi Lain
            </button>
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDetailTicket(ticket); }}
              className={`bg-white border border-gray-200 hover:border-black text-gray-700 font-bold transition shrink-0 ${padClass}`}
            >
              Detail
            </button>
          </div>
        );
      }

      return (
        <div className={`flex items-center gap-1.5 ${isCompact ? 'justify-end' : 'w-full'}`}>
          <button
            type="button"
            disabled={requestingTakeId === ticket.id}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); requestTakeTicket(ticket.id); }}
            className={`bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold transition active:scale-95 disabled:opacity-60 truncate ${padClass} ${isCompact ? '' : 'flex-1'}`}
          >
            {requestingTakeId === ticket.id ? 'Mengirim...' : 'Request Ambil Duluan'}
          </button>
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDetailTicket(ticket); }}
            className={`bg-white border border-gray-200 hover:border-black text-gray-700 font-bold transition shrink-0 ${padClass}`}
          >
            Detail
          </button>
        </div>
      );
    }

    if (ticket.status === 'In Repair' && (isMine || isTechSupervisor) && ticket.ticketType === 'INTERNAL_STOCK_REPAIR') {
      return (
        <button
          type="button"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setVerdictModal({ isOpen: true, ticket }); setSelectedDifficulty(null); }}
          className={`bg-emerald-600 hover:bg-emerald-700 text-white font-bold transition ${padClass} ${isCompact ? '' : 'w-full'}`}
        >
          Proses Hasil Stok &rarr;
        </button>
      );
    }

    const ctaTone = handoff.actionNeeded && (isMine || ticket.status === 'Cancel Perbaikan' || ticket.status === 'Approved - Ready to Repair')
      ? 'bg-gray-900 hover:bg-black text-white shadow-xs'
      : 'bg-white border border-gray-300 hover:border-black text-gray-800';
    const canQuickFinish = (isMine || isTechSupervisor) && ['On Check', 'Approved - Ready to Repair', 'In Repair'].includes(ticket.status);

    return (
      <div className={`flex items-center gap-1.5 ${isCompact ? 'justify-end' : 'w-full'}`}>
        {canQuickFinish && (
          <button
            type="button"
            title="Selesaikan Cepat 1-Tap → Completed"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              executeTechQuickFinish({
                ticket,
                agent,
                preset: ticket.isWarranty || ticket.isWarrantyClaim ? 'WARRANTY' : 'NORMAL',
              });
            }}
            className={`bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-center gap-1 transition active:scale-95 shrink-0 ${padClass}`}
          >
            <CheckCircle2 size={isComfort ? 15 : 13} />
            <span>Beres</span>
          </button>
        )}
        <button
          type="button"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setProcessTicket(ticket); }}
          className={`font-bold flex items-center justify-center gap-1.5 transition active:scale-95 ${ctaTone} ${padClass} ${isCompact ? '' : 'flex-1'}`}
        >
          <span>Proses</span>
          <ChevronRight size={isComfort ? 16 : 13} />
        </button>
      </div>
    );
  };

  return (
    <div className={viewMode === 'desk' ? 'h-full flex flex-col bg-white overflow-hidden' : 'p-10 max-md:p-0 h-full flex flex-col bg-[#F8FAFC]'}>
      {/* MODAL KONFIRMASI STATUS */}
      {confirmModal.isOpen && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl relative">
            <button aria-label="Tutup" onClick={() => setConfirmModal({isOpen: false, ticketId: '', action: '', message: '', autoMessage: ''})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-black text-white rounded-full flex items-center justify-center mx-auto mb-4"><Activity size={32}/></div>
            <h3 className="text-xl font-bold mb-2 uppercase tracking-widest text-center text-black">Update Status</h3>
            <p className="text-gray-500 mb-8 text-sm text-center">{confirmModal.message}</p>
            <div className="flex gap-3">
               <button onClick={() => setConfirmModal({isOpen: false, ticketId: '', action: '', message: '', autoMessage: ''})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-xs font-bold rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={executeStatusUpdate} className="flex-1 py-3.5 bg-black text-white text-xs font-bold rounded-xl hover:bg-gray-800 transition">Lanjutkan</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL BUTUH SPAREPART KE ADMIN / EDIT CATATAN */}
      {reportModal.isOpen && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-md w-full shadow-2xl relative">
            <button aria-label="Tutup" onClick={() => setReportModal({isOpen: false, ticketId: '', techNotes: '', isEditMode: false, parts: []})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-orange-50 text-orange-600 rounded-full flex items-center justify-center mx-auto mb-4"><Package size={32}/></div>
            <h3 className="text-xl font-bold mb-2 uppercase tracking-widest text-center text-black">{reportModal.isEditMode ? 'Edit Catatan Teknisi' : 'Butuh Sparepart'}</h3>
            <p className="text-gray-500 mb-6 text-sm text-center">{reportModal.isEditMode ? 'Ubah atau kosongkan catatan lalu simpan.' : 'Unit belum bisa dibenerin sekarang — tulis sparepart yang dibutuhkan untuk dibaca Admin.'}</p>

            <div className="space-y-4 mb-8">
              <div>
                <label className="text-xs font-bold text-gray-400 mb-2 block">Catatan Teknisi / Sparepart</label>
                <textarea
                  rows={4}
                  placeholder="Contoh: Baterai kembung, butuh ganti unit Baterai..."
                  value={reportModal.techNotes}
                  onChange={(e) => setReportModal({...reportModal, techNotes: e.target.value})}
                  className="w-full px-5 py-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black resize-none transition"
                ></textarea>
              </div>
              <div>
                <label className="text-xs font-bold text-gray-400 mb-2 block">Tag Sparepart (Opsional)</label>
                <SparepartTagPicker
                  tags={reportModal.parts}
                  onChange={(parts) => setReportModal({ ...reportModal, parts })}
                  spareparts={sparepartList}
                />
              </div>
            </div>

            <div className="flex gap-3">
               <button onClick={() => setReportModal({isOpen: false, ticketId: '', techNotes: '', isEditMode: false, parts: []})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-xs font-bold rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={submitTechReport} disabled={!reportModal.isEditMode && !reportModal.techNotes.trim()} className="flex-1 py-3.5 bg-blue-600 text-white text-xs font-bold rounded-xl hover:bg-blue-700 transition disabled:opacity-50">{reportModal.isEditMode ? 'Simpan Perubahan' : 'Kirim ke Admin'}</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL VERDICT INTERNAL REPAIR */}
      {verdictModal.isOpen && verdictModal.ticket && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl relative">
            <button aria-label="Tutup" onClick={() => { setVerdictModal({ isOpen: false, ticket: null }); setSelectedDifficulty(null); }} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4"><Wrench size={32}/></div>
            <h3 className="text-xl font-bold mb-1 uppercase tracking-widest text-center text-black">Hasil Repair</h3>
            <p className="text-gray-500 mb-1 text-sm text-center">Tiket Stok Internal</p>
            <p className="text-xs font-bold text-center text-gray-400 mb-6">{verdictModal.ticket.snReference?.sn || verdictModal.ticket.serialNumber}</p>

            <div className="mb-6">
              <span className="text-xs font-bold text-gray-500 mb-2 block">Kategori Kesulitan</span>
              <div className="grid grid-cols-3 gap-2">
                {DIFFICULTY_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSelectedDifficulty(opt.value)}
                    className={`py-2.5 rounded-xl text-xs font-bold border-2 transition ${selectedDifficulty === opt.value ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}
                  >
                    {opt.value} · {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3 mb-6">
              <button
                onClick={() => handleInternalRepairVerdict('REPAIRED')}
                disabled={submittingVerdict || !selectedDifficulty}
                className="w-full py-4 bg-green-50 border-2 border-green-200 text-green-700 font-bold text-sm uppercase tracking-widest rounded-2xl hover:bg-green-100 hover:border-green-400 transition disabled:opacity-50 flex flex-col items-center justify-center gap-1"
              >
                <span className="flex items-center gap-2">
                  ✅ Berhasil Diperbaiki
                  <span className="text-[10px] font-bold normal-case tracking-normal text-green-500">→ kembali ke stok</span>
                </span>
                <span className="text-[10px] font-bold normal-case tracking-normal text-green-600 opacity-75">
                  Unit akan dikembalikan ke inventory
                </span>
              </button>
              <button
                onClick={() => handleInternalRepairVerdict('WRITTEN_OFF')}
                disabled={submittingVerdict || !selectedDifficulty}
                className="w-full py-4 bg-gray-800 border-2 border-gray-700 text-white font-bold text-sm uppercase tracking-widest rounded-2xl hover:bg-gray-900 transition disabled:opacity-50 flex flex-col items-center justify-center gap-1"
              >
                <span className="flex items-center gap-2">
                  ❌ Tidak Dapat Diperbaiki
                  <span className="text-[10px] font-bold normal-case tracking-normal text-gray-400">→ antrean RMA</span>
                </span>
                <span className="text-[10px] font-bold normal-case tracking-normal text-gray-400 opacity-75">
                  Unit akan masuk antrean RMA
                </span>
              </button>
            </div>
            {/* Sparepart Digunakan */}
            <div className="mb-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-gray-500">Sparepart Digunakan</span>
                <button
                  type="button"
                  onClick={() => setShowSparepartPicker(v => !v)}
                  className="text-xs font-bold text-blue-600 hover:text-blue-800 transition"
                >
                  {showSparepartPicker ? '− Tutup' : '+ Tambah'}
                </button>
              </div>

              {showSparepartPicker && (
                <div className="flex gap-2 mb-2">
                  <select
                    value={selectedSparepartId}
                    onChange={e => { setSelectedSparepartId(e.target.value); setSparepartQty(1); }}
                    className="flex-1 px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-[11px] font-semibold focus:outline-none focus:border-black transition"
                  >
                    <option value="">Pilih sparepart...</option>
                    {sparepartList.map(sp => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name}{sp.brand ? ` (${sp.brand})` : ''} — stok: {sp.unlimitedStock ? 'Unlimited' : (sp.stock ?? 0)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={sparepartList.find(s => s.id === selectedSparepartId)?.unlimitedStock ? undefined : (sparepartList.find(s => s.id === selectedSparepartId)?.stock ?? 1)}
                    value={sparepartQty}
                    onChange={e => setSparepartQty(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-16 px-2 py-2 bg-gray-50 border border-gray-200 rounded-xl text-[11px] font-semibold text-center focus:outline-none focus:border-black transition"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!selectedSparepartId) return;
                      const sp = sparepartList.find(s => s.id === selectedSparepartId);
                      if (!sp) return;
                      setUsedSpareparts(prev => {
                        const existing = prev.find(p => p.id === selectedSparepartId);
                        if (existing) {
                          return prev.map(p => p.id === selectedSparepartId ? { ...p, qty: p.qty + sparepartQty } : p);
                        }
                        return [...prev, { id: sp.id, name: sp.name, qty: sparepartQty }];
                      });
                      setSelectedSparepartId('');
                      setSparepartQty(1);
                      setShowSparepartPicker(false);
                    }}
                    className="px-3 py-2 bg-black text-white text-xs font-bold rounded-xl hover:bg-gray-800 transition"
                  >
                    OK
                  </button>
                </div>
              )}

              {usedSpareparts.length > 0 ? (
                <ul className="space-y-1">
                  {usedSpareparts.map(item => (
                    <li key={item.id} className="flex items-center justify-between bg-gray-50 border border-gray-100 rounded-lg px-3 py-1.5">
                      <span className="text-[11px] font-semibold text-gray-700">{item.name} <span className="text-gray-400">× {item.qty}</span></span>
                      <button aria-label="Tutup"
                        type="button"
                        onClick={() => setUsedSpareparts(prev => prev.filter(p => p.id !== item.id))}
                        className="text-gray-300 hover:text-red-500 transition ml-2"
                      >
                        <X size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[10px] text-gray-300 font-medium italic">Belum ada sparepart ditambahkan.</p>
              )}
            </div>

            <button onClick={() => { setVerdictModal({ isOpen: false, ticket: null }); setSelectedDifficulty(null); }} className="w-full py-3 bg-gray-100 text-gray-600 text-xs font-bold rounded-xl hover:bg-gray-200 transition">Batal</button>
          </div>
        </div>
      )}

      <TechOutcomeModal
        isOpen={techOutcomeModal.isOpen}
        ticket={techOutcomeModal.ticket}
        initialMode={techOutcomeModal.mode}
        agent={agent}
        spareparts={sparepartList}
        allowSnEdit={true}
        onClose={() => setTechOutcomeModal({ isOpen: false, ticket: null, mode: 'REPAIR' })}
      />

      <TicketByDateModal
        isOpen={byDateModalOpen}
        onClose={() => setByDateModalOpen(false)}
        tickets={brandScopedTechTickets}
        activeSelection={dateFilter}
        onApplyDateFilter={setDateFilter}
        title="Filter Workspace Teknisi Berdasarkan Tanggal"
        subtitle="Klik tanggal yang aktif untuk memfilter unit aktif di papan/antrean teknisi."
      />

      {viewMode === 'desk' ? (
        <TechWorkbench
          agent={agent}
          activeBrandFilter={activeBrandFilter}
          onSwitchMode={setViewMode}
          dateFilter={dateFilter}
          onOpenByDate={() => setByDateModalOpen(true)}
          onClearDateFilter={() => setDateFilter(null)}
        />
      ) : (
        <>
      {/* HEADER HP: cari + filter, chat, lalu tab tahap */}
      <MobileSearchBar
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Cari ID, invoice, nama, unit..."
        activeFilters={dateFilter ? 1 : 0}
        onOpenFilters={() => setMobileFiltersOpen(true)}
      >
        <MobileChip
          icon={<Calendar size={15} />}
          label={dateFilter ? formatDateFilterLabel(dateFilter.key) : 'By Date'}
          tone={dateFilter ? 'active' : 'default'}
          onClick={() => setByDateModalOpen(true)}
        />
        {(() => {
          const unreadCount = tickets.filter(t => (t.unreadAdmin || t.waitingReply || t.lastMessageSender === 'customer') && !['Consultation', 'Awaiting Device', 'In Transit to Center', 'Closed', 'Cancelled'].includes(t.status)).length;
          return unreadCount > 0 ? <MobileChip label="Chat perlu respon" count={unreadCount} tone={onlyUnreadFilter ? 'active' : 'alert'} onClick={() => setOnlyUnreadFilter(v => !v)} /> : null;
        })()}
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

      {mobileFiltersOpen && (
        <MobileSheet title="Tampilan" onClose={() => setMobileFiltersOpen(false)}>
          <SheetField label="Tampilan">
            <SheetSegmented value={viewMode} onChange={(v) => setViewMode(v as ServiceViewMode)} options={[{ id: 'kanban', label: 'Papan' }, { id: 'list', label: 'Tabel' }, { id: 'desk', label: 'Flow Baru' }]} />
          </SheetField>
          <div className="divide-y divide-gray-100">
            <SheetToggle label="Mode Nyaman" hint="Tulisan dan tombol lebih besar" checked={comfortMode} onChange={toggleComfortMode} />
          </div>
        </MobileSheet>
      )}

      {/* HEADER COMPACT & ULTRA-MINIMALIS */}
      <header className="max-md:hidden mb-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div>
            <h1 className="text-xl font-bold text-black flex items-center gap-2.5">
              <Wrench size={18} className="text-blue-600"/> Area Kerja Teknisi
            </h1>
            <p className="text-sm text-gray-500">Antrean FIFO, diagnosa unit, dan status pengerjaan perbaikan.</p>
          </div>
          {viewMode === 'kanban' && (
            <div className="relative z-10 flex items-center gap-1 shrink-0 ml-2">
              <button aria-label="Geser kiri" type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(-1); }} title="Geser kiri" className="w-7 h-7 rounded-lg bg-white shadow-xs border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black hover:bg-gray-50 transition cursor-pointer">
                <ChevronLeft size={14}/>
              </button>
              <button aria-label="Geser kanan" type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(1); }} title="Geser kanan" className="w-7 h-7 rounded-lg bg-white shadow-xs border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black hover:bg-gray-50 transition cursor-pointer">
                <ChevronRight size={14}/>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Quick Filter Chat Belum Dibalas */}
          {(() => {
            const unreadCount = tickets.filter(t => (t.unreadAdmin || t.waitingReply || t.lastMessageSender === 'customer') && !['Consultation', 'Awaiting Device', 'In Transit to Center', 'Closed', 'Cancelled'].includes(t.status)).length;
            if (unreadCount === 0) return null;
            return (
              <button
                type="button"
                onClick={() => setOnlyUnreadFilter(v => !v)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 border ${onlyUnreadFilter ? 'bg-rose-600 text-white border-rose-600 shadow-xs' : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'}`}
              >
                <span className={`w-2 h-2 rounded-full ${onlyUnreadFilter ? 'bg-white' : 'bg-rose-500'}`} />
                <span>{unreadCount} Chat Perlu Respon</span>
              </button>
            );
          })()}

          <div className="bg-gray-100 p-1 rounded-xl inline-flex shadow-xs">
            <button onClick={() => setViewMode('kanban')} className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${viewMode === 'kanban' ? 'bg-white text-black shadow-xs' : 'text-gray-500 hover:text-black'}`}>
              <Kanban size={14}/> Papan
            </button>
            <button onClick={() => setViewMode('list')} className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${viewMode === 'list' ? 'bg-white text-black shadow-xs' : 'text-gray-500 hover:text-black'}`}>
              <LayoutList size={14}/> Tabel
            </button>
            <button
              type="button"
              onClick={() => setViewMode('desk')}
              className="px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 text-indigo-700 hover:bg-white/80"
              title="Ubah ke Meja Kerja Teknisi (Flow Baru)"
            >
              <Sparkles size={13} /> Flow Baru
            </button>
          </div>

          {/* BY DATE — Pop-up Kalender Filter Workspace Teknisi */}
          <button
            type="button"
            onClick={() => setByDateModalOpen(true)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border shrink-0 ${
              dateFilter
                ? 'bg-black text-white border-black shadow-xs'
                : 'bg-white text-gray-700 border-gray-200 hover:border-black'
            }`}
            title="Pilih tanggal / bulan unit aktif untuk difilter"
          >
            <Calendar size={14} className={dateFilter ? 'text-white/80' : 'text-gray-500'} />
            <span>{dateFilter ? formatDateFilterLabel(dateFilter.key) : 'By Date'}</span>
          </button>

          {/* [+] Mode Nyaman / Mata Minus toggle */}
          {viewMode === 'kanban' && (
            <button
              type="button"
              onClick={toggleComfortMode}
              title={comfortMode ? 'Matikan Mode Mata Minus / Nyaman' : 'Aktifkan Mode Mata Minus (Teks & tombol lebih besar, tanpa deskripsi panjang)'}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border shrink-0 ${
                comfortMode
                  ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
              }`}
            >
              <Glasses size={14} className={comfortMode ? 'text-white' : 'text-blue-600'} />
              <span>Mode Nyaman</span>
              <span className={`w-1.5 h-1.5 rounded-full ${comfortMode ? 'bg-emerald-300' : 'bg-gray-300'}`} />
            </button>
          )}

        </div>
      </header>

      {/* FILTER & SEARCH ROW (Focus Filters + Search) */}
      <div className={`mb-3 max-md:mb-0 max-md:bg-white max-md:px-3 max-md:pb-2 flex flex-col xl:flex-row justify-between items-start xl:items-center gap-2.5 transition-all ${viewMode === 'kanban' ? 'max-md:hidden' : ''}`}>
      {viewMode === 'kanban' && (() => {
          const needsMeCount = baseActiveTechTickets.filter(t => getTechHandoff(t, agent.email).actionNeeded).length;
          const approvedReadyCount = baseActiveTechTickets.filter(isTechReadyForRepair).length;
          return (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setFocusFilter('ALL')}
                className={`h-8 px-3 rounded-xl text-xs font-bold transition border ${focusFilter === 'ALL' ? 'bg-black text-white border-black' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'}`}
              >
                Semua ({baseActiveTechTickets.length})
              </button>
              <button
                type="button"
                onClick={() => setFocusFilter(f => f === 'NEEDS_ME' ? 'ALL' : 'NEEDS_ME')}
                className={`h-8 px-3 rounded-xl text-xs font-bold transition border flex items-center gap-1.5 ${focusFilter === 'NEEDS_ME' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-200 hover:border-blue-400'}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${focusFilter === 'NEEDS_ME' ? 'bg-white' : 'bg-blue-500'}`} />
                Perlu Aksi Saya ({needsMeCount})
              </button>
              <button
                type="button"
                onClick={() => setFocusFilter(f => f === 'APPROVED_READY' ? 'ALL' : 'APPROVED_READY')}
                className={`h-8 px-3 rounded-xl text-xs font-bold transition border flex items-center gap-1.5 ${focusFilter === 'APPROVED_READY' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100'}`}
              >
                <span>Biaya ACC · Siap Repair ({approvedReadyCount})</span>
              </button>
            </div>
          );
        })()}
        {viewMode === 'list' && (
          <div className="flex gap-1.5 overflow-x-auto w-full xl:w-auto pb-1 custom-scrollbar">
            <button onClick={() => setStatusFilter('All')} className={`px-3 py-1.5 rounded-xl text-xs font-bold flex-shrink-0 transition-colors border ${statusFilter === 'All' ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
              Semua Tiket
            </button>
            {columns.map(col => (
              <button key={col.id} onClick={() => setStatusFilter(col.id)} className={`px-3 py-1.5 rounded-xl text-xs font-bold flex-shrink-0 flex items-center gap-1.5 transition-colors border ${statusFilter === col.id ? col.badge.replace('bg-', 'bg-').replace('text-', 'text-') + ' border-transparent' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
                <col.icon size={12}/> {col.title}
              </button>
            ))}
          </div>
        )}

        <div className="max-md:hidden flex items-center gap-2 w-full xl:w-auto justify-end shrink-0">
          {dateFilter && (
            <button
              type="button"
              onClick={() => setDateFilter(null)}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl bg-black text-white text-xs font-semibold hover:bg-black/85 transition shrink-0"
              title="Hapus filter tanggal"
            >
              <span>Tanggal: {formatDateFilterLabel(dateFilter.key)}</span>
              <X size={12} />
            </button>
          )}
          <div className="relative w-full xl:w-72 shrink-0">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <EnterSearchInput 
              placeholder="Cari ID / Inv / Nama / Unit ↵" 
              value={searchQuery}
              onSearch={(term) => setSearchQuery(term)}
              className="w-full pl-9 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-black transition"
            />
          </div>
        </div>
      </div>

      {viewMode === 'kanban' && (
        <div
          ref={boardScrollRef}
          onScroll={handleBoardScroll}
          onMouseDown={handleBoardMouseDown}
          onMouseMove={handleBoardMouseMove}
          onMouseUp={stopBoardPan}
          onMouseLeave={stopBoardPan}
          className="flex gap-4 overflow-x-auto pb-6 custom-scrollbar flex-1 min-h-0 cursor-grab select-none scroll-smooth max-md:gap-0 max-md:pb-0 max-md:snap-x max-md:snap-mandatory max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden"
        >
          {columns.map(col => {
            const isQueueCol = col.id === 'In Queue';
            const allColumnTickets = columnTicketsMap[col.id] || [];
            const quickFilterKey = isQueueCol ? 'takeable' : 'mine';
            const quickFilterMatch = isQueueCol
              ? (t: any) => canTakeNow(t) || t.agentEmail === myAgentIdentity || t.requestTakeBy === myAgentIdentity
              : (t: any) => t.agentEmail === myAgentIdentity;
            const activeQuickFilter = colFilter[col.id] === quickFilterKey ? quickFilterKey : 'all';
            const columnTickets = activeQuickFilter === 'all' ? allColumnTickets : allColumnTickets.filter(quickFilterMatch);
            const unreadColCount = columnTickets.filter(t => t.unreadAdmin || t.waitingReply || t.lastMessageSender === 'customer').length;

            // [+] Progressive Loading: Tampilkan 10 kartu awal per kolom, muat 10 lagi saat scroll (Tokopedia style)
            const isSearching = deferredSearch.trim().length > 0;
            const currentLimit = columnCardLimits[col.id] || INITIAL_COL_LIMIT;
            const visibleTickets = isSearching ? columnTickets : columnTickets.slice(0, currentLimit);
            const hasMore = !isSearching && columnTickets.length > currentLimit;
            const remainingCount = columnTickets.length - currentLimit;

            return (
              <div
                key={col.id}
                className={`${comfortMode ? 'w-[420px]' : 'w-[340px]'} max-md:w-full max-md:snap-start max-md:snap-always max-md:!rounded-none max-md:!border-0 max-md:!bg-transparent max-md:!p-0 shrink-0 flex flex-col overflow-hidden ${
                  'bg-gray-50 rounded-2xl p-2.5 border border-gray-200'
                }`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => handleDrop(e, col.id)}
              >
                {/* Column Header */}
                <div className="max-md:hidden flex items-center justify-between mb-3 px-1 pt-0.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <div className={`p-1 rounded-lg border ${col.badge.split(' ')[0]} ${col.border} shrink-0`}>
                      <col.icon size={comfortMode ? 17 : 14} className={col.badge.split(' ')[1]} />
                    </div>
                    <h2 className={`${comfortMode ? 'text-sm sm:text-base' : 'text-xs'} font-bold text-gray-800 truncate`}>{col.title}</h2>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveColumnGuide(TECH_COLUMN_GUIDES[col.id] || null); }}
                      aria-label={`Panduan status ${col.title}`}
                      title={`Penjelasan fungsi & flow ${col.title}`}
                      className="p-1 rounded-full text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition shrink-0"
                    >
                      <AlertCircle size={13} />
                    </button>
                    {isQueueCol && (
                      <button
                        type="button"
                        onClick={() => setQueueSortAsc(v => !v)}
                        title={queueSortAsc ? 'Terlama dulu (FIFO) — klik buat urut terbaru' : 'Terbaru dulu — klik buat urut terlama'}
                        className="p-1 rounded-md text-gray-400 hover:text-black hover:bg-gray-200/60 transition"
                      >
                        {queueSortAsc ? <ArrowUp size={12}/> : <ArrowDown size={12}/>}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {unreadColCount > 0 && (
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500 text-white flex items-center gap-1`}>
                        💬 {unreadColCount}
                      </span>
                    )}
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${col.badge} ${col.border}`}>
                      {!isSearching && columnTickets.length > currentLimit ? `${visibleTickets.length}/${allColumnTickets.length}` : allColumnTickets.length}
                    </span>
                  </div>
                </div>

                <div className="px-1 mb-2.5 max-md:px-3 max-md:pt-2.5 max-md:mb-0 max-md:flex max-md:items-center max-md:justify-between max-md:gap-2">
                  <ColumnFilterChips
                    comfort={comfortMode}
                    value={activeQuickFilter}
                    onChange={(v) => setColumnFilter(col.id, v)}
                    options={[
                      { id: 'all', label: 'Semua', count: allColumnTickets.length },
                      { id: quickFilterKey, label: isQueueCol ? 'Bisa Diambil' : 'Tiket Saya', count: allColumnTickets.filter(quickFilterMatch).length },
                    ]}
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setActiveColumnGuide(TECH_COLUMN_GUIDES[col.id] || null); }}
                      className="md:hidden inline-flex items-center gap-1 h-8 px-2.5 rounded-full bg-white border border-gray-200 text-[11px] font-bold text-gray-600"
                    >
                      <AlertCircle size={12} /> Info
                    </button>
                    {isQueueCol && (
                      <button type="button" onClick={() => setQueueSortAsc(v => !v)} className="md:hidden shrink-0 h-9 px-2 flex items-center gap-1 text-[13px] font-semibold text-gray-600">
                        {queueSortAsc ? <ArrowUp size={14}/> : <ArrowDown size={14}/>} {queueSortAsc ? 'Terlama' : 'Terbaru'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Column Cards Container with Infinite Scroll */}
                <div
                  className="flex-1 overflow-y-auto space-y-2.5 max-md:space-y-3 custom-scrollbar pr-1 pb-2 max-md:p-3 max-md:pb-6"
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
                  {columnTickets.length === 0 && (
                    <div className="py-8 text-center">
                      <p className="text-xs font-bold text-gray-400">
                        {activeQuickFilter !== 'all' ? (isQueueCol ? 'Belum ada tiket yang bisa diambil' : 'Tidak ada tiket Anda di sini') : isSearching || onlyUnreadFilter ? 'Tidak ada kecocokan' : 'Kosong'}
                      </p>
                    </div>
                  )}
                  
                  {visibleTickets.map(ticket => {
                    const isMine = ticket.agentEmail === agent.email;
                    const canDragCard = isMine || isTechSupervisor;
                    const isUnread = !!ticket.unreadAdmin;
                    const isWaitingReply = !isUnread && (ticket.waitingReply === true || ticket.lastMessageSender === 'customer');
                    const handoff = getTechHandoff(ticket, agent.email);
                    const sla = getSLAInfo(ticket);
                    const storeLabel = ticket.location ? getStoreName(ticket.location) : '';
                    const toneCls =
                      handoff.badgeTone === 'emerald' ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : handoff.badgeTone === 'rose' ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : handoff.badgeTone === 'violet' ? 'bg-violet-50 text-violet-700 border-violet-200'
                      : handoff.badgeTone === 'amber' ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : handoff.badgeTone === 'sky' ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : handoff.badgeTone === 'teal' ? 'bg-teal-50 text-teal-800 border-teal-200'
                      : 'bg-gray-100 text-gray-600 border-gray-200';

                    return (
                      <div
                        key={ticket.id}
                        draggable={canDragCard}
                        onDragStart={(e) => handleDragStart(e, ticket.id)}
                        onClick={() => setProcessTicket(ticket)}
                        className={`relative bg-white ${comfortMode ? 'p-4' : 'p-3.5'} rounded-2xl border border-gray-200/90 border-l-4 ${
                          isUnread ? 'border-l-rose-500 ring-1 ring-rose-300' : handoff.accentBorder
                        } hover:border-gray-300 hover:shadow-md transition-all cursor-pointer group ${canDragCard ? 'active:cursor-grabbing' : ''}`}
                      >
                        {/* Compact Top Alert Strip: New Handoff from After Sales OR Chat Unread */}
                        {isUnreadHandoffFor(ticket, 'TECH') && (
                          <div className="mb-2 px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-center justify-between gap-2 text-[11px] font-bold">
                            <span className="flex items-center gap-1 truncate">
                              <Bell size={12} className="text-amber-600 shrink-0" />
                              <span className="truncate">BARU · {ticket.lastHandoffNote || 'Diperbarui After Sales'}</span>
                            </span>
                            {ticket.lastHandoffAt && <span className="shrink-0 text-[10px] text-amber-700">{formatHandoffAgo(ticket.lastHandoffAt)}</span>}
                          </div>
                        )}
                        {(isUnread || isWaitingReply) && (
                          <div
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setQuickChatTicket(ticket); }}
                            className={`mb-2.5 px-2.5 py-1.5 rounded-xl text-white flex items-center justify-between gap-2 text-xs font-bold shadow-xs hover:brightness-105 ${isUnread ? 'bg-rose-500' : 'bg-amber-500'}`}
                          >
                            <span className="truncate">{isUnread ? '💬 Chat Baru:' : '💬 Belum Dibalas:'} {ticket.lastMessage || 'Pesan pelanggan'}</span>
                            <span className="shrink-0 bg-white/25 px-2 py-0.5 rounded-md">Balas</span>
                          </div>
                        )}

                        {/* Tier 1: Trigger / Ball-in-Court Pill + Assignee */}
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-bold truncate ${toneCls}`}>
                            {handoff.justUpdatedFromOther && <span className="w-1.5 h-1.5 rounded-full bg-current shrink-0" />}
                            <span className="truncate">{handoff.badgeLabel}</span>
                          </span>
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border shrink-0 max-w-[96px] truncate ${
                            !ticket.agentEmail
                              ? 'text-orange-600 bg-orange-50 border-orange-200'
                              : isMine
                              ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
                              : 'text-gray-500 bg-gray-50 border-gray-200'
                          }`}>
                            {!ticket.agentEmail ? 'Antrean' : (ticket.agentName || ticket.agentEmail.split('@')[0])}
                          </span>
                        </div>

                        {/* Tier 2: Product Name + Customer / Store / ID */}
                        <h3 className={`font-bold text-gray-900 line-clamp-1 leading-snug ${comfortMode ? 'text-base' : 'text-sm'}`}>
                          {ticket.productName}
                        </h3>
                        <p className={`${comfortMode ? 'text-xs' : 'text-[11px]'} text-gray-500 truncate mt-0.5`}>
                          {ticket.userName || 'Pelanggan'}{storeLabel ? ` · ${storeLabel}` : ''} · <span className="font-mono">#{ticket.id.replace(/-/g, '').slice(0, 10)}</span>
                        </p>

                        {/* High-signal critical flags ONLY (max 1 row, airy) */}
                        {(ticket.isWarranty || ticket.isPriority || ticket.unitOrigin === 'LN' || ticket.isExchange || ticket.voidCheck || ticket.status === 'Void' || ticket.partDiscontinued || isPartApprovalPending(ticket)) && (
                          <div className="flex flex-wrap items-center gap-1 mt-2">
                            {ticket.isWarranty && <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold">Garansi</span>}
                            {!ticket.isWarranty && ticket.isPriority && <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">Prioritas</span>}
                            {ticket.unitOrigin === 'LN' && <span className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200 text-[10px] font-bold">LN</span>}
                            {ticket.isExchange && <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[10px] font-bold">Tukar Baru</span>}
                            {(ticket.voidCheck || ticket.status === 'Void') && <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[10px] font-bold">VOID</span>}
                            {ticket.partDiscontinued && <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">DISCONT</span>}
                            {isPartApprovalPending(ticket) && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">
                                {ticket.partApproval?.status === 'OUT_OF_STOCK' ? 'Part Kosong' : 'Tunggu ACC Gudang'}
                              </span>
                            )}
                          </div>
                        )}

                        {!comfortMode && (ticket.techNotes || ticket.issueSummary) && (
                          <p className="text-[11px] text-gray-500 line-clamp-1 mt-2 leading-snug">
                            {ticket.techNotes ? `Catatan: ${ticket.techNotes}` : ticket.issueSummary}
                          </p>
                        )}

                        {/* Tier 3: Clean Transparent SLA Bar */}
                        {sla.show && (
                          <div
                            title={sla.tooltip}
                            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1 mt-2.5 ${comfortMode ? 'text-xs' : 'text-[10px]'} ${sla.barClass}`}
                          >
                            <span className="font-semibold truncate">⏱ {sla.elapsedLabel}</span>
                            {sla.targetLabel && <span className="font-bold shrink-0">{sla.targetLabel}</span>}
                          </div>
                        )}

                        {/* Footer: ONE primary Proses/Ambil action + clean Chat icon */}
                        <div className="flex items-center gap-2 mt-3 pt-2.5 border-t border-gray-100">
                          <div className="flex-1 min-w-0">
                            {renderActionButtons(ticket, false, comfortMode)}
                          </div>
                          {ticket.ticketType !== 'INTERNAL_STOCK_REPAIR' && (
                            <button
                              type="button"
                              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setQuickChatTicket(ticket); }}
                              title={isUnread ? 'Ada chat baru!' : isWaitingReply ? 'Belum dijawab' : 'Buka Chat'}
                              className={`${comfortMode ? 'h-10 w-10' : 'h-8 w-8'} rounded-xl flex items-center justify-center transition shrink-0 ${
                                isUnread
                                  ? 'bg-rose-500 text-white hover:bg-rose-600'
                                  : isWaitingReply
                                  ? 'bg-amber-500 text-white hover:bg-amber-600'
                                  : 'bg-gray-100 text-gray-500 hover:bg-gray-200 hover:text-black'
                              }`}
                            >
                              <MessageSquare size={comfortMode ? 16 : 14} />
                            </button>
                          )}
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
                        className="w-full py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-gray-700 hover:text-black border border-slate-200 text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer active:scale-[0.99]"
                      >
                        <span>+10 Tiket Lagi</span>
                        <span className="text-[10px] text-gray-400 font-bold">({remainingCount} tersisa)</span>
                      </button>
                      <p className="text-[10px] text-gray-400 mt-1 font-medium">Scroll ke bawah untuk memuat otomatis</p>
                    </div>
                  )}
                  {!hasMore && columnTickets.length > INITIAL_COL_LIMIT && (
                    <div className="py-2 text-center text-xs text-gray-400 font-bold">
                      Semua {columnTickets.length} tiket telah dimuat ✓
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {viewMode === 'list' && (
        <div className="bg-white rounded-[2rem] max-md:rounded-none border border-gray-100 max-md:border-x-0 max-md:border-b-0 shadow-[0_8px_30px_rgb(0,0,0,0.04)] max-md:shadow-none flex-1 min-h-0 overflow-hidden flex flex-col">
          <div className="hidden lg:grid grid-cols-12 gap-4 px-6 py-4 bg-gray-50 border-b border-gray-100 text-xs font-bold text-gray-400 sticky top-0 z-10">
             <div className="col-span-2">Ticket ID & Waktu</div>
             <div className="col-span-2">Pelanggan</div>
             <div className="col-span-3">Perangkat & Keluhan</div>
             <div className="col-span-2">Status Saat Ini</div>
             <div className="col-span-3 text-right">Aksi Cepat</div>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {paginatedTickets.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-20">
                 <Wrench size={48} className="text-gray-200 mb-4"/>
                 <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest">Tidak ada tiket</h3>
              </div>
            ) : (
              paginatedTickets.map(ticket => {
                const isMine = ticket.agentEmail === agent.email;
                return (
                  <div key={ticket.id} className="flex flex-col lg:grid lg:grid-cols-12 gap-4 items-start lg:items-center px-6 max-md:px-4 py-3.5 max-md:gap-2.5 border-b border-gray-50 transition-colors hover:bg-gray-50/80 group">
                    <div className="lg:col-span-2 w-full">
                       <div className="flex items-center gap-2 mb-1">
                          <span className="text-xs font-bold text-black">{ticket.id.slice(0,14)}</span>
                          <button aria-label="Lihat detail tiket"
                            type="button"
                            onClick={(e) => { e.preventDefault(); setDetailTicket(ticket); }}
                            title="Lihat detail tiket"
                            className="text-gray-300 hover:text-black hover:bg-gray-100 rounded-full p-0.5 transition shrink-0"
                          >
                            <Info size={12} />
                          </button>
                       </div>
                       <span className="text-xs font-bold text-gray-400 flex items-center gap-1 mb-1"><Clock size={10}/> {getTimeLabel(ticket.updatedAt)}</span>
                       {(() => { const sla = getSLAInfo(ticket); const check = getCheckPhaseInfo(ticket); return (
                         <div className="flex flex-wrap gap-1" title={sla.tooltip}>
                           {sla.total && <span className={`text-xs font-bold px-1.5 py-0.5 rounded border ${sla.totalClass}`}>⏱ {sla.total}</span>}
                           {sla.tech && <span className={`text-xs font-bold px-1.5 py-0.5 rounded border ${sla.techClass}`}>🔧 {sla.tech}</span>}
                           {sla.targetLabel && <span className={`text-xs font-bold px-1.5 py-0.5 rounded border ${sla.targetBadgeClass}`}>{sla.targetLabel}</span>}
                           {check && <span className={`text-xs font-bold px-1.5 py-0.5 rounded border ${check.cls}`}>🔍 {check.label}</span>}
                         </div>
                       ); })()}
                    </div>

                    <div className="lg:col-span-2 w-full">
                       <p className="text-xs font-bold text-gray-800 line-clamp-1 mb-0.5">{ticket.userName || 'Pelanggan'}</p>
                       {ticket.phone && <p className="text-[10px] font-semibold text-gray-400 mb-1.5">📞 {ticket.phone}</p>}
                       <button 
                         type="button" 
                         onClick={(e) => { 
                           e.preventDefault(); 
                           e.stopPropagation(); 
                           setQuickChatTicket(ticket); 
                         }} 
                         className={`text-xs font-bold flex items-center gap-1 transition ${ticket.unreadAdmin ? 'text-red-500 hover:text-red-600 font-bold' : 'text-blue-500 hover:text-blue-700'}`}
                       >
                         <MessageSquare size={12} />
                         {ticket.unreadAdmin ? 'Chat Baru' : 'Quick Chat'}
                       </button>
                    </div>

                    <div className="lg:col-span-3 w-full">
                       <div className="flex flex-col gap-0.5 mb-0.5">
                          <p className="text-xs font-bold text-black line-clamp-1">{ticket.productName}</p>
                          <p className="text-[10px] font-mono text-gray-500">
                            SN: <span className="font-bold text-gray-700">{ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || '—')}</span>
                          </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              {ticket.brand && <span className="text-xs font-bold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">{ticket.brand}</span>}
                              {ticket.unitOrigin === 'LN' && <span className="text-xs font-bold text-orange-600 bg-orange-50 border border-orange-200 px-1.5 py-0.5 rounded">🌏 LN</span>}
                              {ticket.location && <span className="text-xs font-bold text-blue-500 bg-blue-50 px-1.5 py-0.5 rounded flex items-center gap-0.5">📍 {getStoreName(ticket.location)}</span>}
                              {ticket.isWarranty && <span className="bg-amber-50 text-amber-600 px-1.5 py-0.5 rounded text-xs font-bold border border-amber-200 flex items-center gap-1"><ShieldAlert size={8}/> PRIORITAS GARANSI</span>}
                              {!ticket.isWarranty && ticket.isPriority && <span className="bg-red-50 text-red-600 px-1.5 py-0.5 rounded text-xs font-bold border border-red-100 flex items-center gap-1"><Flame size={8}/></span>}
                              {isPartApprovalPending(ticket) && <span className="bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded text-xs font-bold border border-amber-200">{ticket.partApproval?.status === 'OUT_OF_STOCK' ? 'Part Kosong' : 'Tunggu ACC Part'}</span>}
                              {ticket.costStatus === 'Approved' && <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.5 rounded text-xs font-bold">✅ DI-ACC</span>}
                              {(ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') && <span className="bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 rounded text-xs font-bold">⏳ MENUNGGU ACC</span>}
                              {(ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') && <span className="bg-red-100 text-red-800 border border-red-300 px-1.5 py-0.5 rounded text-xs font-bold">❌ DITOLAK</span>}
                              {ticket.costStatus === 'Needs Pricing' && <span className="bg-purple-100 text-purple-800 border border-purple-300 px-1.5 py-0.5 rounded text-xs font-bold">⚡ BUTUH HARGA</span>}
                           </div>
                       </div>
                       <p className="text-[10px] text-gray-500 line-clamp-1 font-medium mt-1">{ticket.issueSummary}</p>
                    </div>

                    <div className="lg:col-span-2 w-full flex flex-col gap-1 items-start">
                       <span className={`text-xs font-bold px-2.5 py-1.5 rounded-md border w-max ${getStatusBadge(ticket.status, ticket)}`}>{ticket.status}</span>
                       {!ticket.agentEmail ? (
                         <span className="text-xs font-bold text-orange-500">Menunggu Diambil</span>
                       ) : (
                         <span className={`text-xs font-bold ${isMine ? 'text-indigo-600' : 'text-gray-400'}`}>Oleh: {ticket.agentName || ticket.agentEmail.split('@')[0]}</span>
                       )}
                       {(isMine || isTechSupervisor) && ticket.techNotes && (
                         <button
                           type="button"
                           onClick={(e) => { e.preventDefault(); setReportModal({ isOpen: true, ticketId: ticket.id, techNotes: ticket.techNotes || '', isEditMode: true, parts: ticket.neededSpareparts || [] }); }}
                           className="text-xs font-bold text-blue-500 hover:text-blue-700 transition flex items-center gap-1"
                         >
                           <Pencil size={9}/> Edit Catatan
                         </button>
                       )}
                    </div>

                    <div className="lg:col-span-3 w-full">
                       {renderActionButtons(ticket, true)}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {totalPages > 1 && (
            <div className="px-6 py-4 bg-white border-t border-gray-100 flex items-center justify-between shrink-0">
               <p className="text-xs font-bold text-gray-400">
                 Halaman {currentPage} dari {totalPages} <span className="lowercase normal-case mx-1 font-medium">({sortedListTickets.length} tiket)</span>
               </p>
               <div className="flex items-center gap-2">
                  <button aria-label="Sebelumnya" onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1} className="p-2 border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50 hover:text-black disabled:opacity-30 transition">
                     <ChevronLeft size={16}/>
                  </button>
                  <button aria-label="Berikutnya" onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} className="p-2 border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50 hover:text-black disabled:opacity-30 transition">
                     <ChevronRight size={16}/>
                  </button>
               </div>
            </div>
          )}
        </div>
      )}
        </>
      )}

      <ColumnGuideModal guide={activeColumnGuide} onClose={() => setActiveColumnGuide(null)} />
      <ProcessTicketModal
        ticket={processTicket}
        agent={agent}
        workspaceScope="tech"
        onClose={() => setProcessTicket(null)}
        onOpenInfo={(tk) => setDetailTicket(tk)}
        onOpenChat={(tk) => setQuickChatTicket(tk)}
      />
      {panelTicket && (
        <TicketDrawer
          ticket={panelTicket.ticket}
          agent={agent}
          initialTab={panelTicket.tab}
          onClose={() => setPanelTicket(null)}
          onOpenProcess={() => {
            const tk = panelTicket.ticket;
            setPanelTicket(null);
            setProcessTicket(tk);
          }}
        />
      )}
    </div>
  );
}