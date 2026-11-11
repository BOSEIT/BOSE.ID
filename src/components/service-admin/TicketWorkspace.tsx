"use client";

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { db, auth, storage } from '@/lib/firebase';
import { collection, query, onSnapshot, doc, updateDoc, serverTimestamp, orderBy, addDoc, getDoc, getDocs, where, runTransaction } from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import {
  Send, Paperclip, ChevronLeft, Headphones, MessageCircle, ShieldCheck, Wrench, Activity, HelpCircle, Trash2, Ban, ShieldAlert,
  X, FileText, Package, CheckCircle2, RotateCcw, SendToBack, Pencil, Check, Printer, ExternalLink, Eye, StickyNote,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { partApprovalFieldsFor, isPartApprovalPending } from '@/lib/partApproval';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { normalizePhone } from '@/lib/phone';
import { getWAReminderMessage } from '@/lib/waMessage';
import { createClient } from 'next-sanity';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import { SparepartTagPicker } from './SparepartTagPicker';
import { MARK_COLORS } from '@/lib/ticketMarks';
import { handoverUrl, labelUrl, needsHandoverPrint } from '@/lib/serviceHandover';
import { getTicketFlowActions, type TicketAction } from '@/lib/ticketActions';
import { sendRepairInvoiceEmail, togglePriorityWarranty } from '@/lib/ticketOps';
import { isFrontlinerAgent, isTechnicianAgent } from '@/lib/serviceRoles';
import { UNCLAIMED_DAYS, unclaimedPolicyShort, isReadyForPickup, readyAtOf, unclaimedDeadline, unclaimedDaysLeft, formatDateID, formatDeadlineID } from '@/lib/unclaimedPolicy';
import TicketStageTimes from './TicketStageTimes';
import { TicketActionIcon, useTicketActions } from './useTicketActions';
import { processMediaForUpload, isVideoUrl } from '@/lib/mediaCompressor';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

const QUICK_REPLIES = [
  "Sedang dicek oleh tim teknisi kami.",
  "Perangkat telah selesai diperbaiki dan siap diambil.",
  "Sparepart sedang diproses oleh tim gudang.",
  "Ada kendala lain yang perlu kami periksa pada perangkat?",
  "Terima kasih atas konfirmasinya, segera kami proses.",
];

export type TicketWorkspaceTab = 'customer' | 'internal' | 'logs' | 'info';

interface TicketWorkspaceProps {
  ticket: any;
  agent: any;
  // page: isi Chat Room (panel info nempel di kanan pas layarnya lega). drawer: dibuka dari Kanban/notifikasi.
  layout: 'page' | 'drawer';
  initialTab?: TicketWorkspaceTab;
  readOnly?: boolean;
  onBack?: () => void;
  onClose?: () => void;
  onOpenFullChat?: () => void;
}

// Satu tempat kerja per tiket: chat pelanggan, catatan teknisi, log, serta Info & Aksi.
// Gantiin Quick Chat, modal Detail, dan isi Chat Room yang dulu punya logika sendiri-sendiri.
export default function TicketWorkspace({ ticket, agent, layout, initialTab, readOnly: readOnlyProp = false, onBack, onClose, onOpenFullChat }: TicketWorkspaceProps) {
  const isTechnician = isTechnicianAgent(agent);
  const readOnly = readOnlyProp || isFrontlinerAgent(agent);
  const canEdit = !readOnly;

  const [selectedTicket, setSelectedTicket] = useState<any>(ticket);
  const [spareparts, setSpareparts] = useState<any[]>([]);
  const [quickCommands, setQuickCommands] = useState<any[]>([]);
  // Dipakai aturan antrean teknisi (Ambil Tiket / tiket aktif) — daftar antrean doang, bukan semua tiket.
  const [tickets, setTickets] = useState<any[]>([]);
  const [isEditingKelengkapan, setIsEditingKelengkapan] = useState(false);
  const [kelengkapanDraft, setKelengkapanDraft] = useState('');
  const [messages, setMessages] = useState<any[]>([]);
  const [internalMessages, setInternalMessages] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  
  const [newMessage, setNewMessage] = useState('');
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editMessageDraft, setEditMessageDraft] = useState('');
  const [editMessageOriginal, setEditMessageOriginal] = useState('');
  // Default tab pas pertama kali buka — abis itu tab dipertahankan pas pindah-pindah
  // tiket (nggak reset ke default lagi), sesuai kebiasaan WhatsApp/chat app lain.
  const [chatTab, setChatTab] = useState<TicketWorkspaceTab>(() => initialTab || (isTechnician ? 'internal' : 'customer'));
  const [isUploading, setIsUploading] = useState(false);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageInputRef = useRef<HTMLTextAreaElement>(null);
  // Teknisi nggak boleh chat langsung ke pelanggan (itu jalur CS/Frontdesk) — tab
  // Pelanggan disembunyiin buat mereka. Jaga-jaga kalau chatTab kadung 'customer'
  // (misal dari state lama), paksa balik ke 'internal'.
  useEffect(() => {
    if (isTechnician && chatTab === 'customer') setChatTab('internal');
  }, [isTechnician, chatTab]);
  const [editingIssue, setEditingIssue] = useState(false);
  const [issueDraft, setIssueDraft] = useState('');
  const [editingTechNotes, setEditingTechNotes] = useState(false);
  const [techNotesDraft, setTechNotesDraft] = useState('');
  const [editingInternalNotes, setEditingInternalNotes] = useState(false);
  const [internalNotesDraft, setInternalNotesDraft] = useState('');
  const [isSavingInternalNotes, setIsSavingInternalNotes] = useState(false);
  const [editingProduct, setEditingProduct] = useState(false);
  const [productDraft, setProductDraft] = useState('');

  const [editingSerialNumber, setEditingSerialNumber] = useState(false);
  const [serialNumberDraft, setSerialNumberDraft] = useState('');
  const [masterProducts, setMasterProducts] = useState<any[]>([]);
  const [editingCustomerInfo, setEditingCustomerInfo] = useState(false);
  const [customerInfoDraft, setCustomerInfoDraft] = useState({ name: '', email: '', phone: '' });
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState('');
  const [isSavingLocation, setIsSavingLocation] = useState(false);
  const [rejectWarrantyModal, setRejectWarrantyModal] = useState({ isOpen: false, notes: '' });
  const [reportModal, setReportModal] = useState<{ isOpen: boolean; techNotes: string; parts: { sparepartId: string; name: string }[] }>({ isOpen: false, techNotes: '', parts: [] });

  // Kesulitan kasus (1=Gampang, 2=Sedang, 3=Lama) — wajib dipilih tiap kali teknisi
  // menutup tiket, dipakai buat skor performa di My Performance.
  const [selectedDifficulty, setSelectedDifficulty] = useState<1 | 2 | 3 | null>(null);
  const DIFFICULTY_OPTIONS: { value: 1 | 2 | 3; label: string }[] = [
    { value: 1, label: 'Gampang' },
    { value: 2, label: 'Sedang' },
    { value: 3, label: 'Lama' },
  ];
  // outcome VOID: tiket "dicek, ternyata nggak perlu diperbaiki". outcome PART_DISCONTINUED:
  // butuh sparepart yang udah nggak diproduksi/nggak tersedia jadi nggak bisa diperbaiki.
  // Keduanya tetap lewat serah terima normal tapi kategori kesulitan otomatis 1 (Gampang).
  const [pickupModal, setPickupModal] = useState<{ isOpen: boolean; outcome: 'REPAIR' | 'VOID' | 'PART_DISCONTINUED' | 'NEEDS_PRICING'; partNote: string; voidReason: string; diagnosisNotes: string; parts: { sparepartId: string; name: string }[] }>({ isOpen: false, outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: '', parts: [] });
  const [stores, setStores] = useState<any[]>([]);
  const [marks, setMarks] = useState<any[]>([]); // [+] Mark/label kustom buat tiket Walk-In, dikelola dari System Settings

  useEffect(() => {
    if (!agent) return;
    const unsubSpareparts = onSnapshot(collection(db, 'spareparts'), snap => setSpareparts(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Spareparts sync error:", err.message));
    const unsubCmds = onSnapshot(collection(db, 'quick_commands'), snap => setQuickCommands(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Cmds sync error:", err.message));
    const unsubStores = onSnapshot(collection(db, 'stores'), snap => setStores(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Stores sync error:", err.message));
    const unsubMarks = onSnapshot(collection(db, 'ticket_marks'), snap => setMarks(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Marks sync error:", err.message));
    return () => { unsubSpareparts(); unsubCmds(); unsubStores(); unsubMarks(); };
  }, [agent]);

  useEffect(() => {
    if (!isTechnician) return;
    return onSnapshot(
      query(collection(db, 'tickets'), where('status', 'in', ['In Queue', 'On Check', 'In Repair'])),
      snap => setTickets(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      (err) => console.warn("Queue sync error:", err.message)
    );
  }, [isTechnician]);

  const ticketActions = useTicketActions({ agent, stores, onOpenChat: () => setChatTab('customer') });

  // Pindah tiket: draft & mode edit tiket lama jangan kebawa, biar pesan nggak salah kirim.
  useEffect(() => {
    setSelectedTicket(ticket);
    setNewMessage('');
    setEditingMessageId(null);
    setEditingIssue(false); setEditingTechNotes(false); setEditingProduct(false);
    setEditingSerialNumber(false); setEditingCustomerInfo(false); setEditingLocation(false); setIsEditingKelengkapan(false);
    // Yang lihat saja & teknisi nggak boleh nyuci notif chat — nanti CS nggak tahu ada pesan baru.
    if (readOnly || isTechnician) return;
    const cleared: Record<string, boolean> = {};
    if (ticket?.unreadAdmin) cleared.unreadAdmin = false;
    if (ticket?.unreadAdminInternal) cleared.unreadAdminInternal = false;
    if (Object.keys(cleared).length) updateDoc(doc(db, 'tickets', ticket.id), cleared).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket?.id]);

  useEffect(() => {
    if (!selectedTicket?.id) return;
    const unsub = onSnapshot(doc(db, 'tickets', selectedTicket.id), (snap) => {
      if (snap.exists()) {
        setSelectedTicket((prev: any) => (prev && prev.id === snap.id ? { id: snap.id, ...snap.data() } : prev));
      }
    }, (err) => console.warn("Selected ticket sync error:", err.message));
    return () => unsub();
  }, [selectedTicket?.id]);

  useEffect(() => {
    if (!selectedTicket?.id) return;
    
    const unsubMessages = onSnapshot(query(collection(db, `tickets/${selectedTicket.id}/messages`), orderBy("createdAt", "asc")), snap => {
      setMessages(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      scrollToBottom();
    }, (err) => console.warn("Supressed messages chat sync:", err.message));
    
    const unsubInternal = onSnapshot(query(collection(db, `tickets/${selectedTicket.id}/internalMessages`), orderBy("createdAt", "asc")), snap => {
      setInternalMessages(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      scrollToBottom();
    }, (err) => console.warn("Supressed internal chat sync:", err.message));
    
    const unsubLogs = onSnapshot(query(collection(db, `tickets/${selectedTicket.id}/logs`), orderBy("createdAt", "asc")), snap => {
      setLogs(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      scrollToBottom();
    }, (err) => console.warn("Supressed logs chat sync:", err.message));
    
    return () => { unsubMessages(); unsubInternal(); unsubLogs(); };
  }, [selectedTicket?.id]); 

  const scrollToBottom = () => {
    setTimeout(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }, 150);
  };

  const handleMessageChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    let val = e.target.value;
    // Ganti begitu ketikan PAS SAMA PERSIS sama shortcut-nya (nggak perlu nunggu spasi
    // nyusul dulu) — sebelumnya cuma trigger kalau udah ada spasi setelah shortcut,
    // jadi kelihatan "nggak jalan" kalau langsung mau kirim abis ngetik shortcut-nya.
    // .trim() di cmd.shortcut/cmd.text jaga-jaga buat template lama yang kesimpen
    // dengan spasi nyempil di ujung sebelum fix di AdminSettings — biar tetap kebaca
    // walau datanya belum sempat disimpan ulang.
    const exactMatch = quickCommands.find(cmd => val.trim() === cmd.shortcut.trim());
    if (exactMatch) {
      val = exactMatch.text.trim() + ' ';
    } else {
      quickCommands.forEach(cmd => {
        const shortcut = cmd.shortcut.trim();
        if (val.includes(shortcut + ' ')) {
          val = val.replace(shortcut + ' ', cmd.text.trim() + ' ');
        }
      });
    }
    setNewMessage(val);
  };

  // [+] Dropdown pilihan template — sebelumnya cuma auto-replace kalau shortcut-nya
  // diketik LENGKAP & PERSIS, nggak ada bantuan visual sama sekali buat nemuin/milih
  // template yang tersedia (mirip "/" command di Slack). Sekarang muncul daftar begitu
  // pesan diawali "/" dan belum ada spasi — bisa diklik langsung, atau terus diketik
  // buat nyaring pilihannya.
  const matchingCommands = (newMessage.startsWith('/') && !newMessage.includes(' '))
    ? quickCommands.filter(cmd => cmd.shortcut.trim().toLowerCase().startsWith(newMessage.trim().toLowerCase()))
    : [];

  const handleSelectCommand = (cmd: any) => {
    setNewMessage(cmd.text.trim() + ' ');
    messageInputRef.current?.focus();
  };

  const handleSendMessage = async (e: React.FormEvent | null, fileUrl: string | null = null, fileType: string | null = null, fileName: string | null = null) => {
    if (e) e.preventDefault();
    if (!newMessage.trim() && !fileUrl) return;

    const messageData = {
      text: newMessage.trim(),
      senderId: agent.email || agent.uid || 'admin',
      senderName: agent.name || (isTechnician ? 'Teknisi' : 'Admin CS'),
      senderRole: isTechnician ? 'TECH' : 'CS',
      isAdmin: true,
      createdAt: serverTimestamp(),
      ...(fileUrl && { fileUrl, fileType, fileName })
    };

    try {
      if (chatTab === 'customer') {
        await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), messageData);
        await updateDoc(doc(db, "tickets", selectedTicket.id), {
          lastMessage: fileUrl ? `[File] ${fileName}` : newMessage.trim(),
          updatedAt: serverTimestamp(),
          unreadCustomer: true,
          unreadAdmin: false,
          waitingReply: false,
          lastMessageSender: 'admin',
          answeredAt: serverTimestamp()
        });
      } else if (chatTab === 'internal') {
        await addDoc(collection(db, `tickets/${selectedTicket.id}/internalMessages`), messageData);
        // updatedAt dipakai Front Desk buat "bump ke atas" kartu yang baru ada aktivitas —
        // sebelumnya chat internal nggak pernah nyentuh field ini sama sekali.
        // Notif (unreadAdminInternal) cuma kalau yang nulis teknisi — CS nulis di tab ini nggak perlu notif ke diri sendiri.
        await updateDoc(doc(db, "tickets", selectedTicket.id), {
          updatedAt: serverTimestamp(),
          ...(isTechnician ? { unreadAdminInternal: true } : {})
        });
      }
      setNewMessage('');
    } catch (error) {
      toast.error("Gagal mengirim pesan.");
    }
  };

  // Cuma bisa edit/hapus pesan sendiri, dan cuma di tab yang lagi aktif (customer/internal)

  const handleStartEditMessage = (msg: any) => {
    setEditingMessageId(msg.id);
    setEditMessageDraft(msg.text || '');
    setEditMessageOriginal(msg.text || '');
  };

  // Log edit/hapus pesan chat ke Logs Sistem — biar ketauan kalau ada pesan yang
  // "katanya udah dikonfirmasi X" ternyata abis itu diedit/dihapus (sumber miss komunikasi).
  const handleSaveEditedMessage = async () => {
    if (!selectedTicket || !editingMessageId) return;
    const trimmed = editMessageDraft.trim();
    if (!trimmed) return toast.error("Pesan tidak boleh kosong — hapus aja kalau mau dikosongkan.");
    const subcollection = chatTab === 'internal' ? 'internalMessages' : 'messages';
    const tabLabel = chatTab === 'internal' ? 'Catatan Teknisi' : 'Pelanggan';
    const actorLabel = `${isTechnician ? 'Teknisi' : 'Admin'} ${agent.name || agent.email}`;
    try {
      await updateDoc(doc(db, `tickets/${selectedTicket.id}/${subcollection}`, editingMessageId), {
        text: trimmed, edited: true, editedAt: serverTimestamp(),
      });
      if (editMessageOriginal !== trimmed) {
        await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
          text: `✏️ ${actorLabel} mengedit pesan di chat ${tabLabel}.\nSebelum: "${editMessageOriginal}"\nSesudah: "${trimmed}"`,
          type: 'chat_edit',
          createdAt: serverTimestamp(),
        });
      }
      setEditingMessageId(null);
      setEditMessageDraft('');
      setEditMessageOriginal('');
    } catch {
      toast.error("Gagal menyimpan perubahan pesan.");
    }
  };

  const handleDeleteMessage = async (msg: any) => {
    if (!selectedTicket) return;
    const result = await PremiumConfirm.fire({ title: 'Hapus Pesan?', text: 'Pesan yang dihapus nggak bisa dikembalikan.', icon: 'warning', confirmButtonText: 'Ya, Hapus' });
    if (!result.isConfirmed) return;
    const subcollection = chatTab === 'internal' ? 'internalMessages' : 'messages';
    const tabLabel = chatTab === 'internal' ? 'Catatan Teknisi' : 'Pelanggan';
    const actorLabel = `${isTechnician ? 'Teknisi' : 'Admin'} ${agent.name || agent.email}`;
    try {
      await updateDoc(doc(db, `tickets/${selectedTicket.id}/${subcollection}`, msg.id), {
        deleted: true, text: '', fileUrl: null, imageUrl: null, image: null,
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `🗑️ ${actorLabel} menghapus pesan di chat ${tabLabel}.${msg.text ? `\nIsi pesan: "${msg.text}"` : ''}`,
        type: 'chat_delete',
        createdAt: serverTimestamp(),
      });
    } catch {
      toast.error("Gagal menghapus pesan.");
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    if (!rawFile || !selectedTicket) return;

    // Reset nilai input agar dapat memilih file yang sama jika dibutuhkan
    e.target.value = '';

    const toastId = toast.loading("Memeriksa file...");
    setIsUploading(true);

    try {
      const processed = await processMediaForUpload(rawFile, (statusText) => {
        toast.loading(statusText, { id: toastId });
      });

      toast.loading("Mengunggah file...", { id: toastId });
      const cleanFileName = `${Date.now()}_${processed.file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const storageRef = ref(storage, `chat_files/${selectedTicket.id}/${cleanFileName}`);
      const uploadTask = uploadBytesResumable(storageRef, processed.file);

      uploadTask.on('state_changed', null, (error) => {
        toast.error("Gagal mengunggah file", { id: toastId });
        setIsUploading(false);
      }, async () => {
        const downloadURL = await getDownloadURL(uploadTask.snapshot.ref);
        await handleSendMessage(null, downloadURL, processed.file.type || rawFile.type, processed.file.name);
        toast.success("File terkirim!", { id: toastId });
        setIsUploading(false);
      });
    } catch (error: any) {
      toast.error(error?.message || "Terjadi kesalahan saat memproses file.", { id: toastId });
      setIsUploading(false);
    }
  };

  const handleSaveIssueSummary = async () => {
    if (!selectedTicket) return;
    const trimmed = issueDraft.trim();
    if (!trimmed) { toast.error("Deskripsi keluhan tidak boleh kosong."); return; }
    const toastId = toast.loading("Menyimpan keluhan...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { issueSummary: trimmed, updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} mengubah deskripsi keluhan.`, createdAt: serverTimestamp(),
      });
      toast.success("Deskripsi keluhan diperbarui.", { id: toastId });
      setEditingIssue(false);
    } catch {
      toast.error("Gagal menyimpan.", { id: toastId });
    }
  };

  // Sumber produk sama kayak pas bikin tiket Walk-In (service_products per brand +
  // katalog Sanity buat Bose) — biar edit-nya konsisten, bukan free-text sembarang.
  // Ditarik on-demand pas mode edit dibuka, bukan tiap render.
  useEffect(() => {
    if (!editingProduct || !selectedTicket) return;
    const brand = selectedTicket.brand || 'Bose';
    (async () => {
      try {
        const qWarehouse = query(collection(db, "service_products"), where("brand", "==", brand));
        const warehouseSnap = await getDocs(qWarehouse);
        const warehouseProducts = warehouseSnap.docs.map(d => d.data().name);

        let sanityProducts: string[] = [];
        if (brand === 'Bose') {
          const sanityData = await sanityClient.fetch(`*[_type == "product"] { name }`);
          sanityProducts = sanityData.map((p: any) => p.name);
        }

        const merged = Array.from(new Set([...sanityProducts, ...warehouseProducts])).map(name => ({ name }));
        merged.sort((a, b) => a.name.localeCompare(b.name));
        setMasterProducts(merged);
      } catch (err) {
        console.warn("Gagal menarik master produk:", err);
      }
    })();
  }, [editingProduct, selectedTicket?.brand]);

  // Salah ketik/salah pilih nama produk pas bikin tiket — dibenerin di sini biar
  // gak perlu bikin ulang tiketnya.
  const handleSaveProductName = async () => {
    if (!selectedTicket) return;
    const trimmed = productDraft.trim();
    if (!trimmed) { toast.error("Nama produk tidak boleh kosong."); return; }
    const toastId = toast.loading("Menyimpan nama produk...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { productName: trimmed, updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} mengubah nama produk.`, createdAt: serverTimestamp(),
      });
      toast.success("Nama produk diperbarui.", { id: toastId });
      setEditingProduct(false);
    } catch {
      toast.error("Gagal menyimpan.", { id: toastId });
    }
  };

  // SN opsional pas Walk-In (sering dikosongin/salah ketik kalau label pudar) —
  // dibenerin/dilengkapin di sini biar nggak perlu bikin ulang tiketnya.
  const handleSaveSerialNumber = async () => {
    if (!selectedTicket) return;
    const trimmed = serialNumberDraft.trim().toUpperCase();
    const toastId = toast.loading("Menyimpan serial number...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { serialNumber: trimmed || '-', updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} ${agent.name || agent.email} mengubah serial number (SN).`, createdAt: serverTimestamp(),
      });
      toast.success("Serial number diperbarui.", { id: toastId });
      setEditingSerialNumber(false);
    } catch {
      toast.error("Gagal menyimpan.", { id: toastId });
    }
  };

  // Salah pilih brand pas bikin tiket (Bose vs Breville) — brand nentuin scope
  // autocomplete nama produk & halaman tracking (bose.id/service vs
  // bose.id/breville/service), jadi salah pilih bisa bikin customer nyasar.
  const handleSaveBrand = async (newBrand: 'Bose' | 'Breville') => {
    if (!selectedTicket || newBrand === selectedTicket.brand) return;
    const toastId = toast.loading("Menyimpan brand...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { brand: newBrand, updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} ${agent.name || agent.email} mengubah brand tiket dari ${selectedTicket.brand || 'Bose'} ke ${newBrand}.`, createdAt: serverTimestamp(),
      });
      toast.success("Brand diperbarui.", { id: toastId });
    } catch {
      toast.error("Gagal menyimpan.", { id: toastId });
    }
  };

  const handleSaveTechNotes = async () => {
    if (!selectedTicket) return;
    const trimmed = techNotesDraft.trim();
    if (!trimmed) { toast.error("Diagnosa tidak boleh kosong."); return; }
    const toastId = toast.loading("Menyimpan diagnosa...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { techNotes: trimmed, updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} ${agent.name || agent.email} memperbarui diagnosa perbaikan.`, createdAt: serverTimestamp(),
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/internalMessages`), {
        text: `[DIAGNOSA ${isTechnician ? 'TEKNISI' : 'DISEMPURNAKAN ADMIN'}]\n${trimmed}`,
        senderId: agent.email || agent.uid || 'admin', senderName: agent.name || (isTechnician ? 'Teknisi' : 'Admin CS'), senderRole: isTechnician ? 'TECH' : 'CS', isAdmin: true, createdAt: serverTimestamp()
      });
      toast.success("Diagnosa diperbarui.", { id: toastId });
      setEditingTechNotes(false);
    } catch {
      toast.error("Gagal menyimpan.", { id: toastId });
    }
  };

  const handleSaveInternalNotes = async () => {
    if (!selectedTicket) return;
    setIsSavingInternalNotes(true);
    const toastId = toast.loading("Menyimpan catatan mandiri...");
    try {
      const trimmed = internalNotesDraft.trim();
      const editorLabel = agent?.name || (isTechnician ? 'Teknisi' : 'Admin CS');
      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        internalNotes: trimmed,
        internalNotesUpdatedAt: serverTimestamp(),
        internalNotesUpdatedBy: editorLabel,
      });
      toast.success("Catatan mandiri disimpan.", { id: toastId });
      setEditingInternalNotes(false);
    } catch {
      toast.error("Gagal menyimpan catatan.", { id: toastId });
    } finally {
      setIsSavingInternalNotes(false);
    }
  };

  // Salah ketik nama/email/no. telepon pas bikin tiket (sering kejadian pas Ajukan
  // Servis/Walk-In) — biar bisa dibenerin tanpa harus bikin ulang tiketnya.
  const handleSaveCustomerInfo = async () => {
    if (!selectedTicket) return;
    const name = customerInfoDraft.name.trim();
    const email = customerInfoDraft.email.trim();
    const phone = customerInfoDraft.phone.trim();
    if (!name || !email) { toast.error("Nama dan email tidak boleh kosong."); return; }
    const toastId = toast.loading("Menyimpan data pelanggan...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { userName: name, userEmail: email.toLowerCase(), phone: phone ? normalizePhone(phone) : '', updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} ${agent.name || agent.email} mengubah data kontak pelanggan.`, createdAt: serverTimestamp(),
      });
      toast.success("Data pelanggan diperbarui.", { id: toastId });
      setEditingCustomerInfo(false);
    } catch {
      toast.error("Gagal menyimpan.", { id: toastId });
    }
  };

  const handleSaveLocation = async () => {
    if (!selectedTicket) return;
    setIsSavingLocation(true);
    const toastId = toast.loading("Menyimpan cabang asal...");
    try {
      const oldStoreName = selectedTicket.location ? getStoreName(selectedTicket.location) : 'Belum diatur';
      const newStoreName = locationDraft ? getStoreName(locationDraft) : 'Belum diatur';

      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        location: locationDraft || null,
        updatedAt: serverTimestamp()
      });

      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} ${agent?.name || agent?.email || 'Staff'} mengubah Cabang Asal dari "${oldStoreName}" menjadi "${newStoreName}".`,
        createdAt: serverTimestamp()
      });

      toast.success("Cabang asal berhasil diperbarui.", { id: toastId });
      setEditingLocation(false);
    } catch (err: any) {
      toast.error(err?.message || "Gagal menyimpan cabang asal.", { id: toastId });
    } finally {
      setIsSavingLocation(false);
    }
  };

  // Digabung jadi satu toggle atas permintaan user — di operasional toko, tiket

  const handleSaveKelengkapan = async () => {
    const trimmed = kelengkapanDraft.trim();
    const toastId = toast.loading("Menyimpan kelengkapan...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { kelengkapan: trimmed, updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${agent?.name || agent?.email || 'Staff'} memperbarui kelengkapan unit: "${trimmed || '-'}" (sebelumnya: "${selectedTicket.kelengkapan || '-'}").`,
        createdAt: serverTimestamp(),
      });
      setIsEditingKelengkapan(false);
      toast.success("Kelengkapan berhasil disimpan.", { id: toastId });
    } catch {
      toast.error("Gagal menyimpan kelengkapan.", { id: toastId });
    }
  };

  const handleTogglePriorityWarranty = () => togglePriorityWarranty(selectedTicket, agent);
  const handleSendInvoiceEmail = () => sendRepairInvoiceEmail(selectedTicket);
  const openCostEditor = (_t?: any) => ticketActions.run(selectedTicket, { effect: { kind: 'cost' } });
  const setConfirmModal = ({ action, title, message, autoMessage, silent }: { isOpen?: boolean; action: string; title: string; message: string; autoMessage: string; silent?: boolean }) =>
    ticketActions.run(selectedTicket, { effect: { kind: 'status', action, title, message, autoMessage, silent } });

  const handleResendEmail = async () => {
    if (!selectedTicket?.userEmail) return toast.error("Tiket ini tidak punya email pelanggan.");
    const toastId = toast.loading("Mengirim email...");
    try {
      await fetch('/api/send-service-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
        body: JSON.stringify({
          email: selectedTicket.userEmail,
          ticketId: selectedTicket.id,
          status: selectedTicket.status,
          customerName: selectedTicket.userName,
          productName: selectedTicket.productName,
          brand: selectedTicket.brand,
          message: selectedTicket.lastMessage || `Update status tiket servis Anda: ${selectedTicket.status}.`
        })
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} ${agent.name || agent.email} mengirim ulang email notifikasi ke pelanggan.`, createdAt: serverTimestamp()
      });
      toast.success("Email terkirim ke pelanggan!", { id: toastId });
    } catch {
      toast.error("Gagal mengirim email.", { id: toastId });
    }
  };

  // Invoice sekarang manual (bukan auto pas status berubah) — staff yang nentuin
  // sendiri kapan pas ngirim/nampilinnya, kerja buat semua kasus (selesai, batal,
  // void) karena /service-invoice/[id] & /api/send-repair-invoice udah baca ketiganya.
  const handleDownloadInvoice = () => {
    if (!selectedTicket) return;
    window.open(`/service-invoice/${selectedTicket.id}`, '_blank');
  };


  // Dipakai tombol "Mundur" teknisi — biar bisa balik ke On Check kalau butuh
  // mark Void/Part Discontinued tapi kepalang lanjut ke tahap berikutnya.
  const getPreviousStatus = (status: string) => {
    if (status === 'On Check') return 'In Queue';
    if (status === 'Waiting Sparepart') return 'On Check';
    if (status === 'In Repair') return 'On Check';
    // Sekarang 'On Check' -> 'Completed' langsung (Lapor Diagnosa/Langsung
    // Perbaiki/Void/Part Discontinued semua lewat situ) buat mayoritas tiket —
    // 'In Repair' cuma jalur pengecualian sparepart yang lebih jarang. Mundur ke
    // 'On Check' aman buat dua-duanya.
    if (status === 'Completed') return 'On Check';
    return null;
  };

  // Serah terima teknisi (repair selesai / void / part discontinued / lapor
  // diagnosa) — sama persis alurnya dengan Tech Kanban, biar teknisi yang kerja
  // dari Admin Chat Room nggak kejebak tanpa jalan keluar. Metode pengembalian unit
  // (ambil / kirim ke toko asal) bukan urusan teknisi — Front Desk yang milih pas Set Ready.
  const handleSubmitOutcome = async () => {
    if (!selectedTicket) return;
    const { outcome, partNote, voidReason, diagnosisNotes, parts } = pickupModal;
    if (outcome === 'VOID' && !voidReason.trim()) return toast.error('Isi alasan/hasil pemeriksaan dulu!');
    if (outcome === 'NEEDS_PRICING' && !diagnosisNotes.trim()) return toast.error('Isi catatan diagnosa dulu!');
    if (outcome === 'REPAIR' && !diagnosisNotes.trim()) return toast.error('Diagnosa / tindakan perbaikan teknisi wajib diisi!');
    const ticketId = selectedTicket.id;
    const isNoRepairOutcome = outcome === 'VOID' || outcome === 'PART_DISCONTINUED';
    const difficulty = isNoRepairOutcome ? 1 : selectedDifficulty;
    if (!difficulty) return toast.error('Pilih kategori kesulitan dulu!');
    const toastId = toast.loading('Memperbarui status...');
    try {
      // Berhenti di "Completed" — belum langsung Ready to Pickup/Ship. Pelanggan
      // belum dikabari di sini; Front Desk yang akan set Ready Pickup/Ship setelah
      // unit dicek/dikemas ulang, biar notifikasi cuma sekali dan nggak mendahului.
      await updateDoc(doc(db, 'tickets', ticketId), {
        status: 'Completed',
        difficulty,
        completedAt: serverTimestamp(),
        checkPhaseEndedAt: serverTimestamp(),
        ...buildWaitingTimeFields(selectedTicket, 'Completed'),
        // Alasan Void ditulis ke techNotes yang sama dipakai diagnosa — biar
        // otomatis kepakai di invoice (bagian "Hasil Analisa Teknisi"), sama persis
        // kayak alur Void dari Tech Kanban.
        ...(outcome === 'VOID' ? { voidCheck: true, techNotes: voidReason.trim() } : {}),
        ...(outcome === 'PART_DISCONTINUED' ? { partDiscontinued: true, partDiscontinuedNote: partNote.trim() || '' } : {}),
        // NEEDS_PRICING: unit UDAH dibenerin, tapi masih butuh Admin ngajuin harga &
        // customer ACC — costStatus jalan terpisah dari status, jadi tiket boleh
        // tetap "Completed" sambil nunggu itu selesai.
        ...(outcome === 'NEEDS_PRICING' ? { techNotes: diagnosisNotes.trim(), costStatus: 'Needs Pricing', unreadAdminInternal: true, neededSpareparts: parts } : {}),
        ...(outcome === 'REPAIR' ? { techNotes: diagnosisNotes.trim(), neededSpareparts: parts } : {}),
        // Void/Part Discontinued berarti nggak ada perbaikan yang beneran kejadian —
        // bersihin proposal harga yang mungkin udah di-ACC sebelumnya biar invoice
        // nggak salah nampilin tagihan yang udah nggak relevan.
        ...(isNoRepairOutcome ? { costStatus: null, costDetails: [], totalCost: 0, repairCost: 0, costDiscount: 0 } : {}),
        // Part yang ditag & belum di-ACC → minta ACC warehouse (Set Ready ditahan sampai ACC).
        // Void/Part Discontinued nggak pakai part — permintaan yang masih jalan dibatalkan.
        ...(isNoRepairOutcome
          ? (isPartApprovalPending(selectedTicket) ? { partApproval: null, partApprovalPending: false } : {})
          : partApprovalFieldsFor(selectedTicket, parts, agent)),
        updatedAt: serverTimestamp(),
      });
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
        const agentName = agent.name || agent.email?.split('@')[0] || agent.uid;
        await addDoc(collection(db, `tickets/${ticketId}/internalMessages`), {
          text: `[DIAGNOSA TEKNISI]\nUnit sudah diperbaiki. Kendala & Sparepart yang dipakai:\n${diagnosisNotes.trim()}${taggedPartsLine}\n\nMohon Admin untuk meninjau dan mengajukan penawaran harga ke pelanggan.`,
          senderId: auth.currentUser?.uid || agent.uid || 'tech', senderName: agentName, senderRole: 'TECH', isAdmin: true, createdAt: serverTimestamp()
        });
      }
      if (outcome === 'REPAIR') {
        const agentName = agent.name || agent.email?.split('@')[0] || agent.uid;
        await addDoc(collection(db, `tickets/${ticketId}/internalMessages`), {
          text: `[DIAGNOSA & PENYELESAIAN TEKNISI]\nPerbaikan telah selesai (Kategori: ${DIFFICULTY_OPTIONS.find(d => d.value === difficulty)?.label}).\nDiagnosa & Tindakan:\n${diagnosisNotes.trim()}${taggedPartsLine}`,
          senderId: auth.currentUser?.uid || agent.uid || 'tech', senderName: agentName, senderRole: 'TECH', isAdmin: true, createdAt: serverTimestamp()
        });
      }
      toast.success('Status diperbarui! Menunggu Front Desk set Ready.', { id: toastId });
    } catch {
      toast.error('Gagal memperbarui status.', { id: toastId });
    } finally {
      setPickupModal({ isOpen: false, outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: '', parts: [] });
      setSelectedDifficulty(null);
    }
  };

  const submitRejectWarranty = async () => {
    if (!rejectWarrantyModal.notes.trim()) return toast.error("Catatan penolakan wajib diisi!");
    const toastId = toast.loading("Memproses penolakan garansi...");

    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        isWarranty: false,
        warrantyStatus: 'Rejected',
        warrantyRejectNotes: rejectWarrantyModal.notes,
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: "Informasi Status Garansi"
      });

      await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), {
        text: `[INFORMASI GARANSI]\nMohon maaf, pengajuan klaim garansi Anda *DITOLAK* dengan alasan:\n"${rejectWarrantyModal.notes}"\n\nTiket ini akan dilanjutkan sebagai perbaikan berbayar (Reguler).`,
        senderId: 'system', senderName: 'Admin Warranty', isSystem: true, createdAt: serverTimestamp()
      });

      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: `Admin menolak klaim garansi. Alasan: ${rejectWarrantyModal.notes}`, createdAt: serverTimestamp() });

      toast.success("Garansi berhasil ditolak.", { id: toastId });
      setRejectWarrantyModal({ isOpen: false, notes: '' });
    } catch (e) { toast.error("Gagal memproses penolakan.", { id: toastId }); }
  };

  const approveWarranty = async () => {
    const toastId = toast.loading("Memproses persetujuan garansi...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        warrantyStatus: 'Approved',
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: "Klaim Garansi Disetujui"
      });

      await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), {
        text: `✅ [GARANSI DISETUJUI]\nKlaim garansi Anda telah kami verifikasi dan disetujui. Perbaikan akan dilanjutkan tanpa biaya.`,
        senderId: 'system', senderName: 'Admin Warranty', isSystem: true, createdAt: serverTimestamp()
      });

      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { 
        text: `Admin menyetujui klaim garansi pelanggan.`, createdAt: serverTimestamp() 
      });

      toast.success("Garansi berhasil disetujui!", { id: toastId });
    } catch (e) { 
      toast.error("Gagal menyetujui garansi.", { id: toastId }); 
    }
  };

  const assignToMe = async () => {
    const activeTickets = tickets.filter(t => t.agentEmail === agent.email && ['On Check', 'In Repair'].includes(t.status));
    if (activeTickets.length >= 1) return toast.error("Gagal! Anda masih memiliki tiket aktif.");

    const agentName = agent.name || agent.email?.split('@')[0] || agent.uid;
    const agentId = agent.email || agent.uid;
    const ticketRef = doc(db, "tickets", selectedTicket.id);
    // Ambil tiket = langsung mulai cek, satu aksi — sama kayak di TechKanban,
    // sebelumnya ada step terpisah "Mulai Pengecekan" yang berasa kayak
    // konfirmasi dobel buat satu tindakan logis yang sama.
    const autoMessage = '⚙️ Teknisi mengambil tiket ini dan langsung mulai melakukan pengecekan menyeluruh pada perangkat Anda.';
    try {
      // Transaksi, bukan updateDoc biasa — 2 teknisi yang nge-klik "Ambil Tiket"
      // nyaris bersamaan sebelumnya bisa dua-duanya sukses, yang belakangan nulis
      // nimpa yang duluan tanpa keduanya sadar.
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.agentEmail && data.agentEmail !== agentId) throw new Error('ALREADY_TAKEN');
        // Sama kayak TechKanban — tiket yang lagi di-request / udah di-ACC buat teknisi
        // lain nggak boleh diserobot.
        if (data.requestTakeBy && data.requestTakeBy !== agentId && ['Pending', 'Approved'].includes(data.requestTakeStatus)) throw new Error('RESERVED');
        tx.update(ticketRef, {
          agentEmail: agentId, agentName: agentName,
          requestTakeBy: null, requestTakeName: null, requestTakeStatus: null,
          status: 'On Check',
          techQueuedAt: serverTimestamp(),
          unreadCustomer: true,
          lastMessage: autoMessage,
          updatedAt: serverTimestamp()
        });
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: `Teknisi ${agentName} mengambil alih tiket ini dan langsung memulai pengecekan.`, createdAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), { text: autoMessage, senderId: 'system', senderName: 'System', isSystem: true, createdAt: serverTimestamp() });
      toast.success("Tiket diambil & pengecekan dimulai!");

      (async () => {
        try {
          const tSnap = await getDoc(ticketRef);
          if (tSnap.exists() && tSnap.data().userEmail) {
            const ticketData = tSnap.data();
            await fetch('/api/send-service-email', {
              method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
              body: JSON.stringify({ email: ticketData.userEmail, ticketId: selectedTicket.id, status: 'On Check', brand: ticketData.brand, customerName: ticketData.userName, productName: ticketData.productName, message: autoMessage })
            });
          }
        } catch (emailErr) { console.warn("Gagal menembak API email notifikasi:", emailErr); }
      })();
    } catch (e: any) {
      if (e?.message === 'ALREADY_TAKEN') toast.error("Gagal — tiket ini baru saja diambil teknisi lain.");
      else if (e?.message === 'RESERVED') toast.error("Gagal — tiket ini sedang di-request teknisi lain.");
      else toast.error("Gagal mengambil tiket.");
    }
  };

  const transferTicket = async () => {
    await updateDoc(doc(db, "tickets", selectedTicket.id), { agentEmail: null, agentName: null, updatedAt: serverTimestamp() });
    const agentName = agent.name || agent.email?.split('@')[0] || agent.uid;
    await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: `Teknisi ${agentName} melepas tiket ini ke antrean umum.`, createdAt: serverTimestamp() });
    toast.success("Tiket dilepas ke antrean umum.");
  };

  const requestTakeTicket = async () => {
    const agentName = agent.name || agent.email?.split('@')[0] || agent.uid;
    const agentId = agent.email || agent.uid;
    const toastId = toast.loading("Mengirim request...");
    const ticketRef = doc(db, "tickets", selectedTicket.id);
    try {
      // Sama kayak assignToMe — transaksi biar 2 teknisi yang request nyaris
      // bersamaan nggak saling nimpa request masing-masing secara diam-diam.
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.requestTakeStatus === 'Pending' && data.requestTakeBy !== agentId) throw new Error('ALREADY_REQUESTED');
        tx.update(ticketRef, { requestTakeBy: agentId, requestTakeName: agentName, requestTakeStatus: 'Pending', unreadAdminInternal: true, updatedAt: serverTimestamp() });
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/internalMessages`), {
        text: `[REQUEST AMBIL TIKET] Teknisi ${agentName} meminta izin untuk memproses tiket ini lebih dulu.`, senderId: auth.currentUser?.uid || agent.uid || 'tech', senderName: agentName, senderRole: 'TECH', isAdmin: true, createdAt: serverTimestamp()
      });
      toast.success("Request terkirim.", { id: toastId });
    } catch (e: any) {
      if (e?.message === 'ALREADY_REQUESTED') toast.error("Sudah ada teknisi lain yang request duluan.", { id: toastId });
      else toast.error("Gagal mengirim request.", { id: toastId });
    }
  };

  // "Butuh Sparepart" — beda dari NEEDS_PRICING di pickupModal: di sini unitnya
  // BELUM dibenerin (part-nya belum ada di tangan), jadi tetap lewat siklus lama
  // (Waiting Sparepart -> diharga Admin -> ACC customer -> teknisi baru mulai
  // perbaikan beneran begitu part+ACC siap).
  const submitTechReport = async () => {
    if(!reportModal.techNotes.trim()) return toast.error("Catatan sparepart yang dibutuhkan wajib diisi!");
    const toastId = toast.loading("Mengirim laporan ke Admin...");
    const agentName = agent.name || agent.email?.split('@')[0] || agent.uid;
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        techNotes: reportModal.techNotes, costStatus: 'Needs Pricing', status: 'Waiting Sparepart', unreadAdminInternal: true,
        neededSpareparts: reportModal.parts,
        ...partApprovalFieldsFor(selectedTicket, reportModal.parts, agent),
        checkPhaseEndedAt: serverTimestamp(),
        ...buildWaitingTimeFields(selectedTicket, 'Waiting Sparepart'),
        updatedAt: serverTimestamp()
      });
      const taggedPartsLine = reportModal.parts.length ? `\n\nSparepart yang ditag: ${reportModal.parts.map(p => p.name).join(', ')}` : '';
      await addDoc(collection(db, `tickets/${selectedTicket.id}/internalMessages`), {
        text: `[BUTUH SPAREPART]\nUnit belum bisa diperbaiki, sparepart yang dibutuhkan:\n${reportModal.techNotes}${taggedPartsLine}\n\nMohon Admin untuk meninjau dan mengajukan penawaran harga.`, senderId: auth.currentUser?.uid || agent.uid || 'tech', senderName: agentName, senderRole: 'TECH', isAdmin: true, createdAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: `Teknisi menandai tiket butuh sparepart & mengirimkan catatan ke Admin.`, createdAt: serverTimestamp() });
      toast.success("Laporan terkirim ke Admin!", { id: toastId });
      setReportModal({ isOpen: false, techNotes: '', parts: [] });
    } catch(e) { toast.error("Gagal mengirim laporan", { id: toastId }); }
  };

  // [+] Resolve kode cabang (mis. "gi") jadi nama toko yang bisa dibaca (mis. "Grand Indonesia")
  const getStoreName = (code: string) => stores.find(s => s.id === code)?.name || code;
  const getMark = (id: string) => marks.find(m => m.id === id);

  // [+] Tanggal & jam lengkap tiket dibuat — biar keliatan sudah berapa lama prosesnya berjalan
  const getFullDate = (timestamp: any) => {
    if (!timestamp) return '-';
    const d = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return d.toLocaleString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' WIB';
  };

  // [+] Durasi antar-event buat timeline "Logs Sistem" (mis. "2j 15m")
  const formatDuration = (ms: number) => {
    if (ms < 60000) return 'kurang dari 1m';
    const mins = Math.floor(ms / 60000);
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hrs < 24) return remMins > 0 ? `${hrs}j ${remMins}m` : `${hrs}j`;
    const days = Math.floor(hrs / 24);
    const remHrs = hrs % 24;
    return remHrs > 0 ? `${days}h ${remHrs}j` : `${days}h`;
  };

  const getChatData = () => {
    if (chatTab === 'customer') return messages;
    if (chatTab === 'internal') return internalMessages;
    return logs;
  };
  const activeChatData = getChatData();

  const btnClass = "w-full py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest transition flex justify-center items-center gap-2";
  const disabledClass = "w-full py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed flex justify-center items-center gap-2";

  const renderFlowButton = (action: TicketAction, primary: boolean) => (
    <button
      key={action.id}
      type="button"
      onClick={() => ticketActions.run(selectedTicket, action)}
      className={`w-full px-3 py-2.5 rounded-xl border text-left transition flex items-center gap-2.5 ${primary ? 'bg-black border-black text-white hover:bg-gray-800' : action.variant === 'danger' ? 'bg-white border-red-200 text-red-600 hover:bg-red-50' : 'bg-white border-gray-200 text-gray-800 hover:border-black'}`}
    >
      <TicketActionIcon name={action.icon} size={14} className="shrink-0" />
      <span className="min-w-0">
        <span className="block text-[11px] font-black uppercase tracking-wide">{action.label}</span>
        {action.sublabel && <span className={`block text-[10px] font-medium truncate ${primary ? 'text-white/60' : 'text-gray-400'}`}>{action.sublabel}</span>}
      </span>
    </button>
  );

  const renderTechActions = () => {
    const t = selectedTicket;
    if (['Closed', 'Cancelled'].includes(t.status)) {
      const reopen = getTicketFlowActions(t).primary;
      return reopen?.id === 'reopen' ? renderFlowButton(reopen, true) : <div className={disabledClass}><ShieldCheck size={14}/> Tiket Diarsipkan</div>;
    }
    const techAreaStatuses = ['In Queue', 'On Check', 'Waiting Pricing', 'Waiting Sparepart', 'Waiting Approval', 'Approved - Ready to Repair', 'In Repair'];
    // Part yang ditag teknisi belum di-ACC warehouse — tampil di atas aksi biar jelas
    // kenapa "Mulai Perbaikan" / "Set Ready" ditolak (lihat lib/partApproval).
    const partBanner = isPartApprovalPending(t) && !t.isCancelled ? (
      <div className="w-full bg-amber-50 border border-amber-200 rounded-xl p-3">
        <p className="text-[8px] font-black text-amber-600 uppercase tracking-widest">{t.partApproval?.status === 'OUT_OF_STOCK' ? 'Sparepart Stok Kosong' : 'Menunggu ACC Warehouse'}</p>
        <p className="text-xs font-bold text-amber-900">{(t.partApproval?.items || []).map((i: any) => `${i.name} x${i.qty || 1}`).join(', ')}</p>
      </div>
    ) : null;
      if (!techAreaStatuses.includes(t.status)) {
         if (t.status === 'Completed') {
            return <div className={disabledClass}><CheckCircle2 size={14}/> Menunggu Front Desk (Set Ready)</div>;
         }
         return <div className={disabledClass}><ShieldCheck size={14}/> Di Luar Wewenang Teknisi</div>;
      }

      const isMine = t.agentEmail === (agent.email || agent.uid);
      const isUnassigned = !t.agentEmail;

      const myId = agent.email || agent.uid;
      const isReservedForOther = (x: any) => !!x.requestTakeBy && x.requestTakeBy !== myId && ['Pending', 'Approved'].includes(x.requestTakeStatus);
      const oldestQueueTicket = tickets.filter(x => x.status === 'In Queue' && !x.agentEmail && !isReservedForOther(x)).sort((a, b) => (a.createdAt?.toMillis() || 0) - (b.createdAt?.toMillis() || 0))[0];
      const isOldest = oldestQueueTicket && oldestQueueTicket.id === t.id;
      const isPriority = t.isPriority && !isReservedForOther(t);
      const isApproved = t.requestTakeBy === myId && t.requestTakeStatus === 'Approved';
      const hasPendingRequest = t.requestTakeBy === (agent.email || agent.uid) && t.requestTakeStatus === 'Pending';
      const isRequestedByOther = t.requestTakeBy && t.requestTakeBy !== (agent.email || agent.uid) && t.requestTakeStatus === 'Pending';

      return (
        <div className="flex flex-col gap-2">
          {partBanner}
          {isUnassigned ? (
            <>
              {isOldest || isPriority || isApproved ? (
                 <button onClick={assignToMe} className={`bg-black text-white hover:bg-gray-800 ${btnClass}`}>{isApproved ? 'Ambil (Telah di-ACC)' : 'Ambil Tiket'}</button>
              ) : hasPendingRequest ? (
                 <button disabled className={`bg-gray-100 text-gray-400  ${btnClass}`}>Menunggu ACC Admin</button>
              ) : isRequestedByOther ? (
                 <button disabled className={`bg-orange-50 text-orange-400 border border-orange-200 ${btnClass}`}>Di-Request Teknisi Lain</button>
              ) : (
                 <button onClick={requestTakeTicket} className={`bg-blue-50 text-blue-600 border border-blue-200 hover:bg-blue-100 ${btnClass}`}>Request Ambil Duluan</button>
              )}
            </>
          ) : isMine ? (
            <>
              {t.status === 'In Queue' && <button onClick={() => setConfirmModal({isOpen: true, action: 'On Check', title: 'Mulai Pengecekan', message: 'Mulai proses pengecekan?', autoMessage: '⚙️ Teknisi mulai melakukan pengecekan menyeluruh pada perangkat Anda.'})} className={`bg-yellow-500 text-white hover:bg-yellow-600 ${btnClass}`}><Wrench size={14}/> Mulai Pengecekan</button>}
              
              {t.status === 'On Check' && (
                <>
                  {/* Lapor Diagnosa & Langsung Perbaiki dua-duanya berarti unitnya UDAH
                      dibenerin pas dicek — jadi dua-duanya langsung ke pickupModal
                      (status jadi Completed), bukan mampir Waiting Pricing/In Repair
                      kayak dulu. Bedanya cuma Lapor Diagnosa masih perlu Admin
                      ngajuin harga, Langsung Perbaiki nggak (gratis/garansi). */}
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, outcome: 'NEEDS_PRICING', partNote: '', voidReason: '', diagnosisNotes: t.techNotes || '', parts: t.neededSpareparts || [] }); setSelectedDifficulty(null); }}
                    className={`bg-blue-600 text-white hover:bg-blue-700 ${btnClass}`}
                  >
                    <FileText size={14}/> Lapor Diagnosa
                  </button>
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: t.techNotes || '', parts: t.neededSpareparts || [] }); setSelectedDifficulty(null); }}
                    className={`bg-purple-600 text-white hover:bg-purple-700 ${btnClass}`}
                  >
                    <Wrench size={14}/> Langsung Perbaiki
                  </button>
                  <button
                    onClick={() => setReportModal({isOpen: true, techNotes: t.techNotes || '', parts: t.neededSpareparts || []})}
                    title="Unit belum bisa dibenerin sekarang — sparepart yang dibutuhkan belum ada di tangan"
                    className={`bg-white border border-orange-300 text-orange-600 hover:bg-orange-50 ${btnClass}`}
                  >
                    <Package size={14}/> Butuh Sparepart
                  </button>
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, outcome: 'VOID', partNote: '', voidReason: '', diagnosisNotes: '', parts: [] }); setSelectedDifficulty(1); }}
                    title="Unit sudah dicek, ternyata tidak ada kerusakan yang perlu diperbaiki"
                    className={`bg-white border border-gray-300 text-gray-500 hover:bg-gray-50 hover:text-black ${btnClass}`}
                  >
                    <Ban size={14}/> Void
                  </button>
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, outcome: 'PART_DISCONTINUED', partNote: '', voidReason: '', diagnosisNotes: '', parts: [] }); setSelectedDifficulty(1); }}
                    title="Butuh sparepart yang sudah tidak diproduksi/tidak tersedia — perbaikan tidak bisa dilakukan"
                    className={`bg-white border border-orange-300 text-orange-500 hover:bg-orange-50 hover:text-orange-700 ${btnClass}`}
                  >
                    <ShieldAlert size={14}/> Part Discontinued
                  </button>
                </>
              )}

              {/* Setelah admin ngajuin harga, status pindah ke 'Waiting Approval' (bukan
                  'Waiting Sparepart' lagi) — tanpa case ini, panel aksi kosong melompong
                  pas tiket lagi nunggu ACC pelanggan. */}
              {t.status === 'Waiting Approval' && (
                <div className={`bg-gray-50 text-gray-500 border border-gray-200 ${btnClass}`}>⏳ Menunggu ACC Pelanggan</div>
              )}

              {t.status === 'Approved - Ready to Repair' && (
                <>
                  <button onClick={() => setConfirmModal({isOpen: true, action: 'In Repair', title: 'Mulai Perbaikan', message: 'Mulai proses perbaikan sekarang?', autoMessage: '🔧 Persetujuan biaya sudah diterima. Teknisi mulai melakukan perbaikan perangkat Anda.'})} className={`bg-purple-600 text-white hover:bg-purple-700 ${btnClass}`}><Wrench size={14}/> Mulai Perbaikan</button>
                  <button
                    onClick={() => setConfirmModal({isOpen: true, action: 'Waiting Sparepart', title: 'Tunggu Sparepart', message: 'Tandai tiket ini menunggu ketersediaan sparepart?', autoMessage: '⏳ Perbaikan menunggu ketersediaan sparepart. Kami akan update begitu sparepart siap.'})}
                    title="Biaya sudah di-ACC tapi sparepart belum tersedia"
                    className={`bg-white border border-orange-300 text-orange-600 hover:bg-orange-50 ${btnClass}`}
                  >
                    Tunggu Sparepart
                  </button>
                </>
              )}

              {/* Teknisi udah kirim diagnosa, sekarang giliran Admin yang ngajuin harga —
                  dulu numpang di status 'Waiting Sparepart' bareng kasus sparepart fisik,
                  sekarang statusnya sendiri jadi ini nggak pernah kosong panelnya lagi. */}
              {t.status === 'Waiting Pricing' && (
                <div className={`bg-gray-50 text-gray-500 border border-gray-200 ${btnClass}`}>⏳ Tunggu Admin (Pengajuan Harga)</div>
              )}

              {t.status === 'Waiting Sparepart' && (
                t.costStatus === 'Needs Pricing' ? (
                  <div className={`bg-gray-50 text-gray-500 border border-gray-200  ${btnClass}`}>⏳ Tunggu Admin</div>
                ) : t.costStatus === 'Awaiting Approval' ? (
                  <div className={`bg-gray-50 text-gray-500 border border-gray-200  ${btnClass}`}>⏳ Tunggu ACC Pelanggan</div>
                ) : t.costStatus === 'Rejected' ? (
                  <div className={`bg-red-50 text-red-500 border border-red-200  ${btnClass}`}>❌ Ditolak Pelanggan</div>
                ) : (
                  <button onClick={() => setConfirmModal({isOpen: true, action: 'In Repair', title: 'Mulai Perbaikan', message: 'Mulai proses perbaikan sekarang?', autoMessage: '🔧 Persetujuan / Sparepart telah siap. Teknisi mulai melakukan perbaikan.'})} className={`bg-purple-600 text-white hover:bg-purple-700 ${btnClass}`}><Wrench size={14}/> Mulai Perbaikan</button>
                )
              )}

              {t.status === 'Cancel Perbaikan' && (
                <div className="space-y-2 w-full">
                  <div className="bg-red-50 border border-red-200 text-red-700 p-2.5 rounded-xl text-center">
                    <p className="text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1">
                      <Ban size={12} className="shrink-0" /> Cancel Perbaikan
                    </p>
                    <p className="text-[9px] text-red-600 mt-0.5">
                      Pelanggan menolak harga. Copot part terpasang &amp; kembalikan perangkat ke kondisi semula.
                    </p>
                  </div>
                  <button
                    onClick={() => setConfirmModal({
                      isOpen: true,
                      action: 'Ready to Pickup',
                      title: 'Part Selesai Dicopot',
                      message: 'Konfirmasi sparepart sudah dicopot dan unit dikembalikan ke kondisi semula?',
                      autoMessage: '⚠️ Perbaikan dibatalkan. Sparepart telah dicopot oleh teknisi dan perangkat dikembalikan ke kondisi semula. Unit siap diambil di Service Center.'
                    })}
                    className={`bg-red-600 hover:bg-red-700 text-white font-black ${btnClass}`}
                  >
                    <CheckCircle2 size={14}/> Part Dicopot &rarr; Siap Ambil
                  </button>
                </div>
              )}

              {/* Silent: pelanggan belum dikabari di sini — notif "siap diambil" baru dikirim */}
              {/* saat Front Desk beneran set Ready Pickup, biar nggak dobel/nge-gantung janji. */}
              {t.status === 'In Repair' && (
                <>
                  <button onClick={() => { setPickupModal({ isOpen: true, outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: t.techNotes || '', parts: t.neededSpareparts || [] }); setSelectedDifficulty(null); }} className={`bg-green-600 text-white hover:bg-green-700 ${btnClass}`}><CheckCircle2 size={14}/> Selesai & Lulus QC</button>
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, outcome: 'PART_DISCONTINUED', partNote: '', voidReason: '', diagnosisNotes: '', parts: [] }); setSelectedDifficulty(1); }}
                    title="Baru ketauan pas udah di tengah perbaikan kalau sparepart-nya sudah tidak diproduksi/tidak tersedia"
                    className={`bg-white border border-orange-300 text-orange-500 hover:bg-orange-50 hover:text-orange-700 ${btnClass}`}
                  >
                    <ShieldAlert size={14}/> Part Discontinued
                  </button>
                </>
              )}

              {(() => { const prevStatus = getPreviousStatus(t.status); return prevStatus && (
                <button onClick={() => setConfirmModal({isOpen: true, action: prevStatus, title: 'Mundur Status', message: `Kembalikan tiket ke tahap ${prevStatus}?`, autoMessage: `⏪ Teknisi mengembalikan status tiket ke ${prevStatus} untuk peninjauan ulang.`})} title="Mundur Status" className={`bg-white border border-gray-200 text-orange-600 hover:bg-orange-50 ${btnClass}`}>
                  <RotateCcw size={14}/> Mundur
                </button>
              ); })()}

              {t.status !== 'Completed' && <button onClick={transferTicket} className={`bg-white text-gray-500 border border-gray-200 hover:bg-gray-50 hover:text-black ${btnClass}`}><SendToBack size={14}/> Lepas Tiket</button>}
            </>
          ) : (
            <div className={`bg-gray-50 text-gray-400 border border-gray-100 ${btnClass}`}>Dikerjakan Teknisi Lain</div>
          )}
        </div>
      );
  };

  const renderFrontDeskActions = () => {
    const t = selectedTicket;
    const flow = getTicketFlowActions(t, { storeName: t.location ? getStoreName(t.location) : '' });
    const readyAt = isReadyForPickup(t) ? readyAtOf(t) : null;
    const daysLeft = readyAt ? unclaimedDaysLeft(readyAt) : 0;
    return (
      <div className="flex flex-col gap-2">
        {isPartApprovalPending(t) && !t.isCancelled && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <p className="text-[9px] font-black text-amber-600 uppercase tracking-widest">{t.partApproval?.status === 'OUT_OF_STOCK' ? 'Sparepart Stok Kosong' : 'Menunggu ACC Warehouse'}</p>
            <p className="text-xs font-bold text-amber-900">{(t.partApproval?.items || []).map((i: any) => `${i.name} x${i.qty || 1}`).join(', ')}</p>
          </div>
        )}
        {t.status === 'Cancel Perbaikan' && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <p className="text-[9px] font-black text-amber-700 uppercase tracking-widest">Dioper ke Teknisi</p>
            <p className="text-xs font-bold text-amber-900">Unit lagi di meja teknisi untuk pencopotan sparepart &amp; pemulihan ke kondisi semula.</p>
          </div>
        )}
        {t.costStatus === 'Offer Rejected' && !['Cancel Perbaikan', 'Closed', 'Cancelled'].includes(t.status) && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3">
            <p className="text-[9px] font-black text-red-600 uppercase tracking-widest">Penawaran Ditolak Pelanggan</p>
            <p className="text-xs font-bold text-red-900">Negosiasi lewat chat atau revisi biaya. Kalau fix batal, oper ke teknisi untuk copot part.</p>
          </div>
        )}
        {t.status === 'Ready to Pickup' && t.scheduledShipDate && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
            <p className="text-[9px] font-black text-amber-600 uppercase tracking-widest">Terjadwal Kirim</p>
            <p className="text-xs font-bold text-amber-900">{t.scheduledShipStore} · {new Date(t.scheduledShipDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
          </div>
        )}
        {readyAt && (
          <div className={`rounded-xl p-3 border ${t.unclaimedOverdue ? 'bg-red-50 border-red-200' : daysLeft <= 7 ? 'bg-amber-50 border-amber-200' : 'bg-gray-50 border-gray-200'}`}>
            <p className={`text-[9px] font-black uppercase tracking-widest ${t.unclaimedOverdue ? 'text-red-600' : daysLeft <= 7 ? 'text-amber-600' : 'text-gray-400'}`}>{t.unclaimedOverdue ? `Melewati Batas ${UNCLAIMED_DAYS} Hari` : 'Batas Pengambilan Unit'}</p>
            <p className="text-xs font-bold text-gray-800">
              {t.unclaimedOverdue
                ? `Siap diambil sejak ${formatDateID(readyAt)} — catat keputusan akhirnya.`
                : `${formatDeadlineID(unclaimedDeadline(readyAt))} · ${daysLeft === 0 ? 'hari terakhir' : `${daysLeft} hari lagi`}${t.unclaimedReminderAt ? ' · pengingat terkirim' : ''}`}
            </p>
          </div>
        )}
        {flow.primary && renderFlowButton(flow.primary, true)}
        {flow.secondary.map(a => renderFlowButton(a, false))}
        {!flow.primary && flow.secondary.length === 0 && t.status !== 'Cancel Perbaikan' && <div className={disabledClass}><Wrench size={14}/> Sedang Ditangani Teknisi</div>}
      </div>
    );
  };

  const infoPanel = (
    <div className="p-4 space-y-3 bg-gray-50/60">
      {!readOnly ? (
        <section className="bg-white border border-gray-200/80 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Aksi</h3>
            <span className="text-[9px] font-black text-gray-500 uppercase tracking-wider bg-gray-100 px-2 py-0.5 rounded">{selectedTicket.status}</span>
          </div>
          {isTechnician ? renderTechActions() : renderFrontDeskActions()}
        </section>
      ) : (
        <div className="bg-gray-100 border border-gray-200 rounded-2xl px-4 py-3 flex items-center gap-2 text-gray-600">
          <Eye size={14} className="shrink-0" />
          <p className="text-[11px] font-bold">Mode lihat saja · Status: {selectedTicket.status}</p>
        </div>
      )}

      {/* [+] Catatan Mandiri / Notes Internal untuk Teknisi & Service Center (Penanda mandiri, tidak masuk laporan / export) */}
      <section className="bg-amber-50/70 border border-amber-200/90 rounded-2xl p-4 relative shadow-sm">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <StickyNote size={13} className="text-amber-700 shrink-0" />
            <h3 className="text-[10px] font-black text-amber-900 uppercase tracking-widest">Catatan Mandiri</h3>
          </div>
          <span className="text-[8px] font-bold text-amber-800 bg-amber-100/90 px-2 py-0.5 rounded-full border border-amber-200/60">
            Internal · Tidak Masuk Laporan
          </span>
        </div>

        {editingInternalNotes ? (
          <div className="space-y-2 mt-2">
            <textarea
              value={internalNotesDraft}
              onChange={(e) => setInternalNotesDraft(e.target.value)}
              rows={3}
              placeholder="Tulis catatan penanda mandiri di sini (cth: unit sudah dicek baut longgar, sparepart titipan mas Budi, customer minta dihubungi sebelum jam 3)..."
              className="w-full text-xs font-medium text-gray-800 leading-relaxed border border-amber-300 rounded-xl p-2.5 outline-none focus:border-amber-500 bg-white resize-none shadow-sm"
              autoFocus
            />
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[9px] text-amber-800/70 italic">Hanya teknisi &amp; CS yang bisa melihat</span>
              <div className="flex gap-2">
                <button
                  onClick={handleSaveInternalNotes}
                  disabled={isSavingInternalNotes}
                  className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest bg-amber-700 text-white px-3 py-1.5 rounded-lg hover:bg-amber-800 transition disabled:opacity-50"
                >
                  <Check size={11} /> Simpan
                </button>
                <button
                  onClick={() => setEditingInternalNotes(false)}
                  className="text-[10px] font-bold uppercase tracking-widest text-gray-600 px-3 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 transition"
                >
                  Batal
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            onClick={() => {
              if (canEdit) {
                setInternalNotesDraft(selectedTicket.internalNotes || '');
                setEditingInternalNotes(true);
              }
            }}
            className={`group rounded-xl p-3 border transition ${
              selectedTicket.internalNotes
                ? 'bg-white border-amber-200/90 cursor-pointer hover:border-amber-400'
                : 'bg-white/70 border-dashed border-amber-300 cursor-pointer hover:bg-white hover:border-amber-400'
            }`}
          >
            {selectedTicket.internalNotes ? (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-gray-800 leading-relaxed whitespace-pre-wrap">
                  {selectedTicket.internalNotes}
                </p>
                <div className="flex items-center justify-between pt-1.5 border-t border-amber-100 text-[9px] text-gray-400">
                  <span className="text-gray-400">
                    {selectedTicket.internalNotesUpdatedBy ? `Penanda: ${selectedTicket.internalNotesUpdatedBy}` : 'Tersimpan'}
                  </span>
                  {canEdit && (
                    <span className="text-amber-700 font-bold opacity-0 group-hover:opacity-100 transition flex items-center gap-1">
                      <Pencil size={10} /> Edit Catatan
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between text-gray-400 py-1">
                <span className="text-xs italic text-amber-800/60">
                  {canEdit ? '+ Tambah catatan mandiri / penanda tiket...' : 'Belum ada catatan mandiri.'}
                </span>
                {canEdit && <Pencil size={11} className="text-amber-600 opacity-60 group-hover:opacity-100" />}
              </div>
            )}
          </div>
        )}
      </section>
                       {canEdit && !isTechnician && selectedTicket.warrantyStatus === 'Pending' && (
                         <div>
                             <div className="bg-amber-50 border border-amber-200 p-4 rounded-xl relative overflow-hidden">
                               <div className="absolute -right-4 -top-4 text-amber-500/10"><ShieldCheck size={80}/></div>
                               <p className="text-[10px] font-bold text-amber-600 uppercase tracking-widest mb-2 relative z-10">Verifikasi Garansi Baru</p>
                               
                               {selectedTicket.invoiceUrl && (
                                   <a href={selectedTicket.invoiceUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-xs font-bold text-blue-600 bg-white px-3 py-2 rounded-lg border border-blue-100 hover:bg-blue-50 transition w-max mb-3 relative z-10 ">
                                     <FileText size={14}/> Lihat Bukti Invoice
                                   </a>
                               )}
                               
                               <div className="flex gap-2 relative z-10">
                                   <button onClick={approveWarranty} className="flex-1 bg-green-500 text-white py-2.5 rounded-lg text-[10px] font-bold uppercase hover:bg-green-600 transition">Terima</button>
                                   <button onClick={() => setRejectWarrantyModal({isOpen: true, notes: ''})} className="flex-1 bg-red-500 text-white py-2.5 rounded-lg text-[10px] font-bold uppercase hover:bg-red-600 transition">Tolak</button>
                               </div>
                             </div>
                         </div>
                       )}
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 [&>*:last-child]:mb-0 [&>*:last-child]:pb-0 [&>*:last-child]:border-b-0">
        <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Pelanggan</h3>
                       <div className="mb-4 pb-4 border-b border-gray-200">
                          <div className="flex items-center justify-between mb-1">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Info Pelanggan</p>
                            {canEdit && !editingCustomerInfo && (
                              <button
                                onClick={() => { setCustomerInfoDraft({ name: selectedTicket.userName || '', email: selectedTicket.userEmail || '', phone: selectedTicket.phone || '' }); setEditingCustomerInfo(true); }}
                                className="text-gray-400 hover:text-black transition"
                                title="Edit nama / email / no. telepon — buat benerin salah ketik pas pengajuan"
                              >
                                <Pencil size={11} />
                              </button>
                            )}
                          </div>
                          {editingCustomerInfo ? (
                            <div className="space-y-2">
                              <input
                                value={customerInfoDraft.name}
                                onChange={(e) => setCustomerInfoDraft({ ...customerInfoDraft, name: e.target.value })}
                                placeholder="Nama Lengkap"
                                className="w-full text-xs font-bold text-gray-800 border border-gray-300 rounded-lg px-2 py-1.5 outline-none focus:border-black"
                              />
                              <input
                                value={customerInfoDraft.email}
                                onChange={(e) => setCustomerInfoDraft({ ...customerInfoDraft, email: e.target.value })}
                                placeholder="Email"
                                className="w-full text-xs font-bold text-gray-800 border border-gray-300 rounded-lg px-2 py-1.5 outline-none focus:border-black"
                              />
                              <input
                                value={customerInfoDraft.phone}
                                onChange={(e) => setCustomerInfoDraft({ ...customerInfoDraft, phone: e.target.value.replace(/[^0-9]/g, '') })}
                                placeholder="No. Telepon / WhatsApp"
                                className="w-full text-xs font-bold text-gray-800 border border-gray-300 rounded-lg px-2 py-1.5 outline-none focus:border-black"
                              />
                              <div className="flex gap-2 pt-0.5">
                                <button onClick={handleSaveCustomerInfo} className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800">
                                  <Check size={11} /> Simpan
                                </button>
                                <button onClick={() => setEditingCustomerInfo(false)} className="text-[10px] font-bold uppercase tracking-widest text-gray-500 px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50">
                                  Batal
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <p className="text-xs font-bold text-black tracking-wide">{selectedTicket.userName || <span className="text-gray-400 italic font-medium">Nama tidak tersedia</span>}</p>
                              <p className="text-xs font-bold text-black tracking-wide truncate" title={selectedTicket.userEmail}>{selectedTicket.userEmail || <span className="text-gray-400 italic font-medium">Email tidak tersedia</span>}</p>
                              <p className="text-xs font-bold text-black tracking-wide">{selectedTicket.phone || <span className="text-gray-400 italic font-medium">No. telepon tidak tersedia</span>}</p>
                            </div>
                          )}
                       </div>
                       {canEdit && !isTechnician && !['Closed', 'Cancelled'].includes(selectedTicket.status) && (
                         <div className="mb-4 pb-4 border-b border-gray-200">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-2">Update Customer</p>
                            {selectedTicket.phone ? (
                              <a
                                href={`https://wa.me/${normalizePhone(selectedTicket.phone)}?text=${encodeURIComponent(getWAReminderMessage(selectedTicket))}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full bg-emerald-50 border border-emerald-200 text-emerald-700 py-2.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:bg-emerald-100 transition flex items-center justify-center gap-1.5"
                              >
                                <MessageCircle size={12}/> Kirim WA ({selectedTicket.status})
                              </a>
                            ) : (
                              <p className="text-[10px] text-gray-300 italic">Nomor HP customer belum ada.</p>
                            )}
                         </div>
                       )}
      </section>
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 [&>*:last-child]:mb-0 [&>*:last-child]:pb-0 [&>*:last-child]:border-b-0">
        <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Unit</h3>
                       <div className="mb-4 pb-4 border-b border-gray-200 flex justify-between items-center">
                          <div>
                             <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Ticket ID</p>
                             <p className="text-xs font-black text-black tracking-widest">{selectedTicket.id.replace(/-/g, '')}</p>
                          </div>
                          <div className="text-right">
                             <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Tracking PIN</p>
                             <p className="text-sm font-black text-red-600 tracking-widest bg-red-50 px-2 py-0.5 rounded-md border border-red-100">{selectedTicket.trackingPin || 'N/A'}</p>
                          </div>
                       </div>
                       <div className="mb-4 pb-4 border-b border-gray-200">
                         <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1.5">Brand</p>
                         <div className="flex gap-2">
                           {(['Bose', 'Breville'] as const).map((b) => (
                             <button
                               key={b}
                               onClick={() => handleSaveBrand(b)}
                               disabled={!canEdit}
                               className={`flex-1 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest border transition ${(selectedTicket.brand || 'Bose') === b ? 'bg-black text-white border-black' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'}`}
                             >
                               {b}
                             </button>
                           ))}
                         </div>
                       </div>
                       <div className="mb-4 pb-4 border-b border-gray-200">
                         <div className="flex items-center justify-between mb-1">
                           <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Nama Produk</p>
                           {canEdit && !editingProduct && (
                             <button
                               onClick={() => { setProductDraft(selectedTicket.productName || ''); setEditingProduct(true); }}
                               className="text-gray-400 hover:text-black transition"
                               title="Edit nama produk"
                             >
                               <Pencil size={11} />
                             </button>
                           )}
                         </div>
                         {editingProduct ? (
                           <div>
                             <ServiceProductAutocomplete
                               products={masterProducts}
                               value={productDraft}
                               onChange={setProductDraft}
                               placeholder="Ketik nama produk..."
                               inputClassName="w-full text-xs font-black text-black border border-gray-300 rounded-lg p-2 outline-none focus:border-black"
                               autoFocus
                             />
                             <div className="flex gap-2 mt-1.5">
                               <button onClick={handleSaveProductName} className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800">
                                 <Check size={11} /> Simpan
                               </button>
                               <button onClick={() => setEditingProduct(false)} className="text-[10px] font-bold uppercase tracking-widest text-gray-500 px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50">
                                 Batal
                               </button>
                             </div>
                           </div>
                         ) : (
                           <p className="text-xs font-black text-black">{selectedTicket.productName || '-'}</p>
                         )}
                       </div>
                        <div className="mb-4 pb-4 border-b border-gray-200">
                          <div className="flex items-center justify-between mb-1">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Serial Number (SN)</p>
                            {canEdit && !editingSerialNumber && (
                              <button
                                onClick={() => {
                                  const cur = selectedTicket.serialNumber && selectedTicket.serialNumber !== '-'
                                    ? selectedTicket.serialNumber
                                    : (selectedTicket.snReference?.sn || '');
                                  setSerialNumberDraft(cur);
                                  setEditingSerialNumber(true);
                                }}
                                className="text-gray-400 hover:text-black transition"
                                title="Edit serial number"
                              >
                                <Pencil size={11} />
                              </button>
                            )}
                          </div>
                          {editingSerialNumber ? (
                            <div>
                              <input
                                type="text"
                                value={serialNumberDraft}
                                onChange={(e) => setSerialNumberDraft(e.target.value.toUpperCase())}
                                placeholder="Kosongkan jika pudar/hilang"
                                className="w-full text-xs font-black text-black tracking-widest font-mono border border-gray-300 rounded-lg p-2 outline-none focus:border-black"
                                autoFocus
                              />
                              <div className="flex gap-2 mt-1.5">
                                <button onClick={handleSaveSerialNumber} className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800">
                                  <Check size={11} /> Simpan
                                </button>
                                <button onClick={() => setEditingSerialNumber(false)} className="text-[10px] font-bold uppercase tracking-widest text-gray-500 px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50">
                                  Batal
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs font-black text-black tracking-widest font-mono">
                              {selectedTicket.serialNumber && selectedTicket.serialNumber !== '-'
                                ? selectedTicket.serialNumber
                                : (selectedTicket.snReference?.sn || '-')}
                            </p>
                          )}
                        </div>
                       {(selectedTicket.location || selectedTicket.origin === 'walk_in' || !selectedTicket.ticketType || selectedTicket.ticketType === 'CUSTOMER') && (
                         <div className="mb-4 pb-4 border-b border-gray-200">
                          <div className="flex items-center justify-between mb-1">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Cabang Asal (Walk-In)</p>
                            {canEdit && !editingLocation && (
                              <button
                                onClick={() => {
                                  setLocationDraft(selectedTicket.location || '');
                                  setEditingLocation(true);
                                }}
                                className="text-gray-400 hover:text-black transition"
                                title="Edit Cabang Asal"
                              >
                                <Pencil size={11} />
                              </button>
                            )}
                          </div>
                          {editingLocation ? (
                            <div className="space-y-2 mt-1">
                              <select
                                value={locationDraft}
                                onChange={(e) => setLocationDraft(e.target.value)}
                                className="w-full text-xs font-bold border border-gray-300 rounded-lg p-2 outline-none focus:border-black bg-white"
                              >
                                <option value="">-- Pilih Cabang Toko --</option>
                                {stores.map(s => (
                                  <option key={s.id} value={s.id}>{s.name || s.id}</option>
                                ))}
                              </select>
                              <div className="flex gap-2">
                                <button
                                  onClick={handleSaveLocation}
                                  disabled={isSavingLocation}
                                  className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800 disabled:opacity-50"
                                >
                                  {isSavingLocation ? <div className="w-2.5 h-2.5 border-2 border-white border-t-transparent rounded-full animate-spin inline-block" /> : <Check size={11} />} Simpan
                                </button>
                                <button
                                  onClick={() => setEditingLocation(false)}
                                  className="text-[10px] font-bold uppercase tracking-widest text-gray-500 px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50"
                                >
                                  Batal
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <p className="text-xs font-bold text-black">
                                📍 {selectedTicket.location ? getStoreName(selectedTicket.location) : <span className="text-gray-400 italic font-medium">Belum diatur</span>}
                              </p>
                              {selectedTicket.mark && getMark(selectedTicket.mark) && (
                                <span className={`text-[9px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${MARK_COLORS[getMark(selectedTicket.mark)?.color] || MARK_COLORS.gray}`}>{getMark(selectedTicket.mark)?.name}</span>
                              )}
                            </div>
                          )}
                         </div>
                       )}
                       <div className="mb-4 pb-4 border-b border-gray-200">
                          <div className="flex items-center justify-between mb-1">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Kelengkapan</p>
                            {canEdit && !isEditingKelengkapan && (
                              <button onClick={() => { setKelengkapanDraft(selectedTicket.kelengkapan || ''); setIsEditingKelengkapan(true); }} className="text-gray-400 hover:text-black transition" title="Edit kelengkapan"><Pencil size={11} /></button>
                            )}
                          </div>
                          {isEditingKelengkapan ? (
                            <div>
                              <textarea value={kelengkapanDraft} onChange={(e) => setKelengkapanDraft(e.target.value)} rows={2} placeholder="Cth: Unit, kabel charger, hard case" className="w-full text-xs font-semibold text-gray-800 border border-gray-300 rounded-lg p-2 outline-none focus:border-black resize-none" />
                              <div className="flex gap-2 mt-1.5">
                                <button onClick={handleSaveKelengkapan} className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800"><Check size={11} /> Simpan</button>
                                <button onClick={() => setIsEditingKelengkapan(false)} className="text-[10px] font-bold uppercase tracking-widest text-gray-500 px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50">Batal</button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs font-bold text-black">{selectedTicket.kelengkapan || <span className="text-gray-400 italic font-medium">Belum diisi</span>}</p>
                          )}
                       </div>
      </section>
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 [&>*:last-child]:mb-0 [&>*:last-child]:pb-0 [&>*:last-child]:border-b-0">
        <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Keluhan &amp; Diagnosa</h3>
                       <div className="flex items-center justify-between mb-1">
                         <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Deskripsi Keluhan:</p>
                         {canEdit && !editingIssue && (
                           <button
                             onClick={() => { setIssueDraft(selectedTicket.issueSummary || ''); setEditingIssue(true); }}
                             className="text-gray-400 hover:text-black transition"
                             title="Edit deskripsi keluhan"
                           >
                             <Pencil size={11} />
                           </button>
                         )}
                       </div>
                       {editingIssue ? (
                         <div>
                           <textarea
                             value={issueDraft}
                             onChange={(e) => setIssueDraft(e.target.value)}
                             rows={3}
                             placeholder="Tulis deskripsi keluhan unit di sini..."
                             className="w-full text-xs font-semibold text-gray-800 leading-relaxed border border-gray-300 rounded-lg p-2 outline-none focus:border-black resize-none"
                           />
                           <div className="flex gap-2 mt-1.5">
                             <button onClick={handleSaveIssueSummary} className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800">
                               <Check size={11} /> Simpan
                             </button>
                             <button onClick={() => setEditingIssue(false)} className="text-[10px] font-bold uppercase tracking-widest text-gray-500 px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50">
                               Batal
                             </button>
                           </div>
                         </div>
                       ) : selectedTicket.issueSummary ? (
                         <p className="text-xs font-semibold text-gray-800 leading-relaxed">"{selectedTicket.issueSummary}"</p>
                       ) : (
                         <p className="text-xs text-gray-400 italic">Belum diisi — klik ikon pensil untuk menambahkan.</p>
                       )}
                       <div className="mt-4 pt-4 border-t border-gray-200">
                          <div className="flex items-center justify-between mb-1.5">
                            <p className="text-[9px] font-extrabold text-indigo-500 uppercase tracking-widest">Diagnosa Teknisi:</p>
                            {canEdit && !editingTechNotes && (
                              <button
                                onClick={() => { setTechNotesDraft(selectedTicket.techNotes || ''); setEditingTechNotes(true); }}
                                className="text-gray-400 hover:text-black transition"
                                title="Edit / isi diagnosa perbaikan"
                              >
                                <Pencil size={11} />
                              </button>
                            )}
                          </div>
                          {editingTechNotes ? (
                            <div>
                              <textarea
                                value={techNotesDraft}
                                onChange={(e) => setTechNotesDraft(e.target.value)}
                                rows={3}
                                placeholder="Tuliskan temuan diagnosa dan tindakan perbaikan di sini..."
                                className="w-full text-xs font-semibold text-indigo-900 leading-relaxed border border-indigo-200 rounded-lg p-2 outline-none focus:border-black resize-none"
                              />
                              <div className="flex gap-2 mt-1.5">
                                <button onClick={handleSaveTechNotes} className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800">
                                  <Check size={11} /> Simpan
                                </button>
                                <button onClick={() => setEditingTechNotes(false)} className="text-[10px] font-bold uppercase tracking-widest text-gray-500 px-3 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-50">
                                  Batal
                                </button>
                              </div>
                            </div>
                          ) : selectedTicket.techNotes ? (
                            <p className="text-xs font-semibold text-indigo-900 leading-relaxed italic bg-indigo-50/50 p-2 rounded-xl border border-indigo-100">"{selectedTicket.techNotes}"</p>
                          ) : (
                            <p className="text-xs text-red-500 font-bold italic">⚠️ Belum ada diagnosa — klik ikon pensil untuk menambahkan.</p>
                          )}
                       </div>
      </section>
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 [&>*:last-child]:mb-0 [&>*:last-child]:pb-0 [&>*:last-child]:border-b-0">
        <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Biaya</h3>
                        <div className="mb-4 pb-4 border-b border-gray-200">
                          <div className="flex items-center justify-between mb-2">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Biaya Perbaikan</p>
                            {canEdit && <button
                              onClick={() => openCostEditor(selectedTicket)}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-gray-500 hover:text-black transition"
                              title="Edit / Atur Biaya Perbaikan"
                            >
                              <Pencil size={11} />
                              <span>Edit Biaya</span>
                            </button>}
                          </div>
                          {(() => {
                            const hasItems = selectedTicket.costDetails && selectedTicket.costDetails.length > 0;
                            const totalAmount = Number(selectedTicket.totalCost ?? selectedTicket.repairCost ?? 0);
                            return (
                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-sm font-black text-black">
                                    {selectedTicket.isWarranty && totalAmount === 0 ? 'GRATIS (Garansi)' : `Rp ${totalAmount.toLocaleString('id-ID')}`}
                                  </span>
                                  {selectedTicket.costStatus === 'Approved' ? (
                                    <span className="text-[8px] bg-emerald-100 text-emerald-700 font-bold uppercase tracking-widest px-2 py-0.5 rounded">Disetujui</span>
                                  ) : selectedTicket.costStatus === 'Awaiting Approval' ? (
                                    <span className="text-[8px] bg-amber-100 text-amber-700 font-bold uppercase tracking-widest px-2 py-0.5 rounded">Menunggu ACC</span>
                                  ) : selectedTicket.costStatus === 'Needs Pricing' ? (
                                    <span className="text-[8px] bg-blue-100 text-blue-700 font-bold uppercase tracking-widest px-2 py-0.5 rounded">Perlu Harga</span>
                                  ) : (
                                    <span className="text-[8px] bg-gray-100 text-gray-500 font-bold uppercase tracking-widest px-2 py-0.5 rounded">Belum Diatur</span>
                                  )}
                                </div>
                                {hasItems ? (
                                  <div className="space-y-1 bg-gray-50 p-2.5 rounded-xl border border-gray-100 text-[11px]">
                                    {selectedTicket.costDetails.map((it: any, idx: number) => {
                                      const qty = Number(it.quantity || it.qty || 1);
                                      const lineTotal = it.isFree ? 0 : Number(it.price || 0) * qty;
                                      return (
                                        <div key={idx} className="flex justify-between items-center text-gray-600">
                                          <span className="truncate pr-2">
                                            {it.name} {qty > 1 && <span className="text-gray-400 font-bold">({qty}x)</span>}
                                          </span>
                                          <span className={`font-bold shrink-0 ${it.isFree ? 'text-emerald-600' : 'text-black'}`}>
                                            {it.isFree ? 'GRATIS' : `Rp ${lineTotal.toLocaleString('id-ID')}`}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <p className="text-[11px] text-gray-400 italic">Belum ada rincian komponen/jasa.</p>
                                )}
                              </div>
                            );
                          })()}
                        </div>
      </section>
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 [&>*:last-child]:mb-0 [&>*:last-child]:pb-0 [&>*:last-child]:border-b-0">
        <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Dokumen</h3>
                       {!isTechnician && (
                         <div className="mb-4 pb-4 border-b border-gray-200">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-2">Invoice</p>
                            <div className="flex gap-2">
                               <button onClick={handleDownloadInvoice} className="flex-1 bg-white border border-gray-200 text-gray-700 py-2.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition flex items-center justify-center gap-1.5"><FileText size={12}/> Download</button>
                               {canEdit && <button onClick={handleSendInvoiceEmail} className="flex-1 bg-black text-white py-2.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:bg-gray-800 transition flex items-center justify-center gap-1.5"><Send size={12}/> Kirim Invoice</button>}
                            </div>
                         </div>
                       )}
                       {!isTechnician && (
                         <div className="mb-4 pb-4 border-b border-gray-200">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-2">Cetak Ulang</p>
                            {needsHandoverPrint(selectedTicket) && <p className="text-[10px] font-bold text-amber-700 mb-1.5">Surat serah terima belum tercetak</p>}
                            <button onClick={() => window.open(handoverUrl(selectedTicket), '_blank')} className="w-full bg-white border border-gray-200 text-gray-700 py-2.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition flex items-center justify-center gap-1.5"><Printer size={12}/> Surat Serah Terima</button>
                            <button onClick={() => window.open(labelUrl(selectedTicket), '_blank')} className="mt-1.5 w-full bg-white border border-gray-200 text-gray-700 py-2.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition flex items-center justify-center gap-1.5"><Printer size={12}/> Label Unit</button>
                         </div>
                       )}
      </section>
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 [&>*:last-child]:mb-0 [&>*:last-child]:pb-0 [&>*:last-child]:border-b-0">
        <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Waktu</h3>
                       <div className="mb-4 pb-4 border-b border-gray-200">
                          <TicketStageTimes ticket={selectedTicket} />
                       </div>
                       <div className="mb-4 pb-4 border-b border-gray-200">
                          <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Tiket Dibuat Pada</p>
                          <p className="text-xs font-bold text-black">{getFullDate(selectedTicket.createdAt)}</p>
                       </div>
      </section>
                       {canEdit && !isTechnician && !['Closed', 'Cancelled'].includes(selectedTicket.status) && (
                         <div className="bg-white border border-gray-200/80 rounded-2xl p-4 flex items-center justify-between gap-3">
                            <div>
                               <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Prioritas / Garansi</p>
                               <p className="text-xs font-bold text-gray-500">Didahulukan di antrean. Biaya tetap dari rincian per item.</p>
                            </div>
                            <button
                              onClick={handleTogglePriorityWarranty}
                              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${selectedTicket.isPriority ? 'bg-red-500' : 'bg-gray-200'}`}
                              title={selectedTicket.isPriority ? 'Cabut tanda Prioritas/Garansi' : 'Tandai Prioritas/Garansi'}
                            >
                              <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${selectedTicket.isPriority ? 'translate-x-5' : ''}`}/>
                            </button>
                         </div>
                       )}
    </div>
  );

  const policyAnsweredAt = selectedTicket?.customerPolicyResponse?.at?.toDate?.().toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const customerPolicy: { label: string; tone: 'green' | 'red' | 'amber' } =
    selectedTicket?.customerPolicyResponse?.accepted === true ? { label: `Customer setuju lewat web${policyAnsweredAt ? ` · ${policyAnsweredAt}` : ''}`, tone: 'green' }
    : selectedTicket?.customerPolicyResponse?.accepted === false ? { label: `Customer TIDAK setuju${policyAnsweredAt ? ` · ${policyAnsweredAt}` : ''} — perlu dihubungi`, tone: 'red' }
    : selectedTicket?.unclaimedPolicyAcceptedVia === 'online_form' ? { label: 'Customer setuju lewat form online', tone: 'green' }
    : { label: 'Customer belum menjawab', tone: 'amber' };

  const tabClass = (active: boolean, activeClass: string) =>
    `px-3.5 py-2 rounded-full text-[10px] font-extrabold uppercase tracking-widest transition flex items-center gap-1.5 shrink-0 ${active ? activeClass : 'text-gray-500 hover:bg-gray-100'}`;

  if (!selectedTicket) return null;

  return (
    <div className="h-full min-h-0 flex flex-col bg-[#F8FAFC]">
      {ticketActions.modals}
      {typeof document !== 'undefined' && createPortal(<>
      {reportModal.isOpen && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-md w-full shadow-2xl relative">
            <button onClick={() => setReportModal({isOpen: false, techNotes: '', parts: []})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-orange-50 text-orange-600 rounded-full flex items-center justify-center mx-auto mb-4"><Package size={32}/></div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black">Butuh Sparepart</h3>
            <p className="text-gray-500 mb-2 text-sm text-center">Unit belum bisa dibenerin sekarang — tulis sparepart yang dibutuhkan untuk dibaca Admin.</p>
            <div className="space-y-4 mb-8 mt-4">
              <textarea
                rows={4}
                placeholder="Contoh: Baterai kembung, butuh ganti unit Baterai..."
                value={reportModal.techNotes}
                onChange={(e) => setReportModal({...reportModal, techNotes: e.target.value})}
                className="w-full px-5 py-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black resize-none"
              ></textarea>
              <div>
                <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5 block">Tag Sparepart (Opsional)</label>
                <SparepartTagPicker
                  tags={reportModal.parts}
                  onChange={(parts) => setReportModal({ ...reportModal, parts })}
                  spareparts={spareparts}
                />
              </div>
            </div>
            <div className="flex gap-3">
               <button onClick={() => setReportModal({isOpen: false, techNotes: '', parts: []})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={submitTechReport} disabled={!reportModal.techNotes.trim()} className="flex-1 py-3.5 bg-blue-600 text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-blue-700 transition disabled:opacity-50">Kirim ke Admin</button>
            </div>
          </div>
        </div>
      )}

      {rejectWarrantyModal.isOpen && (
        <div className="svc-mobile fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl relative">
            <button onClick={() => setRejectWarrantyModal({isOpen: false, notes: ''})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4"><ShieldAlert size={32}/></div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black">Tolak Garansi</h3>
            <div className="mb-6 mt-4">
              <textarea rows={3} placeholder="Alasan penolakan..." value={rejectWarrantyModal.notes} onChange={(e) => setRejectWarrantyModal({...rejectWarrantyModal, notes: e.target.value})} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium focus:outline-none focus:border-red-500 resize-none"></textarea>
            </div>
            <div className="flex gap-3">
               <button onClick={() => setRejectWarrantyModal({isOpen: false, notes: ''})} className="flex-1 py-3 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={submitRejectWarranty} className="flex-1 py-3 bg-red-600 text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-red-700 transition ">Tolak</button>
            </div>
          </div>
        </div>
      )}
      {/* MODAL PILIHAN METODE PENGAMBILAN (Repair Selesai / Void / Part Discontinued) */}
      {pickupModal.isOpen && (() => {
        const hidesDifficulty = pickupModal.outcome === 'VOID' || pickupModal.outcome === 'PART_DISCONTINUED';
        const isValidForOutcome =
          (pickupModal.outcome === 'VOID' && !!pickupModal.voidReason.trim()) ||
          (pickupModal.outcome === 'NEEDS_PRICING' && !!pickupModal.diagnosisNotes.trim() && !!selectedDifficulty) ||
          (pickupModal.outcome === 'PART_DISCONTINUED') ||
          (pickupModal.outcome === 'REPAIR' && !!selectedDifficulty && !!pickupModal.diagnosisNotes.trim());
        const closeModal = () => { setPickupModal({ isOpen: false, outcome: 'REPAIR', partNote: '', voidReason: '', diagnosisNotes: '', parts: [] }); setSelectedDifficulty(null); };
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
                Kategori otomatis <b>1 · Gampang</b>. Isi hasil pemeriksaan di bawah — ini yang bakal muncul di invoice, jadi tulis temuan aslinya (bukan cuma &quot;tidak ada kerusakan&quot;).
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
                  spareparts={spareparts}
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
      </>, document.body)}

      <header className={`bg-white border-b border-gray-100 flex items-start justify-between gap-3 shrink-0 ${layout === 'drawer' ? 'p-4' : 'p-4 lg:px-6'}`}>
        <div className="flex items-start gap-2 min-w-0">
          {onBack && <button onClick={onBack} aria-label="Kembali" className="md:hidden p-1.5 -ml-1.5 text-gray-400 hover:text-black rounded-lg transition shrink-0"><ChevronLeft size={22} /></button>}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span className="text-[10px] font-mono font-black text-gray-400 tracking-wider" title={`Dibuat: ${getFullDate(selectedTicket.createdAt)}`}>#{selectedTicket.id}</span>
              <span className="bg-black text-white text-[8px] px-2 py-0.5 rounded-full font-bold uppercase tracking-widest">{selectedTicket.status}</span>
              {selectedTicket.isExchange && <span className="bg-amber-500 text-white text-[8px] px-2 py-0.5 rounded-full font-bold uppercase tracking-widest">Tukar Baru</span>}
              {selectedTicket.isPriority && <span className="bg-red-50 text-red-600 border border-red-100 text-[8px] px-2 py-0.5 rounded-full font-black uppercase tracking-widest">Prioritas</span>}
              {selectedTicket.mark && getMark(selectedTicket.mark) && <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full border ${MARK_COLORS[getMark(selectedTicket.mark)?.color] || MARK_COLORS.gray}`}>{getMark(selectedTicket.mark)?.name}</span>}
            </div>
            <h2 className="text-sm font-black text-black truncate">{selectedTicket.userName || 'Pelanggan'}</h2>
            <p className="text-[11px] font-semibold text-gray-500 truncate">{selectedTicket.productName}{selectedTicket.location ? ` · ${getStoreName(selectedTicket.location)}` : ''}</p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {canEdit && selectedTicket.userEmail && (
            <button onClick={handleResendEmail} title="Kirim ulang email notifikasi status ke pelanggan" aria-label="Kirim ulang email" className="p-2 rounded-lg text-gray-400 hover:text-black hover:bg-gray-100 transition"><Send size={15} /></button>
          )}
          {onOpenFullChat && (
            <button onClick={onOpenFullChat} title="Buka di Chat Room" aria-label="Buka di Chat Room" className="p-2 rounded-lg text-gray-400 hover:text-black hover:bg-gray-100 transition"><ExternalLink size={15} /></button>
          )}
          {onClose && (
            <button onClick={onClose} aria-label="Tutup" className="p-2 rounded-lg text-gray-400 hover:text-black hover:bg-gray-100 transition"><X size={17} /></button>
          )}
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden min-h-0">
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          <div className="bg-white/60 backdrop-blur-md border-b border-gray-100 p-2 flex gap-1 overflow-x-auto custom-scrollbar shrink-0 md:justify-center">
            {!isTechnician && (
              <button onClick={() => setChatTab('customer')} className={tabClass(chatTab === 'customer', 'bg-black text-white')}><Headphones size={13}/> Pelanggan</button>
            )}
            <button onClick={() => setChatTab('internal')} className={tabClass(chatTab === 'internal', 'bg-indigo-600 text-white')}><Wrench size={13}/> Teknisi</button>
            <button onClick={() => setChatTab('logs')} className={tabClass(chatTab === 'logs', 'bg-gray-200 text-black')}><Activity size={13}/> Logs</button>
            <button onClick={() => setChatTab('info')} className={`${tabClass(chatTab === 'info', 'bg-black text-white')} ${layout === 'page' ? 'xl:hidden' : ''}`}><HelpCircle size={13}/> Info &amp; Aksi</button>
          </div>

          {chatTab === 'info' ? (
            <div className="flex-1 overflow-y-auto custom-scrollbar">{infoPanel}</div>
          ) : (
            <>
                  <div className="flex-1 overflow-y-auto p-5 max-md:p-3.5 lg:p-8 space-y-6 max-md:space-y-4 custom-scrollbar bg-slate-50/50" ref={scrollRef}>
                    {/* Selalu kelihatan, termasuk di tiket lama yang pesan otomatisnya belum memuat ketentuan. */}
                    {chatTab === 'customer' && (
                      <div className={`rounded-2xl border px-4 py-3 ${customerPolicy.tone === 'red' ? 'bg-red-50 border-red-300' : customerPolicy.tone === 'green' ? 'bg-white border-gray-200' : 'bg-amber-50 border-amber-300'}`}>
                        <p className={`text-[10px] font-black uppercase tracking-widest ${customerPolicy.tone === 'red' ? 'text-red-700' : customerPolicy.tone === 'green' ? 'text-emerald-700' : 'text-amber-800'}`}>
                          Ketentuan {UNCLAIMED_DAYS} Hari · {customerPolicy.label}
                        </p>
                        {selectedTicket.unclaimedPolicyAcceptedVia && selectedTicket.unclaimedPolicyAcceptedVia !== 'online_form' && (
                          <p className="text-[10px] font-bold text-gray-500 mt-1">Dikonfirmasi staf{selectedTicket.unclaimedPolicyAcceptedBy ? ` (${selectedTicket.unclaimedPolicyAcceptedBy})` : ''} saat serah terima.</p>
                        )}
                        <p className="text-[11px] font-medium text-gray-600 leading-relaxed mt-1">{unclaimedPolicyShort()}</p>
                      </div>
                    )}

                    {chatTab === 'logs' && (
                      <div>
                        {logs.map((msg, index) => {
                          const prevMsg = logs[index - 1];
                          const isLastLog = index === logs.length - 1;
                          const durationSincePrev = prevMsg?.createdAt?.toDate && msg.createdAt?.toDate
                            ? formatDuration(msg.createdAt.toDate().getTime() - prevMsg.createdAt.toDate().getTime())
                            : null;
                          const isChatEdit = msg.type === 'chat_edit';
                          const isChatDelete = msg.type === 'chat_delete';
                          const isChatAudit = isChatEdit || isChatDelete;
                          return (
                            <div key={msg.id} className="flex gap-4">
                              <div className="flex flex-col items-center shrink-0">
                                <div className={`w-3 h-3 rounded-full ring-4 mt-1.5 shrink-0 ${isChatEdit ? 'bg-amber-500 ring-amber-50' : isChatDelete ? 'bg-red-500 ring-red-50' : 'bg-black ring-gray-100'}`}></div>
                                {!isLastLog && <div className="w-px flex-1 bg-gray-200 my-1"></div>}
                              </div>
                              <div className={`flex-1 ${isLastLog ? 'pb-1' : 'pb-6'} ${isChatAudit ? `rounded-xl border p-3 ${isChatEdit ? 'bg-amber-50/60 border-amber-200' : 'bg-red-50/60 border-red-200'}` : ''}`}>
                                {isChatAudit && (
                                  <span className={`inline-block text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded mb-1.5 ${isChatEdit ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>
                                    {isChatEdit ? 'Pesan Diedit' : 'Pesan Dihapus'}
                                  </span>
                                )}
                                <p className={`text-xs font-semibold leading-relaxed whitespace-pre-wrap ${isChatEdit ? 'text-amber-900' : isChatDelete ? 'text-red-900' : 'text-gray-700'}`}>{msg.text}</p>
                                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                                  <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">
                                    {msg.createdAt && typeof msg.createdAt.toDate === 'function' ? msg.createdAt.toDate().toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Baru saja'}
                                  </span>
                                  {durationSincePrev && (
                                    <span className="text-[9px] font-bold text-blue-600 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded">+{durationSincePrev} dari langkah sebelumnya</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {logs.length === 0 && <p className="text-center text-[10px] font-bold text-gray-400 uppercase tracking-widest py-8">Belum ada riwayat.</p>}
                      </div>
                    )}

                    {chatTab !== 'logs' && activeChatData.map((msg, index) => {
                      const isMe = msg.senderId === (agent.email || agent.uid || 'admin') || msg.isAdmin;
                      const isSystem = msg.isSystem;
                      const showAvatar = index === 0 || activeChatData[index - 1].senderId !== msg.senderId;
                      // Di tab internal, semua pesan staff kepampang sebagai "isMe" (nggak ada
                      // "lawan bicara" beneran) — jadi biar teknisi & frontdesk kebedain, warnanya
                      // ngikut PENGIRIM asli pesan (senderRole), bukan role orang yang lagi liat.
                      const isMsgFromTech = msg.senderRole ? msg.senderRole === 'TECH' : isTechnician;

                      if (isSystem) return (
                          <div key={msg.id} className="flex flex-col items-center gap-2 my-6">
                            <div className="bg-gray-100 text-gray-500 px-5 py-2.5 rounded-full text-[10px] font-bold uppercase tracking-widest border border-gray-200 flex items-center gap-2 max-w-[80%] text-center leading-relaxed"><ShieldCheck size={12} className="shrink-0 text-blue-500"/> {msg.text}</div>
                            {msg.actionUrl && (
                              <a href={msg.actionUrl} target="_blank" rel="noreferrer" className="bg-black text-white hover:bg-gray-800 px-4 py-2 rounded-full text-[9px] font-bold uppercase tracking-widest transition">
                                {msg.actionLabel || 'Buka'}
                              </a>
                            )}
                          </div>
                      );

                      const isEditingThis = editingMessageId === msg.id;

                      return (
                        <div key={msg.id} className={`flex gap-3 max-w-[85%] group ${isMe ? 'ml-auto flex-row-reverse' : ''}`}>
                          <div className="shrink-0 pt-1">{showAvatar ? <div className={`w-8 h-8 rounded-full flex items-center justify-center text-[10px] font-black uppercase border ${isMe ? (chatTab === 'internal' ? (isMsgFromTech ? 'bg-indigo-100 border-indigo-200 text-indigo-700' : 'bg-blue-100 border-blue-200 text-blue-700') : 'bg-black border-black text-white') : 'bg-white border-gray-200 text-gray-600 '}`}>{isMe ? (chatTab === 'internal' ? (isMsgFromTech ? 'TK' : 'CS') : (isTechnician ? 'TK' : 'CS')) : 'PL'}</div> : <div className="w-8 h-8"></div>}</div>
                          <div className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                             {showAvatar && <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 px-1">{msg.senderName}</span>}

                             {isEditingThis ? (
                               <div className="w-64">
                                 <textarea
                                   autoFocus
                                   rows={2}
                                   value={editMessageDraft}
                                   onChange={e => setEditMessageDraft(e.target.value)}
                                   className="w-full p-3 rounded-2xl text-sm border-2 border-black outline-none resize-none"
                                 />
                                 <div className="flex gap-2 mt-1.5 justify-end">
                                   <button onClick={() => { setEditingMessageId(null); setEditMessageDraft(''); }} className="text-[9px] font-bold uppercase tracking-widest text-gray-400 hover:text-black px-2 py-1">Batal</button>
                                   <button onClick={handleSaveEditedMessage} className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-widest bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800"><Check size={11}/> Simpan</button>
                                 </div>
                               </div>
                             ) : (
                               <div className={`flex items-center gap-1.5 ${isMe ? 'flex-row-reverse' : ''}`}>
                                 <div className={`p-4 rounded-[1.5rem] text-sm whitespace-pre-wrap leading-relaxed ${msg.deleted ? 'italic text-gray-400 bg-gray-50 border border-gray-100' : isMe ? (chatTab === 'internal' ? (isMsgFromTech ? 'bg-indigo-600 text-white rounded-tr-sm ' : 'bg-blue-600 text-white rounded-tr-sm ') : 'bg-black text-white rounded-tr-sm ') : 'bg-white text-gray-800 rounded-tl-sm border border-gray-100'}`}>
                                    {msg.deleted ? 'Pesan ini telah dihapus' : (msg.fileUrl || msg.imageUrl || msg.image) ? (
                                      <div className="flex flex-col gap-2">
                                        {msg.text && <span className="mb-1">{msg.text}</span>}
                                        {(() => {
                                          const mediaUrl = msg.fileUrl || msg.imageUrl || msg.image;
                                          const isVideo = msg.fileType?.startsWith('video/') || isVideoUrl(mediaUrl, msg.fileType);
                                          const isImage = msg.fileType?.startsWith('image/') || (!isVideo && (msg.imageUrl || msg.image || /\.(jpeg|jpg|gif|png|webp)($|\?)/i.test(mediaUrl)));

                                          if (isVideo) {
                                            return (
                                              <div className="mt-1 rounded-xl overflow-hidden border border-white/20 bg-black">
                                                <video
                                                  src={mediaUrl}
                                                  controls
                                                  playsInline
                                                  preload="metadata"
                                                  className="max-w-[280px] max-h-[220px] rounded-xl bg-black"
                                                />
                                              </div>
                                            );
                                          }

                                          if (isImage) {
                                            return (
                                              <a href={mediaUrl} target="_blank" rel="noopener noreferrer">
                                                <img src={mediaUrl} alt="attachment" className="max-w-[220px] max-h-[200px] object-cover rounded-xl mt-1 border border-white/20 hover:opacity-95 transition" />
                                              </a>
                                            );
                                          }

                                          return (
                                            <div className="flex items-center gap-2 bg-black/10 p-3 rounded-xl">
                                              <Paperclip size={16} className="opacity-70 shrink-0"/>
                                              <a href={mediaUrl} target="_blank" rel="noopener noreferrer" className="font-bold text-xs hover:underline line-clamp-1">
                                                {msg.fileName || 'Lampiran File/Dokumen'}
                                              </a>
                                            </div>
                                          );
                                        })()}
                                      </div>
                                    ) : (msg.text)}
                                 </div>
                                 {canEdit && isMe && !msg.deleted && !msg.fileUrl && !msg.imageUrl && !msg.image && (
                                   <div className="opacity-0 group-hover:opacity-100 transition flex gap-1 shrink-0">
                                     <button onClick={() => handleStartEditMessage(msg)} title="Edit pesan" className="w-6 h-6 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 hover:text-black flex items-center justify-center"><Pencil size={11}/></button>
                                     <button onClick={() => handleDeleteMessage(msg)} title="Hapus pesan" className="w-6 h-6 rounded-full bg-gray-100 hover:bg-red-100 text-gray-500 hover:text-red-600 flex items-center justify-center"><Trash2 size={11}/></button>
                                   </div>
                                 )}
                               </div>
                             )}

                             <span className="text-[9px] font-extrabold text-gray-400 uppercase mt-2 px-1">
                                {msg.createdAt && typeof msg.createdAt.toDate === 'function'
                                  ? `${msg.createdAt.toDate().toLocaleDateString('id-ID', {day: '2-digit', month: 'short'})}, ${msg.createdAt.toDate().toLocaleTimeString('id-ID', {hour: '2-digit', minute:'2-digit'})}`
                                  : 'Baru saja'}
                                {msg.edited && !msg.deleted && ' · diedit'}
                              </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className={`${layout === 'drawer' ? 'p-3' : 'p-5 max-md:p-3'} max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] bg-white border-t border-gray-100 shrink-0`}>
                    {canEdit && layout === 'drawer' && chatTab === 'customer' && (
                      <div className="flex gap-1.5 overflow-x-auto custom-scrollbar pb-2 mb-1">
                        {QUICK_REPLIES.map(text => (
                          <button key={text} type="button" onClick={() => { setNewMessage(text); messageInputRef.current?.focus(); }} className="shrink-0 max-w-[220px] truncate text-[10px] font-bold text-gray-600 bg-gray-50 border border-gray-200 rounded-full px-3 py-1.5 hover:border-black transition">{text}</button>
                        ))}
                      </div>
                    )}
                    {readOnly ? (
                      <div className="text-center py-4 bg-gray-50 rounded-2xl border border-gray-100"><p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Mode lihat saja — tidak bisa membalas</p></div>
                    ) : chatTab === 'logs' ? (
                      <div className="text-center py-4 bg-gray-50 rounded-2xl border border-gray-100"><p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Logs sistem tidak dapat dibalas</p></div>
                    ) : (
                      <div className="flex items-end gap-3 max-md:gap-2 relative">
                        <button type="button" onClick={() => fileInputRef.current?.click()} className="w-12 h-12 rounded-full bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-500 hover:bg-gray-100 hover:text-black transition shrink-0" title="Lampirkan File, Gambar, atau Video"><Paperclip size={18} /></button>
                        <input type="file" ref={fileInputRef} onChange={handleFileUpload} className="hidden" accept="image/*,video/*,.pdf,.doc,.docx" />

                        {/* [+] Dropdown pilihan template chat — muncul begitu diketik "/" (belum
                            ada spasi), klik salah satu langsung ngisi ke textarea. */}
                        {matchingCommands.length > 0 && (
                          <div className="absolute bottom-full left-14 right-0 mb-2 bg-white border border-gray-200 rounded-2xl shadow-xl overflow-hidden z-20 max-h-60 overflow-y-auto custom-scrollbar">
                            {matchingCommands.map(cmd => (
                              <button
                                key={cmd.id}
                                type="button"
                                onClick={() => handleSelectCommand(cmd)}
                                className="w-full text-left px-4 py-3 hover:bg-gray-50 transition border-b border-gray-50 last:border-0 flex flex-col gap-0.5"
                              >
                                <span className="text-xs font-black text-rose-600">{cmd.shortcut}</span>
                                <span className="text-[11px] text-gray-500 font-medium line-clamp-1">{cmd.text}</span>
                              </button>
                            ))}
                          </div>
                        )}

                        <textarea
                          ref={messageInputRef}
                          rows={2}
                          value={newMessage}
                          onChange={handleMessageChange}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              if(newMessage.trim()) handleSendMessage(e);
                            }
                          }}
                          placeholder={chatTab === 'internal' ? "Ketik pesan ke teknisi... (Shift+Enter untuk baris baru)" : "Ketik pesan ke pelanggan... (Coba ketik / untuk lihat template)"}
                          className="w-full px-5 py-3.5 max-md:px-3.5 max-md:py-2.5 max-md:placeholder:text-sm bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black focus:bg-white focus:ring-4 focus:ring-black/5 transition resize-none custom-scrollbar"
                        />

                        <button onClick={handleSendMessage} disabled={!newMessage.trim() && !isUploading} className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${chatTab === 'internal' ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-black hover:bg-gray-800'}`}>
                          {isUploading ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <Send size={18} className="-ml-1" />}
                        </button>
                      </div>
                    )}
                  </div>
            </>
          )}
        </div>

        {layout === 'page' && (
          <aside className="hidden xl:block w-[380px] shrink-0 border-l border-gray-200 overflow-y-auto custom-scrollbar">{infoPanel}</aside>
        )}
      </div>
    </div>
  );
}
