"use client";

import React, { useState, useEffect, useRef } from 'react';
import { db, auth, storage } from '@/lib/firebase';
import { arrayUnion, collection, query, onSnapshot, doc, updateDoc, serverTimestamp, orderBy, addDoc, where, getDocs } from 'firebase/firestore';
import { buildStaffResponse } from '@/lib/staffResponseKpi';
import { listenWarm, spareparts as sparepartsRef } from '@/lib/firestoreSaver';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import {
  Send, Paperclip, ChevronLeft, Headphones, ShieldCheck, Wrench, Activity, Trash2,
  X, FileText, Package, Pencil, Check, Printer, ExternalLink, StickyNote,
  ArrowRightCircle, User, SlidersHorizontal, Mail,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { normalizePhone } from '@/lib/phone';
import { createClient } from 'next-sanity';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import { FormattedChatText } from '@/components/FormattedChatText';
import { MARK_COLORS } from '@/lib/ticketMarks';
import { handoverUrl, labelUrl, needsHandoverPrint } from '@/lib/serviceHandover';
import { sendRepairInvoiceEmail, togglePriorityWarranty } from '@/lib/ticketOps';
import { isFrontlinerAgent, isTechnicianAgent } from '@/lib/serviceRoles';
import { UNCLAIMED_DAYS, unclaimedPolicyShort } from '@/lib/unclaimedPolicy';
import TicketStageTimes from './TicketStageTimes';
import { useTicketActions } from './useTicketActions';
import TicketProcessView from './TicketProcessView';
import ProcessTicketModal from './ProcessTicketModal';
import WarrantyCheckCard from './WarrantyCheckCard';
import { isUnreadHandoffFor } from '@/lib/ticketHandoff';
import { getHumanReplyBadge, isBotRepliedUnread } from '@/lib/ticketReplyPriority';
import { BOSE_SYMPTOM_CODES, matchBoseSymptomCode } from '@/lib/boseSymptomCodes';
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

export type TicketWorkspaceTab = 'process' | 'customer' | 'internal' | 'info' | 'logs';
// Form edit yang langsung terbuka saat panel dibuka dari menu ⋯ kartu.
export type TicketWorkspaceEdit = 'customer' | 'product' | 'sn' | 'issue' | 'diagnosis' | 'notes';

interface TicketWorkspaceProps {
  ticket: any;
  agent: any;
  // page: isi Chat Room / Service Desk. drawer: dibuka dari Kanban/notifikasi.
  layout: 'page' | 'drawer';
  // desk: workspace 1 layar penuh (Service Desk & Meja Kerja Teknisi) dengan Proses + Detail terintegrasi.
  variant?: 'default' | 'desk';
  workspaceScope?: 'tech' | 'frontdesk';
  initialTab?: TicketWorkspaceTab;
  initialEdit?: TicketWorkspaceEdit;
  readOnly?: boolean;
  headerExtra?: React.ReactNode;
  onBack?: () => void;
  onClose?: () => void;
  onOpenFullChat?: () => void;
  onOpenProcess?: () => void;
}

// Satu tempat kerja per tiket: Info & Dokumen, chat pelanggan, catatan teknisi, dan log.
export default function TicketWorkspace({ ticket, agent, layout, variant = 'default', workspaceScope, initialTab, initialEdit, readOnly: readOnlyProp = false, headerExtra, onBack, onClose, onOpenFullChat, onOpenProcess }: TicketWorkspaceProps) {
  const isTechnician = isTechnicianAgent(agent) || workspaceScope === 'tech';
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
  // Di mode drawer, status perubahan dipindah ke Center Modal; tab drawer fokus di Info, Chat, Teknisi, Logs.
  const [chatTab, setChatTab] = useState<TicketWorkspaceTab>(() => {
    if (variant === 'desk') return initialTab || 'process';
    if (layout === 'drawer' && initialTab === 'process') return 'info';
    return initialTab || (isTechnician ? 'internal' : 'customer');
  });
  const [sideTab, setSideTab] = useState<'process' | 'info'>('process');
  const [localProcessModalOpen, setLocalProcessModalOpen] = useState(false);
  const [showFullPolicy, setShowFullPolicy] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [sendEmailNotify, setSendEmailNotify] = useState(true);
  const [nowClockMs, setNowClockMs] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setNowClockMs(Date.now()), 0);
    const iv = setInterval(() => setNowClockMs(Date.now()), 30000);
    return () => { clearTimeout(t); clearInterval(iv); };
  }, []);
  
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
  const [stores, setStores] = useState<any[]>([]);
  const [marks, setMarks] = useState<any[]>([]); // [+] Mark/label kustom buat tiket Walk-In, dikelola dari System Settings

  useEffect(() => {
    if (!agent) return;
    const unsubSpareparts = listenWarm('spareparts', sparepartsRef(), snap => setSpareparts(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Spareparts sync error:", err.message));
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
    setShowFullPolicy(false);
    setEditingMessageId(null);
    setEditingIssue(false); setEditingTechNotes(false); setEditingProduct(false);
    setEditingSerialNumber(false); setEditingCustomerInfo(false); setEditingLocation(false); setIsEditingKelengkapan(false);
    // Unread chat TIDAK dihapus saat admin cuma buka info/proses — hanya hilang saat benar-benar buka tab Chat-nya.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket?.id]);

  useEffect(() => {
    if (readOnly || isTechnician || !selectedTicket?.id) return;
    const cleared: Record<string, boolean> = {};
    if (chatTab === 'customer' && selectedTicket.unreadAdmin) cleared.unreadAdmin = false;
    if (chatTab === 'internal' && selectedTicket.unreadAdminInternal) cleared.unreadAdminInternal = false;
    if (Object.keys(cleared).length) {
      updateDoc(doc(db, 'tickets', selectedTicket.id), cleared).catch(() => {});
    }
  }, [readOnly, isTechnician, chatTab, selectedTicket?.id, selectedTicket?.unreadAdmin, selectedTicket?.unreadAdminInternal]);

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
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // Cocokkan shortcut di awal pesan ATAU di tengah/akhir setelah spasi (mis. "halo customer /void").
    // Jika tidak ada shortcut lain yang lebih panjang berawalan shortcut ini, expand otomatis saat persis selesai diketik;
    // jika ada varian lebih panjang (atau saat diikuti spasi), tunggu spasi atau pilih dari dropdown.
    const exactTrailing = quickCommands.find(cmd => {
      const sc = cmd.shortcut.trim();
      if (!sc) return false;
      const matchesEnd = val === sc || new RegExp(`\\s${esc(sc)}$`).test(val);
      if (!matchesEnd) return false;
      const hasLongerPrefix = quickCommands.some(
        other => other.id !== cmd.id && other.shortcut.trim().toLowerCase().startsWith(sc.toLowerCase()) && other.shortcut.trim().length > sc.length
      );
      return !hasLongerPrefix;
    });

    if (exactTrailing) {
      const sc = exactTrailing.shortcut.trim();
      const re = new RegExp(`(^|\\s)${esc(sc)}$`);
      val = val.replace(re, `$1${exactTrailing.text.trim()} `);
    } else {
      quickCommands.forEach(cmd => {
        const sc = cmd.shortcut.trim();
        if (!sc) return;
        const re = new RegExp(`(^|\\s)${esc(sc)}(?=\\s)`, 'g');
        val = val.replace(re, `$1${cmd.text.trim()}`);
      });
    }
    setNewMessage(val);
  };

  // Dropdown pilihan template "/" — muncul baik di awal pesan ("/void") maupun
  // setelah teks lain ("halo customer /void"), memfilter otomatis token "/..." terakhir.
  const trailingSlashMatch = newMessage.match(/(?:^|\s)(\/[^\s]*)$/);
  const activeSlashToken = trailingSlashMatch ? trailingSlashMatch[1] : '';
  const matchingCommands = activeSlashToken
    ? quickCommands.filter(cmd => cmd.shortcut.trim().toLowerCase().startsWith(activeSlashToken.toLowerCase()))
    : [];

  const handleSelectCommand = (cmd: { text: string }) => {
    const replacement = cmd.text.trim() + ' ';
    setNewMessage(prev => {
      const match = prev.match(/(?:^|\s)(\/[^\s]*)$/);
      if (!match) return replacement;
      const startIdx = prev.length - match[1].length;
      return prev.slice(0, startIdx) + replacement;
    });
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
        const sentText = newMessage.trim();
        await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), messageData);
        // KPI After Sales: catat waktu respons bila pelanggan sedang menunggu staf.
        const kpiEntry = buildStaffResponse(selectedTicket, agent.email || agent.uid || '', agent.name || agent.email || 'Staf');
        await updateDoc(doc(db, "tickets", selectedTicket.id), {
          ...(kpiEntry ? { staffResponses: arrayUnion(kpiEntry) } : {}),
          staffWaitSince: null,
          lastMessage: fileUrl ? `[File] ${fileName}` : sentText,
          updatedAt: serverTimestamp(),
          unreadCustomer: true,
          unreadAdmin: false,
          waitingReply: false,
          needsHumanReply: false,
          botNeedsReview: false,
          botReplyReviewedAt: serverTimestamp(),
          humanRequested: false,
          humanRequestReason: null,
          humanRequestedAt: null,
          aiManagerEscalated: false,
          aiManagerResolvedAt: serverTimestamp(),
          lastStaffWaAlertAt: null,
          lastMessageSender: 'admin',
          answeredAt: serverTimestamp()
        });
        if (sentText.length >= 12 && !fileUrl) {
          auth.currentUser?.getIdToken()
            .then(token =>
              fetch('/api/service/ai-learn', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ ticketId: selectedTicket.id, adminReply: sentText }),
              })
            )
            .catch(() => {});
        }
        // Notifikasi SMTP otomatis saat CS membalas (gratis, tanpa potong kuota WA) dengan cooldown 15 menit.
        const rawEmail = String(selectedTicket.userEmail || '').trim();
        const canEmailCustomer = Boolean(rawEmail && !rawEmail.toLowerCase().endsWith('.local'));
        const prevEmailMs = selectedTicket.lastCustomerReplyEmailAt?.toMillis?.()
          ?? (selectedTicket.lastCustomerReplyEmailAt?.seconds ? selectedTicket.lastCustomerReplyEmailAt.seconds * 1000 : 0);
        const pastCooldown = !prevEmailMs || (Date.now() - prevEmailMs) >= 15 * 60 * 1000;
        if (sendEmailNotify && canEmailCustomer && pastCooldown) {
          auth.currentUser?.getIdToken()
            .then(async (token) => {
              const res = await fetch('/api/send-service-email', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                  ticketId: selectedTicket.id,
                  email: rawEmail,
                  customerName: selectedTicket.userName || selectedTicket.guestName || 'Pelanggan',
                  productName: selectedTicket.productName || 'Perangkat',
                  pin: selectedTicket.trackingPin || '',
                  brand: selectedTicket.brand || 'Bose',
                  action: 'CHAT_REPLY_NOTIFY',
                  message: fileUrl ? `Lampiran file baru: ${fileName || 'Dokumen/Media'}` : sentText,
                }),
              });
              if (res.ok) {
                await updateDoc(doc(db, 'tickets', selectedTicket.id), {
                  lastCustomerReplyEmailAt: serverTimestamp(),
                });
              }
            })
            .catch(() => {});
        }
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
    const trimmed = issueDraft.trim().toUpperCase();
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
        const warehouseProducts = warehouseSnap.docs
          .filter(d => !d.data().isPartBom)
          .map(d => ({ name: String(d.data().name || ''), sku: String(d.data().sku || ''), category: String(d.data().category || '') }));

        let sanityProducts: string[] = [];
        if (brand === 'Bose') {
          const sanityData = await sanityClient.fetch(`*[_type == "product"] { name }`);
          sanityProducts = sanityData.map((p: any) => p.name);
        }

        const byName = new Map<string, { name: string; sku?: string; category?: string }>();
        sanityProducts.forEach(name => { if (name) byName.set(name.trim().toLowerCase(), { name: name.trim() }); });
        warehouseProducts.forEach(p => { if (p.name) byName.set(p.name.trim().toLowerCase(), p); });
        const merged = Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
        setMasterProducts(merged);
      } catch (err) {
        console.warn("Gagal menarik master produk:", err);
      }
    })();
  }, [editingProduct, selectedTicket?.brand]);

  // Salah ketik/salah pilih nama produk pas bikin tiket — dibenerin di sini biar
  // gak perlu bikin ulang tiketnya (wajib pilih produk yang ada di database).
  const handleSaveProductName = async () => {
    if (!selectedTicket) return;
    const trimmed = productDraft.trim().toUpperCase();
    if (!trimmed) { toast.error("Nama produk tidak boleh kosong."); return; }
    const matched = masterProducts.find(p => String(p.name || '').trim().toLowerCase() === trimmed.toLowerCase());
    if (!matched) {
      toast.error("Pilih nama produk yang terdaftar di database! Jika belum ada, tambahkan dulu lewat Pengaturan > Master Produk.");
      return;
    }
    const toastId = toast.loading("Menyimpan nama produk...");
    try {
      const updates: Record<string, any> = { productName: trimmed, updatedAt: serverTimestamp() };
      if (!selectedTicket.productCategory && matched.category) {
        updates.productCategory = matched.category;
      }
      await updateDoc(doc(db, "tickets", selectedTicket.id), updates);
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
      const { matchBoseSymptomCode } = await import('@/lib/boseSymptomCodes');
      const autoSymptom = matchBoseSymptomCode({
        principalSymptomCode: selectedTicket.principalSymptomCode,
        techNotes: trimmed,
        issueSummary: selectedTicket.issueSummary,
        issue: selectedTicket.issue,
        productName: selectedTicket.productName,
        costDetails: selectedTicket.costDetails,
      });
      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        techNotes: trimmed,
        ...(selectedTicket.principalSymptomCode ? {} : { principalSymptomCode: autoSymptom.code }),
        updatedAt: serverTimestamp(),
      });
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
    const name = customerInfoDraft.name.trim().toUpperCase();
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
    const trimmed = kelengkapanDraft.trim().toUpperCase();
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
  const openCostEditor = () => ticketActions.run(selectedTicket, { effect: { kind: 'cost' } });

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

  const hasUnreadHandoff = isUnreadHandoffFor(selectedTicket, isTechnician ? 'TECH' : 'ADMIN');
  const openPanelSection = (target: 'process' | 'info') => {
    setSideTab(target);
    if (layout === 'page') setChatTab(target);
  };

  const ticketCostTotal = Number(selectedTicket?.totalCost ?? selectedTicket?.repairCost ?? 0);
  const ticketSn = selectedTicket?.serialNumber && selectedTicket.serialNumber !== '-'
    ? selectedTicket.serialNumber
    : (selectedTicket?.snReference?.sn || '-');

  const processPanel = selectedTicket ? (
    <div className="p-4 bg-[#F8FAFC]">
      <TicketProcessView
        ticket={selectedTicket}
        agent={agent}
        stores={stores}
        spareparts={spareparts}
        queueTickets={tickets}
        workspaceScope={workspaceScope}
        readOnly={readOnly}
        onOpenInfo={() => openPanelSection('info')}
        onOpenChat={() => setChatTab(isTechnician ? 'internal' : 'customer')}
      />
    </div>
  ) : null;

  // Data inti unit & pelanggan + catatan diagnosa/biaya (kolom utama).
  const primaryInfoCards = (
    <>
      {/* 1. Data Utama: Pelanggan & Unit dalam 1 kartu terstruktur */}
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs space-y-4">
        {/* Pelanggan */}
        <div>
          <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-gray-100">
            <h3 className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
              <User size={13} className="text-gray-400" />
              <span>Pelanggan</span>
            </h3>
            {canEdit && !editingCustomerInfo && (
              <button
                type="button"
                aria-label="Edit nama / email / no. telepon — buat benerin salah ketik pas pengajuan"
                onClick={() => { setCustomerInfoDraft({ name: selectedTicket.userName || '', email: selectedTicket.userEmail || '', phone: selectedTicket.phone || '' }); setEditingCustomerInfo(true); }}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-500 hover:text-black transition"
              >
                <Pencil size={11} /> Edit
              </button>
            )}
          </div>

          {editingCustomerInfo ? (
            <div className="space-y-2">
              <input
                value={customerInfoDraft.name}
                onChange={(e) => setCustomerInfoDraft({ ...customerInfoDraft, name: e.target.value.toUpperCase() })}
                placeholder="NAMA LENGKAP"
                className="w-full text-xs font-bold uppercase text-gray-800 border border-gray-300 rounded-xl px-3 py-2 outline-none focus:border-black"
              />
              <input
                value={customerInfoDraft.email}
                onChange={(e) => setCustomerInfoDraft({ ...customerInfoDraft, email: e.target.value })}
                placeholder="Email"
                className="w-full text-xs font-semibold text-gray-800 border border-gray-300 rounded-xl px-3 py-2 outline-none focus:border-black"
              />
              <input
                value={customerInfoDraft.phone}
                onChange={(e) => setCustomerInfoDraft({ ...customerInfoDraft, phone: e.target.value.replace(/[^0-9]/g, '') })}
                placeholder="No. Telepon / WhatsApp"
                className="w-full text-xs font-semibold text-gray-800 border border-gray-300 rounded-xl px-3 py-2 outline-none focus:border-black"
              />
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={handleSaveCustomerInfo} className="flex items-center gap-1 text-xs font-bold bg-black text-white px-3.5 py-1.5 rounded-xl hover:bg-gray-800">
                  <Check size={12} /> Simpan
                </button>
                <button type="button" onClick={() => setEditingCustomerInfo(false)} className="text-xs font-bold text-gray-600 px-3.5 py-1.5 rounded-xl border border-gray-200 hover:bg-gray-50">
                  Batal
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-gray-400">Nama</p>
                <p className="text-xs font-bold text-gray-900 truncate mt-0.5">{selectedTicket.userName || <span className="text-gray-400 italic font-normal">—</span>}</p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-gray-400">WhatsApp / Telp</p>
                <p className="text-xs font-bold text-gray-900 truncate mt-0.5 font-mono">{selectedTicket.phone || <span className="text-gray-400 italic font-sans font-normal">—</span>}</p>
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-gray-400">Email</p>
                <p className="text-xs font-semibold text-gray-800 truncate mt-0.5" title={selectedTicket.userEmail}>{selectedTicket.userEmail || <span className="text-gray-400 italic font-normal">—</span>}</p>
              </div>
            </div>
          )}
        </div>

        {/* Informasi Unit & Identitas */}
        <div className="pt-3 border-t border-gray-100">
          <div className="flex items-center justify-between gap-2 pb-2 mb-3 border-b border-gray-100">
            <h3 className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
              <Package size={13} className="text-gray-400" />
              <span>Unit &amp; Kelengkapan</span>
            </h3>
            <div className="inline-flex bg-gray-100 p-0.5 rounded-lg shrink-0">
              {(['Bose', 'Breville'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => handleSaveBrand(b)}
                  disabled={!canEdit}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition ${(selectedTicket.brand || 'Bose') === b ? 'bg-black text-white shadow-2xs' : 'text-gray-500 hover:text-black'}`}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
            <div>
              <p className="text-[11px] font-medium text-gray-400">Ticket ID</p>
              <p className="text-xs font-mono font-bold text-gray-900 mt-0.5 select-all">{selectedTicket.id.replace(/-/g, '')}</p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-gray-400">Tracking PIN</p>
              <p className="inline-block text-xs font-mono font-bold text-rose-700 bg-rose-50 border border-rose-100 px-2 py-0.5 rounded-md mt-0.5">
                {selectedTicket.trackingPin || 'N/A'}
              </p>
            </div>

            {(selectedTicket.location || selectedTicket.origin === 'walk_in' || !selectedTicket.ticketType || selectedTicket.ticketType === 'CUSTOMER') && (
              <div>
                <div className="flex items-center justify-between mb-0.5">
                  <p className="text-[11px] font-medium text-gray-400">Cabang Asal</p>
                  {canEdit && !editingLocation && (
                    <button type="button" aria-label="Edit Cabang Asal" onClick={() => { setLocationDraft(selectedTicket.location || ''); setEditingLocation(true); }} className="text-gray-400 hover:text-black transition">
                      <Pencil size={11} />
                    </button>
                  )}
                </div>
                {editingLocation ? (
                  <div className="mt-1 space-y-1.5">
                    <select
                      value={locationDraft}
                      onChange={(e) => setLocationDraft(e.target.value)}
                      className="w-full text-xs font-bold border border-gray-300 rounded-xl p-2 outline-none focus:border-black bg-white"
                    >
                      <option value="">-- Pilih Cabang --</option>
                      {stores.map(s => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
                    </select>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={handleSaveLocation} disabled={isSavingLocation} className="text-[11px] font-bold bg-black text-white px-2.5 py-1 rounded-lg disabled:opacity-50">Simpan</button>
                      <button type="button" onClick={() => setEditingLocation(false)} className="text-[11px] font-bold text-gray-500 px-2.5 py-1 rounded-lg border border-gray-200">Batal</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <p className="text-xs font-bold text-gray-900">
                      {selectedTicket.location ? getStoreName(selectedTicket.location) : <span className="text-gray-400 italic font-normal">Belum diatur</span>}
                    </p>
                    {selectedTicket.mark && getMark(selectedTicket.mark) && (
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${MARK_COLORS[getMark(selectedTicket.mark)?.color] || MARK_COLORS.gray}`}>
                        {getMark(selectedTicket.mark)?.name}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="col-span-2">
              <div className="flex items-center justify-between mb-0.5">
                <p className="text-[11px] font-medium text-gray-400">Nama Produk</p>
                {canEdit && !editingProduct && (
                  <button type="button" aria-label="Edit nama produk" onClick={() => { setProductDraft(selectedTicket.productName || ''); setEditingProduct(true); }} className="text-gray-400 hover:text-black transition">
                    <Pencil size={11} />
                  </button>
                )}
              </div>
              {editingProduct ? (
                <div className="mt-1">
                  <ServiceProductAutocomplete
                    strict
                    products={masterProducts}
                    value={productDraft}
                    onChange={(v) => setProductDraft(v.toUpperCase())}
                    placeholder="CARI & PILIH PRODUK DARI DATABASE..."
                    inputClassName="w-full text-xs font-bold uppercase text-black border border-gray-300 rounded-xl p-2 outline-none focus:border-black"
                    autoFocus
                  />
                  <div className="flex gap-2 mt-1.5">
                    <button type="button" onClick={handleSaveProductName} className="flex items-center gap-1 text-xs font-bold bg-black text-white px-3 py-1.5 rounded-xl hover:bg-gray-800"><Check size={11} /> Simpan</button>
                    <button type="button" onClick={() => setEditingProduct(false)} className="text-xs font-bold text-gray-500 px-3 py-1.5 rounded-xl border border-gray-200 hover:bg-gray-50">Batal</button>
                  </div>
                </div>
              ) : (
                <p className="text-xs font-bold text-gray-900">{selectedTicket.productName || '-'}</p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-0.5">
                <p className="text-[11px] font-medium text-gray-400">Serial Number</p>
                {canEdit && !editingSerialNumber && (
                  <button
                    type="button"
                    aria-label="Edit serial number"
                    onClick={() => {
                      const cur = selectedTicket.serialNumber && selectedTicket.serialNumber !== '-' ? selectedTicket.serialNumber : (selectedTicket.snReference?.sn || '');
                      setSerialNumberDraft(cur);
                      setEditingSerialNumber(true);
                    }}
                    className="text-gray-400 hover:text-black transition"
                  >
                    <Pencil size={11} />
                  </button>
                )}
              </div>
              {editingSerialNumber ? (
                <div className="mt-1 space-y-1.5">
                  <input
                    type="text"
                    value={serialNumberDraft}
                    onChange={(e) => setSerialNumberDraft(e.target.value.toUpperCase())}
                    placeholder="Kosongkan jika pudar"
                    className="w-full text-xs font-bold text-black font-mono border border-gray-300 rounded-xl p-2 outline-none focus:border-black"
                    autoFocus
                  />
                  <div className="flex gap-1.5">
                    <button type="button" onClick={handleSaveSerialNumber} className="text-[11px] font-bold bg-black text-white px-2.5 py-1 rounded-lg">Simpan</button>
                    <button type="button" onClick={() => setEditingSerialNumber(false)} className="text-[11px] font-bold text-gray-500 px-2.5 py-1 rounded-lg border border-gray-200">Batal</button>
                  </div>
                </div>
              ) : (
                <p className="text-xs font-mono font-bold text-gray-900 break-all">{ticketSn}</p>
              )}
            </div>

            <div className="col-span-2 sm:col-span-3 pt-2.5 border-t border-gray-100">
              <div className="flex items-center justify-between mb-0.5">
                <p className="text-[11px] font-medium text-gray-400">Kelengkapan Unit</p>
                {canEdit && !isEditingKelengkapan && (
                  <button type="button" aria-label="Edit kelengkapan" onClick={() => { setKelengkapanDraft(selectedTicket.kelengkapan || ''); setIsEditingKelengkapan(true); }} className="text-gray-400 hover:text-black transition">
                    <Pencil size={11} />
                  </button>
                )}
              </div>
              {isEditingKelengkapan ? (
                <div className="mt-1">
                  <textarea value={kelengkapanDraft} onChange={(e) => setKelengkapanDraft(e.target.value.toUpperCase())} rows={2} placeholder="CTH: UNIT, KABEL CHARGER, HARD CASE" className="w-full text-xs font-semibold uppercase text-gray-800 border border-gray-300 rounded-xl p-2 outline-none focus:border-black resize-none" />
                  <div className="flex gap-2 mt-1.5">
                    <button type="button" onClick={handleSaveKelengkapan} className="flex items-center gap-1 text-xs font-bold bg-black text-white px-3 py-1.5 rounded-xl"><Check size={11} /> Simpan</button>
                    <button type="button" onClick={() => setIsEditingKelengkapan(false)} className="text-xs font-bold text-gray-500 px-3 py-1.5 rounded-xl border border-gray-200">Batal</button>
                  </div>
                </div>
              ) : (
                <p className="text-xs font-semibold text-gray-900">{selectedTicket.kelengkapan || <span className="text-gray-400 italic font-normal">Belum diisi</span>}</p>
              )}
            </div>
          </div>

          {canEdit && !isTechnician && !['Closed', 'Cancelled'].includes(selectedTicket.status) && (
            <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-gray-800">Prioritas / Garansi</p>
                <p className="text-[11px] text-gray-500">Didahulukan di antrean teknisi</p>
              </div>
              <button
                type="button"
                onClick={handleTogglePriorityWarranty}
                className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${selectedTicket.isPriority ? 'bg-rose-500' : 'bg-gray-200'}`}
                title={selectedTicket.isPriority ? 'Cabut tanda Prioritas/Garansi' : 'Tandai Prioritas/Garansi'}
              >
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${selectedTicket.isPriority ? 'translate-x-5' : ''}`} />
              </button>
            </div>
          )}
        </div>
      </section>

      {canEdit && !isTechnician && (
        <WarrantyCheckCard key={selectedTicket.id} ticket={selectedTicket} agent={agent} serial={ticketSn} />
      )}

      {/* 2. Data Utama: Keluhan, Diagnosa & Biaya */}
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
        <div className="pb-2.5 mb-3 border-b border-gray-100">
          <h3 className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
            <Wrench size={14} className="text-gray-400" />
            <span>Keluhan, Diagnosa &amp; Biaya</span>
          </h3>
        </div>

        <div className={variant === 'desk' ? 'grid grid-cols-1 sm:grid-cols-2 gap-4 items-start' : 'divide-y divide-gray-100 space-y-3'}>
          <div className={variant === 'desk' ? 'space-y-3 sm:pr-4 sm:border-r sm:border-gray-100' : 'space-y-3'}>
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-[11px] font-medium text-gray-400">Keluhan Pelanggan</p>
                {canEdit && !editingIssue && (
                  <button type="button" aria-label="Edit deskripsi keluhan" onClick={() => { setIssueDraft(selectedTicket.issueSummary || ''); setEditingIssue(true); }} className="text-gray-400 hover:text-black transition">
                    <Pencil size={11} />
                  </button>
                )}
              </div>
              {editingIssue ? (
                <div>
                  <textarea value={issueDraft} onChange={(e) => setIssueDraft(e.target.value.toUpperCase())} rows={3} placeholder="TULIS DESKRIPSI KELUHAN UNIT DI SINI..." className="w-full text-xs font-semibold uppercase text-gray-800 leading-relaxed border border-gray-300 rounded-xl p-2.5 outline-none focus:border-black resize-none" />
                  <div className="flex gap-2 mt-1.5">
                    <button type="button" onClick={handleSaveIssueSummary} className="flex items-center gap-1 text-xs font-bold bg-black text-white px-3 py-1.5 rounded-xl"><Check size={11} /> Simpan</button>
                    <button type="button" onClick={() => setEditingIssue(false)} className="text-xs font-bold text-gray-500 px-3 py-1.5 rounded-xl border border-gray-200">Batal</button>
                  </div>
                </div>
              ) : selectedTicket.issueSummary ? (
                <p className="text-xs font-semibold text-gray-800 leading-relaxed">{selectedTicket.issueSummary}</p>
              ) : (
                <p className="text-xs text-gray-400 italic">Belum diisi</p>
              )}
            </div>

            <div className="pt-3 border-t border-gray-100">
              <div className="flex items-center justify-between mb-1">
                <p className="text-[11px] font-bold text-indigo-600">Diagnosa Teknisi</p>
                {canEdit && !editingTechNotes && (
                  <button type="button" aria-label="Edit / isi diagnosa perbaikan" onClick={() => { setTechNotesDraft(selectedTicket.techNotes || ''); setEditingTechNotes(true); }} className="text-gray-400 hover:text-black transition">
                    <Pencil size={11} />
                  </button>
                )}
              </div>
              {editingTechNotes ? (
                <div>
                  <textarea value={techNotesDraft} onChange={(e) => setTechNotesDraft(e.target.value)} rows={3} placeholder="Tuliskan temuan diagnosa dan tindakan perbaikan di sini..." className="w-full text-xs font-semibold text-indigo-900 leading-relaxed border border-indigo-200 rounded-xl p-2.5 outline-none focus:border-black resize-none" />
                  <div className="flex gap-2 mt-1.5">
                    <button type="button" onClick={handleSaveTechNotes} className="flex items-center gap-1 text-xs font-bold bg-black text-white px-3 py-1.5 rounded-xl"><Check size={11} /> Simpan</button>
                    <button type="button" onClick={() => setEditingTechNotes(false)} className="text-xs font-bold text-gray-500 px-3 py-1.5 rounded-xl border border-gray-200">Batal</button>
                  </div>
                </div>
              ) : selectedTicket.techNotes ? (
                <p className="text-xs font-semibold text-indigo-950 leading-relaxed bg-indigo-50/50 p-2.5 rounded-xl border border-indigo-100">{selectedTicket.techNotes}</p>
              ) : (
                <p className="text-xs text-gray-400 italic">Belum ada diagnosa teknisi</p>
              )}

              {/* Auto-matched Bose Principal Symptom Code (editable by Admin/Tech in 1 click) */}
              {(() => {
                const matched = matchBoseSymptomCode(selectedTicket);
                return (
                  <div className="mt-2.5 pt-2.5 border-t border-gray-100">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-bold text-gray-500">Symptom Principal (Export Excel)</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        matched.source === 'saved'
                          ? 'bg-emerald-50 text-emerald-700'
                          : matched.confidence === 'high'
                          ? 'bg-blue-50 text-blue-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}>
                        {matched.source === 'saved' ? 'Tersimpan' : matched.confidence === 'high' ? 'Auto Akurat' : 'Saran Auto'}
                      </span>
                    </div>
                    {canEdit ? (
                      <select
                        value={matched.code}
                        onChange={async (e) => {
                          const nextCode = e.target.value;
                          try {
                            await updateDoc(doc(db, 'tickets', selectedTicket.id), {
                              principalSymptomCode: nextCode,
                              updatedAt: serverTimestamp(),
                            });
                            toast.success(`Symptom Principal disimpan: ${nextCode}`);
                          } catch {
                            toast.error('Gagal menyimpan Symptom Code.');
                          }
                        }}
                        className="w-full h-8 px-2.5 rounded-lg border border-gray-200 bg-gray-50/80 text-[11px] font-semibold text-gray-900 outline-none focus:border-black focus:bg-white"
                      >
                        {BOSE_SYMPTOM_CODES.map(opt => (
                          <option key={opt.code} value={opt.code}>
                            {opt.code} — {opt.labelId}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-[11px] font-semibold text-gray-800">
                        {matched.code} <span className="text-gray-400 font-normal">({matched.labelId})</span>
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>

          <div className={variant === 'desk' ? '' : 'pt-3'}>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[11px] font-medium text-gray-400">Biaya Perbaikan</p>
              {canEdit && (
                <button type="button" onClick={() => openCostEditor()} className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-600 hover:text-black transition">
                  <Pencil size={11} /> Edit Biaya
                </button>
              )}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-gray-900">
                {selectedTicket.isWarranty && ticketCostTotal === 0 ? 'GRATIS (Garansi)' : `Rp ${ticketCostTotal.toLocaleString('id-ID')}`}
              </span>
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                {selectedTicket.paymentConfirmed && Number(selectedTicket.paymentConfirmedAmount) > 0 ? (
                  <span className="text-[11px] bg-emerald-600 text-white font-bold px-2.5 py-0.5 rounded-full">
                    Lunas · {selectedTicket.paymentMethod || 'DOKU'}
                  </span>
                ) : selectedTicket.paymentPreference === 'PAY_AT_PICKUP' && selectedTicket.costStatus === 'Approved' && ticketCostTotal > 0 ? (
                  <span className="text-[11px] bg-blue-100 text-blue-700 font-bold px-2.5 py-0.5 rounded-full">
                    Bayar di Toko
                  </span>
                ) : selectedTicket.paymentStatus === 'PENDING_DOKU' && ticketCostTotal > 0 ? (
                  <span className="text-[11px] bg-amber-100 text-amber-800 font-bold px-2.5 py-0.5 rounded-full">
                    Tunggu DOKU
                  </span>
                ) : null}
                {selectedTicket.costStatus === 'Approved' ? (
                  <span className="text-[11px] bg-emerald-100 text-emerald-700 font-bold px-2.5 py-0.5 rounded-full">Disetujui</span>
                ) : selectedTicket.costStatus === 'Awaiting Approval' ? (
                  <span className="text-[11px] bg-amber-100 text-amber-700 font-bold px-2.5 py-0.5 rounded-full">Menunggu ACC</span>
                ) : selectedTicket.costStatus === 'Needs Pricing' ? (
                  <span className="text-[11px] bg-blue-100 text-blue-700 font-bold px-2.5 py-0.5 rounded-full">Perlu Harga</span>
                ) : selectedTicket.costStatus === 'Offer Rejected' || selectedTicket.costStatus === 'Rejected' ? (
                  <span className="text-[11px] bg-rose-100 text-rose-700 font-bold px-2.5 py-0.5 rounded-full">Ditolak</span>
                ) : (
                  <span className="text-[11px] bg-gray-100 text-gray-500 font-bold px-2.5 py-0.5 rounded-full">Belum Diatur</span>
                )}
              </div>
            </div>
            {selectedTicket.costDetails && selectedTicket.costDetails.length > 0 ? (
              <div className="mt-2 space-y-1 bg-slate-50 p-2.5 rounded-xl border border-gray-100 text-[11px]">
                {selectedTicket.costDetails.map((it: any, idx: number) => {
                  const qty = Number(it.quantity || it.qty || 1);
                  const lineTotal = it.isFree ? 0 : Number(it.price || 0) * qty;
                  return (
                    <div key={idx} className="flex justify-between items-center text-gray-700 gap-2">
                      <span className="truncate">{it.name} {qty > 1 && <span className="text-gray-400 font-bold">({qty}x)</span>}</span>
                      <span className={`font-bold shrink-0 ${it.isFree ? 'text-emerald-600' : 'text-gray-900'}`}>
                        {it.isFree ? 'GRATIS' : `Rp ${lineTotal.toLocaleString('id-ID')}`}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-gray-400 italic mt-1">Belum ada rincian komponen/jasa.</p>
            )}
          </div>
        </div>
      </section>
    </>
  );

  // Kolom kanan: Dokumen & Cetak paling atas, lalu info pendukung/sekunder yang tenang.
  const secondaryInfoCards = (
    <>
      {!isTechnician && (
        <section className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2 pb-2.5 mb-3 border-b border-gray-100">
            <h3 className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
              <Printer size={14} className="text-gray-400" />
              <span>Dokumen &amp; Cetak</span>
            </h3>
            {needsHandoverPrint(selectedTicket) && (
              <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">Serah terima belum dicetak</span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={handleDownloadInvoice} className="bg-white border border-gray-200 hover:border-black text-gray-800 py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5">
              <FileText size={13} /> Download Invoice
            </button>
            {canEdit && (
              <button type="button" onClick={handleSendInvoiceEmail} className="bg-gray-900 hover:bg-black text-white py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5">
                <Send size={13} /> Kirim Invoice
              </button>
            )}
            <button type="button" onClick={() => window.open(handoverUrl(selectedTicket), '_blank')} className={`bg-white border ${needsHandoverPrint(selectedTicket) ? 'border-amber-300 bg-amber-50/40 text-amber-900' : 'border-gray-200 text-gray-800'} hover:border-black py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5`}>
              <Printer size={13} /> Surat Serah Terima
            </button>
            <button type="button" onClick={() => window.open(labelUrl(selectedTicket), '_blank')} className="bg-white border border-gray-200 hover:border-black text-gray-800 py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5">
              <Printer size={13} /> Label Unit
            </button>
          </div>
        </section>
      )}

      {/* Catatan Mandiri (Sekunder — ringkas jika kosong, aksen halus jika terisi) */}
      <section className={`rounded-2xl p-4 shadow-2xs border ${selectedTicket.internalNotes ? 'bg-amber-50/50 border-amber-200/90' : 'bg-white border-gray-200/80'}`}>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-1.5">
            <StickyNote size={13} className={selectedTicket.internalNotes ? 'text-amber-700 shrink-0' : 'text-gray-400 shrink-0'} />
            <h3 className={`text-xs font-extrabold ${selectedTicket.internalNotes ? 'text-amber-900' : 'text-gray-700'}`}>Catatan Internal</h3>
          </div>
          <span className="text-[10px] font-bold text-gray-500 bg-gray-100 px-2 py-0.5 rounded-full">Hanya Staf</span>
        </div>

        {editingInternalNotes ? (
          <div className="space-y-2 mt-2">
            <textarea
              value={internalNotesDraft}
              onChange={(e) => setInternalNotesDraft(e.target.value)}
              rows={3}
              placeholder="Tulis catatan penanda internal staf di sini..."
              className="w-full text-xs font-medium text-gray-800 leading-relaxed border border-amber-300 rounded-xl p-2.5 outline-none focus:border-amber-500 bg-white resize-none"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={handleSaveInternalNotes} disabled={isSavingInternalNotes} className="flex items-center gap-1 text-xs font-bold bg-amber-700 text-white px-3 py-1.5 rounded-xl hover:bg-amber-800 disabled:opacity-50"><Check size={11} /> Simpan</button>
              <button type="button" onClick={() => setEditingInternalNotes(false)} className="text-xs font-bold text-gray-600 px-3 py-1.5 rounded-xl border border-gray-200 bg-white">Batal</button>
            </div>
          </div>
        ) : (
          <div
            onClick={() => { if (canEdit) { setInternalNotesDraft(selectedTicket.internalNotes || ''); setEditingInternalNotes(true); } }}
            className={`group rounded-xl px-3 py-2 border transition ${selectedTicket.internalNotes ? 'bg-white border-amber-200/90 cursor-pointer hover:border-amber-400' : 'bg-slate-50/70 border-dashed border-gray-200 cursor-pointer hover:bg-white hover:border-gray-300'}`}
          >
            {selectedTicket.internalNotes ? (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-gray-800 leading-relaxed whitespace-pre-wrap">{selectedTicket.internalNotes}</p>
                <div className="flex items-center justify-between pt-1.5 border-t border-amber-100 text-[10px] text-gray-400">
                  <span>{selectedTicket.internalNotesUpdatedBy ? `Oleh: ${selectedTicket.internalNotesUpdatedBy}` : 'Tersimpan'}</span>
                  {canEdit && <span className="text-amber-700 font-bold flex items-center gap-1"><Pencil size={10} /> Edit</span>}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between text-gray-400">
                <span className="text-xs italic">{canEdit ? '+ Tambah catatan internal staf...' : 'Belum ada catatan internal.'}</span>
                {canEdit && <Pencil size={11} className="opacity-70" />}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Riwayat Durasi (Referensi Sekunder — terlipat ringkas, klik untuk rincian) */}
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
        <TicketStageTimes ticket={selectedTicket} collapsible />
      </section>
    </>
  );

  const infoPanel = (
    <div className="p-4 space-y-3.5 bg-[#F8FAFC]">
      {primaryInfoCards}
      {secondaryInfoCards}
    </div>
  );

  const policyAnsweredAt = selectedTicket?.customerPolicyResponse?.at?.toDate?.().toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const customerPolicy: { label: string; tone: 'green' | 'red' | 'amber' } =
    selectedTicket?.customerPolicyResponse?.accepted === true ? { label: `Customer setuju lewat web${policyAnsweredAt ? ` · ${policyAnsweredAt}` : ''}`, tone: 'green' }
    : selectedTicket?.customerPolicyResponse?.accepted === false ? { label: `Customer TIDAK setuju${policyAnsweredAt ? ` · ${policyAnsweredAt}` : ''} — perlu dihubungi`, tone: 'red' }
    : selectedTicket?.unclaimedPolicyAcceptedVia === 'online_form' ? { label: 'Customer setuju lewat form online', tone: 'green' }
    : { label: 'Customer belum menjawab', tone: 'amber' };

  // Dibuka dari menu ⋯ kartu: langsung tampilkan form edit yang dipilih.
  const initialEditApplied = useRef(false);
  useEffect(() => {
    if (!initialEdit || initialEditApplied.current || !selectedTicket || readOnly) return;
    initialEditApplied.current = true;
    const t = selectedTicket;
    if (initialEdit === 'customer') { setCustomerInfoDraft({ name: t.userName || '', email: t.userEmail || '', phone: t.phone || '' }); setEditingCustomerInfo(true); }
    else if (initialEdit === 'product') { setProductDraft(t.productName || ''); setEditingProduct(true); }
    else if (initialEdit === 'sn') { setSerialNumberDraft(t.serialNumber && t.serialNumber !== '-' ? t.serialNumber : (t.snReference?.sn || '')); setEditingSerialNumber(true); }
    else if (initialEdit === 'issue') { setIssueDraft(t.issueSummary || ''); setEditingIssue(true); }
    else if (initialEdit === 'diagnosis') { setTechNotesDraft(t.techNotes || ''); setEditingTechNotes(true); }
    else if (initialEdit === 'notes') { setInternalNotesDraft(t.internalNotes || ''); setEditingInternalNotes(true); }
  }, [initialEdit, selectedTicket, readOnly]);

  const tabClass = (active: boolean, activeClass: string) =>
    `px-3.5 py-2 rounded-full text-xs font-bold transition flex items-center gap-1.5 shrink-0 min-h-[36px] ${active ? activeClass : 'text-gray-500 hover:bg-gray-100'}`;

  if (!selectedTicket) return null;

  return (
    <div className="h-full min-h-0 flex flex-col bg-[#F8FAFC]">
      {ticketActions.modals}
      {localProcessModalOpen && (
        <ProcessTicketModal
          ticket={selectedTicket}
          agent={agent}
          workspaceScope={workspaceScope}
          readOnly={readOnly}
          onClose={() => setLocalProcessModalOpen(false)}
          onOpenInfo={() => setChatTab('info')}
          onOpenChat={() => setChatTab(isTechnician ? 'internal' : 'customer')}
        />
      )}

      <header className={`bg-white border-b ${variant === 'desk' ? 'border-gray-200 px-5 py-3 max-md:px-3' : `border-gray-100 ${layout === 'drawer' ? 'p-4' : 'p-4 lg:px-6'}`} flex items-start justify-between gap-3 shrink-0`}>
        <div className="flex items-start gap-2.5 min-w-0">
          {onBack && <button onClick={onBack} aria-label="Kembali" className="md:hidden p-1.5 -ml-1.5 text-gray-400 hover:text-black rounded-lg transition shrink-0"><ChevronLeft size={22} /></button>}
          {variant === 'desk' ? (
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-extrabold text-gray-900 truncate">{selectedTicket.productName || 'Perangkat Servis'}</h2>
                <span className="bg-gray-900 text-white text-[11px] px-2.5 py-0.5 rounded-full font-bold shrink-0">{selectedTicket.status}</span>
                {selectedTicket.voidCheck && <span className="bg-slate-900 text-white text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0">VOID</span>}
                {selectedTicket.partDiscontinued && <span className="bg-rose-600 text-white text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0">DISCONT</span>}
                {selectedTicket.noFaultFound && <span className="bg-teal-600 text-white text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0">UNIT AMAN</span>}
                {selectedTicket.isExchange && <span className="bg-amber-500 text-white text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0">Tukar Baru</span>}
                {selectedTicket.isPriority && <span className="bg-rose-50 text-rose-700 border border-rose-200 text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0">Prioritas</span>}
              </div>
              <p className="text-xs text-gray-500 truncate">
                <span className="font-mono text-gray-400" title={`Dibuat: ${getFullDate(selectedTicket.createdAt)}`}>#{selectedTicket.id}</span>
                {' · '}
                <span className="font-semibold text-gray-700">{selectedTicket.userName || 'Pelanggan'}</span>
                {selectedTicket.phone ? ` · ${selectedTicket.phone}` : ''}
                {selectedTicket.location ? ` · ${getStoreName(selectedTicket.location)}` : ''}
              </p>
            </div>
          ) : (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap mb-1">
                <span className="text-[10px] font-mono font-bold text-gray-400 tracking-wider" title={`Dibuat: ${getFullDate(selectedTicket.createdAt)}`}>#{selectedTicket.id}</span>
                <span className="bg-black text-white text-xs px-2 py-0.5 rounded-full font-bold">{selectedTicket.status}</span>
                {selectedTicket.isExchange && <span className="bg-amber-500 text-white text-xs px-2 py-0.5 rounded-full font-bold">Tukar Baru</span>}
                {selectedTicket.isPriority && <span className="bg-red-50 text-red-600 border border-red-100 text-xs px-2 py-0.5 rounded-full font-bold">Prioritas</span>}
                {selectedTicket.mark && getMark(selectedTicket.mark) && <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${MARK_COLORS[getMark(selectedTicket.mark)?.color] || MARK_COLORS.gray}`}>{getMark(selectedTicket.mark)?.name}</span>}
              </div>
              <h2 className="text-sm font-bold text-black truncate">{selectedTicket.userName || 'Pelanggan'}</h2>
              <p className="text-[11px] font-semibold text-gray-500 truncate">{selectedTicket.productName}{selectedTicket.location ? ` · ${getStoreName(selectedTicket.location)}` : ''}</p>
            </div>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {headerExtra}
          {layout === 'drawer' && canEdit && (
            <button
              type="button"
              onClick={() => (onOpenProcess ? onOpenProcess() : setLocalProcessModalOpen(true))}
              className={`mr-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                hasUnreadHandoff ? 'bg-gray-900 hover:bg-black text-white shadow-xs' : 'bg-gray-100 hover:bg-gray-200 text-gray-800'
              }`}
              title="Buka popup proses perubahan status di tengah"
            >
              <ArrowRightCircle size={13} />
              <span>Proses</span>
            </button>
          )}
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
          {variant === 'desk' ? (
            <div className="bg-white border-b border-gray-200 px-5 max-md:px-3 flex items-center gap-5 overflow-x-auto no-scrollbar shrink-0">
              {([
                { id: 'process' as const, label: 'Proses Status', dot: hasUnreadHandoff ? 'bg-amber-500' : '' },
                { id: 'info' as const, label: 'Info & Cetak', dot: '' },
                ...(!isTechnician ? [{ id: 'customer' as const, label: 'Pelanggan', dot: selectedTicket.unreadAdmin ? 'bg-rose-500' : '' }] : []),
                { id: 'internal' as const, label: 'Teknisi', dot: selectedTicket.unreadAdminInternal ? 'bg-indigo-500' : '' },
                { id: 'logs' as const, label: 'Logs', dot: '' },
              ]).map(tb => (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setChatTab(tb.id)}
                  className={`py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-1.5 shrink-0 ${
                    chatTab === tb.id
                      ? 'border-black text-black'
                      : 'border-transparent text-gray-500 hover:text-gray-900'
                  }`}
                >
                  <span>{tb.label}</span>
                  {tb.dot && chatTab !== tb.id && <span className={`w-1.5 h-1.5 rounded-full ${tb.dot} shrink-0`} />}
                </button>
              ))}
            </div>
          ) : (
            <div className="bg-white border-b border-gray-100 px-3 py-2 flex gap-1.5 overflow-x-auto custom-scrollbar shrink-0 md:justify-center">
              {layout === 'page' && (
                <button onClick={() => setChatTab('process')} className={`${tabClass(chatTab === 'process', 'bg-black text-white')} xl:hidden`}>
                  <ArrowRightCircle size={13} />
                  <span>Proses</span>
                  {hasUnreadHandoff && chatTab !== 'process' && <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />}
                </button>
              )}
              <button onClick={() => setChatTab('info')} className={`${tabClass(chatTab === 'info', 'bg-black text-white')} ${layout === 'page' ? 'xl:hidden' : ''}`}>
                <SlidersHorizontal size={13} />
                <span>Info</span>
              </button>
              {!isTechnician && (
                <button onClick={() => setChatTab('customer')} className={tabClass(chatTab === 'customer', 'bg-black text-white')}>
                  <Headphones size={13} />
                  <span>Pelanggan</span>
                  {selectedTicket.unreadAdmin && chatTab !== 'customer' && <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />}
                </button>
              )}
              <button onClick={() => setChatTab('internal')} className={tabClass(chatTab === 'internal', 'bg-indigo-600 text-white')}>
                <Wrench size={13} />
                <span>Teknisi</span>
                {selectedTicket.unreadAdminInternal && chatTab !== 'internal' && <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 shrink-0" />}
              </button>
              <button onClick={() => setChatTab('logs')} className={tabClass(chatTab === 'logs', 'bg-gray-200 text-black')}>
                <Activity size={13} />
                <span>Logs</span>
              </button>
            </div>
          )}

          {chatTab === 'process' && variant === 'desk' ? (
            <div className="flex-1 overflow-y-auto custom-scrollbar bg-[#F8FAFC] p-4 lg:p-5">
              <div className="max-w-4xl mx-auto">
                <TicketProcessView
                  ticket={selectedTicket}
                  agent={agent}
                  stores={stores}
                  spareparts={spareparts}
                  queueTickets={tickets}
                  workspaceScope={workspaceScope}
                  readOnly={readOnly}
                  layoutMode="split"
                  onOpenInfo={() => setChatTab('info')}
                  onOpenChat={() => setChatTab(isTechnician ? 'internal' : 'customer')}
                />
              </div>
            </div>
          ) : chatTab === 'process' && layout === 'page' ? (
            <div className="flex-1 overflow-y-auto custom-scrollbar">{processPanel}</div>
          ) : chatTab === 'info' ? (
            variant === 'desk' ? (
              <div className="flex-1 overflow-y-auto custom-scrollbar bg-[#F8FAFC] p-4 lg:p-5">
                <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-7 space-y-3.5">{primaryInfoCards}</div>
                  <div className="lg:col-span-5 space-y-3.5">{secondaryInfoCards}</div>
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto custom-scrollbar">{infoPanel}</div>
            )
          ) : (
            <>
                  <div className="flex-1 overflow-y-auto p-5 max-md:p-3.5 lg:p-8 space-y-6 max-md:space-y-4 custom-scrollbar bg-slate-50/50" ref={scrollRef}>
                    {/* Selalu kelihatan, termasuk di tiket lama yang pesan otomatisnya belum memuat ketentuan. */}
                    {chatTab === 'customer' && (() => {
                      const replyPriority = getHumanReplyBadge(selectedTicket);
                      const botReviewActive = isBotRepliedUnread(selectedTicket) && !replyPriority.active;
                      const policyAccepted = selectedTicket.unclaimedPolicyResponse?.accepted === true;
                      const handleMarkBotReviewed = () => {
                        if (!selectedTicket?.id || readOnly) return;
                        updateDoc(doc(db, 'tickets', selectedTicket.id), {
                          botNeedsReview: false,
                          botReplyReviewedAt: serverTimestamp(),
                          unreadAdmin: false,
                        }).catch(() => {});
                      };
                      return (
                        <>
                          {botReviewActive && (
                            <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-black uppercase tracking-wider">
                                  🤖 Dijawab Otomatis oleh AI — Perlu Dicek After Sales
                                </p>
                                <p className="text-[11px] font-medium mt-0.5 leading-snug">
                                  Cek kesesuaian jawaban AI. Balas di bawah bila perlu koreksi, atau konfirmasi bila sudah tepat.
                                </p>
                              </div>
                              {!readOnly && (
                                <button
                                  type="button"
                                  onClick={handleMarkBotReviewed}
                                  className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-900 hover:bg-black text-white text-[11px] font-bold transition cursor-pointer"
                                >
                                  <Check size={12} /> Jawaban AI Sudah Oke
                                </button>
                              )}
                            </div>
                          )}
                          {replyPriority.active && (
                            <div className={`rounded-2xl border px-4 py-3 flex items-start justify-between gap-3 ${
                              replyPriority.level === 'customer_pushed'
                                ? 'bg-rose-50 border-rose-300 text-rose-950'
                                : 'bg-amber-50 border-amber-300 text-amber-950'
                            }`}>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-black uppercase tracking-wider">
                                  {replyPriority.level === 'customer_pushed' ? '🙋 Customer Minta Dijawab Staf' : '🟠 Wajib Dijawab Tim'}
                                </p>
                                {replyPriority.reason && (
                                  <p className="text-[11px] font-semibold mt-0.5 leading-snug">Topik: {replyPriority.reason}</p>
                                )}
                                {selectedTicket.aiManagerReason && (
                                  <p className="text-[11px] font-semibold mt-0.5 leading-snug">Eskalasi AI Manager: {selectedTicket.aiManagerReason}</p>
                                )}
                                {replyPriority.requestedAtLabel && (
                                  <p className="text-[11px] font-semibold mt-0.5 leading-snug">
                                    Diminta sejak {replyPriority.requestedAtLabel} ({replyPriority.elapsedShort} lalu)
                                  </p>
                                )}
                                <p className="text-[10px] opacity-80 mt-0.5">Penanda ini otomatis hilang setelah Anda membalas atau menekan Selesai.</p>
                              </div>
                              <div className="flex flex-col items-end gap-1.5 shrink-0">
                                {replyPriority.elapsedShort && (
                                  <span
                                    title={replyPriority.requestedAtLabel ? `Sejak ${replyPriority.requestedAtLabel}` : undefined}
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                      replyPriority.overdue24h
                                        ? 'bg-rose-600 text-white'
                                        : replyPriority.overdue4h
                                          ? 'bg-amber-500 text-white'
                                          : 'bg-white/80 text-gray-700 border border-black/10'
                                    }`}
                                  >
                                    Menunggu {replyPriority.elapsedShort}
                                  </span>
                                )}
                                {!readOnly && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      updateDoc(doc(db, 'tickets', selectedTicket.id), {
                                        humanRequested: false,
                                        humanRequestReason: null,
                                        humanRequestedAt: null,
                                        staffWaitSince: null,
                                        needsHumanReply: false,
                                        waitingReply: false,
                                        aiManagerEscalated: false,
                                        aiManagerResolvedAt: serverTimestamp(),
                                      }).catch(() => {});
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black hover:bg-neutral-800 text-white text-[10px] font-bold transition cursor-pointer"
                                  >
                                    <Check size={11} /> Tandai Selesai &amp; Aktifkan AI
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                          {selectedTicket.duplicateHintTicketId && !selectedTicket.mergedIntoTicketId && (
                            <div className="rounded-2xl border border-fuchsia-300 bg-fuchsia-50 px-4 py-3 text-fuchsia-950">
                              <p className="text-xs font-black uppercase tracking-wider">🔗 Kemungkinan Tiket Dobel</p>
                              <p className="text-[11px] font-medium mt-0.5 leading-snug">
                                Customer &amp; unit yang sama tercatat memiliki tiket aktif <b>#{selectedTicket.duplicateHintTicketId}</b>. Pertimbangkan untuk menggabungkannya lewat tombol <b>Tiket Dobel</b> di Ticket Manager agar chat tidak terpecah dua.
                              </p>
                            </div>
                          )}
                          {policyAccepted && !showFullPolicy ? (
                            <div className="rounded-xl border border-gray-200 bg-white px-3.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-emerald-700 truncate">
                                ✓ Ketentuan {UNCLAIMED_DAYS} Hari disetujui
                                {selectedTicket.unclaimedPolicyAcceptedBy ? ` (via ${selectedTicket.unclaimedPolicyAcceptedBy})` : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowFullPolicy(true)}
                                className="shrink-0 font-bold text-gray-500 hover:text-black underline underline-offset-2 cursor-pointer"
                              >
                                Detail
                              </button>
                            </div>
                          ) : (
                            <div className={`rounded-2xl border px-4 py-3 ${customerPolicy.tone === 'red' ? 'bg-red-50 border-red-300' : customerPolicy.tone === 'green' ? 'bg-white border-gray-200' : 'bg-amber-50 border-amber-300'}`}>
                              <div className="flex items-center justify-between gap-2">
                                <p className={`text-xs font-bold ${customerPolicy.tone === 'red' ? 'text-red-700' : customerPolicy.tone === 'green' ? 'text-emerald-700' : 'text-amber-800'}`}>
                                  Ketentuan {UNCLAIMED_DAYS} Hari · {customerPolicy.label}
                                </p>
                                {policyAccepted && (
                                  <button type="button" onClick={() => setShowFullPolicy(false)} className="text-[11px] font-bold text-gray-400 hover:text-black">
                                    Ringkas
                                  </button>
                                )}
                              </div>
                              {selectedTicket.unclaimedPolicyAcceptedVia && selectedTicket.unclaimedPolicyAcceptedVia !== 'online_form' && (
                                <p className="text-[10px] font-bold text-gray-500 mt-1">Dikonfirmasi staf{selectedTicket.unclaimedPolicyAcceptedBy ? ` (${selectedTicket.unclaimedPolicyAcceptedBy})` : ''} saat serah terima.</p>
                              )}
                              <p className="text-[11px] font-medium text-gray-600 leading-relaxed mt-1">{unclaimedPolicyShort()}</p>
                            </div>
                          )}
                        </>
                      );
                    })()}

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
                                  <span className={`inline-block text-xs font-bold px-2 py-0.5 rounded mb-1.5 ${isChatEdit ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>
                                    {isChatEdit ? 'Pesan Diedit' : 'Pesan Dihapus'}
                                  </span>
                                )}
                                <p className={`text-xs font-semibold leading-relaxed whitespace-pre-wrap ${isChatEdit ? 'text-amber-900' : isChatDelete ? 'text-red-900' : 'text-gray-700'}`}>{msg.text}</p>
                                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                                  <span className="text-xs font-bold text-gray-400">
                                    {msg.createdAt && typeof msg.createdAt.toDate === 'function' ? msg.createdAt.toDate().toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Baru saja'}
                                  </span>
                                  {durationSincePrev && (
                                    <span className="text-[10px] font-bold text-blue-600 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded">+{durationSincePrev} dari langkah sebelumnya</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {logs.length === 0 && <p className="text-center text-xs font-bold text-gray-400 py-8">Belum ada riwayat.</p>}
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
                            <div className="bg-gray-100 text-gray-500 px-5 py-2.5 rounded-full text-xs font-bold border border-gray-200 flex items-center gap-2 max-w-[80%] text-center leading-relaxed"><ShieldCheck size={12} className="shrink-0 text-blue-500"/> {msg.text}</div>
                            {msg.actionUrl && (
                              <a href={msg.actionUrl} target="_blank" rel="noreferrer" className="bg-black text-white hover:bg-gray-800 px-4 py-2 rounded-full text-xs font-bold transition">
                                {msg.actionLabel || 'Buka'}
                              </a>
                            )}
                          </div>
                      );

                      const isEditingThis = editingMessageId === msg.id;

                      return (
                        <div key={msg.id} className={`flex gap-3 max-w-[85%] group ${isMe ? 'ml-auto flex-row-reverse' : ''}`}>
                          <div className="shrink-0 pt-1">{showAvatar ? <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold border ${isMe ? (msg.isBot ? 'bg-indigo-600 border-indigo-600 text-white' : chatTab === 'internal' ? (isMsgFromTech ? 'bg-indigo-100 border-indigo-200 text-indigo-700' : 'bg-blue-100 border-blue-200 text-blue-700') : 'bg-black border-black text-white') : 'bg-white border-gray-200 text-gray-600 '}`}>{isMe ? (msg.isBot ? 'BOT' : chatTab === 'internal' ? (isMsgFromTech ? 'TK' : 'CS') : (isTechnician ? 'TK' : 'CS')) : 'PL'}</div> : <div className="w-8 h-8"></div>}</div>
                          <div className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                             {showAvatar && <span className="text-xs font-bold text-gray-400 mb-1.5 px-1">{msg.senderName}{msg.isBot ? ' · Otomatis' : ''}</span>}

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
                                   <button onClick={() => { setEditingMessageId(null); setEditMessageDraft(''); }} className="text-xs font-bold text-gray-400 hover:text-black px-2 py-1">Batal</button>
                                   <button onClick={handleSaveEditedMessage} className="flex items-center gap-1 text-xs font-bold bg-black text-white px-3 py-1.5 rounded-lg hover:bg-gray-800"><Check size={11}/> Simpan</button>
                                 </div>
                               </div>
                             ) : (
                               <div className={`flex items-center gap-1.5 ${isMe ? 'flex-row-reverse' : ''}`}>
                                 <div className={`p-4 rounded-[1.5rem] text-sm whitespace-pre-wrap leading-relaxed ${msg.deleted ? 'italic text-gray-400 bg-gray-50 border border-gray-100' : isMe ? (chatTab === 'internal' ? (isMsgFromTech ? 'bg-indigo-600 text-white rounded-tr-sm ' : 'bg-blue-600 text-white rounded-tr-sm ') : 'bg-black text-white rounded-tr-sm ') : 'bg-white text-gray-800 rounded-tl-sm border border-gray-100'}`}>
                                    {msg.deleted ? 'Pesan ini telah dihapus' : (msg.fileUrl || msg.imageUrl || msg.image) ? (
                                      <div className="flex flex-col gap-2">
                                        {msg.text && <span className="mb-1"><FormattedChatText text={msg.text} /></span>}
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
                                    ) : (<FormattedChatText text={msg.text} />)}
                                 </div>
                                 {canEdit && isMe && !msg.deleted && !msg.fileUrl && !msg.imageUrl && !msg.image && (
                                   <div className="opacity-0 group-hover:opacity-100 transition flex gap-1 shrink-0">
                                     <button aria-label="Edit pesan" onClick={() => handleStartEditMessage(msg)} title="Edit pesan" className="w-6 h-6 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 hover:text-black flex items-center justify-center"><Pencil size={11}/></button>
                                     <button aria-label="Hapus pesan" onClick={() => handleDeleteMessage(msg)} title="Hapus pesan" className="w-6 h-6 rounded-full bg-gray-100 hover:bg-red-100 text-gray-500 hover:text-red-600 flex items-center justify-center"><Trash2 size={11}/></button>
                                   </div>
                                 )}
                               </div>
                             )}

                             <span className="text-xs font-bold text-gray-400 mt-2 px-1">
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
                    {canEdit && chatTab === 'customer' && (
                      <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar pb-2 mb-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nextHuman = !selectedTicket?.humanRequested;
                            updateDoc(doc(db, 'tickets', selectedTicket.id), {
                              humanRequested: nextHuman,
                              humanRequestedAt: nextHuman ? serverTimestamp() : null,
                              // Ditandai staf sendiri: tidak masuk hitungan KPI.
                              staffWaitSince: null,
                              humanTimeoutHandledAt: nextHuman ? null : selectedTicket?.humanTimeoutHandledAt || null,
                              humanRequestReason: nextHuman ? 'Dialihkan staf ke Mode Staf' : null,
                              needsHumanReply: nextHuman,
                              waitingReply: nextHuman,
                              ...(!nextHuman ? { aiManagerEscalated: false } : {}),
                            }).catch(() => {});
                          }}
                          title={selectedTicket?.humanRequested ? 'Saat ini Mode Staf aktif — klik untuk aktifkan Asisten AI kembali' : 'Pindahkan tiket ini ke Mode Staf (Minta Dijawab Staf)'}
                          className={`shrink-0 flex items-center gap-1 text-[11px] font-bold rounded-full px-2.5 py-1 border transition cursor-pointer ${
                            selectedTicket?.humanRequested
                              ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
                              : 'bg-white text-gray-600 border-gray-200 hover:border-black hover:text-black'
                          }`}
                        >
                          <span>{selectedTicket?.humanRequested ? 'Mode Staf ON (Klik -> AI)' : 'Tandai Minta Staf'}</span>
                        </button>
                        {Boolean(selectedTicket?.userEmail && !String(selectedTicket.userEmail).toLowerCase().endsWith('.local')) && (() => {
                          const prevMs = selectedTicket?.lastCustomerReplyEmailAt?.toMillis?.()
                            ?? (selectedTicket?.lastCustomerReplyEmailAt?.seconds ? selectedTicket.lastCustomerReplyEmailAt.seconds * 1000 : 0);
                          const cooling = prevMs > 0 && nowClockMs > 0 && (nowClockMs - prevMs) < 15 * 60 * 1000;
                          return (
                            <button
                              type="button"
                              onClick={() => setSendEmailNotify((v) => !v)}
                              title={cooling ? 'Email balasan baru saja dikirim (<15 menit) — cooldown aktif agar tidak spam' : 'Kirim notifikasi email otomatis ke pelanggan saat membalas'}
                              className={`shrink-0 flex items-center gap-1 text-[11px] font-bold rounded-full px-2.5 py-1 border transition cursor-pointer ${
                                !sendEmailNotify
                                  ? 'bg-gray-100 text-gray-400 border-gray-200'
                                  : cooling
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-sky-50 text-sky-700 border-sky-200 hover:border-sky-400'
                              }`}
                            >
                              <Mail size={11} />
                              <span>{!sendEmailNotify ? 'Email OFF' : cooling ? 'Email Terkirim' : 'Email ON'}</span>
                            </button>
                          );
                        })()}
                        {QUICK_REPLIES.map(text => (
                          <button key={text} type="button" onClick={() => { setNewMessage(text); messageInputRef.current?.focus(); }} className="shrink-0 max-w-[240px] truncate text-[11px] font-semibold text-gray-600 bg-gray-50 border border-gray-200 rounded-full px-3 py-1 hover:border-black hover:text-black transition cursor-pointer">{text}</button>
                        ))}
                      </div>
                    )}
                    {readOnly ? (
                      <div className="text-center py-4 bg-gray-50 rounded-2xl border border-gray-100"><p className="text-xs font-bold text-gray-400">Mode lihat saja — tidak bisa membalas</p></div>
                    ) : chatTab === 'logs' ? (
                      <div className="text-center py-4 bg-gray-50 rounded-2xl border border-gray-100"><p className="text-xs font-bold text-gray-400">Logs sistem tidak dapat dibalas</p></div>
                    ) : (
                      <div className="flex items-end gap-3 max-md:gap-2 relative">
                        <button aria-label="Lampirkan File, Gambar, atau Video" type="button" onClick={() => fileInputRef.current?.click()} className="w-12 h-12 rounded-full bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-500 hover:bg-gray-100 hover:text-black transition shrink-0" title="Lampirkan File, Gambar, atau Video"><Paperclip size={18} /></button>
                        <input type="file" ref={fileInputRef} onChange={handleFileUpload} className="hidden" accept="image/*,video/*,.pdf,.doc,.docx" />

                        {/* Dropdown pilihan template chat — muncul saat mengetik "/" di awal maupun di tengah kalimat */}
                        {matchingCommands.length > 0 && (
                          <div className="absolute bottom-full left-14 right-0 mb-2 bg-white border border-gray-200 rounded-2xl shadow-xl overflow-hidden z-20 max-h-60 overflow-y-auto custom-scrollbar">
                            {matchingCommands.map(cmd => (
                              <button
                                key={cmd.id}
                                type="button"
                                onClick={() => handleSelectCommand(cmd)}
                                className="w-full text-left px-4 py-3 hover:bg-gray-50 transition border-b border-gray-50 last:border-0 flex flex-col gap-0.5"
                              >
                                <span className="text-xs font-bold text-rose-600">{cmd.shortcut}</span>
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
                            if (e.key === 'Tab' && matchingCommands.length > 0) {
                              e.preventDefault();
                              handleSelectCommand(matchingCommands[0]);
                              return;
                            }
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

        {layout === 'page' && variant !== 'desk' && (
          <aside className="hidden lg:flex flex-col w-[330px] xl:w-[380px] shrink-0 border-l border-gray-200 bg-[#F8FAFC] overflow-hidden">
            <div className="bg-white border-b border-gray-100 p-2 grid grid-cols-2 gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setSideTab('process')}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${sideTab === 'process' ? 'bg-black text-white shadow-2xs' : 'text-gray-500 hover:bg-gray-100'}`}
              >
                <ArrowRightCircle size={13} />
                <span>Proses</span>
                {hasUnreadHandoff && sideTab !== 'process' && <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />}
              </button>
              <button
                type="button"
                onClick={() => setSideTab('info')}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 ${sideTab === 'info' ? 'bg-black text-white shadow-2xs' : 'text-gray-500 hover:bg-gray-100'}`}
              >
                <SlidersHorizontal size={13} />
                <span>Info &amp; Cetak</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar">
              {sideTab === 'process' ? processPanel : infoPanel}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
