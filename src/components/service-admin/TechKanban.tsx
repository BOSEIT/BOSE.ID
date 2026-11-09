"use client";

import { useState, useEffect, useRef, useMemo, useDeferredValue } from 'react';
import { db, auth } from "@/lib/firebase";
import { collection, query, onSnapshot, doc, updateDoc, serverTimestamp, addDoc, getDoc, increment, where, runTransaction } from 'firebase/firestore';
import { Wrench, Package, ChevronRight, ChevronLeft, ChevronDown, X, UserPlus, SendToBack, Search, Clock, CheckCircle2, Activity, LayoutList, Kanban, RotateCcw, GripHorizontal, FileText, ShieldAlert, Flame, ArrowUp, ArrowDown, Pencil, Ban, Info, MessageSquare, Glasses, Send, Zap } from 'lucide-react';
import TicketDrawer from './TicketDrawer';
import { SparepartTagPicker } from './SparepartTagPicker';
import ColumnFilterChips from './ColumnFilterChips';
import { useBoardSwipe, MobileStageTabs, MobileSearchBar, MobileChip, MobileSheet, SheetField, SheetSegmented, SheetToggle } from './MobileBoard';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { cancelFlagsForTransition } from '@/lib/ticketCancel';
import toast from 'react-hot-toast';
import { partApprovalFieldsFor, partApprovalGate, isPartApprovalPending } from '@/lib/partApproval';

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

  const [viewMode, setViewMode] = useState('kanban');
  const [detailTicket, setDetailTicket] = useState<any>(null); // [+] Ticket buat quick-view modal (info doang, tanpa aksi)
  const [quickChatTicket, setQuickChatTicket] = useState<any | null>(null); // [+] Ticket buat slide-over quick chat drawer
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

  // [+] Mode Lite (UI Super Ringan & Cepat tanpa efek visual berat)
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
  const isFirstLoad = useRef(true);

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15; 

  const [confirmModal, setConfirmModal] = useState<{ isOpen: boolean; ticketId: string; action: string; message: string; autoMessage: string; silent?: boolean }>({ isOpen: false, ticketId: '', action: '', message: '', autoMessage: '' });
  // isEditMode: revisi catatan yang udah pernah dikirim — submit-nya cuma update
  // teksnya doang, nggak ikut mindahin status/costStatus kayak submit pertama kali.
  const [reportModal, setReportModal] = useState<{ isOpen: boolean; ticketId: string; techNotes: string; isEditMode: boolean; parts: { sparepartId: string; name: string }[] }>({ isOpen: false, ticketId: '', techNotes: '', isEditMode: false, parts: [] });
  const [verdictModal, setVerdictModal] = useState<{ isOpen: boolean; ticket: any | null }>({ isOpen: false, ticket: null });
  const [submittingVerdict, setSubmittingVerdict] = useState(false);
  // outcome VOID: tiket "dicek, ternyata nggak perlu diperbaiki". outcome PART_DISCONTINUED:
  // butuh sparepart yang udah nggak diproduksi/nggak tersedia jadi nggak bisa diperbaiki.
  // outcome NEEDS_PRICING: teknisi udah BENERIN unitnya pas cek (bengkel kerja gini —
  // cek & benerin jadi satu), tapi butuh Admin ngajuin harga dulu ke customer. Ketiganya
  // (kecuali NEEDS_PRICING) kategori kesulitan otomatis 1 (Gampang); NEEDS_PRICING tetap
  // pakai picker kesulitan penuh kayak REPAIR biasa karena beneran ada kerjaan repair.
  const [pickupModal, setPickupModal] = useState<{ isOpen: boolean; ticketId: string; outcome: 'REPAIR' | 'VOID' | 'PART_DISCONTINUED' | 'NEEDS_PRICING'; partNote: string; voidReason: string; diagnosisNotes: string; serialNumber: string; parts: { sparepartId: string; name: string }[] }>({ isOpen: false, ticketId: '', outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: '', serialNumber: '', parts: [] });
  // Urutan kolom "Antrean Masuk" — true = terlama dulu (default, FIFO), false = terbaru dulu.
  const [queueSortAsc, setQueueSortAsc] = useState(true);

  // Klik-tahan-geser buat scroll papan ke samping — kolomnya banyak (5), scrollbar
  // horizontal tipis/gampang kelewatan dan mouse biasa nggak bisa scroll ke samping
  // tanpa Shift, jadi orang kepaksa zoom out browser. Ini alternatifnya.
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const { activeIndex, goToColumn, handleBoardScroll } = useBoardSwipe(boardScrollRef);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  // Di HP aksi sekunder kartu dilipat biar kartu tetap ringkas.
  const [expandedActionsId, setExpandedActionsId] = useState<string | null>(null);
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

  // Kesulitan kasus (1=Gampang, 2=Sedang, 3=Lama) — wajib dipilih tiap kali teknisi
  // menutup tiket, dipakai buat skor performa di My Performance.
  const [selectedDifficulty, setSelectedDifficulty] = useState<1 | 2 | 3 | null>(null);
  const DIFFICULTY_OPTIONS: { value: 1 | 2 | 3; label: string }[] = [
    { value: 1, label: 'Gampang' },
    { value: 2, label: 'Sedang' },
    { value: 3, label: 'Lama' },
  ];

  const [sparepartList, setSparepartList] = useState<any[]>([]);
  const [usedSpareparts, setUsedSpareparts] = useState<{ id: string; name: string; qty: number }[]>([]);
  const [showSparepartPicker, setShowSparepartPicker] = useState(false);
  const [selectedSparepartId, setSelectedSparepartId] = useState('');
  const [sparepartQty, setSparepartQty] = useState(1);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'spareparts'), snap => {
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

    // [+] EFISIENSI: teknisi cuma perlu lihat pipeline aktif, bukan histori Cancelled/Closed selamanya.
    const q = query(collection(db, "tickets"), where("status", "not-in", ["Cancelled", "Closed"]));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const newDocs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));

      // Deteksi jika ada pesan chat baru dari pelanggan
      if (!isFirstLoad.current) {
        newDocs.forEach(t => {
          const prev = prevTicketsRef.current.find(p => p.id === t.id);
          if (t.unreadAdmin && (!prev || !prev.unreadAdmin)) {
            playChatChime();
            toast(`💬 Chat Baru: ${t.userName || 'Pelanggan'} (${t.productName || ''})`, {
              icon: '💬',
              duration: 5000,
            });
          }
        });
      }
      prevTicketsRef.current = newDocs;
      isFirstLoad.current = false;
      setTickets(newDocs);
    }, (err) => console.warn("Kanban sync error:", err.message));
    return () => unsubscribe();
  }, [agent]); // [+] Tambahkan agent ke array dependency

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, viewMode, activeBrandFilter]);

  const assignToMe = async (ticketId: string) => {
    // Hitung tiket yang masih di In Queue atau On Check — batas 2
    const activeTickets = tickets.filter(t =>
      t.agentEmail === agent.email &&
      ['In Queue', 'On Check'].includes(t.status)
    );

    if (activeTickets.length >= 2) {
      return toast.error("Batas 2 tiket di antrean/pengecekan. Majukan tiket yang ada ke tahap berikutnya sebelum mengambil tiket baru.");
    }

    const agentName = agent.name || agent.email.split('@')[0];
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
        if (data.agentEmail && data.agentEmail !== agent.email) throw new Error('ALREADY_TAKEN');
        // Tiket yang request ambil duluan-nya lagi diproses/udah di-ACC buat teknisi lain
        // nggak boleh diserobot lewat jalur "tiket terlama".
        if (data.requestTakeBy && data.requestTakeBy !== agent.email && ['Pending', 'Approved'].includes(data.requestTakeStatus)) throw new Error('RESERVED');
        tx.update(ticketRef, {
          agentEmail: agent.email,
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

  const requestTakeTicket = async (ticketId: string) => {
    const agentName = agent.name || agent.email.split('@')[0];
    const toastId = toast.loading("Mengirim request ke Admin...");
    const ticketRef = doc(db, "tickets", ticketId);
    try {
      // Sama kayak assignToMe — transaksi biar 2 teknisi yang request nyaris
      // bersamaan nggak saling nimpa request masing-masing secara diam-diam.
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.requestTakeStatus === 'Pending' && data.requestTakeBy !== agent.email) throw new Error('ALREADY_REQUESTED');
        tx.update(ticketRef, {
          requestTakeBy: agent.email,
          requestTakeName: agentName,
          requestTakeStatus: 'Pending',
          unreadAdminInternal: true,
          updatedAt: serverTimestamp()
        });
      });

      await addDoc(collection(db, `tickets/${ticketId}/internalMessages`), {
        text: `[REQUEST AMBIL TIKET] Teknisi ${agentName} meminta izin untuk memproses tiket ini lebih dulu (Bypass Antrean). Mohon ACC di Kanban Admin.`,
        senderId: auth.currentUser?.uid || 'tech',
        senderName: 'System',
        isAdmin: true,
        createdAt: serverTimestamp()
      });
      toast.success("Request terkirim, tunggu ACC Admin.", { id: toastId });
    } catch (e: any) {
      if (e?.message === 'ALREADY_REQUESTED') toast.error("Sudah ada teknisi lain yang request duluan.", { id: toastId });
      else toast.error("Gagal mengirim request.", { id: toastId });
    }
  };

  const transferTicket = async (ticketId: string) => {
    await updateDoc(doc(db, "tickets", ticketId), { 
      agentEmail: null, 
      agentName: null,
      updatedAt: serverTimestamp() 
    });
    const agentName = agent.name || agent.email.split('@')[0];
    await addDoc(collection(db, `tickets/${ticketId}/logs`), { 
      text: `Teknisi ${agentName} melepas tiket ini ke antrean umum.`, 
      createdAt: serverTimestamp() 
    });
    toast.success("Tiket dilepas ke antrean umum.");
  };

  const executeStatusUpdate = async () => {
    if(!confirmModal.ticketId || !confirmModal.action) return;
    const { ticketId, action, autoMessage, silent } = confirmModal;

    const toastId = toast.loading("Memperbarui status...");
    try {
      const currentTicket = tickets.find(t => t.id === ticketId);
      if (action === 'Completed' && !currentTicket?.techNotes?.trim() && !currentTicket?.voidCheck && !currentTicket?.partDiscontinued) {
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

  // Teknisi cuma serah terima hasil kerja ke Front Desk — metode pengembalian unit
  // (ambil di sini / kirim ke toko asal) diputusin Front Desk pas Set Ready.
  const handleSubmitOutcome = async () => {
    const { ticketId, outcome, partNote, voidReason, diagnosisNotes, serialNumber, parts } = pickupModal;
    if (!ticketId) return;
    if (outcome === 'VOID' && !voidReason.trim()) return toast.error('Isi alasan/hasil pemeriksaan dulu!');
    if (outcome === 'NEEDS_PRICING' && !diagnosisNotes.trim()) return toast.error('Isi catatan diagnosa dulu!');
    if (outcome === 'REPAIR' && !diagnosisNotes.trim()) return toast.error('Diagnosa / catatan hasil perbaikan teknisi wajib diisi!');
    // Void/Part Discontinued otomatis kategori 1 (Gampang) — picker disembunyikan di mode ini.
    // NEEDS_PRICING tetap butuh kategori penuh, sama kayak REPAIR biasa — beneran ada
    // kerjaan repair, cuma nunggu Admin ngajuin harga ke customer.
    const isNoRepairOutcome = outcome === 'VOID' || outcome === 'PART_DISCONTINUED';
    const difficulty = isNoRepairOutcome ? 1 : selectedDifficulty;
    if (!difficulty) return toast.error('Pilih kategori kesulitan dulu!');
    const toastId = toast.loading('Memperbarui status...');
    try {
      const currentTicket = tickets.find(t => t.id === ticketId);
      const trimmedSn = (serialNumber || '').trim().toUpperCase();
      const prevSn = currentTicket?.serialNumber && currentTicket.serialNumber !== '-' ? currentTicket.serialNumber : '';
      const snChanged = trimmedSn && trimmedSn !== prevSn;

      // Berhenti di "Completed" — belum langsung Ready to Pickup/Ship. Pelanggan
      // belum dikabari di sini; Front Desk yang akan set Ready Pickup/Ship setelah
      // unit dicek/dikemas ulang, biar notifikasi cuma sekali dan nggak mendahului.
      await updateDoc(doc(db, 'tickets', ticketId), {
        status: 'Completed',
        difficulty,
        completedAt: serverTimestamp(),
        checkPhaseEndedAt: serverTimestamp(),
        ...buildWaitingTimeFields(currentTicket, 'Completed'),
        // Simpan SN jika teknisi memperbarui saat proses repair/diagnosa
        ...(trimmedSn ? { serialNumber: trimmedSn } : {}),
        // Alasan Void ditulis ke techNotes yang sama dipakai diagnosa — biar otomatis
        // kepakai di invoice (bagian "Hasil Analisa Teknisi") dan bisa disempurnakan
        // front desk lewat panel Info & Aksi, bukan teks generik.
        ...(outcome === 'VOID' ? { voidCheck: true, techNotes: voidReason.trim() } : {}),
        ...(outcome === 'PART_DISCONTINUED' ? { partDiscontinued: true, partDiscontinuedNote: partNote.trim() || '' } : {}),
        // NEEDS_PRICING: unit UDAH dibenerin (bengkel ini cek+benerin jadi satu), tapi
        // masih butuh Admin ngajuin harga & customer ACC — costStatus jalan terpisah
        // dari status, jadi tiket boleh tetap "Completed" sambil nunggu itu selesai.
        ...(outcome === 'NEEDS_PRICING' ? { techNotes: diagnosisNotes.trim(), costStatus: 'Needs Pricing', unreadAdminInternal: true, neededSpareparts: parts } : {}),
        ...(outcome === 'REPAIR' ? { techNotes: diagnosisNotes.trim(), neededSpareparts: parts } : {}),
        // Void/Part Discontinued berarti nggak ada perbaikan yang beneran kejadian —
        // bersihin proposal harga yang mungkin udah di-ACC sebelumnya (misal ternyata
        // part-nya baru ketauan discontinued pas udah di tengah proses), biar invoice
        // nggak salah nampilin tagihan yang udah nggak relevan.
        ...(isNoRepairOutcome ? { costStatus: null, costDetails: [], totalCost: 0, repairCost: 0, costDiscount: 0 } : {}),
        // Part yang ditag & belum di-ACC → minta ACC warehouse (Set Ready ditahan sampai ACC).
        // Void/Part Discontinued nggak pakai part — permintaan yang masih jalan dibatalkan.
        ...(isNoRepairOutcome
          ? (isPartApprovalPending(currentTicket) ? { partApproval: null, partApprovalPending: false } : {})
          : partApprovalFieldsFor(currentTicket, parts, agent)),
        updatedAt: serverTimestamp(),
      });

      if (snChanged) {
        await addDoc(collection(db, `tickets/${ticketId}/logs`), {
          text: `Teknisi ${agent.name || agent.email} memperbarui Serial Number (SN) menjadi ${trimmedSn}.`,
          createdAt: serverTimestamp()
        });
      }

      const outcomeLog = outcome === 'VOID'
        ? `Tiket di-Void — unit sudah dicek, tidak ada kerusakan yang perlu diperbaiki. Alasan: ${voidReason.trim()}`
        : outcome === 'PART_DISCONTINUED'
        ? `Tiket ditandai Part Discontinued — sparepart yang dibutuhkan sudah tidak diproduksi/tidak tersedia.${partNote.trim() ? ` Part: ${partNote.trim()}.` : ''}`
        : outcome === 'NEEDS_PRICING'
        ? `Unit sudah diperbaiki (kategori: ${DIFFICULTY_OPTIONS.find(d => d.value === difficulty)?.label}) — menunggu Admin mengajukan harga ke pelanggan.`
        : `Repair selesai (kategori: ${DIFFICULTY_OPTIONS.find(d => d.value === difficulty)?.label}). Diagnosa: ${diagnosisNotes.trim()}`;
      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `${outcomeLog} Menunggu Front Desk set Ready.`,
        createdAt: serverTimestamp()
      });
      const taggedPartsLine = parts.length ? `\n\nSparepart yang ditag: ${parts.map(p => p.name).join(', ')}` : '';
      if (outcome === 'NEEDS_PRICING') {
        const agentName = agent.name || agent.email.split('@')[0];
        await addDoc(collection(db, `tickets/${ticketId}/internalMessages`), {
          text: `[DIAGNOSA TEKNISI]\nUnit sudah diperbaiki. Kendala & Sparepart yang dipakai:\n${diagnosisNotes.trim()}${taggedPartsLine}\n\nMohon Admin untuk meninjau dan mengajukan penawaran harga ke pelanggan.`,
          senderId: auth.currentUser?.uid || 'tech', senderName: agentName, isAdmin: true, createdAt: serverTimestamp()
        });
      }
      if (outcome === 'REPAIR') {
        const agentName = agent.name || agent.email.split('@')[0];
        await addDoc(collection(db, `tickets/${ticketId}/internalMessages`), {
          text: `[DIAGNOSA & PENYELESAIAN TEKNISI]\nPerbaikan telah selesai (Kategori: ${DIFFICULTY_OPTIONS.find(d => d.value === difficulty)?.label}).\nDiagnosa & Tindakan:\n${diagnosisNotes.trim()}${taggedPartsLine}`,
          senderId: auth.currentUser?.uid || 'tech', senderName: agentName, isAdmin: true, createdAt: serverTimestamp()
        });
      }
      toast.success('Status diperbarui! Menunggu Front Desk set Ready.', { id: toastId });

      // Invoice sekarang dikirim manual (tombol "Kirim Invoice" di panel Info & Aksi),
      // bukan auto pas repair kelar — soalnya "Completed" belum tentu berarti tiketnya
      // final, bisa aja masih ada koreksi/pembatalan sebelum unit bener-bener diambil.
    } catch {
      toast.error('Gagal memperbarui status.', { id: toastId });
    } finally {
      setPickupModal({ isOpen: false, ticketId: '', outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: '', serialNumber: '', parts: [] });
      setSelectedDifficulty(null);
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

    if (ticket.agentEmail !== agent.email) {
      toast.error("Ambil tiket terlebih dahulu sebelum memindahkannya.");
      return;
    }

    let message = `Pindahkan tiket ke kolom ${targetStatus}?`;
    let autoMessage = `Update: Status tiket Anda dipindahkan ke ${targetStatus}.`;
    let silent = false;

    if (targetStatus === 'Completed') {
      const currentSn = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || '');
      setPickupModal({
        isOpen: true,
        ticketId: ticket.id,
        outcome: 'REPAIR',
        partNote: '',
        voidReason: '',
        diagnosisNotes: ticket.techNotes || '',
        serialNumber: currentSn,
        parts: ticket.neededSpareparts || []
      });
      setSelectedDifficulty(ticket.difficulty || null);
      return;
    }

    if (targetStatus === 'On Check') {
      message = 'Mulai proses pengecekan?';
      autoMessage = '⚙️ Teknisi mulai melakukan pengecekan menyeluruh pada perangkat Anda.';
    } else if (targetStatus === 'In Repair') {
      message = 'Langsung mulai perbaikan?';
      autoMessage = '🔧 Perangkat Anda sedang dalam proses perbaikan oleh teknisi.';
    } else if (targetStatus === 'Waiting Sparepart') {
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
    if (status === 'Completed') return 'On Check';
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
      const urgencyDiff = getUrgencyScore(b) - getUrgencyScore(a);
      if (urgencyDiff !== 0) return urgencyDiff;
      // Unit Dalam Negeri (DN) diutamakan di atas Luar Negeri (LN) buat urgensi & prioritas yang sama.
      const score = (t: any) => (t.isWarranty ? 2 : 0) + (t.isPriority ? 1 : 0) + (t.unitOrigin === 'LN' ? -0.5 : 0);
      return score(b) - score(a);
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
    const totalHrs = createdMs ? (Date.now() - createdMs) / 3600000 : null;
    const techHrs = techMs ? (Date.now() - techMs) / 3600000 : null;
    return {
      total: createdMs ? fmt(createdMs) : null,
      tech: techMs ? fmt(techMs) : null,
      totalClass: colorTotal(totalHrs),
      techClass: colorTech(techHrs)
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

  // Kolom Papan Kerja Teknisi:
  // - "Sedang Dicek": fokus pada pemeriksaan awal unit.
  // - "Siap Perbaikan": HANYA tiket yang sparepart-nya sudah siap / ACC (lemparan Admin).
  // - "Selesai / Dioper": menampung tiket yang sudah selesai dicek & dioper ke Admin (menunggu
  //   part/ACC) serta tiket yang sudah selesai diperbaiki (menunggu QC/pickup).
  // Teknisi tidak terbebani tiket yang masih menunggu respon customer / inden.
  const columns = [
    { id: 'In Queue', title: 'Antrean Masuk', statuses: ['In Queue'], icon: LayoutList, badge: 'bg-gray-100 text-gray-600', border: 'border-gray-200' },
    { id: 'On Check', title: 'Sedang Dicek', statuses: ['On Check', 'Cancel Perbaikan'], icon: Activity, badge: 'bg-blue-100 text-blue-700', border: 'border-blue-200' },
    { id: 'Waiting Sparepart', title: 'Menunggu Part', statuses: ['Waiting Sparepart'], icon: Clock, badge: 'bg-amber-100 text-amber-700', border: 'border-amber-200' },
    { id: 'In Repair', title: 'Siap Perbaikan', statuses: ['Approved - Ready to Repair', 'In Repair'], icon: Wrench, badge: 'bg-purple-100 text-purple-700', border: 'border-purple-200' },
    { id: 'Completed', title: 'Selesai / Dioper', statuses: ['Completed', 'Waiting Pricing', 'Waiting Approval', 'Waiting Cancel', 'Ready to Pickup', 'Ready to Ship'], icon: CheckCircle2, badge: 'bg-green-100 text-green-700', border: 'border-green-200' }
  ];

  const getStatusBadge = (status: string) => {
    const col = columns.find(c => c.statuses.includes(status));
    return col ? `${col.badge} ${col.border}` : 'bg-gray-100 text-gray-500 border-gray-200';
  };

  // Tiket teknisi lain sekarang TETAP muncul (view-only) — cuma tombol aksi
  // yang di-gate lewat isMine di renderActionButtons, bukan tiketnya dibuang di sini.
  const filteredTickets = useMemo(() => {
    return tickets.filter(t => {
      if (['Consultation', 'Awaiting Device', 'In Transit to Center', 'Closed', 'Cancelled'].includes(t.status)) return false;
      if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
      if (onlyUnreadFilter && !(t.unreadAdmin || t.waitingReply || t.lastMessageSender === 'customer')) return false;
      if (viewMode === 'list' && statusFilter !== 'All') {
        const filterCol = columns.find(c => c.id === statusFilter);
        if (filterCol ? !filterCol.statuses.includes(t.status) : t.status !== statusFilter) return false;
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
  }, [tickets, activeBrandFilter, onlyUnreadFilter, viewMode, statusFilter, deferredSearch]);

  const sortedListTickets = useMemo(() => {
    return [...filteredTickets].sort((a, b) => (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0));
  }, [filteredTickets]);

  const columnTicketsMap = useMemo(() => {
    const map: Record<string, any[]> = {};
    columns.forEach(col => {
      const isQueueCol = col.id === 'In Queue';
      map[col.id] = isQueueCol
        ? [...sortedListTickets.filter(t => col.statuses.includes(t.status))].sort((a, b) => queueSortAsc ? getQueueTimeMs(a) - getQueueTimeMs(b) : getQueueTimeMs(b) - getQueueTimeMs(a))
        : sortByPriority(sortedListTickets.filter(t => col.statuses.includes(t.status)));
    });
    return map;
  }, [sortedListTickets, queueSortAsc]);

  const totalPages = Math.ceil(sortedListTickets.length / itemsPerPage) || 1;
  const paginatedTickets = useMemo(() => {
    return sortedListTickets.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);
  }, [sortedListTickets, currentPage, itemsPerPage]);

  

  // Tiket antrean terlama yang belum dipegang siapa pun (dan nggak lagi di-request
  // teknisi lain) — cuma ini (plus prioritas / yang di-ACC buat kita) yang boleh diambil.
  const isReservedForOther = (t: any) =>
    !!t.requestTakeBy && t.requestTakeBy !== agent.email && ['Pending', 'Approved'].includes(t.requestTakeStatus);
  const oldestQueueTicketId = useMemo(() => tickets
    .filter(t => t.status === 'In Queue' && !t.agentEmail && !isReservedForOther(t))
    .sort((a, b) => (a.createdAt?.toMillis() || 0) - (b.createdAt?.toMillis() || 0))[0]?.id,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tickets, agent.email]);
  const canTakeNow = (t: any) => {
    if (t.status !== 'In Queue' || t.agentEmail) return false;
    const approvedForMe = t.requestTakeBy === agent.email && t.requestTakeStatus === 'Approved';
    if (approvedForMe) return true;
    if (isReservedForOther(t)) return false;
    return t.id === oldestQueueTicketId || !!t.isPriority;
  };

  const renderActionButtons = (ticket: any, isCompact = false, isComfort = comfortMode) => {
    const isMine = ticket.agentEmail === agent.email;
    const isUnassigned = !ticket.agentEmail;

    // Sembunyikan container aksi jika tiket dipegang teknisi lain agar kartu compact
    if (!isMine && !isUnassigned) return null;

    const prevStatus = getPreviousStatus(ticket.status);
    const moreCls = expandedActionsId === ticket.id ? '' : 'max-md:hidden';

    const containerClass = isCompact ? "flex flex-wrap items-center justify-end gap-1.5 w-full" : "space-y-2 w-full mt-4 xl:mt-0 max-md:mt-0";
    const btnClass = isCompact 
      ? "py-1.5 px-3 rounded-lg text-[9px]" 
      : isComfort 
        ? "py-3 px-4 rounded-xl text-xs sm:text-[13px] font-black shadow-xs tracking-wider max-md:min-h-11" 
        : "py-3 max-md:min-h-11 max-md:px-2 rounded-xl text-[10px]";
    const btnIconSize = isCompact ? 10 : isComfort ? 16 : 12;

    const hasPendingRequest = ticket.requestTakeBy === agent.email && ticket.requestTakeStatus === 'Pending';
    const isApproved = ticket.requestTakeBy === agent.email && ticket.requestTakeStatus === 'Approved';
    const isRequestedByOther = ticket.requestTakeBy && ticket.requestTakeBy !== agent.email && ticket.requestTakeStatus === 'Pending';

    return (
      <div className={containerClass}>
        {isUnassigned ? (
          <>
            {canTakeNow(ticket) ? (
               <button onClick={() => assignToMe(ticket.id)} className={`bg-black text-white font-bold uppercase tracking-widest hover:bg-gray-800 transition transform active:scale-95 ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  {isApproved ? 'Ambil (Telah di-ACC)' : 'Ambil Tiket'}
               </button>
            ) : hasPendingRequest ? (
               <button disabled className={`bg-gray-100 border border-gray-200 text-gray-400 font-bold uppercase tracking-widest ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  Menunggu ACC Admin
               </button>
            ) : isRequestedByOther ? (
               <button disabled className={`bg-orange-50 border border-orange-200 text-orange-400 font-bold uppercase tracking-widest ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  Di-Request Teknisi Lain
               </button>
            ) : (
               <button onClick={() => requestTakeTicket(ticket.id)} className={`bg-blue-50 text-blue-600 border border-blue-200 font-bold uppercase tracking-widest hover:bg-blue-100 transition ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  Request Ambil Duluan
               </button>
            )}
          </>
        ) : isMine ? (
          <>
            {ticket.status === 'In Queue' && (
              <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'On Check', message: 'Mulai proses pengecekan?', autoMessage: '⚙️ Teknisi mulai melakukan pengecekan menyeluruh pada perangkat Anda.'})} className={`bg-yellow-500 text-white font-bold uppercase tracking-widest hover:bg-yellow-600 transition ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                Mulai Pengecekan
              </button>
            )}

            {ticket.status === 'On Check' && (
              <div className={`flex flex-wrap ${isCompact ? 'flex-row gap-1.5' : 'gap-2 w-full'}`}>
                {/* Lapor Diagnosa & Langsung Perbaiki dua-duanya berarti unitnya UDAH
                    dibenerin pas dicek (bengkel ini cek+benerin jadi satu) — jadi
                    dua-duanya langsung ke pickupModal (status jadi Completed), bukan
                    mampir dulu ke Waiting Pricing/In Repair kayak dulu. Bedanya cuma
                    Lapor Diagnosa masih perlu Admin ngajuin harga, Langsung Perbaiki
                    nggak (gratis/garansi). */}
                <button
                  onClick={() => { const currentSn = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || ''); setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'NEEDS_PRICING', partNote: '', voidReason: '', diagnosisNotes: ticket.techNotes || '', serialNumber: currentSn, parts: ticket.neededSpareparts || [] }); setSelectedDifficulty(null); }}
                  className={`bg-blue-600 text-white font-bold uppercase tracking-widest hover:bg-blue-700 transition ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                >
                  Lapor Diagnosa
                </button>
                <button
                  onClick={() => { const currentSn = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || ''); setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: ticket.techNotes || '', serialNumber: currentSn, parts: ticket.neededSpareparts || [] }); setSelectedDifficulty(null); }}
                  className={`bg-purple-600 text-white font-bold uppercase tracking-widest hover:bg-purple-700 transition ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                >
                  Langsung Perbaiki
                </button>
                <button
                  onClick={() => setReportModal({isOpen: true, ticketId: ticket.id, techNotes: ticket.techNotes || '', isEditMode: false, parts: ticket.neededSpareparts || []})}
                  title="Unit belum bisa dibenerin sekarang — sparepart yang dibutuhkan belum ada di tangan"
                  className={`${moreCls} bg-white border border-orange-300 text-orange-600 hover:bg-orange-50 font-bold uppercase tracking-widest transition flex items-center justify-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                >
                  <Package size={btnIconSize}/> Butuh Sparepart
                </button>
                <button
                  onClick={() => { const currentSn = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || ''); setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'VOID', partNote: '', voidReason: '', diagnosisNotes: '', serialNumber: currentSn, parts: [] }); setSelectedDifficulty(1); }}
                  title="Unit sudah dicek, ternyata tidak ada kerusakan yang perlu diperbaiki"
                  className={`${moreCls} bg-white border border-gray-300 text-gray-500 hover:bg-gray-50 hover:text-black font-bold uppercase tracking-widest transition flex items-center justify-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                >
                  <Ban size={btnIconSize}/> Void
                </button>
                <button
                  onClick={() => { const currentSn = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || ''); setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'PART_DISCONTINUED', partNote: '', voidReason: '', diagnosisNotes: '', serialNumber: currentSn, parts: [] }); setSelectedDifficulty(1); }}
                  title="Butuh sparepart yang sudah tidak diproduksi/tidak tersedia — perbaikan tidak bisa dilakukan"
                  className={`${moreCls} bg-white border border-orange-300 text-orange-500 hover:bg-orange-50 hover:text-orange-700 font-bold uppercase tracking-widest transition flex items-center justify-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                >
                  <ShieldAlert size={btnIconSize}/> Part Discontinued
                </button>
              </div>
            )}

            {ticket.status === 'Cancel Perbaikan' && (
              <div className={`space-y-2 ${isCompact ? 'w-auto' : 'w-full'}`}>
                <div className="bg-red-50 border border-red-200 text-red-700 p-2.5 rounded-xl text-center">
                  <p className="text-[9px] font-black uppercase tracking-wider flex items-center justify-center gap-1">
                    <Ban size={11} className="shrink-0" /> Cancel Perbaikan
                  </p>
                  <p className="text-[9px] text-red-600 mt-0.5">
                    {ticket.cancelReason || 'Pelanggan menolak harga'}. Copot part terpasang &amp; kembalikan unit ke kondisi awal.
                  </p>
                </div>
                <button
                  onClick={() => setConfirmModal({
                    isOpen: true,
                    ticketId: ticket.id,
                    action: 'Ready to Pickup',
                    message: 'Konfirmasi sparepart sudah dicopot dan unit dikembalikan ke kondisi semula?',
                    autoMessage: '⚠️ Perbaikan dibatalkan. Perangkat telah dikembalikan ke kondisi semula oleh teknisi kami. Tim kami akan menghubungi Anda untuk koordinasi pengambilan / pengiriman.'
                  })}
                  className={`bg-red-600 hover:bg-red-700 text-white font-black uppercase tracking-widest transition flex items-center justify-center gap-1.5 shadow-sm ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}
                >
                  <CheckCircle2 size={btnIconSize} /> Part Dicopot &rarr; Siap Ambil
                </button>
              </div>
            )}

            {ticket.status === 'Approved - Ready to Repair' && (
              <div className={`flex flex-wrap ${isCompact ? 'flex-row gap-1.5' : 'gap-2 w-full'}`}>
                <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'In Repair', message: 'Mulai proses perbaikan sekarang?', autoMessage: '🔧 Persetujuan biaya sudah diterima / Sparepart telah siap. Teknisi mulai melakukan perbaikan perangkat Anda.'})} className={`bg-purple-600 text-white font-bold uppercase tracking-widest hover:bg-purple-700 transition shadow-sm ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}>
                  Mulai Perbaikan
                </button>
                <button
                  onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'Waiting Sparepart', message: 'Tandai tiket ini menunggu ketersediaan sparepart?', autoMessage: '⏳ Perbaikan menunggu ketersediaan sparepart. Kami akan update begitu sparepart siap.'})}
                  title="Biaya sudah di-ACC tapi sparepart belum tersedia — tandai sedang menunggu part"
                  className={`${moreCls} bg-white border border-orange-300 text-orange-600 hover:bg-orange-50 font-bold uppercase tracking-widest transition ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                >
                  Tunggu Sparepart
                </button>
              </div>
            )}

            {ticket.status === 'Waiting Sparepart' && (
              <div className={`flex flex-col gap-1.5 ${isCompact ? 'w-auto' : 'w-full'}`}>
                <div className={`bg-amber-50 border border-amber-200 text-amber-700 text-center font-extrabold uppercase tracking-widest ${btnClass}`}>
                  ⏳ Menunggu Sparepart
                </div>
                <button
                  onClick={() => setConfirmModal({
                    isOpen: true,
                    ticketId: ticket.id,
                    action: 'In Repair',
                    message: 'Sparepart sudah siap? Mulai proses perbaikan sekarang?',
                    autoMessage: '🔧 Sparepart telah siap. Teknisi mulai melakukan perbaikan perangkat Anda.'
                  })}
                  className={`bg-purple-600 text-white font-bold uppercase tracking-widest hover:bg-purple-700 transition shadow-sm flex items-center justify-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}
                >
                  <Wrench size={btnIconSize} /> Part Siap &amp; Mulai Perbaikan
                </button>
              </div>
            )}

            {['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'].includes(ticket.status) && (
              <div className={`bg-amber-50 border border-amber-200 text-amber-700 text-center font-extrabold uppercase tracking-widest ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                📤 Dioper ke Admin (Tunggu Part / ACC)
              </div>
            )}

            {ticket.status === 'In Repair' && (
              ticket.ticketType === 'INTERNAL_STOCK_REPAIR' ? (
                <button onClick={() => { setVerdictModal({ isOpen: true, ticket }); setSelectedDifficulty(null); }} className={`bg-green-600 text-white font-bold uppercase tracking-widest hover:bg-green-700 transition ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  Selesai & Tandai Hasil
                </button>
              ) : (
                <div className={`flex flex-wrap ${isCompact ? 'flex-row gap-1.5' : 'gap-2 w-full'}`}>
                  <button onClick={() => { const currentSn = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || ''); setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: ticket.techNotes || '', serialNumber: currentSn, parts: ticket.neededSpareparts || [] }); setSelectedDifficulty(null); }} className={`bg-green-600 text-white font-bold uppercase tracking-widest hover:bg-green-700 transition ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}>
                    Selesai & Lulus QC
                  </button>
                  <button
                    onClick={() => { const currentSn = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || ''); setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'PART_DISCONTINUED', partNote: '', voidReason: '', diagnosisNotes: '', serialNumber: currentSn, parts: [] }); setSelectedDifficulty(1); }}
                    title="Baru ketauan pas udah di tengah perbaikan kalau sparepart-nya sudah tidak diproduksi/tidak tersedia"
                    className={`${moreCls} bg-white border border-orange-300 text-orange-500 hover:bg-orange-50 hover:text-orange-700 font-bold uppercase tracking-widest transition flex items-center justify-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                  >
                    <ShieldAlert size={btnIconSize}/> Part Discontinued
                  </button>
                </div>
              )
            )}

            {(prevStatus || ticket.status !== 'Completed') && (
              <button
                type="button"
                onClick={() => setExpandedActionsId(id => id === ticket.id ? null : ticket.id)}
                aria-expanded={expandedActionsId === ticket.id}
                className="md:hidden w-full h-9 flex items-center justify-center gap-1 text-[13px] font-semibold text-gray-600 active:text-black"
              >
                {expandedActionsId === ticket.id ? 'Tutup' : 'Aksi lainnya'}
                <ChevronDown size={15} className={`transition-transform ${expandedActionsId === ticket.id ? 'rotate-180' : ''}`} />
              </button>
            )}
            <div className={`${moreCls} flex gap-1.5 ${isCompact ? 'flex-row' : 'mt-2 w-full'}`}>
              {prevStatus && (
                <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: prevStatus, message: `Kembalikan tiket ke tahap ${prevStatus}?`, autoMessage: `⏪ Teknisi mengembalikan status tiket ke ${prevStatus} untuk peninjauan ulang.`})} title="Mundur Status" className={`bg-white border border-gray-200 text-orange-600 hover:bg-orange-50 font-bold uppercase tracking-widest transition flex justify-center items-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}>
                  <RotateCcw size={btnIconSize} /> Mundur
                </button>
              )}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      
              {ticket.status !== 'Completed' && (
                <button onClick={() => transferTicket(ticket.id)} title="Lepas ke antrean" className={`bg-white border border-gray-200 text-gray-500 hover:bg-gray-50 hover:text-black font-bold uppercase tracking-widest transition flex justify-center items-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}>
                  <SendToBack size={btnIconSize} /> Lepas
                </button>
              )}
            </div>
          </>
        ) : null}
      </div>
    );
  };

  return (
    <div className="p-10 max-md:p-0 h-full flex flex-col bg-[#F8FAFC]">
      {/* MODAL KONFIRMASI STATUS */}
      {confirmModal.isOpen && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl relative">
            <button onClick={() => setConfirmModal({isOpen: false, ticketId: '', action: '', message: '', autoMessage: ''})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-black text-white rounded-full flex items-center justify-center mx-auto mb-4"><Activity size={32}/></div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black">Update Status</h3>
            <p className="text-gray-500 mb-8 text-sm text-center">{confirmModal.message}</p>
            <div className="flex gap-3">
               <button onClick={() => setConfirmModal({isOpen: false, ticketId: '', action: '', message: '', autoMessage: ''})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={executeStatusUpdate} className="flex-1 py-3.5 bg-black text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-800 transition">Lanjutkan</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL BUTUH SPAREPART KE ADMIN / EDIT CATATAN */}
      {reportModal.isOpen && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-md w-full shadow-2xl relative">
            <button onClick={() => setReportModal({isOpen: false, ticketId: '', techNotes: '', isEditMode: false, parts: []})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-orange-50 text-orange-600 rounded-full flex items-center justify-center mx-auto mb-4"><Package size={32}/></div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black">{reportModal.isEditMode ? 'Edit Catatan Teknisi' : 'Butuh Sparepart'}</h3>
            <p className="text-gray-500 mb-6 text-sm text-center">{reportModal.isEditMode ? 'Ubah atau kosongkan catatan lalu simpan.' : 'Unit belum bisa dibenerin sekarang — tulis sparepart yang dibutuhkan untuk dibaca Admin.'}</p>

            <div className="space-y-4 mb-8">
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Catatan Teknisi / Sparepart</label>
                <textarea
                  rows={4}
                  placeholder="Contoh: Baterai kembung, butuh ganti unit Baterai..."
                  value={reportModal.techNotes}
                  onChange={(e) => setReportModal({...reportModal, techNotes: e.target.value})}
                  className="w-full px-5 py-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black resize-none transition"
                ></textarea>
              </div>
              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Tag Sparepart (Opsional)</label>
                <SparepartTagPicker
                  tags={reportModal.parts}
                  onChange={(parts) => setReportModal({ ...reportModal, parts })}
                  spareparts={sparepartList}
                />
              </div>
            </div>

            <div className="flex gap-3">
               <button onClick={() => setReportModal({isOpen: false, ticketId: '', techNotes: '', isEditMode: false, parts: []})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={submitTechReport} disabled={!reportModal.isEditMode && !reportModal.techNotes.trim()} className="flex-1 py-3.5 bg-blue-600 text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-blue-700 transition disabled:opacity-50">{reportModal.isEditMode ? 'Simpan Perubahan' : 'Kirim ke Admin'}</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL VERDICT INTERNAL REPAIR */}
      {verdictModal.isOpen && verdictModal.ticket && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl relative">
            <button onClick={() => { setVerdictModal({ isOpen: false, ticket: null }); setSelectedDifficulty(null); }} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4"><Wrench size={32}/></div>
            <h3 className="text-xl font-extrabold mb-1 uppercase tracking-widest text-center text-black">Hasil Repair</h3>
            <p className="text-gray-500 mb-1 text-sm text-center">Tiket Stok Internal</p>
            <p className="text-[10px] font-black text-center uppercase tracking-widest text-gray-400 mb-6">{verdictModal.ticket.snReference?.sn || verdictModal.ticket.serialNumber}</p>

            <div className="mb-6">
              <span className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Kategori Kesulitan</span>
              <div className="grid grid-cols-3 gap-2">
                {DIFFICULTY_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSelectedDifficulty(opt.value)}
                    className={`py-2.5 rounded-xl text-[11px] font-bold uppercase tracking-widest border-2 transition ${selectedDifficulty === opt.value ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}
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
                className="w-full py-4 bg-green-50 border-2 border-green-200 text-green-700 font-black text-sm uppercase tracking-widest rounded-2xl hover:bg-green-100 hover:border-green-400 transition disabled:opacity-50 flex flex-col items-center justify-center gap-1"
              >
                <span className="flex items-center gap-2">
                  ✅ Berhasil Diperbaiki
                  <span className="text-[10px] font-bold normal-case tracking-normal text-green-500">→ kembali ke stok</span>
                </span>
                <span className="text-[9px] font-bold normal-case tracking-normal text-green-600 opacity-75">
                  Unit akan dikembalikan ke inventory
                </span>
              </button>
              <button
                onClick={() => handleInternalRepairVerdict('WRITTEN_OFF')}
                disabled={submittingVerdict || !selectedDifficulty}
                className="w-full py-4 bg-gray-800 border-2 border-gray-700 text-white font-black text-sm uppercase tracking-widest rounded-2xl hover:bg-gray-900 transition disabled:opacity-50 flex flex-col items-center justify-center gap-1"
              >
                <span className="flex items-center gap-2">
                  ❌ Tidak Dapat Diperbaiki
                  <span className="text-[10px] font-bold normal-case tracking-normal text-gray-400">→ antrean RMA</span>
                </span>
                <span className="text-[9px] font-bold normal-case tracking-normal text-gray-400 opacity-75">
                  Unit akan masuk antrean RMA
                </span>
              </button>
            </div>
            {/* Sparepart Digunakan */}
            <div className="mb-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">Sparepart Digunakan</span>
                <button
                  type="button"
                  onClick={() => setShowSparepartPicker(v => !v)}
                  className="text-[9px] font-bold uppercase tracking-widest text-blue-600 hover:text-blue-800 transition"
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
                    className="px-3 py-2 bg-black text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-800 transition"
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
                      <button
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

            <button onClick={() => { setVerdictModal({ isOpen: false, ticket: null }); setSelectedDifficulty(null); }} className="w-full py-3 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
          </div>
        </div>
      )}

      {/* MODAL SERAH TERIMA HASIL TEKNISI (diagnosa / repair / void / part discontinued) */}
      {pickupModal.isOpen && (() => {
        // Void/Part Discontinued doang yang nyembunyiin picker kesulitan (otomatis 1) —
        // NEEDS_PRICING tetap butuh picker penuh, itu beneran ada kerjaan repair.
        const hidesDifficulty = pickupModal.outcome === 'VOID' || pickupModal.outcome === 'PART_DISCONTINUED';
        const isValidForOutcome =
          (pickupModal.outcome === 'VOID' && !!pickupModal.voidReason.trim()) ||
          (pickupModal.outcome === 'NEEDS_PRICING' && !!pickupModal.diagnosisNotes.trim() && !!selectedDifficulty) ||
          (pickupModal.outcome === 'PART_DISCONTINUED') ||
          (pickupModal.outcome === 'REPAIR' && !!selectedDifficulty && !!pickupModal.diagnosisNotes.trim());
        const closeModal = () => { setPickupModal({ isOpen: false, ticketId: '', outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: '', serialNumber: '', parts: [] }); setSelectedDifficulty(null); };
        return (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl relative">
            <button onClick={closeModal} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${pickupModal.outcome === 'VOID' ? 'bg-gray-100 text-gray-500' : pickupModal.outcome === 'PART_DISCONTINUED' ? 'bg-orange-50 text-orange-500' : pickupModal.outcome === 'NEEDS_PRICING' ? 'bg-blue-50 text-blue-600' : 'bg-green-50 text-green-600'}`}>
              {pickupModal.outcome === 'VOID' ? <Ban size={32}/> : pickupModal.outcome === 'PART_DISCONTINUED' ? <ShieldAlert size={32}/> : pickupModal.outcome === 'NEEDS_PRICING' ? <FileText size={32}/> : <CheckCircle2 size={32}/>}
            </div>
            <h3 className="text-xl font-extrabold mb-1 uppercase tracking-widest text-center text-black">{pickupModal.outcome === 'VOID' ? 'Tandai Void' : pickupModal.outcome === 'PART_DISCONTINUED' ? 'Part Discontinued' : pickupModal.outcome === 'NEEDS_PRICING' ? 'Lapor Diagnosa' : 'Repair Selesai!'}</h3>
            {pickupModal.outcome === 'VOID' ? (
              <p className="text-[10px] font-bold text-gray-600 text-center mb-4 bg-gray-100 border border-gray-200 rounded-xl px-3 py-2">
                Kategori otomatis <b>1 · Gampang</b>. Isi hasil pemeriksaan di bawah — ini yang bakal muncul di invoice, jadi tulis temuan aslinya (bukan cuma "tidak ada kerusakan").
              </p>
            ) : pickupModal.outcome === 'PART_DISCONTINUED' ? (
              <p className="text-[10px] font-bold text-orange-700 text-center mb-4 bg-orange-50 border border-orange-200 rounded-xl px-3 py-2">
                Sparepart yang dibutuhkan sudah tidak diproduksi/tidak tersedia — perbaikan tidak bisa dilakukan. Kategori otomatis <b>1 · Gampang</b>.
              </p>
            ) : pickupModal.outcome === 'NEEDS_PRICING' ? (
              <p className="text-[10px] font-bold text-blue-700 text-center mb-4 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2">
                Unit sudah diperbaiki — tulis diagnosa & sparepart yang dipakai buat Admin ajukan harga ke pelanggan.
              </p>
            ) : (
              <p className="text-[10px] font-bold text-emerald-700 text-center mb-4 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                Unit selesai diperbaiki & siap dikembalikan. Wajib tulis diagnosa/tindakan pengerjaan di bawah.
              </p>
            )}

            {/* Input / Verifikasi Serial Number */}
            <div className="mb-4">
              <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5 block">Serial Number (SN)</label>
              <input
                type="text"
                value={pickupModal.serialNumber}
                onChange={e => setPickupModal(prev => ({ ...prev, serialNumber: e.target.value.toUpperCase() }))}
                placeholder="Kosongkan jika pudar/hilang"
                className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs font-mono font-bold outline-none focus:border-black uppercase bg-gray-50/50"
              />
            </div>

            {pickupModal.outcome === 'VOID' && (
              <div className="mb-4">
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5 block">Alasan / Hasil Pemeriksaan</label>
                <textarea
                  value={pickupModal.voidReason}
                  onChange={e => setPickupModal(prev => ({ ...prev, voidReason: e.target.value }))}
                  rows={3}
                  placeholder="Cth: Sudah dicek menyeluruh, konektor charging sempat kotor debu — dibersihkan, tidak ada kerusakan komponen."
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-xs font-bold outline-none focus:border-gray-400 resize-none"
                />
              </div>
            )}

            {pickupModal.outcome === 'PART_DISCONTINUED' && (
              <div className="mb-4">
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5 block">Nama Part (Opsional)</label>
                <input
                  type="text"
                  value={pickupModal.partNote}
                  onChange={e => setPickupModal(prev => ({ ...prev, partNote: e.target.value }))}
                  placeholder="Cth: Driver Unit Kiri"
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-xs font-bold outline-none focus:border-orange-400"
                />
              </div>
            )}

            {pickupModal.outcome === 'NEEDS_PRICING' && (
              <div className="mb-4">
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5 block">Catatan Teknisi / Sparepart</label>
                <textarea
                  value={pickupModal.diagnosisNotes}
                  onChange={e => setPickupModal(prev => ({ ...prev, diagnosisNotes: e.target.value }))}
                  rows={3}
                  placeholder="Contoh: Baterai kembung, sudah diganti unit Baterai baru..."
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-xs font-bold outline-none focus:border-blue-400 resize-none"
                />
              </div>
            )}

            {pickupModal.outcome === 'REPAIR' && (
              <div className="mb-4">
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-700 mb-1.5 flex items-center justify-between">
                  <span>Diagnosa / Tindakan Perbaikan <span className="text-red-500">*</span></span>
                  <span className="text-[9px] text-red-500 font-bold uppercase">Wajib Diisi</span>
                </label>
                <textarea
                  value={pickupModal.diagnosisNotes}
                  onChange={e => setPickupModal(prev => ({ ...prev, diagnosisNotes: e.target.value }))}
                  rows={3}
                  placeholder="Tuliskan temuan diagnosa dan tindakan perbaikan yang telah dilakukan..."
                  className="w-full border-2 border-emerald-200 rounded-xl px-3 py-2.5 text-xs font-bold outline-none focus:border-emerald-500 resize-none bg-emerald-50/20"
                />
              </div>
            )}

            {(pickupModal.outcome === 'NEEDS_PRICING' || pickupModal.outcome === 'REPAIR') && (
              <div className="mb-4">
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5 block">Tag Sparepart yang Dipakai (Opsional)</label>
                <SparepartTagPicker
                  tags={pickupModal.parts}
                  onChange={(parts) => setPickupModal(prev => ({ ...prev, parts }))}
                  spareparts={sparepartList}
                />
              </div>
            )}

            {!hidesDifficulty && (
              <div className="mb-6">
                <span className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Kategori Kesulitan</span>
                <div className="grid grid-cols-3 gap-2">
                  {DIFFICULTY_OPTIONS.map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSelectedDifficulty(opt.value)}
                      className={`py-2.5 rounded-xl text-[11px] font-bold uppercase tracking-widest border-2 transition ${selectedDifficulty === opt.value ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}
                    >
                      {opt.value} · {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              onClick={handleSubmitOutcome}
              disabled={!isValidForOutcome}
              className="w-full py-4 bg-black text-white font-black text-sm uppercase tracking-widest rounded-2xl hover:bg-gray-800 transition disabled:opacity-50 flex items-center justify-center gap-2"
            >
              <Send size={16} /> Kirim ke Front Desk
            </button>
            <p className="text-[9px] text-gray-400 text-center mt-3">Pelanggan belum dikabari — Front Desk yang akan konfirmasi, pilih ambil/kirim ke toko, &amp; set Ready.</p>
            <button onClick={closeModal} className="w-full py-3 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition mt-4">Batal</button>
          </div>
        </div>
        );
      })()}

      {/* HEADER HP: cari + filter, chat, lalu tab tahap */}
      <MobileSearchBar
        value={searchQuery}
        onChange={setSearchQuery}
        placeholder="Cari ID, invoice, nama, unit..."
        activeFilters={0}
        onOpenFilters={() => setMobileFiltersOpen(true)}
      >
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
            <SheetSegmented value={viewMode} onChange={setViewMode} options={[{ id: 'kanban', label: 'Papan' }, { id: 'list', label: 'Tabel' }]} />
          </SheetField>
          <div className="divide-y divide-gray-100">
            <SheetToggle label="Mode Nyaman" hint="Tulisan dan tombol lebih besar" checked={comfortMode} onChange={toggleComfortMode} />
            <SheetToggle label="Mode Lite" hint="Matikan efek visual agar lebih ringan" checked={liteMode} onChange={toggleLiteMode} />
          </div>
        </MobileSheet>
      )}

      {/* HEADER COMPACT & ULTRA-MINIMALIS */}
      <header className="max-md:hidden mb-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div>
            <h1 className="text-lg font-black uppercase tracking-wider text-black flex items-center gap-2">
              <Wrench size={18} className="text-blue-600"/> Papan Kerja Teknisi
            </h1>
            <p className="text-[11px] text-gray-500 font-medium">Antrean teknisi berurutan (FIFO), lapor diagnosa, dan pantau proses.</p>
          </div>
          {viewMode === 'kanban' && (
            <div className="relative z-10 flex items-center gap-1 shrink-0 ml-2">
              <button type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(-1); }} title="Geser kiri" className="w-7 h-7 rounded-lg bg-white shadow-xs border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black hover:bg-gray-50 transition cursor-pointer">
                <ChevronLeft size={14}/>
              </button>
              <button type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(1); }} title="Geser kanan" className="w-7 h-7 rounded-lg bg-white shadow-xs border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black hover:bg-gray-50 transition cursor-pointer">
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
            <button onClick={() => setViewMode('kanban')} className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 ${viewMode === 'kanban' ? 'bg-white text-black shadow-xs' : 'text-gray-500 hover:text-black'}`}>
              <Kanban size={14}/> Papan
            </button>
            <button onClick={() => setViewMode('list')} className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-all flex items-center gap-1.5 ${viewMode === 'list' ? 'bg-white text-black shadow-xs' : 'text-gray-500 hover:text-black'}`}>
              <LayoutList size={14}/> Tabel
            </button>
          </div>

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

          {/* [+] Mode Lite toggle */}
          {viewMode === 'kanban' && (
            <button
              type="button"
              onClick={toggleLiteMode}
              title={liteMode ? 'Mode Lite Aktif (UI Super Ringan). Klik untuk mode visual standar.' : 'Aktifkan Mode Lite (Matikan efek berat agar super cepat & ringan)'}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border shrink-0 ${
                liteMode
                  ? 'bg-amber-400 text-amber-950 border-amber-400 shadow-xs font-black'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
              }`}
            >
              <Zap size={14} className={liteMode ? 'fill-amber-950 text-amber-950' : 'text-amber-500'} />
              <span>Mode Lite</span>
              <span className={`w-1.5 h-1.5 rounded-full ${liteMode ? 'bg-amber-950' : 'bg-gray-300'}`} />
            </button>
          )}
        </div>
      </header>

      {/* FILTER & SEARCH ROW */}
      <div className={`mb-3 max-md:mb-0 max-md:bg-white max-md:px-3 max-md:pb-2 flex flex-col xl:flex-row justify-between items-start xl:items-center gap-3 transition-all ${viewMode === 'kanban' ? 'xl:justify-end max-md:hidden' : ''}`}>
        {viewMode === 'list' && (
          <div className="flex gap-1.5 overflow-x-auto w-full xl:w-auto pb-1 custom-scrollbar">
            <button onClick={() => setStatusFilter('All')} className={`px-3 py-1.5 rounded-xl text-[10px] font-extrabold uppercase tracking-wider flex-shrink-0 transition-colors border ${statusFilter === 'All' ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
              Semua Tiket
            </button>
            {columns.map(col => (
              <button key={col.id} onClick={() => setStatusFilter(col.id)} className={`px-3 py-1.5 rounded-xl text-[10px] font-extrabold uppercase tracking-wider flex-shrink-0 flex items-center gap-1.5 transition-colors border ${statusFilter === col.id ? col.badge.replace('bg-', 'bg-').replace('text-', 'text-') + ' border-transparent' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
                <col.icon size={12}/> {col.title}
              </button>
            ))}
          </div>
        )}

        <div className="max-md:hidden relative w-full xl:w-72 shrink-0">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input 
            type="text" 
            placeholder="Cari ID / Inv / Nama / Unit..." 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-white border border-gray-200 rounded-xl text-xs font-semibold focus:outline-none focus:border-black transition"
          />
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
              ? (t: any) => canTakeNow(t) || t.agentEmail === agent.email || t.requestTakeBy === agent.email
              : (t: any) => t.agentEmail === agent.email;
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
                  liteMode ? 'bg-slate-100 rounded-2xl p-2.5 border border-slate-300' : 'bg-gray-50/50 rounded-2xl p-2.5 border border-gray-200/60'
                }`}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => handleDrop(e, col.id)}
              >
                {/* Column Header */}
                <div className="max-md:hidden flex items-center justify-between mb-3 px-1 pt-0.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className={`p-1 rounded-lg border ${col.badge.split(' ')[0]} ${col.border}`}>
                      <col.icon size={comfortMode ? 17 : 14} className={col.badge.split(' ')[1]} />
                    </div>
                    <h2 className={`${comfortMode ? 'text-sm sm:text-base' : 'text-xs'} font-black uppercase tracking-wider text-gray-800 truncate`}>{col.title}</h2>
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
                      <span className={`text-[9px] font-black px-2 py-0.5 rounded-full bg-rose-500 text-white flex items-center gap-1`}>
                        💬 {unreadColCount}
                      </span>
                    )}
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${col.badge} ${col.border}`}>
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
                  {isQueueCol && (
                    <button type="button" onClick={() => setQueueSortAsc(v => !v)} className="md:hidden shrink-0 h-9 px-2 flex items-center gap-1 text-[13px] font-semibold text-gray-600">
                      {queueSortAsc ? <ArrowUp size={14}/> : <ArrowDown size={14}/>} {queueSortAsc ? 'Terlama' : 'Terbaru'}
                    </button>
                  )}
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
                      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">
                        {activeQuickFilter !== 'all' ? (isQueueCol ? 'Belum ada tiket yang bisa diambil' : 'Tidak ada tiket Anda di sini') : isSearching || onlyUnreadFilter ? 'Tidak ada kecocokan' : 'Kosong'}
                      </p>
                    </div>
                  )}
                  
                  {visibleTickets.map(ticket => {
                    const isMine = ticket.agentEmail === agent.email;
                    const isUnread = !!ticket.unreadAdmin;
                    const isWaitingReply = !isUnread && (ticket.waitingReply === true || ticket.lastMessageSender === 'customer');
                    
                    // Palet warna kartu teknisi compact & modern
                    const techCardTheme = 
                      isUnread
                        ? 'bg-rose-50/50 border-rose-300 ring-2 ring-rose-400/40 shadow-sm'
                        : isWaitingReply
                          ? 'bg-amber-50/50 border-amber-300 ring-2 ring-amber-400/30 shadow-sm'
                          : ticket.status === 'Cancel Perbaikan'
                            ? 'bg-red-50/70 border-red-300 shadow-xs'
                            : ticket.costStatus === 'Offer Rejected'
                              ? 'bg-red-50/60 border-red-300 shadow-xs'
                              : ticket.costStatus === 'Approved'
                                ? 'bg-emerald-50/50 border-emerald-300 shadow-xs'
                                : (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval')
                                  ? 'bg-amber-50/60 border-amber-300 shadow-xs'
                                  : (ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel')
                                    ? 'bg-red-50/50 border-red-300 shadow-xs'
                                    : ticket.costStatus === 'Needs Pricing'
                                      ? 'bg-purple-50/40 border-purple-200'
                                      : ticket.isExchange 
                                        ? 'bg-amber-50 border-amber-300 shadow-xs'
                                        : ticket.isWarranty 
                                          ? 'bg-amber-50/40 border-amber-200' 
                                          : ticket.isPriority 
                                            ? 'bg-rose-50/30 border-rose-200' 
                                            : 'bg-white border-gray-200/80 hover:border-gray-300 shadow-xs';

                    return (
                      <div
                        key={ticket.id}
                        draggable={isMine}
                        onDragStart={(e) => handleDragStart(e, ticket.id)}
                        className={`relative ${comfortMode ? 'p-5' : 'p-3.5'} rounded-2xl border ${liteMode ? 'transition-none' : 'transition-all'} group ${techCardTheme} ${isMine ? 'cursor-grab active:cursor-grabbing hover:shadow-md' : ''}`}
                      >
                        {/* TOP ALERT BANNER UNTUK CHAT PELANGGAN */}
                        {isUnread ? (
                          <div 
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setQuickChatTicket(ticket);
                            }}
                            className={`${comfortMode ? 'mb-3 px-3.5 py-2.5' : 'mb-2 px-2.5 py-1.5'} rounded-xl bg-gradient-to-r from-rose-500 to-rose-600 text-white flex items-center justify-between cursor-pointer hover:brightness-105 transition shadow-xs`}
                            title="Chat baru! Klik untuk membalas"
                          >
                            <div className="flex items-center gap-2 min-w-0 pr-2">
                              <span className={`w-2.5 h-2.5 rounded-full bg-white shrink-0`} />
                              <span className={`${comfortMode ? 'text-xs' : 'text-[9px]'} font-black uppercase tracking-wider shrink-0`}>Chat Baru:</span>
                              <p className={`${comfortMode ? 'text-sm' : 'text-[11px]'} font-bold truncate leading-tight`}>
                                "{ticket.lastMessage || 'Pelanggan mengirim pesan'}"
                              </p>
                            </div>
                            <span className={`${comfortMode ? 'text-xs px-3 py-1' : 'text-[9px] px-2 py-0.5'} font-black uppercase bg-white/25 rounded-md shrink-0`}>
                              Balas →
                            </span>
                          </div>
                        ) : isWaitingReply ? (
                          <div 
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setQuickChatTicket(ticket);
                            }}
                            className={`${comfortMode ? 'mb-3 px-3.5 py-2.5' : 'mb-2 px-2.5 py-1.5'} rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-white flex items-center justify-between cursor-pointer hover:brightness-105 transition shadow-xs`}
                            title="Sudah dibaca tapi belum dijawab! Klik untuk membalas"
                          >
                            <div className="flex items-center gap-2 min-w-0 pr-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-white/80 shrink-0" />
                              <span className={`${comfortMode ? 'text-xs' : 'text-[9px]'} font-black uppercase tracking-wider shrink-0`}>Belum Dibalas:</span>
                              <p className={`${comfortMode ? 'text-sm' : 'text-[11px]'} font-bold truncate leading-tight`}>
                                "{ticket.lastMessage || 'Menunggu balasan teknisi'}"
                              </p>
                            </div>
                            <span className={`${comfortMode ? 'text-xs px-3 py-1' : 'text-[9px] px-2 py-0.5'} font-black uppercase bg-white/25 rounded-md shrink-0`}>
                              Balas →
                            </span>
                          </div>
                        ) : null}

                        {/* Top ID & Meta Row */}
                        <div className={`flex justify-between items-center ${comfortMode ? 'mb-2.5' : 'mb-1.5'}`}>
                          <div className="flex items-center gap-2 min-w-0">
                            {isMine && <GripHorizontal size={comfortMode ? 16 : 13} className="max-md:hidden text-gray-400 cursor-grab shrink-0" />}
                            <span className={`${comfortMode ? 'text-sm' : 'text-[10px]'} font-mono font-black text-gray-800 tracking-wider`}>
                              #{ticket.id.replace(/-/g, '').slice(0, 10)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setDetailTicket(ticket); }}
                              title="Lihat detail lengkap"
                              className="text-gray-400 hover:text-black hover:bg-gray-200/60 rounded-full p-0.5 max-md:p-2 max-md:-m-1 transition shrink-0"
                            >
                              <Info size={comfortMode ? 16 : 12} className="max-md:w-[18px] max-md:h-[18px]" />
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {ticket.isExchange && (
                              <span className={`bg-amber-500 text-white ${comfortMode ? 'text-[10.5px] px-2.5 py-0.5' : 'text-[8px] px-1.5 py-0.5'} rounded font-black uppercase tracking-wider`}>
                                Tukar Baru
                              </span>
                            )}
                            {!ticket.agentEmail ? (
                              <span className={`${comfortMode ? 'text-[10.5px] px-2.5 py-0.5' : 'text-[8px] px-1.5 py-0.5'} font-black uppercase tracking-wider text-orange-600 bg-orange-50 border border-orange-200 rounded-md`}>
                                Antrean
                              </span>
                            ) : (
                              <span className={`${comfortMode ? 'text-[10.5px] px-2.5 py-0.5 max-w-[130px]' : 'text-[8px] px-1.5 py-0.5 max-w-[85px]'} font-bold uppercase tracking-wider rounded-md border truncate ${isMine ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'bg-gray-50 border-gray-200 text-gray-600'}`}>
                                {ticket.agentName || ticket.agentEmail.split('@')[0]}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Product Name */}
                        <h3 onClick={() => setDetailTicket(ticket)} className={`font-black ${comfortMode ? 'text-base md:text-[17px] mb-2 leading-tight' : 'text-xs mb-1 leading-snug max-md:text-[15px] max-md:font-bold'} max-md:cursor-pointer md:pointer-events-none text-black line-clamp-1`}>
                          {ticket.productName}
                        </h3>

                        {/* Compact Badges Row */}
                        <div className={`flex flex-wrap items-center gap-1.5 ${comfortMode ? 'mb-2.5' : 'mb-1.5'}`}>
                          {ticket.brand && <span className={`bg-gray-100 text-gray-600 ${comfortMode ? 'px-2.5 text-[10.5px] font-black py-1' : 'px-1.5 text-[8px] font-bold py-0.5'} rounded uppercase border border-gray-200/60`}>{ticket.brand}</span>}
                          {ticket.unitOrigin === 'LN' && <span className={`bg-orange-50 text-orange-600 ${comfortMode ? 'px-2.5 text-[10.5px] font-black py-1' : 'px-1.5 text-[8px] font-bold py-0.5'} rounded uppercase border border-orange-200`}>🌏 LN</span>}
                          {ticket.location && <span className={`bg-blue-50 text-blue-600 ${comfortMode ? 'px-2.5 text-[10.5px] font-black py-1' : 'px-1.5 text-[8px] font-bold py-0.5'} rounded uppercase border border-blue-100`}>📍 {getStoreName(ticket.location)}</span>}
                          {ticket.isWarranty && <span className={`bg-amber-50 text-amber-700 ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase border border-amber-200`}>GARANSI</span>}
                          {!ticket.isWarranty && ticket.isPriority && <span className={`bg-red-50 text-red-600 ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase border border-red-100`}>PRIORITAS</span>}
                          {isPartApprovalPending(ticket) && <span className={`bg-amber-50 text-amber-700 ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase border border-amber-200`}>{ticket.partApproval?.status === 'OUT_OF_STOCK' ? 'PART KOSONG' : 'TUNGGU ACC PART'}</span>}
                          {ticket.voidCheck && <span className={`bg-slate-100 text-slate-700 ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase border border-slate-200`}>VOID</span>}
                          {ticket.costStatus === 'Approved' && <span className={`bg-emerald-100 text-emerald-800 border border-emerald-200 ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase`}>ACC BIAYA</span>}
                          {(ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') && <span className={`bg-amber-100 text-amber-800 border border-amber-200 ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase`}>MENUNGGU ACC</span>}
                          {ticket.costStatus === 'Needs Pricing' && <span className={`bg-purple-100 text-purple-800 border border-purple-200 ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase`}>BUTUH HARGA</span>}
                          {ticket.costStatus === 'Offer Rejected' && <span className={`bg-red-600 text-white ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase`}>HARGA DITOLAK</span>}
                          {ticket.status === 'Cancel Perbaikan' && <span className={`bg-red-600 text-white ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase`}>CANCEL PERBAIKAN</span>}
                          {ticket.status === 'Approved - Ready to Repair' && <span className={`bg-emerald-600 text-white ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase`}>PART TIBA</span>}
                          {['Waiting Sparepart', 'Waiting Pricing', 'Waiting Approval'].includes(ticket.status) && (
                            <span className={`bg-amber-100 text-amber-800 border border-amber-200 ${comfortMode ? 'px-2.5 text-[10.5px] py-1' : 'px-1.5 text-[8px] py-0.5'} rounded font-black uppercase`}>DIOPER KE ADMIN</span>
                          )}
                        </div>

                        {/* Issue snippet — sengaja disembunyikan di Mode Nyaman agar kartu tetap compact dan ringkas */}
                        {!comfortMode && ticket.issueSummary && (
                          <p className="text-[10px] text-gray-500 line-clamp-1 leading-snug mb-1.5 font-medium">{ticket.issueSummary}</p>
                        )}

                        {/* Tech Notes if any */}
                        {isMine && ticket.techNotes && (
                          <div className="flex items-center justify-between gap-1 bg-blue-50/70 border border-blue-100 rounded-lg px-2 py-1 mb-1.5">
                            <p className={`${comfortMode ? 'text-xs' : 'text-[9px]'} text-blue-900 leading-snug line-clamp-1 flex-1 font-medium`}>"{ticket.techNotes}"</p>
                            <button
                              type="button"
                              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setReportModal({ isOpen: true, ticketId: ticket.id, techNotes: ticket.techNotes || '', isEditMode: true, parts: ticket.neededSpareparts || [] }); }}
                              title="Edit catatan"
                              className="text-blue-500 hover:text-blue-700 transition shrink-0"
                            >
                              <Pencil size={comfortMode ? 14 : 11}/>
                            </button>
                          </div>
                        )}

                        {/* Customer & SLA Row */}
                        <div className={`flex items-center justify-between ${comfortMode ? 'text-xs sm:text-[13px] py-2 mb-2.5' : 'text-[10px] py-1 mb-1.5'} text-gray-500 border-t border-gray-100/80`}>
                          <div className={`truncate min-w-0 ${comfortMode ? 'max-w-[240px]' : 'max-w-[170px] max-md:max-w-none'}`}>
                            <span className={`font-black ${comfortMode ? 'text-gray-900 text-[13px]' : 'text-gray-700 text-[10px]'}`}>{ticket.userName || 'Pelanggan'}</span>
                            {ticket.phone && <span className={`${comfortMode ? 'text-gray-500 font-semibold text-xs' : 'text-gray-400 font-medium text-[10px]'}`}> • {ticket.phone}</span>}
                          </div>
                          {(() => {
                            const sla = getSLAInfo(ticket);
                            return sla.total ? (
                              <span className={`${comfortMode ? 'text-[10px] px-2.5 py-1' : 'text-[8px] px-1.5 py-0.5'} font-bold rounded border shrink-0 ${sla.totalClass}`}>
                                ⏱ {sla.total}
                              </span>
                            ) : null;
                          })()}
                        </div>

                        {/* Action Buttons & Quick Chat Button */}
                        <div className="flex items-center max-md:items-start gap-2 pt-0.5">
                          <div className="flex-1 min-w-0">
                            {renderActionButtons(ticket, false, comfortMode)}
                          </div>
                          {ticket.ticketType !== 'INTERNAL_STOCK_REPAIR' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setQuickChatTicket(ticket);
                              }}
                              title={isUnread ? 'Ada chat baru! Klik untuk membalas' : isWaitingReply ? 'Sudah dibaca tapi belum dijawab! Klik untuk membalas' : 'Buka Quick Chat'}
                              className={`${comfortMode ? 'h-11 px-4 text-xs font-black' : 'h-8 max-md:h-11 max-md:w-11 px-2.5 text-[10px]'} rounded-xl font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition shrink-0
                                ${isUnread 
                                  ? 'bg-rose-500 text-white hover:bg-rose-600 shadow-xs' 
                                  : isWaitingReply
                                    ? 'bg-amber-500 text-white hover:bg-amber-600 shadow-xs'
                                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-black'}`}
                            >
                              <MessageSquare size={comfortMode ? 16 : 13} />
                              <span className="hidden sm:inline">{isUnread ? 'Balas' : isWaitingReply ? 'Jawab' : 'Chat'}</span>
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
                        className="w-full py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-gray-700 hover:text-black border border-slate-200 text-[10px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer active:scale-[0.99]"
                      >
                        <span>+10 Tiket Lagi</span>
                        <span className="text-[9px] text-gray-400 font-bold">({remainingCount} tersisa)</span>
                      </button>
                      <p className="text-[8px] text-gray-400 mt-1 font-medium">Scroll ke bawah untuk memuat otomatis</p>
                    </div>
                  )}
                  {!hasMore && columnTickets.length > INITIAL_COL_LIMIT && (
                    <div className="py-2 text-center text-[9px] text-gray-400 font-bold uppercase tracking-wider">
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
          <div className="hidden lg:grid grid-cols-12 gap-4 px-6 py-4 bg-gray-50 border-b border-gray-100 text-[10px] font-black uppercase tracking-widest text-gray-400 sticky top-0 z-10">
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
                 <h3 className="text-sm font-extrabold text-gray-400 uppercase tracking-widest">Tidak ada tiket</h3>
              </div>
            ) : (
              paginatedTickets.map(ticket => {
                const isMine = ticket.agentEmail === agent.email;
                return (
                  <div key={ticket.id} className="flex flex-col lg:grid lg:grid-cols-12 gap-4 items-start lg:items-center px-6 max-md:px-4 py-3.5 max-md:gap-2.5 border-b border-gray-50 transition-colors hover:bg-gray-50/80 group">
                    <div className="lg:col-span-2 w-full">
                       <div className="flex items-center gap-2 mb-1">
                          <span className="text-[10px] font-black text-black uppercase tracking-widest">{ticket.id.slice(0,14)}</span>
                          <button
                            type="button"
                            onClick={(e) => { e.preventDefault(); setDetailTicket(ticket); }}
                            title="Lihat detail tiket"
                            className="text-gray-300 hover:text-black hover:bg-gray-100 rounded-full p-0.5 transition shrink-0"
                          >
                            <Info size={12} />
                          </button>
                       </div>
                       <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest flex items-center gap-1 mb-1"><Clock size={10}/> {getTimeLabel(ticket.updatedAt)}</span>
                       {(() => { const sla = getSLAInfo(ticket); const check = getCheckPhaseInfo(ticket); return (
                         <div className="flex flex-wrap gap-1">
                           {sla.total && <span className={`text-[7px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${sla.totalClass}`}>⏱ {sla.total}</span>}
                           {sla.tech && <span className={`text-[7px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${sla.techClass}`}>🔧 {sla.tech}</span>}
                           {check && <span className={`text-[7px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${check.cls}`}>🔍 {check.label}</span>}
                         </div>
                       ); })()}
                    </div>

                    <div className="lg:col-span-2 w-full">
                       <p className="text-[11px] font-bold uppercase tracking-widest text-gray-800 line-clamp-1 mb-0.5">{ticket.userName || 'Pelanggan'}</p>
                       {ticket.phone && <p className="text-[9px] font-semibold text-gray-400 mb-1.5">📞 {ticket.phone}</p>}
                       <button 
                         type="button" 
                         onClick={(e) => { 
                           e.preventDefault(); 
                           e.stopPropagation(); 
                           setQuickChatTicket(ticket); 
                         }} 
                         className={`text-[10px] font-bold uppercase tracking-widest flex items-center gap-1 transition ${ticket.unreadAdmin ? 'text-red-500 hover:text-red-600 font-black' : 'text-blue-500 hover:text-blue-700'}`}
                       >
                         <MessageSquare size={12} />
                         {ticket.unreadAdmin ? 'Chat Baru' : 'Quick Chat'}
                       </button>
                    </div>

                    <div className="lg:col-span-3 w-full">
                       <div className="flex flex-col gap-0.5 mb-0.5">
                          <p className="text-xs font-black text-black line-clamp-1">{ticket.productName}</p>
                          <p className="text-[10px] font-mono text-gray-500">
                            SN: <span className="font-bold text-gray-700">{ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || '—')}</span>
                          </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              {ticket.brand && <span className="text-[8px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{ticket.brand}</span>}
                              {ticket.unitOrigin === 'LN' && <span className="text-[8px] font-bold text-orange-600 uppercase bg-orange-50 border border-orange-200 px-1.5 py-0.5 rounded">🌏 LN</span>}
                              {ticket.location && <span className="text-[8px] font-bold text-blue-500 uppercase bg-blue-50 px-1.5 py-0.5 rounded flex items-center gap-0.5">📍 {getStoreName(ticket.location)}</span>}
                              {ticket.isWarranty && <span className="bg-amber-50 text-amber-600 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-amber-200 flex items-center gap-1"><ShieldAlert size={8}/> PRIORITAS GARANSI</span>}
                              {!ticket.isWarranty && ticket.isPriority && <span className="bg-red-50 text-red-600 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-red-100 flex items-center gap-1"><Flame size={8}/></span>}
                              {isPartApprovalPending(ticket) && <span className="bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-amber-200">{ticket.partApproval?.status === 'OUT_OF_STOCK' ? 'Part Kosong' : 'Tunggu ACC Part'}</span>}
                              {ticket.costStatus === 'Approved' && <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 px-1.5 py-0.5 rounded text-[7px] font-black uppercase">✅ DI-ACC</span>}
                              {(ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') && <span className="bg-amber-100 text-amber-800 border border-amber-300 px-1.5 py-0.5 rounded text-[7px] font-black uppercase">⏳ MENUNGGU ACC</span>}
                              {(ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') && <span className="bg-red-100 text-red-800 border border-red-300 px-1.5 py-0.5 rounded text-[7px] font-black uppercase">❌ DITOLAK</span>}
                              {ticket.costStatus === 'Needs Pricing' && <span className="bg-purple-100 text-purple-800 border border-purple-300 px-1.5 py-0.5 rounded text-[7px] font-black uppercase">⚡ BUTUH HARGA</span>}
                           </div>
                       </div>
                       <p className="text-[10px] text-gray-500 line-clamp-1 font-medium mt-1">{ticket.issueSummary}</p>
                    </div>

                    <div className="lg:col-span-2 w-full flex flex-col gap-1 items-start">
                       <span className={`text-[9px] font-extrabold uppercase tracking-widest px-2.5 py-1.5 rounded-md border w-max ${getStatusBadge(ticket.status)}`}>{ticket.status}</span>
                       {!ticket.agentEmail ? (
                         <span className="text-[8px] font-bold uppercase tracking-widest text-orange-500">Menunggu Diambil</span>
                       ) : (
                         <span className={`text-[8px] font-bold uppercase tracking-widest ${isMine ? 'text-indigo-600' : 'text-gray-400'}`}>Oleh: {ticket.agentName || ticket.agentEmail.split('@')[0]}</span>
                       )}
                       {isMine && ticket.techNotes && (
                         <button
                           type="button"
                           onClick={(e) => { e.preventDefault(); setReportModal({ isOpen: true, ticketId: ticket.id, techNotes: ticket.techNotes || '', isEditMode: true, parts: ticket.neededSpareparts || [] }); }}
                           className="text-[8px] font-bold uppercase tracking-widest text-blue-500 hover:text-blue-700 transition flex items-center gap-1"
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
               <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                 Halaman {currentPage} dari {totalPages} <span className="lowercase normal-case mx-1 font-medium">({sortedListTickets.length} tiket)</span>
               </p>
               <div className="flex items-center gap-2">
                  <button onClick={() => setCurrentPage(p => Math.max(1, p - 1))} disabled={currentPage === 1} className="p-2 border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50 hover:text-black disabled:opacity-30 transition">
                     <ChevronLeft size={16}/>
                  </button>
                  <button onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} className="p-2 border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50 hover:text-black disabled:opacity-30 transition">
                     <ChevronRight size={16}/>
                  </button>
               </div>
            </div>
          )}
        </div>
      )}

      {detailTicket && <TicketDrawer ticket={detailTicket} agent={agent} initialTab="info" onClose={() => setDetailTicket(null)} />}
      {quickChatTicket && <TicketDrawer ticket={quickChatTicket} agent={agent} onClose={() => setQuickChatTicket(null)} />}
    </div>
  );
}