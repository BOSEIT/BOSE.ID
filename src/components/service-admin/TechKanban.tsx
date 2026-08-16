"use client";

import { useState, useEffect, useRef } from 'react';
import { db, auth } from "@/lib/firebase";
import { collection, query, onSnapshot, doc, updateDoc, serverTimestamp, addDoc, getDoc, increment, where, runTransaction } from 'firebase/firestore';
import { Wrench, Package, ChevronRight, ChevronLeft, X, UserPlus, SendToBack, Search, Clock, CheckCircle2, Activity, LayoutList, Kanban, RotateCcw, GripHorizontal, FileText, ShieldAlert, Flame, ArrowUp, ArrowDown, Pencil, Ban } from 'lucide-react';
import toast from 'react-hot-toast';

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

  const [viewMode, setViewMode] = useState('kanban'); 
  const [statusFilter, setStatusFilter] = useState('All'); 

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15; 

  const [confirmModal, setConfirmModal] = useState<{ isOpen: boolean; ticketId: string; action: string; message: string; autoMessage: string; silent?: boolean }>({ isOpen: false, ticketId: '', action: '', message: '', autoMessage: '' });
  // isEditMode: revisi catatan yang udah pernah dikirim — submit-nya cuma update
  // teksnya doang, nggak ikut mindahin status/costStatus kayak submit pertama kali.
  const [reportModal, setReportModal] = useState({ isOpen: false, ticketId: '', techNotes: '', isEditMode: false });
  const [verdictModal, setVerdictModal] = useState<{ isOpen: boolean; ticket: any | null }>({ isOpen: false, ticket: null });
  const [submittingVerdict, setSubmittingVerdict] = useState(false);
  // outcome VOID: tiket "dicek, ternyata nggak perlu diperbaiki". outcome PART_DISCONTINUED:
  // butuh sparepart yang udah nggak diproduksi/nggak tersedia jadi nggak bisa diperbaiki.
  // Keduanya tetap lewat serah terima normal tapi kategori kesulitan otomatis 1 (Gampang).
  const [pickupModal, setPickupModal] = useState<{ isOpen: boolean; ticketId: string; outcome: 'REPAIR' | 'VOID' | 'PART_DISCONTINUED'; partNote: string }>({ isOpen: false, ticketId: '', outcome: 'REPAIR', partNote: '' });
  // Urutan kolom "Antrean Masuk" — true = terlama dulu (default, FIFO), false = terbaru dulu.
  const [queueSortAsc, setQueueSortAsc] = useState(true);

  // Klik-tahan-geser buat scroll papan ke samping — kolomnya banyak (5), scrollbar
  // horizontal tipis/gampang kelewatan dan mouse biasa nggak bisa scroll ke samping
  // tanpa Shift, jadi orang kepaksa zoom out browser. Ini alternatifnya.
  const boardScrollRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    if (!agent) return; // [+] GUARD AUTHENTICATION

    // [+] EFISIENSI: teknisi cuma perlu lihat pipeline aktif, bukan histori Cancelled/Closed selamanya.
    const q = query(collection(db, "tickets"), where("status", "not-in", ["Cancelled", "Closed"]));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setTickets(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any })));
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
        tx.update(ticketRef, {
          agentEmail: agent.email,
          agentName: agentName,
          requestTakeBy: null,
          requestTakeName: null,
          requestTakeStatus: null,
          assignedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });
      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `Teknisi ${agentName} mengambil alih tiket ini dari antrean.`,
        createdAt: serverTimestamp()
      });
      toast.success("Tiket berhasil diambil!");
    } catch (e: any) {
      if (e?.message === 'ALREADY_TAKEN') toast.error("Gagal — tiket ini baru saja diambil teknisi lain.");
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
      // "Langsung Perbaiki" keluar dari On Check tanpa lewat Lapor Diagnosa —
      // tetap catat akhir fase pengecekan buat timer "Waktu Cek".
      const currentTicket = tickets.find(t => t.id === ticketId);
      const leavingOnCheck = currentTicket?.status === 'On Check' && action === 'In Repair';

      await updateDoc(doc(db, "tickets", ticketId), {
        status: action,
        updatedAt: serverTimestamp(),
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
                   headers: { 'Content-Type': 'application/json' },
                   body: JSON.stringify({
                      email: ticketData.userEmail,
                      ticketId: ticketId,
                      status: action,
                      customerName: ticketData.userName,
                      productName: ticketData.productName,
                      message: autoMessage || "Teknisi memperbarui status perangkat Anda."
                   })
                });
                // Review request saat teknisi mark sebagai Completed/Ready to Pickup
                if (['Completed', 'Ready to Pickup', 'Ready to Ship'].includes(action) && !ticketData.reviewEmailSent) {
                   await fetch('/api/send-service-email', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                         email: ticketData.userEmail,
                         ticketId: ticketId,
                         action: 'REVIEW_REQUEST',
                         customerName: ticketData.userName,
                         productName: ticketData.productName,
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
        setReportModal({ isOpen: false, ticketId: '', techNotes: '', isEditMode: false });
      }
      return;
    }

    if(!reportModal.techNotes.trim()) return toast.error("Catatan diagnosa wajib diisi!");
    const toastId = toast.loading("Mengirim laporan ke Admin...");

    try {
      await updateDoc(doc(db, "tickets", reportModal.ticketId), {
        techNotes: reportModal.techNotes,
        costStatus: 'Needs Pricing',
        status: 'Waiting Sparepart',
        checkPhaseEndedAt: serverTimestamp(),
        unreadAdminInternal: true,
        updatedAt: serverTimestamp()
      });

      await addDoc(collection(db, `tickets/${reportModal.ticketId}/internalMessages`), {
        text: `[DIAGNOSA TEKNISI]\nKendala & Sparepart yang dibutuhkan:\n${reportModal.techNotes}\n\nMohon Admin untuk meninjau dan mengajukan penawaran harga ke pelanggan.`,
        senderId: auth.currentUser?.uid || 'tech', senderName: agentName, isAdmin: true, createdAt: serverTimestamp()
      });

      await addDoc(collection(db, `tickets/${reportModal.ticketId}/logs`), {
        text: `Teknisi ${agentName} mengirimkan diagnosa ke Admin untuk pengajuan harga.`, createdAt: serverTimestamp()
      });

      toast.success("Laporan terkirim ke Admin!", { id: toastId });
    } catch(e) {
      toast.error("Gagal mengirim laporan", { id: toastId });
    } finally {
      setReportModal({ isOpen: false, ticketId: '', techNotes: '', isEditMode: false });
    }
  };

  const handlePickupChoice = async (method: 'PICKUP_HERE' | 'SHIP_TO_STORE') => {
    const { ticketId, outcome, partNote } = pickupModal;
    if (!ticketId) return;
    // Void/Part Discontinued otomatis kategori 1 (Gampang) — picker disembunyikan di mode ini.
    const difficulty = outcome !== 'REPAIR' ? 1 : selectedDifficulty;
    if (!difficulty) return toast.error('Pilih kategori kesulitan dulu!');
    const toastId = toast.loading('Memperbarui status...');
    try {
      // Berhenti di "Completed" — belum langsung Ready to Pickup/Ship. Pelanggan
      // belum dikabari di sini; Front Desk yang akan set Ready Pickup/Ship setelah
      // unit dicek/dikemas ulang, biar notifikasi cuma sekali dan nggak mendahului.
      await updateDoc(doc(db, 'tickets', ticketId), {
        status: 'Completed',
        pickupMethod: method,
        difficulty,
        completedAt: serverTimestamp(),
        checkPhaseEndedAt: serverTimestamp(),
        ...(outcome === 'VOID' ? { voidCheck: true } : {}),
        ...(outcome === 'PART_DISCONTINUED' ? { partDiscontinued: true, partDiscontinuedNote: partNote.trim() || '' } : {}),
        // Void/Part Discontinued berarti nggak ada perbaikan yang beneran kejadian —
        // bersihin proposal harga yang mungkin udah di-ACC sebelumnya (misal ternyata
        // part-nya baru ketauan discontinued pas udah di tengah proses), biar invoice
        // nggak salah nampilin tagihan yang udah nggak relevan.
        ...(outcome !== 'REPAIR' ? { costStatus: null, costDetails: [], totalCost: 0 } : {}),
        updatedAt: serverTimestamp(),
      });
      const outcomeLog = outcome === 'VOID'
        ? 'Tiket di-Void — unit sudah dicek, tidak ada kerusakan yang perlu diperbaiki.'
        : outcome === 'PART_DISCONTINUED'
        ? `Tiket ditandai Part Discontinued — sparepart yang dibutuhkan sudah tidak diproduksi/tidak tersedia.${partNote.trim() ? ` Part: ${partNote.trim()}.` : ''}`
        : `Repair selesai (kategori: ${DIFFICULTY_OPTIONS.find(d => d.value === difficulty)?.label}).`;
      await addDoc(collection(db, `tickets/${ticketId}/logs`), {
        text: `${outcomeLog} Metode pengambilan: ${method === 'PICKUP_HERE' ? 'Ambil di Service Center' : 'Kirim ke Toko Asal'}. Menunggu Front Desk set Ready.`,
        createdAt: serverTimestamp()
      });
      toast.success('Status diperbarui! Menunggu Front Desk set Ready.', { id: toastId });

      // Invoice sekarang dikirim manual (tombol "Kirim Invoice" di panel Info & Aksi),
      // bukan auto pas repair kelar — soalnya "Completed" belum tentu berarti tiketnya
      // final, bisa aja masih ada koreksi/pembatalan sebelum unit bener-bener diambil.
    } catch {
      toast.error('Gagal memperbarui status.', { id: toastId });
    } finally {
      setPickupModal({ isOpen: false, ticketId: '', outcome: 'REPAIR', partNote: '' });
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

    if (targetStatus === 'On Check') {
      message = 'Mulai proses pengecekan?';
      autoMessage = '⚙️ Teknisi mulai melakukan pengecekan menyeluruh pada perangkat Anda.';
    } else if (targetStatus === 'In Repair') {
      message = 'Langsung mulai perbaikan?';
      autoMessage = '🔧 Perangkat Anda sedang dalam proses perbaikan oleh teknisi.';
    } else if (targetStatus === 'Completed') {
      // Silent — pelanggan belum dikabari di sini, notif "siap diambil" baru
      // dikirim pas Front Desk beneran set Ready Pickup, biar nggak dobel.
      message = 'Tandai perbaikan selesai dan telah lolos QC? (Pelanggan belum akan dikabari — Front Desk yang akan set Ready Pickup)';
      autoMessage = '';
      silent = true;
    } else if (targetStatus === 'Waiting Sparepart') {
      message = 'Ubah ke status Menunggu Sparepart / ACC?';
      autoMessage = '⏳ Tiket sedang dalam status menunggu persetujuan harga atau ketersediaan sparepart.';
    } else if (targetStatus === 'In Queue') {
      message = 'Kembalikan tiket ke Antrean Masuk?';
      autoMessage = 'Tiket dikembalikan ke antrean pengecekan.';
    }

    setConfirmModal({ isOpen: true, ticketId, action: targetStatus, message, autoMessage, silent });
  };

  const getPreviousStatus = (status: string) => {
    if (status === 'On Check') return 'In Queue';
    if (status === 'Waiting Sparepart') return 'On Check';
    if (status === 'In Repair') return 'On Check';
    if (status === 'Completed') return 'In Repair';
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
      cls: 'bg-red-50 text-red-600 border-red-200 animate-pulse',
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
      const score = (t: any) => (t.isWarranty ? 2 : 0) + (t.isPriority ? 1 : 0);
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

  const columns = [
    { id: 'In Queue', title: 'Antrean Masuk', statuses: ['In Queue'], icon: LayoutList, badge: 'bg-gray-100 text-gray-600', border: 'border-gray-200' },
    { id: 'On Check', title: 'Sedang Dicek', statuses: ['On Check', 'Waiting Approval', 'Waiting Cancel'], icon: Activity, badge: 'bg-blue-100 text-blue-700', border: 'border-blue-200' },
    { id: 'Waiting Sparepart', title: 'Tunggu Part', statuses: ['Waiting Sparepart'], icon: Clock, badge: 'bg-orange-100 text-orange-700', border: 'border-orange-200' },
    { id: 'In Repair', title: 'Proses Perbaikan', statuses: ['In Repair'], icon: Wrench, badge: 'bg-purple-100 text-purple-700', border: 'border-purple-200' },
    { id: 'Completed', title: 'Selesai', statuses: ['Completed', 'Ready to Pickup', 'Ready to Ship'], icon: CheckCircle2, badge: 'bg-green-100 text-green-700', border: 'border-green-200' }
  ];

  // Tiket teknisi lain sekarang TETAP muncul (view-only) — cuma tombol aksi
  // yang di-gate lewat isMine di renderActionButtons, bukan tiketnya dibuang di sini.
  const filteredTickets = tickets.filter(t => {
    if (['Consultation', 'Awaiting Device', 'In Transit to Center', 'Closed', 'Cancelled'].includes(t.status)) return false;
    if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
    if (viewMode === 'list' && statusFilter !== 'All') {
      const filterCol = columns.find(c => c.id === statusFilter);
      if (filterCol ? !filterCol.statuses.includes(t.status) : t.status !== statusFilter) return false;
    }
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (t.id.toLowerCase().includes(q) || t.userName?.toLowerCase().includes(q) || t.productName?.toLowerCase().includes(q));
  });

  const sortedListTickets = [...filteredTickets].sort((a, b) => (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0));
  const totalPages = Math.ceil(sortedListTickets.length / itemsPerPage) || 1;
  const paginatedTickets = sortedListTickets.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const getStatusBadge = (status: string) => {
    const col = columns.find(c => c.statuses.includes(status));
    return col ? `${col.badge} ${col.border}` : 'bg-gray-100 text-gray-500 border-gray-200';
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

  const getQueueTimeMs = (ticket: any): number => {
    const ts = ticket.techQueuedAt || ticket.createdAt;
    if (!ts) return 0;
    const ms = ts.toDate ? ts.toDate().getTime() : new Date(ts).getTime();
    return isNaN(ms) ? 0 : ms;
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

  

  const renderActionButtons = (ticket: any, isCompact = false) => {
    const isMine = ticket.agentEmail === agent.email;
    const isUnassigned = !ticket.agentEmail;

    // Sembunyikan container aksi jika tiket dipegang teknisi lain agar kartu compact
    if (!isMine && !isUnassigned) return null;

    const prevStatus = getPreviousStatus(ticket.status);

    const containerClass = isCompact ? "flex flex-wrap items-center justify-end gap-1.5 w-full" : "space-y-2 w-full mt-4 xl:mt-0";
    const btnClass = isCompact ? "py-1.5 px-3 rounded-lg text-[9px]" : "py-3 rounded-xl text-[10px]";
    const btnIconSize = isCompact ? 10 : 12;

    const oldestQueueTicket = tickets
        .filter(t => t.status === 'In Queue' && !t.agentEmail)
        .sort((a, b) => (a.createdAt?.toMillis() || 0) - (b.createdAt?.toMillis() || 0))[0];
    
    const isOldest = oldestQueueTicket && oldestQueueTicket.id === ticket.id;
    const isPriority = ticket.isPriority;
    const hasPendingRequest = ticket.requestTakeBy === agent.email && ticket.requestTakeStatus === 'Pending';
    const isApproved = ticket.requestTakeBy === agent.email && ticket.requestTakeStatus === 'Approved';
    const isRequestedByOther = ticket.requestTakeBy && ticket.requestTakeBy !== agent.email && ticket.requestTakeStatus === 'Pending';

    return (
      <div className={containerClass}>
        {isUnassigned ? (
          <>
            {isOldest || isPriority || isApproved ? (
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
                <button onClick={() => setReportModal({isOpen: true, ticketId: ticket.id, techNotes: ticket.techNotes || '', isEditMode: false})} className={`bg-blue-600 text-white font-bold uppercase tracking-widest hover:bg-blue-700 transition ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}>
                  Lapor Diagnosa
                </button>
                <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'In Repair', message: 'Langsung mulai perbaikan tanpa tagihan?', autoMessage: '🔧 Pengecekan selesai. Perangkat Anda langsung masuk ke tahap perbaikan oleh teknisi.'})} className={`bg-purple-600 text-white font-bold uppercase tracking-widest hover:bg-purple-700 transition ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}>
                  Langsung Perbaiki
                </button>
                <button
                  onClick={() => { setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'VOID', partNote: '' }); setSelectedDifficulty(1); }}
                  title="Unit sudah dicek, ternyata tidak ada kerusakan yang perlu diperbaiki"
                  className={`bg-white border border-gray-300 text-gray-500 hover:bg-gray-50 hover:text-black font-bold uppercase tracking-widest transition flex items-center justify-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                >
                  <Ban size={btnIconSize}/> Void
                </button>
                <button
                  onClick={() => { setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'PART_DISCONTINUED', partNote: '' }); setSelectedDifficulty(1); }}
                  title="Butuh sparepart yang sudah tidak diproduksi/tidak tersedia — perbaikan tidak bisa dilakukan"
                  className={`bg-white border border-orange-300 text-orange-500 hover:bg-orange-50 hover:text-orange-700 font-bold uppercase tracking-widest transition flex items-center justify-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                >
                  <ShieldAlert size={btnIconSize}/> Part Discontinued
                </button>
              </div>
            )}

            {/* Setelah admin ngajuin harga, status pindah ke 'Waiting Approval' (bukan
                'Waiting Sparepart' lagi) — tanpa case ini, panel aksi kosong melompong
                pas tiket lagi nunggu ACC pelanggan. */}
            {ticket.status === 'Waiting Approval' && (
              <div className={`bg-gray-50 border border-gray-200 text-gray-500 text-center font-extrabold uppercase tracking-widest ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                ⏳ Menunggu ACC Pelanggan
              </div>
            )}

            {ticket.status === 'Waiting Sparepart' && (
              ticket.costStatus === 'Needs Pricing' ? (
                <div className={`bg-gray-50 border border-gray-200 text-gray-500 text-center font-extrabold uppercase tracking-widest ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  ⏳ Menunggu Admin
                </div>
              ) : ticket.costStatus === 'Awaiting Approval' ? (
                <div className={`bg-gray-50 border border-gray-200 text-gray-500 text-center font-extrabold uppercase tracking-widest ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  ⏳ Menunggu ACC Pelanggan
                </div>
              ) : ticket.costStatus === 'Rejected' ? (
                <div className={`bg-red-50 border border-red-200 text-red-500 text-center font-extrabold uppercase tracking-widest ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  ❌ Ditolak (Tunggu Admin)
                </div>
              ) : (
                <button onClick={() => setConfirmModal({isOpen: true, ticketId: ticket.id, action: 'In Repair', message: 'Mulai proses perbaikan sekarang?', autoMessage: '🔧 Persetujuan / Sparepart telah siap. Teknisi mulai melakukan perbaikan perangkat Anda.'})} className={`bg-purple-600 text-white font-bold uppercase tracking-widest hover:bg-purple-700 transition ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  Mulai Perbaikan
                </button>
              )
            )}

            {ticket.status === 'In Repair' && (
              ticket.ticketType === 'INTERNAL_STOCK_REPAIR' ? (
                <button onClick={() => { setVerdictModal({ isOpen: true, ticket }); setSelectedDifficulty(null); }} className={`bg-green-600 text-white font-bold uppercase tracking-widest hover:bg-green-700 transition ${isCompact ? 'w-auto '+btnClass : 'w-full '+btnClass}`}>
                  Selesai & Tandai Hasil
                </button>
              ) : (
                <div className={`flex flex-wrap ${isCompact ? 'flex-row gap-1.5' : 'gap-2 w-full'}`}>
                  <button onClick={() => { setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'REPAIR', partNote: '' }); setSelectedDifficulty(null); }} className={`bg-green-600 text-white font-bold uppercase tracking-widest hover:bg-green-700 transition ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}>
                    Selesai & Lulus QC
                  </button>
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, ticketId: ticket.id, outcome: 'PART_DISCONTINUED', partNote: '' }); setSelectedDifficulty(1); }}
                    title="Baru ketauan pas udah di tengah perbaikan kalau sparepart-nya sudah tidak diproduksi/tidak tersedia"
                    className={`bg-white border border-orange-300 text-orange-500 hover:bg-orange-50 hover:text-orange-700 font-bold uppercase tracking-widest transition flex items-center justify-center gap-1 ${isCompact ? 'w-auto '+btnClass : 'flex-1 '+btnClass}`}
                  >
                    <ShieldAlert size={btnIconSize}/> Part Discontinued
                  </button>
                </div>
              )
            )}

            <div className={`flex gap-1.5 ${isCompact ? 'flex-row' : 'mt-2 w-full'}`}>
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
    <div className="p-6 md:p-10 h-full flex flex-col bg-[#F8FAFC]">
      {/* MODAL KONFIRMASI STATUS */}
      {confirmModal.isOpen && (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl max-w-sm w-full shadow-2xl relative">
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

      {/* MODAL LAPOR DIAGNOSA KE ADMIN / EDIT CATATAN */}
      {reportModal.isOpen && (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl max-w-md w-full shadow-2xl relative">
            <button onClick={() => setReportModal({isOpen: false, ticketId: '', techNotes: '', isEditMode: false})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mx-auto mb-4"><FileText size={32}/></div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black">{reportModal.isEditMode ? 'Edit Catatan Teknisi' : 'Lapor Diagnosa'}</h3>
            <p className="text-gray-500 mb-6 text-sm text-center">{reportModal.isEditMode ? 'Ubah atau kosongkan catatan lalu simpan.' : 'Tulis kendala & kebutuhan sparepart untuk dibaca Admin.'}</p>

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
            </div>

            <div className="flex gap-3">
               <button onClick={() => setReportModal({isOpen: false, ticketId: '', techNotes: '', isEditMode: false})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={submitTechReport} disabled={!reportModal.isEditMode && !reportModal.techNotes.trim()} className="flex-1 py-3.5 bg-blue-600 text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-blue-700 transition disabled:opacity-50">{reportModal.isEditMode ? 'Simpan Perubahan' : 'Kirim ke Admin'}</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL VERDICT INTERNAL REPAIR */}
      {verdictModal.isOpen && verdictModal.ticket && (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl max-w-sm w-full shadow-2xl relative">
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

      {/* MODAL PILIHAN METODE PENGAMBILAN */}
      {pickupModal.isOpen && (() => {
        const isNoRepair = pickupModal.outcome !== 'REPAIR';
        const closeModal = () => { setPickupModal({ isOpen: false, ticketId: '', outcome: 'REPAIR', partNote: '' }); setSelectedDifficulty(null); };
        return (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl max-w-sm w-full shadow-2xl relative">
            <button onClick={closeModal} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${pickupModal.outcome === 'VOID' ? 'bg-gray-100 text-gray-500' : pickupModal.outcome === 'PART_DISCONTINUED' ? 'bg-orange-50 text-orange-500' : 'bg-green-50 text-green-600'}`}>
              {pickupModal.outcome === 'VOID' ? <Ban size={32}/> : pickupModal.outcome === 'PART_DISCONTINUED' ? <ShieldAlert size={32}/> : <CheckCircle2 size={32}/>}
            </div>
            <h3 className="text-xl font-extrabold mb-1 uppercase tracking-widest text-center text-black">{pickupModal.outcome === 'VOID' ? 'Tandai Void' : pickupModal.outcome === 'PART_DISCONTINUED' ? 'Part Discontinued' : 'Repair Selesai!'}</h3>
            <p className="text-gray-500 mb-2 text-sm text-center">Bagaimana pelanggan mengambil unitnya?</p>
            {pickupModal.outcome === 'VOID' ? (
              <p className="text-[10px] font-bold text-gray-600 text-center mb-4 bg-gray-100 border border-gray-200 rounded-xl px-3 py-2">
                Unit sudah dicek — tidak ada kerusakan yang perlu diperbaiki. Kategori otomatis <b>1 · Gampang</b>.
              </p>
            ) : pickupModal.outcome === 'PART_DISCONTINUED' ? (
              <p className="text-[10px] font-bold text-orange-700 text-center mb-4 bg-orange-50 border border-orange-200 rounded-xl px-3 py-2">
                Sparepart yang dibutuhkan sudah tidak diproduksi/tidak tersedia — perbaikan tidak bisa dilakukan. Kategori otomatis <b>1 · Gampang</b>.
              </p>
            ) : (
              <p className="text-[10px] font-bold text-blue-600 text-center mb-6 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2">
                Unit siap dikembalikan ke pemilik
              </p>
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

            {!isNoRepair && (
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

            <div className="space-y-3">
              <button
                onClick={() => handlePickupChoice('PICKUP_HERE')}
                disabled={!isNoRepair && !selectedDifficulty}
                className="w-full py-4 bg-black text-white font-black text-sm uppercase tracking-widest rounded-2xl hover:bg-gray-800 transition disabled:opacity-50 flex items-center justify-center gap-2"
              >
                🏪 Ambil Langsung di Sini
                <span className="text-[10px] font-bold normal-case tracking-normal text-gray-400">→ Menunggu Front Desk</span>
              </button>
              <button
                onClick={() => handlePickupChoice('SHIP_TO_STORE')}
                disabled={!isNoRepair && !selectedDifficulty}
                className="w-full py-4 bg-blue-50 border-2 border-blue-200 text-blue-700 font-black text-sm uppercase tracking-widest rounded-2xl hover:bg-blue-100 hover:border-blue-400 transition disabled:opacity-50 flex items-center justify-center gap-2"
              >
                🚚 Kirim ke Toko Asal
                <span className="text-[10px] font-bold normal-case tracking-normal text-blue-400">→ Menunggu Front Desk</span>
              </button>
            </div>
            <p className="text-[9px] text-gray-400 text-center mt-3">Pelanggan belum dikabari — Front Desk yang akan konfirmasi &amp; set Ready setelah unit dicek ulang.</p>
            <button onClick={closeModal} className="w-full py-3 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition mt-4">Batal</button>
          </div>
        </div>
        );
      })()}

      <header className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-6 shrink-0">
        <div className="flex items-center gap-4">
          <div>
            <h1 className="text-3xl font-black uppercase tracking-widest text-black flex items-center gap-3">
              <Wrench className="text-blue-600"/> Papan Kerja Teknisi
            </h1>
            <p className="text-sm text-gray-500 mt-2 font-medium">Ambil tiket berurutan (FIFO), lapor diagnosa, dan pantau proses.</p>
          </div>
          {viewMode === 'kanban' && (
            <div className="relative z-10 flex items-center gap-2 shrink-0">
              <button type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(-1); }} title="Geser kiri" className="w-10 h-10 rounded-full bg-white shadow border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black hover:shadow-md active:scale-90 transition cursor-pointer">
                <ChevronLeft size={18}/>
              </button>
              <button type="button" onClick={(e) => { e.stopPropagation(); scrollBoard(1); }} title="Geser kanan" className="w-10 h-10 rounded-full bg-white shadow border border-gray-200 flex items-center justify-center text-gray-500 hover:text-black hover:shadow-md active:scale-90 transition cursor-pointer">
                <ChevronRight size={18}/>
              </button>
            </div>
          )}
        </div>

        <div className="bg-gray-200/60 p-1.5 rounded-2xl inline-flex shadow-inner w-max">
          <button onClick={() => setViewMode('kanban')} className={`px-5 py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-widest transition-all flex items-center gap-2 ${viewMode === 'kanban' ? 'bg-white text-black ' : 'text-gray-500 hover:text-black'}`}>
            <Kanban size={16}/> Papan
          </button>
          <button onClick={() => setViewMode('list')} className={`px-5 py-2.5 rounded-xl text-xs font-extrabold uppercase tracking-widest transition-all flex items-center gap-2 ${viewMode === 'list' ? 'bg-white text-black ' : 'text-gray-500 hover:text-black'}`}>
            <LayoutList size={16}/> Tabel Daftar
          </button>
        </div>
      </header>

      <div className={`mb-6 flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 transition-all ${viewMode === 'kanban' ? 'xl:justify-end' : ''}`}>
        {viewMode === 'list' && (
          <div className="flex gap-2 overflow-x-auto w-full xl:w-auto pb-2 custom-scrollbar">
            <button onClick={() => setStatusFilter('All')} className={`px-4 py-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest flex-shrink-0 transition-colors border ${statusFilter === 'All' ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
              Semua Tiket
            </button>
            {columns.map(col => (
              <button key={col.id} onClick={() => setStatusFilter(col.id)} className={`px-4 py-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest flex-shrink-0 flex items-center gap-2 transition-colors border ${statusFilter === col.id ? col.badge.replace('bg-', 'bg-').replace('text-', 'text-') + ' border-transparent ' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}>
                <col.icon size={12}/> {col.title}
              </button>
            ))}
          </div>
        )}

        <div className="relative w-full xl:w-80 shrink-0">
          <Search size={18} className="absolute left-5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input 
            type="text" 
            placeholder="Cari ID / Nama / Unit..." 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-12 pr-5 py-3.5 bg-white border border-gray-200 rounded-full text-sm font-semibold focus:outline-none focus:border-black focus:ring-4 focus:ring-black/5 transition"
          />
        </div>
      </div>

      {viewMode === 'kanban' && (
        <div
          ref={boardScrollRef}
          onMouseDown={handleBoardMouseDown}
          onMouseMove={handleBoardMouseMove}
          onMouseUp={stopBoardPan}
          onMouseLeave={stopBoardPan}
          className="flex gap-6 overflow-x-auto pb-8 custom-scrollbar flex-1 min-h-0 cursor-grab select-none scroll-smooth"
        >
          {columns.map(col => {
            const isQueueCol = col.id === 'In Queue';
            const columnTickets = isQueueCol
              ? [...sortedListTickets.filter(t => col.statuses.includes(t.status))].sort((a, b) => queueSortAsc ? getQueueTimeMs(a) - getQueueTimeMs(b) : getQueueTimeMs(b) - getQueueTimeMs(a))
              : sortByPriority(sortedListTickets.filter(t => col.statuses.includes(t.status)));
            return (
              <div
                key={col.id}
                className="min-w-[340px] w-1/4 flex flex-col overflow-hidden"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => handleDrop(e, col.id)}
              >
                <div className="flex items-center justify-between mb-4 px-2">
                  <div className="flex items-center gap-2">
                    <div className={`p-1.5 rounded-lg border ${col.badge.split(' ')[0]} ${col.border}`}><col.icon size={16} className={col.badge.split(' ')[1]} /></div>
                    <h2 className="text-xs font-extrabold uppercase tracking-widest text-gray-800">{col.title}</h2>
                    {isQueueCol && (
                      <button
                        type="button"
                        onClick={() => setQueueSortAsc(v => !v)}
                        title={queueSortAsc ? 'Terlama dulu — klik buat urut terbaru dulu' : 'Terbaru dulu — klik buat urut terlama dulu'}
                        className="p-1 rounded-md text-gray-400 hover:text-black hover:bg-gray-100 transition"
                      >
                        {queueSortAsc ? <ArrowUp size={13}/> : <ArrowDown size={13}/>}
                      </button>
                    )}
                  </div>
                  <span className={`text-[10px] font-black px-2.5 py-1 rounded-full border ${col.badge} ${col.border}`}>{columnTickets.length}</span>
                </div>

                <div className="flex-1 overflow-y-auto space-y-4 custom-scrollbar pr-2 pb-4">
                  {columnTickets.length === 0 && searchQuery && <p className="text-center text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-4">Tidak ada kecocokan</p>}
                  
                  {columnTickets.map(ticket => {
                    const isMine = ticket.agentEmail === agent.email;
                    
                    // Palet warna kartu teknisi berdasarkan status biaya
                    const techCardTheme = 
                      ticket.costStatus === 'Approved'
                        ? 'bg-emerald-50/50 border-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.15)]'
                        : (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval')
                          ? 'bg-amber-50/60 border-amber-300 shadow-[0_0_20px_rgba(251,191,36,0.15)]'
                          : (ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel')
                            ? 'bg-red-50/50 border-red-300 shadow-[0_0_20px_rgba(239,68,68,0.15)]'
                            : ticket.costStatus === 'Needs Pricing'
                              ? 'bg-purple-50/40 border-purple-200'
                              : ticket.isExchange 
                                ? 'bg-amber-50 border-amber-400 shadow-[0_0_15px_rgba(251,191,36,0.2)] backdrop-blur-sm'
                                : ticket.isWarranty 
                                  ? 'bg-amber-50/40 border-amber-200' 
                                  : ticket.isPriority 
                                    ? 'bg-rose-50/40 border-rose-200' 
                                    : 'bg-white border-gray-100';

                    return (
                      <div
                        key={ticket.id}
                        draggable={isMine}
                        onDragStart={(e) => handleDragStart(e, ticket.id)}
                        className={`relative p-6 rounded-[1.5rem] border-2 transition-all group ${techCardTheme} ${isMine ? 'cursor-grab active:cursor-grabbing hover:shadow-xl' : ''}`}
                      >
                        {/* Badge Tukar Baru di pojok kanan atas */}
                        {ticket.isExchange && (
                          <div className="absolute -top-2.5 right-6 bg-amber-500 text-white text-[9px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider shadow-sm z-10">
                            Proses Tukar Baru
                          </div>
                        )}
                        <div className="flex justify-between items-start mb-4">
                          <div className="flex items-center gap-2">
                            {isMine && <GripHorizontal size={14} className="text-gray-300 cursor-grab shrink-0" />}
                            <span className="text-[10px] font-black text-black uppercase tracking-widest">{ticket.id.replace(/-/g, '').slice(0,14)}</span>
                          </div>
                          {!ticket.agentEmail ? (
                            <span className="text-[9px] font-bold uppercase tracking-widest text-orange-500 bg-orange-50 px-2 py-1 rounded-full ">Menunggu Diambil</span>
                          ) : (
                            <span className={`text-[9px] font-bold uppercase tracking-widest px-2 py-1 rounded-full border ${isMine ? 'bg-indigo-50 border-indigo-100 text-indigo-600' : 'bg-gray-50 border-gray-200 text-gray-500'}`}>Oleh: {ticket.agentName || ticket.agentEmail.split('@')[0]}</span>
                          )}
                        </div>

                        <h3 className="font-extrabold text-black text-base mb-1">{ticket.productName}</h3>

                        <div className="flex flex-wrap items-center gap-1.5 mb-2 mt-1">
                           {ticket.brand && <span className="bg-gray-100 text-gray-600 px-2 py-0.5 rounded text-[8px] font-bold uppercase tracking-widest border border-gray-200">{ticket.brand}</span>}
                           {ticket.location && <span className="bg-blue-50 text-blue-600 px-2 py-0.5 rounded text-[8px] font-bold uppercase tracking-widest border border-blue-100 flex items-center gap-1">📍 {getStoreName(ticket.location)}</span>}
                           {ticket.isWarranty && <span className="bg-amber-50 text-amber-600 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-amber-200 flex items-center gap-1"><ShieldAlert size={10}/> PRIORITAS GARANSI</span>}
                           {!ticket.isWarranty && ticket.isPriority && <span className="bg-red-50 text-red-600 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-red-100 flex items-center gap-1"><Flame size={10}/> PRIORITAS</span>}
                           {ticket.ticketType === 'INTERNAL_STOCK_REPAIR' && <span className="bg-red-100 text-red-700 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-red-200">STOK INTERNAL</span>}
                           {ticket.voidCheck && <span className="bg-slate-100 text-slate-600 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-slate-200 flex items-center gap-1"><Ban size={9}/> VOID</span>}

                           {/* Palet Badge Status Biaya */}
                           {ticket.costStatus === 'Approved' && (
                             <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest flex items-center gap-1 shadow-sm">
                               ✅ BIAYA DI-ACC {ticket.totalCost > 0 && `(Rp ${Number(ticket.totalCost).toLocaleString('id-ID')})`}
                             </span>
                           )}
                           {(ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval') && (
                             <span className="bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest flex items-center gap-1 shadow-sm">
                               ⏳ MENUNGGU ACC {ticket.totalCost > 0 && `(Rp ${Number(ticket.totalCost).toLocaleString('id-ID')})`}
                             </span>
                           )}
                           {(ticket.costStatus === 'Rejected' || ticket.status === 'Waiting Cancel') && (
                             <span className="bg-red-100 text-red-800 border border-red-300 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest flex items-center gap-1 shadow-sm">
                               ❌ BIAYA DITOLAK
                             </span>
                           )}
                           {ticket.costStatus === 'Needs Pricing' && (
                             <span className="bg-purple-100 text-purple-800 border border-purple-300 px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest flex items-center gap-1 shadow-sm">
                               ⚡ BUTUH HARGA
                             </span>
                           )}
                        </div>

                        <p className="text-xs text-gray-500 mb-3 line-clamp-2 leading-relaxed">{ticket.issueSummary}</p>

                        {isMine && ticket.techNotes && (
                          <div className="flex items-start justify-between gap-2 bg-blue-50/60 border border-blue-100 rounded-xl px-3 py-2 mb-3">
                            <p className="text-[10px] text-blue-800 line-clamp-2 leading-relaxed flex-1">"{ticket.techNotes}"</p>
                            <button
                              type="button"
                              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setReportModal({ isOpen: true, ticketId: ticket.id, techNotes: ticket.techNotes || '', isEditMode: true }); }}
                              title="Edit catatan"
                              className="text-blue-400 hover:text-blue-700 transition shrink-0"
                            >
                              <Pencil size={12}/>
                            </button>
                          </div>
                        )}

                        {/* SLA Timers + Age Badge */}
                        {(() => { const sla = getSLAInfo(ticket); const age = getAgeBadge(ticket); const check = getCheckPhaseInfo(ticket); return (
                          <div className="flex flex-wrap gap-1.5 mb-3">
                            <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded border ${age.cls}`}>{age.label} · {age.days} hari</span>
                            {sla.total && <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded border ${sla.totalClass}`}>⏱ {sla.total}</span>}
                            {sla.tech && <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded border ${sla.techClass}`}>🔧 {sla.tech}</span>}
                            {check && <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded border ${check.cls}`}>🔍 {check.isFinal ? 'Cek: ' : 'Ngecek: '}{check.label}</span>}
                          </div>
                        ); })()}

                        <div className="flex items-start justify-between mb-5 pt-3 border-t border-gray-50">
                          {ticket.ticketType === 'INTERNAL_STOCK_REPAIR' ? (
                            <div className="flex items-center gap-2">
                              <Package size={12} className="text-gray-400 shrink-0"/>
                              <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500 truncate max-w-[140px]">{ticket.snReference?.sn || ticket.serialNumber || ticket.location || '—'}</p>
                            </div>
                          ) : (
                            <div className="flex items-start gap-2">
                              <div className="w-6 h-6 rounded-full bg-gray-100 flex items-center justify-center text-gray-400 shrink-0 mt-0.5"><UserPlus size={10}/></div>
                              <div>
                                <p className="text-[10px] font-bold uppercase tracking-widest text-gray-600 truncate max-w-[110px]">{ticket.userName || 'Pelanggan'}</p>
                                {ticket.phone && <p className="text-[9px] font-semibold text-gray-400 mt-0.5">📞 {ticket.phone}</p>}
                              </div>
                            </div>
                          )}
                          {ticket.ticketType !== 'INTERNAL_STOCK_REPAIR' && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setSelectedChatTicketId(ticket.id);
                                setActiveTab('admin_chat');
                              }}
                              className={`text-[10px] font-bold uppercase tracking-widest flex items-center gap-1 transition ${ticket.unreadAdmin ? 'text-red-500 hover:text-red-600' : 'text-blue-500 hover:text-blue-700'}`}
                            >
                              {ticket.unreadAdmin ? 'Pesan Baru' : 'Buka Chat'} <ChevronRight size={12}/>
                            </button>
                          )}
                        </div>

                        {renderActionButtons(ticket, false)}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {viewMode === 'list' && (
        <div className="bg-white rounded-[2rem] border border-gray-100 shadow-[0_8px_30px_rgb(0,0,0,0.04)] flex-1 overflow-hidden flex flex-col">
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
                  <div key={ticket.id} className="flex flex-col lg:grid lg:grid-cols-12 gap-4 items-start lg:items-center px-6 py-3.5 border-b border-gray-50 transition-colors hover:bg-gray-50/80 group">
                    <div className="lg:col-span-2 w-full">
                       <div className="flex items-center gap-2 mb-1">
                          <span className="text-[10px] font-black text-black uppercase tracking-widest">{ticket.id.slice(0,14)}</span>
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
                        <button type="button" onClick={(e) => { e.preventDefault(); setSelectedChatTicketId(ticket.id); setActiveTab('admin_chat'); }} className={`text-[10px] font-bold uppercase tracking-widest flex items-center gap-1 transition ${ticket.unreadAdmin ? 'text-red-500 hover:text-red-600 ' : 'text-blue-500 hover:text-blue-700'}`}>
                          {ticket.unreadAdmin ? 'Pesan Baru' : 'Buka Chat'} <ChevronRight size={12}/>
                        </button>
                    </div>

                    <div className="lg:col-span-3 w-full">
                       <div className="flex flex-col gap-0.5 mb-0.5">
                          <p className="text-xs font-black text-black line-clamp-1">{ticket.productName}</p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              {ticket.brand && <span className="text-[8px] font-bold text-gray-500 uppercase bg-gray-100 px-1.5 py-0.5 rounded">{ticket.brand}</span>}
                              {ticket.location && <span className="text-[8px] font-bold text-blue-500 uppercase bg-blue-50 px-1.5 py-0.5 rounded flex items-center gap-0.5">📍 {getStoreName(ticket.location)}</span>}
                              {ticket.isWarranty && <span className="bg-amber-50 text-amber-600 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-amber-200 flex items-center gap-1"><ShieldAlert size={8}/> PRIORITAS GARANSI</span>}
                              {!ticket.isWarranty && ticket.isPriority && <span className="bg-red-50 text-red-600 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-red-100 flex items-center gap-1"><Flame size={8}/></span>}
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
                           onClick={(e) => { e.preventDefault(); setReportModal({ isOpen: true, ticketId: ticket.id, techNotes: ticket.techNotes || '', isEditMode: true }); }}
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
    </div>
  );
}