"use client";

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { db, auth, storage } from '@/lib/firebase';
import { collection, query, onSnapshot, doc, updateDoc, serverTimestamp, orderBy, addDoc, getDoc, where, runTransaction } from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { Search, Pin, Send, Paperclip, ChevronLeft, Headphones, MessageCircle, ShieldCheck, Users, Wrench, Activity, HelpCircle, Plus, Trash2, Clock, Ban, ShieldAlert, DollarSign, X, Archive, FileText, Package, CheckCircle2, RotateCcw, SendToBack, Pencil, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';

interface AdminChatRoomProps {
  agent: any;
  activeBrandFilter: string;
  selectedChatTicketId: string | null;
  setActiveTab: (tab: string) => void;
  setSelectedChatTicketId?: (id: string | null) => void;
}

// Dropdown cari-sambil-ketik generik — dipakai buat cari Sparepart (nama ATAU Product ID)
// dan COA (kode ATAU nama) di modal Pengajuan Harga. Native <datalist>/<select> nggak bisa
// dibatasi jumlah barisnya dan cuma nyocokin satu field doang, makanya dibikin custom.
function SearchPickerInput({
  value, onTextChange, options, getLabel, getSubLabel, getSearchText, onSelect, placeholder, maxResults = 5,
}: {
  value: string;
  onTextChange: (val: string) => void;
  options: any[];
  getLabel: (o: any) => string;
  getSubLabel?: (o: any) => string;
  getSearchText: (o: any) => string;
  onSelect: (o: any) => void;
  placeholder?: string;
  maxResults?: number;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ top: number; left: number; width: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Dropdown-nya dirender lewat portal ke document.body (position: fixed, dihitung
  // manual dari getBoundingClientRect) — bukan absolute di dalam form. Soalnya form-nya
  // ada di dalam container `overflow-y-auto` (daftar item bisa di-scroll), dan dropdown
  // absolute biasa bakal ketutup/kepotong sama container itu atau sama input di bawahnya.
  const updatePosition = () => {
    if (inputRef.current) {
      const r = inputRef.current.getBoundingClientRect();
      setRect({ top: r.bottom + 4, left: r.left, width: r.width });
    }
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const handler = () => updatePosition();
    window.addEventListener('scroll', handler, true);
    window.addEventListener('resize', handler);
    return () => {
      window.removeEventListener('scroll', handler, true);
      window.removeEventListener('resize', handler);
    };
  }, [open]);

  const q = value.trim().toLowerCase();
  const filtered = (q ? options.filter(o => getSearchText(o).toLowerCase().includes(q)) : options).slice(0, maxResults);

  return (
    <div className="relative w-full">
      <input
        ref={inputRef}
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => { onTextChange(e.target.value); updatePosition(); setOpen(true); }}
        onFocus={() => { updatePosition(); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="w-full px-4 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black"
      />
      {open && filtered.length > 0 && rect && typeof document !== 'undefined' && createPortal(
        <div
          style={{ position: 'fixed', top: rect.top, left: rect.left, width: rect.width }}
          className="z-[300] bg-white border border-gray-200 rounded-xl shadow-lg max-h-56 overflow-y-auto"
        >
          {filtered.map((o, i) => (
            <button
              key={i}
              type="button"
              onMouseDown={() => { onSelect(o); setOpen(false); }}
              className="w-full text-left px-3 py-2 text-[11px] hover:bg-gray-50 border-b border-gray-50 last:border-b-0 flex flex-col"
            >
              <span className="font-bold text-black">{getLabel(o)}</span>
              {getSubLabel && <span className="text-[9px] text-gray-400 font-medium">{getSubLabel(o)}</span>}
            </button>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}

export default function AdminChatRoom({ agent, activeBrandFilter, selectedChatTicketId, setActiveTab, setSelectedChatTicketId }: AdminChatRoomProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTicket, setSelectedTicket] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState('All'); 
  
  const [brands, setBrands] = useState<any[]>([]);
  const [spareparts, setSpareparts] = useState<any[]>([]); 
  const [quickCommands, setQuickCommands] = useState<any[]>([]); 

  const [messages, setMessages] = useState<any[]>([]);
  const [internalMessages, setInternalMessages] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  
  const [newMessage, setNewMessage] = useState('');
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editMessageDraft, setEditMessageDraft] = useState('');
  const [editMessageOriginal, setEditMessageOriginal] = useState('');
  // Default tab pas pertama kali buka — abis itu tab dipertahankan pas pindah-pindah
  // tiket (nggak reset ke default lagi), sesuai kebiasaan WhatsApp/chat app lain.
  const [chatTab, setChatTab] = useState(() => {
    const role = (agent?.role || '').toLowerCase();
    return (role.includes('tech') || agent?.email?.startsWith('tech')) ? 'internal' : 'customer';
  }); 
  const [isUploading, setIsUploading] = useState(false);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const userDiv = (agent?.role || '').toLowerCase();
  const isTechnician = userDiv.includes('tech') || agent?.email?.startsWith('tech');

  // Teknisi nggak boleh chat langsung ke pelanggan (itu jalur CS/Frontdesk) — tab
  // Pelanggan disembunyiin buat mereka. Jaga-jaga kalau chatTab kadung 'customer'
  // (misal dari state lama), paksa balik ke 'internal'.
  useEffect(() => {
    if (isTechnician && chatTab === 'customer') setChatTab('internal');
  }, [isTechnician, chatTab]);

  const [cancelModal, setCancelModal] = useState({ isOpen: false, fee: '150000' });
  const [editingIssue, setEditingIssue] = useState(false);
  const [issueDraft, setIssueDraft] = useState('');
  const [editingTechNotes, setEditingTechNotes] = useState(false);
  const [techNotesDraft, setTechNotesDraft] = useState('');
  const [editingCustomerInfo, setEditingCustomerInfo] = useState(false);
  const [customerInfoDraft, setCustomerInfoDraft] = useState({ name: '', email: '', phone: '' });
  const [costModal, setCostModal] = useState({ isOpen: false, items: [{ name: '', price: '', isApproved: false, productId: '', coaId: '', coaQuery: '' }], notes: '' });
  const [coaList, setCoaList] = useState<any[]>([]);
  const [rejectWarrantyModal, setRejectWarrantyModal] = useState({ isOpen: false, notes: '' });
  const [confirmModal, setConfirmModal] = useState<{ isOpen: boolean; action: string; title: string; message: string; autoMessage: string; silent?: boolean }>({ isOpen: false, action: '', title: '', message: '', autoMessage: '' });
  const [reportModal, setReportModal] = useState({ isOpen: false, techNotes: '' });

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
  const [pickupModal, setPickupModal] = useState<{ isOpen: boolean; outcome: 'REPAIR' | 'VOID' | 'PART_DISCONTINUED'; partNote: string }>({ isOpen: false, outcome: 'REPAIR', partNote: '' });
  
  // [+] STATE BARU: PENGIRIMAN & TOKO
  const [stores, setStores] = useState<any[]>([]);
  const [shippingModal, setShippingModal] = useState({ isOpen: false, type: 'store', storeName: '', courier: '', trackingNumber: '' });
  // [+] Panel "Info Perangkat & Keluhan" jadi drawer yang dipanggil lewat tombol, biar area chat lebih lega di layar kecil
  const [showInfoPanel, setShowInfoPanel] = useState(false);

  useEffect(() => {
    if (!agent) return; // [+] GUARD AUTHENTICATION

    const unsubBrands = onSnapshot(collection(db, 'brands'), snap => setBrands(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Brands sync error:", err.message));
    const unsubSpareparts = onSnapshot(collection(db, 'spareparts'), snap => setSpareparts(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Spareparts sync error:", err.message));
    const unsubCmds = onSnapshot(collection(db, 'quick_commands'), snap => setQuickCommands(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Cmds sync error:", err.message));
    const unsubStores = onSnapshot(collection(db, 'stores'), snap => setStores(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("Stores sync error:", err.message)); // [+] Panggil data cabang toko
    const unsubCoa = onSnapshot(collection(db, 'chart_of_accounts'), snap => setCoaList(snap.docs.map(d => ({ id: d.id, ...d.data() }))), (err) => console.warn("COA sync error:", err.message));

    return () => { unsubBrands(); unsubSpareparts(); unsubCmds(); unsubStores(); unsubCoa(); };
  }, [agent]);

  // [+] EFISIENSI: default view cuma listen tiket aktif (bukan seluruh histori Cancelled/Closed).
  // Kalau admin pilih filter status spesifik (termasuk arsip), query di-scope ke status itu saja.
  useEffect(() => {
    if (!agent) return; // [+] GUARD AUTHENTICATION

    const qTickets = statusFilter === 'All'
      ? query(collection(db, "tickets"), where("status", "not-in", ["Cancelled", "Closed"]))
      : query(collection(db, "tickets"), where("status", "==", statusFilter));

    const unsubTickets = onSnapshot(qTickets, (snapshot) => {
      let data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() as any }));
      data.sort((a, b) => (b.updatedAt?.toMillis() || 0) - (a.updatedAt?.toMillis() || 0));
      setTickets(data);
    }, (err) => console.warn("Tickets sync error:", err.message));

    return () => unsubTickets();
  }, [agent, statusFilter]);

  // [+] EFISIENSI: tiket yang sedang dibuka di chat selalu dapat update realtime lewat listener
  // dokumen tunggal ini, terlepas dari scope query list di atas (misal statusnya baru saja berubah).
  useEffect(() => {
    if (!selectedTicket?.id) return;
    const unsub = onSnapshot(doc(db, 'tickets', selectedTicket.id), (snap) => {
      if (snap.exists()) {
        setSelectedTicket((prev: any) => (prev && prev.id === snap.id ? { id: snap.id, ...snap.data() } : prev));
      }
    }, (err) => console.warn("Selected ticket sync error:", err.message));
    return () => unsub();
  }, [selectedTicket?.id]);

  // BUG SERIUS yang udah kefix: selectedChatTicketId (dari "Chat →" di Dispatcher/
  // Workspace) sebelumnya nggak pernah di-clear setelah dipakai. Karena efek ini
  // depend ke `tickets` (yang berubah TERUS-MENERUS — status apapun, flag apapun,
  // di ticket manapun), efek ini re-run tiap kali, dan tiap kali nemu
  // selectedChatTicketId basi (dari kunjungan chat yang lama) masih beda dari tiket
  // yang lagi dibuka manual sekarang → DIPAKSA balik ke tiket lama itu. Ini yang
  // bikin "lagi di user A, eh malah pindah/ngirim ke user B" pas lagi apes waktunya
  // pas sama update ticket apapun. Fix: begitu dipakai sekali, langsung di-clear.
  useEffect(() => {
    if (!selectedChatTicketId) return;
    const ticketToSelect = tickets.find(t => t.id === selectedChatTicketId);
    if (ticketToSelect) {
      handleSelectTicket(ticketToSelect);
      setSelectedChatTicketId?.(null);
    }
  }, [selectedChatTicketId, tickets]);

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

  const handleSelectTicket = async (ticket: any) => {
    setSelectedTicket(ticket);
    setEditingIssue(false);
    // chatTab SENGAJA nggak di-reset di sini — pindah tiket harus mempertahankan
    // tab yang lagi aktif (Pelanggan/Catatan Teknisi/Logs), sesuai request.
    if (ticket.unreadAdmin) {
      await updateDoc(doc(db, "tickets", ticket.id), { unreadAdmin: false });
    }
    // Cuma bersihin notif "pesan dari teknisi" kalau yang buka CS/Admin — teknisi
    // buka tiketnya sendiri nggak nyuci notif yang emang ditujukan buat CS.
    if (!isTechnician && ticket.unreadAdminInternal) {
      await updateDoc(doc(db, "tickets", ticket.id), { unreadAdminInternal: false });
    }
    scrollToBottom();
  };

  const handleMessageChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    let val = e.target.value;
    // Ganti begitu ketikan PAS SAMA PERSIS sama shortcut-nya (nggak perlu nunggu spasi
    // nyusul dulu) — sebelumnya cuma trigger kalau udah ada spasi setelah shortcut,
    // jadi kelihatan "nggak jalan" kalau langsung mau kirim abis ngetik shortcut-nya.
    const exactMatch = quickCommands.find(cmd => val.trim() === cmd.shortcut);
    if (exactMatch) {
      val = exactMatch.text + ' ';
    } else {
      quickCommands.forEach(cmd => {
        if (val.includes(cmd.shortcut + ' ')) {
          val = val.replace(cmd.shortcut + ' ', cmd.text + ' ');
        }
      });
    }
    setNewMessage(val);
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
          unreadCustomer: true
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
  // — collection tujuannya ngikut chatTab pas tombolnya dipencet.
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
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) return toast.error("Maksimal ukuran file 5MB");

    const toastId = toast.loading("Mengunggah file...");
    setIsUploading(true);

    try {
      const storageRef = ref(storage, `chat_files/${selectedTicket.id}/${Date.now()}_${file.name}`);
      const uploadTask = uploadBytesResumable(storageRef, file);

      uploadTask.on('state_changed', null, (error) => {
        toast.error("Gagal mengunggah file", { id: toastId });
        setIsUploading(false);
      }, async () => {
        const downloadURL = await getDownloadURL(uploadTask.snapshot.ref);
        await handleSendMessage(null, downloadURL, file.type, file.name);
        toast.success("File terkirim!", { id: toastId });
        setIsUploading(false);
      });
    } catch (error) {
      toast.error("Terjadi kesalahan", { id: toastId });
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

  // Front desk merapikan bahasa diagnosa teknisi (sering kasar/singkatan) sebelum
  // invoice dikirim ke pelanggan. Sengaja cuma front desk (bukan teknisi) yang bisa
  // edit di sini — punya teknisi sendiri ada di modal "Lapor Diagnosa".
  const handleSaveTechNotes = async () => {
    if (!selectedTicket) return;
    const trimmed = techNotesDraft.trim();
    if (!trimmed) { toast.error("Diagnosa tidak boleh kosong."); return; }
    const toastId = toast.loading("Menyimpan diagnosa...");
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { techNotes: trimmed, updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `Admin menyempurnakan diagnosa teknisi.`, createdAt: serverTimestamp(),
      });
      toast.success("Diagnosa diperbarui.", { id: toastId });
      setEditingTechNotes(false);
    } catch {
      toast.error("Gagal menyimpan.", { id: toastId });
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
      await updateDoc(doc(db, "tickets", selectedTicket.id), { userName: name, userEmail: email.toLowerCase(), phone, updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${isTechnician ? 'Teknisi' : 'Admin'} ${agent.name || agent.email} mengubah data kontak pelanggan.`, createdAt: serverTimestamp(),
      });
      toast.success("Data pelanggan diperbarui.", { id: toastId });
      setEditingCustomerInfo(false);
    } catch {
      toast.error("Gagal menyimpan.", { id: toastId });
    }
  };

  // isPriority dibaca di banyak tempat (badge 🔥, sort, bypass FIFO ambil tiket)
  // tapi sebelum ini nggak ada UI buat nulisnya sama sekali.
  const handleTogglePriority = async () => {
    if (!selectedTicket) return;
    const next = !selectedTicket.isPriority;
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), { isPriority: next, updatedAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), {
        text: `${agent.name || agent.email} ${next ? 'menandai' : 'mencabut tanda'} tiket ini sebagai Prioritas.`, createdAt: serverTimestamp(),
      });
      toast.success(next ? 'Tiket ditandai Prioritas.' : 'Tanda Prioritas dicabut.');
    } catch {
      toast.error('Gagal mengubah status prioritas.');
    }
  };

  // Push email manual — buat kasus customer bilang belum dapet notifikasi status,
  // tanpa perlu mancing perubahan status/harga cuma buat re-trigger email otomatis.
  const handleResendEmail = async () => {
    if (!selectedTicket?.userEmail) return toast.error("Tiket ini tidak punya email pelanggan.");
    const toastId = toast.loading("Mengirim email...");
    try {
      await fetch('/api/send-service-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: selectedTicket.userEmail,
          ticketId: selectedTicket.id,
          status: selectedTicket.status,
          customerName: selectedTicket.userName,
          productName: selectedTicket.productName,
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

  const handleSendInvoiceEmail = async () => {
    if (!selectedTicket) return;
    if (!selectedTicket.userEmail) return toast.error("Tiket ini tidak punya email pelanggan.");
    const toastId = toast.loading("Mengirim invoice...");
    try {
      const res = await fetch('/api/send-repair-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: selectedTicket.id })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal mengirim invoice');
      toast.success(data.emailSent ? "Invoice terkirim ke email pelanggan!" : "Invoice dibuat, tapi email gagal terkirim (cek konfigurasi SMTP).", { id: toastId });
    } catch (e: any) {
      toast.error(e.message || "Gagal mengirim invoice.", { id: toastId });
    }
  };

  const executeQuickAction = async () => {
    const { action, autoMessage, silent } = confirmModal;
    const toastId = toast.loading("Memproses aksi...");

    try {
      const updateData: any = { updatedAt: serverTimestamp() };
      if (!silent) updateData.unreadCustomer = true;

      if (action) updateData.status = action;
      if (autoMessage) updateData.lastMessage = autoMessage;
      else if (action === 'Cancelled' && !silent) updateData.lastMessage = "Tiket Dibatalkan";

      // Belum ada field yang nyatet staff CS mana yang menutup tiket (cuma
      // teknisi yang assigned yang tercatat) — dipakai buat dashboard performa After Sales.
      if (action === 'Closed') {
        updateData.closedAt = serverTimestamp();
        updateData.closedByEmail = agent.email || agent.uid;
        updateData.closedByName = agent.name || agent.email?.split('@')[0] || agent.uid;
      }

      // Reopening a Cancelled/Closed ticket — clear stale cancel-fee AND
      // "Request Ambil Duluan" flags so a reset ticket doesn't carry over a leftover
      // pending-approval state that can never resolve on its own (bug: teknisi
      // yang reopen tiketnya nyangkut permanen di "Menunggu ACC Admin").
      if (['Cancelled', 'Closed'].includes(selectedTicket.status) && action && !['Cancelled', 'Closed'].includes(action)) {
        updateData.cancelFee = null;
        updateData.cancelFeePaid = null;
        updateData.requestTakeBy = null;
        updateData.requestTakeName = null;
        updateData.requestTakeStatus = null;
      }

      await updateDoc(doc(db, "tickets", selectedTicket.id), updateData);
      
      if (autoMessage) {
         await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), { text: autoMessage, senderId: 'system', senderName: 'System Update', isSystem: true, createdAt: serverTimestamp() });
      }
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: `${isTechnician ? 'Teknisi' : 'Admin'} mengubah status/aksi: ${action || 'Update'}`, createdAt: serverTimestamp() });

      // Invoice sekarang dikirim manual (tombol "Kirim Invoice" di panel Info & Aksi)
      // buat semua jalur completion, bukan auto pas status jadi 'Completed'.

      // [+] POIN 14: TEMBAK API EMAIL DARI RUANG OBROLAN ADMIN — nggak di-await,
      // SMTP bisa makan beberapa detik dan itu jangan sampai bikin staff nunggu
      // cuma buat pindah status 1 tiket. Jalan di background.
      if (action && !silent && selectedTicket.userEmail) {
         fetch('/api/send-service-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
               email: selectedTicket.userEmail,
               ticketId: selectedTicket.id,
               status: action,
               message: autoMessage || "Status tiket perbaikan Anda diperbarui."
            })
         }).catch(emailErr => console.warn("Gagal menembak API email notifikasi:", emailErr));
      }

      toast.success("Aksi berhasil dijalankan!", { id: toastId });
      setConfirmModal({ isOpen: false, action: '', title: '', message: '', autoMessage: '' });
    } catch (e) { toast.error("Gagal memproses aksi.", { id: toastId }); }
  };

  // Dipakai tombol "Mundur" teknisi — biar bisa balik ke On Check kalau butuh
  // mark Void/Part Discontinued tapi kepalang lanjut ke tahap berikutnya.
  const getPreviousStatus = (status: string) => {
    if (status === 'On Check') return 'In Queue';
    if (status === 'Waiting Sparepart') return 'On Check';
    if (status === 'In Repair') return 'On Check';
    return null;
  };

  // Serah terima teknisi (repair selesai / void / part discontinued) — sama persis
  // alurnya dengan Tech Kanban, biar teknisi yang kerja dari Admin Chat Room nggak
  // kejebak tanpa jalan keluar (dulu Void/Part Discontinued cuma ada di Tech Kanban).
  const handlePickupChoice = async (method: 'PICKUP_HERE' | 'SHIP_TO_STORE') => {
    if (!selectedTicket) return;
    const { outcome, partNote } = pickupModal;
    const ticketId = selectedTicket.id;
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
        // bersihin proposal harga yang mungkin udah di-ACC sebelumnya biar invoice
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
    } catch {
      toast.error('Gagal memperbarui status.', { id: toastId });
    } finally {
      setPickupModal({ isOpen: false, outcome: 'REPAIR', partNote: '' });
      setSelectedDifficulty(null);
    }
  };

  const handleAddCostItem = () => {
    setCostModal({ ...costModal, items: [...costModal.items, { name: '', price: '', isApproved: false, productId: '', coaId: '', coaQuery: '' }] });
  };
  const handleRemoveCostItem = (index: number) => {
    const newItems = costModal.items.filter((_, i) => i !== index);
    setCostModal({ ...costModal, items: newItems });
  };

  const submitCostProposal = async () => {
    const validItems = costModal.items
      .filter(item => item.name.trim() !== '' && Number(item.price) > 0)
      .map((item: any) => {
        const coa = coaList.find(c => c.id === item.coaId);
        // coaQuery cuma buffer teks pencarian di UI — jangan ikut kesimpen ke Firestore.
        return {
          name: item.name,
          price: item.price,
          isApproved: item.isApproved,
          productId: item.productId || '',
          coaId: item.coaId || '',
          coaCode: coa?.code || '',
          coaName: coa?.name || '',
        };
      });
    if (validItems.length === 0) return toast.error("Minimal harus ada 1 komponen dengan harga valid!");

    const totalCost = validItems.reduce((sum, item) => sum + Number(item.price), 0);
    const toastId = toast.loading("Mengirim pengajuan harga...");

    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        repairCost: totalCost, 
        costDetails: validItems, 
        costNotes: costModal.notes || "",
        costStatus: 'Awaiting Approval',
        status: 'Waiting Approval',
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: "Pemberitahuan Biaya Perbaikan"
      });

      let detailText = validItems.map(item => `- ${item.name}: Rp ${Number(item.price).toLocaleString('id-ID')}`).join('\n');
      let msgText = `[PENGAJUAN BIAYA PERBAIKAN]\n\nTim teknisi kami telah melakukan pengecekan dan berikut adalah rincian komponen/jasa yang dibutuhkan:\n\n${detailText}\n\n*Total Biaya: Rp ${totalCost.toLocaleString('id-ID')}*`;
      
      if (costModal.notes) msgText += `\n\n*Catatan Tambahan:* ${costModal.notes}`;
      msgText += `\n\nSilakan klik tombol Setuju atau Tolak di halaman tiket Anda.`;

      await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), {
        text: msgText, senderId: 'system', senderName: 'Sistem Billing', isSystem: true, createdAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: `Admin mengajukan biaya perbaikan sebesar Rp ${totalCost.toLocaleString('id-ID')}`, createdAt: serverTimestamp() });

      // [+] TEMBAK EMAIL TAGIHAN
      if (selectedTicket.userEmail) {
        fetch('/api/send-service-email', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: selectedTicket.userEmail, ticketId: selectedTicket.id, status: 'Waiting Approval', message: `Kami telah melampirkan rincian biaya perbaikan sebesar Rp ${totalCost.toLocaleString('id-ID')}. Silakan cek dan setujui melalui tautan tiket Anda.` })
        }).catch(err => console.warn("Email error:", err));
      }

      toast.success("Pengajuan harga terkirim ke pelanggan!", { id: toastId });
      setCostModal({ isOpen: false, items: [{ name: '', price: '', isApproved: false, productId: '', coaId: '', coaQuery: '' }], notes: '' });
    } catch (e) { toast.error("Gagal mengajukan harga.", { id: toastId }); }
  };

  const handleRetractCostProposal = async (t: any) => {
    const result = await PremiumConfirm.fire({
      title: 'Tarik Pengajuan Harga?',
      text: 'Penawaran yang sudah dikirim ke pelanggan akan ditarik dan bisa diajukan ulang dengan harga yang benar.',
      icon: 'warning',
      confirmButtonText: 'Ya, Tarik'
    });
    if (!result.isConfirmed) return;

    const toastId = toast.loading("Menarik pengajuan harga...");
    try {
      await updateDoc(doc(db, "tickets", t.id), {
        costStatus: 'Needs Pricing',
        status: 'Waiting Sparepart',
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: "Pengajuan biaya ditarik oleh admin"
      });
      await addDoc(collection(db, `tickets/${t.id}/messages`), {
        text: `[PENGAJUAN BIAYA DITARIK]\n\nMohon maaf, penawaran biaya perbaikan sebelumnya kami tarik karena ada kekeliruan. Tim kami akan mengirimkan rincian biaya yang benar sesegera mungkin.`,
        senderId: 'system', senderName: 'Sistem Billing', isSystem: true, createdAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${t.id}/logs`), { text: `Admin menarik kembali pengajuan biaya perbaikan.`, createdAt: serverTimestamp() });
      toast.success("Pengajuan harga ditarik.", { id: toastId });
    } catch (e) { toast.error("Gagal menarik pengajuan harga.", { id: toastId }); }
  };

  const handleProcessCancel = async () => {
    const feeAmount = Number(cancelModal.fee);
    const toastId = toast.loading("Memproses pembatalan...");
    
    try {
       if (feeAmount > 0) {
          await updateDoc(doc(db, "tickets", selectedTicket.id), {
             status: 'Cancelled - Pending Payment', 
             cancelFee: feeAmount,
             cancelFeeSent: true, 
             updatedAt: serverTimestamp()
          });
          await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), {
             text: `[TAGIHAN BIAYA PENGECEKAN]\n\nPermintaan perbaikan Anda dibatalkan. Sesuai ketentuan toko kami, terdapat Biaya Pengecekan / Cancellation Fee sebesar Rp ${feeAmount.toLocaleString('id-ID')}.\n\nMohon selesaikan pembayaran ke rekening perusahaan, lalu **unggah foto/screenshot bukti transfer** di ruang obrolan ini.\n\nSetelah pembayaran dikonfirmasi, perangkat Anda akan disiapkan untuk diambil.`,
             senderId: 'system', senderName: 'Sistem Billing', isSystem: true, createdAt: serverTimestamp()
          });
          toast.success("Tagihan Cancel Fee berhasil dikirim!", { id: toastId });
       } else {
          await updateDoc(doc(db, "tickets", selectedTicket.id), {
             status: 'Ready to Pickup',
             costStatus: 'Cancelled Free',
             updatedAt: serverTimestamp()
          });
          await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), {
             text: `✅ Tiket dibatalkan tanpa biaya tambahan. Perangkat Anda siap untuk diambil atau dikoordinasikan pengirimannya.`,
             senderId: 'system', senderName: 'Sistem', isSystem: true, createdAt: serverTimestamp()
          });
          toast.success("Dibatalkan Gratis -> Masuk Selesai/Pickup!", { id: toastId });
       }
    } catch (e) {
       toast.error("Gagal memproses pembatalan.", { id: toastId });
    } finally {
       setCancelModal({ isOpen: false, fee: '150000' });
    }
  };

  const handleProcessShipping = async () => {
    const toastId = toast.loading("Memproses pengiriman...");
    try {
      let newStatus = '';
      let logText = '';
      let msgText = '';

      if (shippingModal.type === 'store') {
        if (!shippingModal.storeName) throw new Error("Pilih cabang tujuan pengiriman!");
        newStatus = 'Shipped to Store';
        logText = `Perangkat dikirim ke cabang: ${shippingModal.storeName}`;
        msgText = `🚚 [STATUS PENGIRIMAN]\nPerangkat Anda sedang dalam perjalanan pengiriman internal ke cabang **${shippingModal.storeName}**. \n\nKami akan menginformasikan kembali jika perangkat sudah tiba di toko dan siap diambil.`;
      } else {
        if (!shippingModal.courier || !shippingModal.trackingNumber) throw new Error("Lengkapi data kurir & nomor resi!");
        newStatus = 'Shipped to Customer';
        logText = `Perangkat dikirim ke alamat kustomer via ${shippingModal.courier.toUpperCase()} (Resi: ${shippingModal.trackingNumber})`;
        msgText = `🚚 [STATUS PENGIRIMAN]\nPerangkat Anda telah dikirim ke alamat Anda melalui kurir **${shippingModal.courier.toUpperCase()}**.\n\nNomor Resi: **${shippingModal.trackingNumber}**\n\nTerima kasih telah menggunakan layanan Bose Concierge.`;
      }

      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        status: newStatus,
        shippingType: shippingModal.type,
        shippingStore: shippingModal.storeName || null,
        shippingCourier: shippingModal.courier || null,
        shippingResi: shippingModal.trackingNumber || null,
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: "Informasi Pengiriman Unit"
      });

      await addDoc(collection(db, `tickets/${selectedTicket.id}/messages`), { text: msgText, senderId: 'system', senderName: 'Bagian Pengiriman', isSystem: true, createdAt: serverTimestamp() });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: logText, createdAt: serverTimestamp() });

      // [+] TEMBAK EMAIL PENGIRIMAN
      if (selectedTicket.userEmail) {
        fetch('/api/send-service-email', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: selectedTicket.userEmail, ticketId: selectedTicket.id, status: newStatus, message: msgText })
        }).catch(err => console.warn("Email error:", err));
      }

      toast.success("Pengiriman berhasil diproses!", { id: toastId });
      setShippingModal({ isOpen: false, type: 'store', storeName: '', courier: '', trackingNumber: '' });
    } catch (e: any) {
      toast.error(e.message || "Gagal memproses pengiriman.", { id: toastId });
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
    try {
      // Transaksi, bukan updateDoc biasa — 2 teknisi yang nge-klik "Ambil Tiket"
      // nyaris bersamaan sebelumnya bisa dua-duanya sukses, yang belakangan nulis
      // nimpa yang duluan tanpa keduanya sadar.
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.agentEmail && data.agentEmail !== agentId) throw new Error('ALREADY_TAKEN');
        tx.update(ticketRef, { agentEmail: agentId, agentName: agentName, requestTakeBy: null, requestTakeName: null, requestTakeStatus: null, updatedAt: serverTimestamp() });
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: `Teknisi ${agentName} mengambil alih tiket ini.`, createdAt: serverTimestamp() });
      toast.success("Tiket berhasil diambil!");
    } catch (e: any) {
      if (e?.message === 'ALREADY_TAKEN') toast.error("Gagal — tiket ini baru saja diambil teknisi lain.");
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

  const submitTechReport = async () => {
    if(!reportModal.techNotes.trim()) return toast.error("Catatan diagnosa wajib diisi!");
    const toastId = toast.loading("Mengirim laporan ke Admin...");
    const agentName = agent.name || agent.email?.split('@')[0] || agent.uid;
    try {
      await updateDoc(doc(db, "tickets", selectedTicket.id), {
        techNotes: reportModal.techNotes, costStatus: 'Needs Pricing', status: 'Waiting Sparepart', unreadAdminInternal: true, updatedAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/internalMessages`), {
        text: `[DIAGNOSA TEKNISI]\n${reportModal.techNotes}\n\nMohon Admin untuk meninjau dan mengajukan penawaran harga.`, senderId: auth.currentUser?.uid || agent.uid || 'tech', senderName: agentName, senderRole: 'TECH', isAdmin: true, createdAt: serverTimestamp()
      });
      await addDoc(collection(db, `tickets/${selectedTicket.id}/logs`), { text: `Teknisi mengirimkan diagnosa ke Admin.`, createdAt: serverTimestamp() });
      toast.success("Laporan terkirim ke Admin!", { id: toastId });
      setReportModal({ isOpen: false, techNotes: '' });
    } catch(e) { toast.error("Gagal mengirim laporan", { id: toastId }); }
  };

  const filteredTickets = tickets.filter(t => {
    // Status sudah di-scope di query Firestore-nya (lihat useEffect di atas), tinggal filter brand & search di sini.
    if (activeBrandFilter !== 'All' && t.brand !== activeBrandFilter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        t.id.replace(/-/g, '').toLowerCase().includes(q) ||
        (t.userName && t.userName.toLowerCase().includes(q)) ||
        (t.userEmail && t.userEmail.toLowerCase().includes(q)) ||
        (t.productName && t.productName.toLowerCase().includes(q)) ||
        (t.trackingPin && t.trackingPin.toLowerCase().includes(q))
      );
    }
    return true;
  });

  // [+] Resolve kode cabang (mis. "gi") jadi nama toko yang bisa dibaca (mis. "Grand Indonesia")
  const getStoreName = (code: string) => stores.find(s => s.id === code)?.name || code;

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

  const getTimeElapsed = (timestamp: any) => {
    if (!timestamp) return '';
    const ms = timestamp.toDate ? timestamp.toDate().getTime() : new Date(timestamp).getTime();
    const diffMins = Math.floor((Date.now() - ms) / 60000);
    if (diffMins < 1) return 'Baru saja';
    if (diffMins < 60) return `${diffMins}m lalu`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs}j lalu`;
    return `${Math.floor(diffHrs / 24)}h lalu`;
  };

  const getStatusBorderColor = (status: string) => {
     const s = status || '';
     if (['Consultation', 'Awaiting Device', 'In Transit to Center', 'In Queue'].includes(s)) return 'border-l-blue-400';
     if (['On Check', 'Waiting Sparepart', 'Waiting Approval', 'In Repair'].includes(s)) return 'border-l-purple-400';
     if (['Waiting Cancel', 'Cancelled - Pending Payment', 'Cancelled'].includes(s)) return 'border-l-red-400';
     if (['Ready to Pickup', 'Completed', 'Closed'].includes(s)) return 'border-l-emerald-400';
     return 'border-l-gray-300';
  };

  const getChatData = () => {
    if (chatTab === 'customer') return messages;
    if (chatTab === 'internal') return internalMessages;
    return logs;
  };
  const activeChatData = getChatData();

  const renderKanbanActions = () => {
    if (!selectedTicket) return null;

    const btnClass = "w-full py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest transition flex justify-center items-center gap-2";
    const disabledClass = "w-full py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed flex justify-center items-center gap-2";

    if (['Closed', 'Cancelled'].includes(selectedTicket.status)) {
      // Tiket Walk-In / stok internal nggak pernah lewat tahap Konsultasi — balikin
      // ke Consultation buat jenis ini malah nampilin pesan "bawa perangkat ke
      // Service Center" yang salah konteks, padahal barangnya udah ada di tangan kita.
      const skipConsultation = selectedTicket.ticketType === 'INTERNAL_STOCK_REPAIR' || selectedTicket.origin === 'walk_in';
      const reopenTarget = skipConsultation ? 'In Queue' : 'Consultation';
      const reopenLabel = skipConsultation ? 'Antrean Teknisi' : 'Konsultasi';
      const reopenMessage = skipConsultation
        ? '🔄 Tiket ini dibuka kembali dan masuk kembali ke antrean pengecekan teknisi.'
        : '🔄 Tiket ini dibuka kembali dan akan diproses ulang.';
      return (
        <button
          onClick={() => setConfirmModal({
            isOpen: true,
            action: reopenTarget,
            title: 'Buka Kembali Tiket',
            message: `Tiket ini sudah diarsipkan (Cancelled/Closed). Aktifkan kembali ke tahap ${reopenLabel} untuk lanjut diproses?`,
            autoMessage: reopenMessage,
          })}
          className={`bg-blue-600 text-white hover:bg-blue-700 ${btnClass}`}
        >
          <RotateCcw size={14} /> Buka Kembali Tiket
        </button>
      );
    }

    const t = selectedTicket;

    const techAreaStatuses = ['In Queue', 'On Check', 'Waiting Sparepart', 'Waiting Approval', 'In Repair'];

    if (isTechnician) {
      if (!techAreaStatuses.includes(t.status)) {
         if (t.status === 'Completed') {
            return <div className={disabledClass}><CheckCircle2 size={14}/> Menunggu Admin (Set Pickup)</div>;
         }
         return <div className={disabledClass}><ShieldCheck size={14}/> Di Luar Wewenang Teknisi</div>;
      }

      const isMine = t.agentEmail === (agent.email || agent.uid);
      const isUnassigned = !t.agentEmail;

      const oldestQueueTicket = tickets.filter(x => x.status === 'In Queue' && !x.agentEmail).sort((a, b) => (a.createdAt?.toMillis() || 0) - (b.createdAt?.toMillis() || 0))[0];
      const isOldest = oldestQueueTicket && oldestQueueTicket.id === t.id;
      const isPriority = t.isPriority;
      const isApproved = t.requestTakeBy === (agent.email || agent.uid) && t.requestTakeStatus === 'Approved';
      const hasPendingRequest = t.requestTakeBy === (agent.email || agent.uid) && t.requestTakeStatus === 'Pending';
      const isRequestedByOther = t.requestTakeBy && t.requestTakeBy !== (agent.email || agent.uid) && t.requestTakeStatus === 'Pending';

      return (
        <div className="flex flex-col gap-2">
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
                  <button onClick={() => setReportModal({isOpen: true, techNotes: t.techNotes || ''})} className={`bg-blue-600 text-white hover:bg-blue-700 ${btnClass}`}><FileText size={14}/> Lapor Diagnosa (Admin)</button>
                  <button onClick={() => setConfirmModal({isOpen: true, action: 'In Repair', title: 'Langsung Perbaiki', message: 'Langsung mulai perbaikan tanpa tagihan?', autoMessage: '🔧 Pengecekan selesai. Perangkat Anda langsung masuk ke tahap perbaikan.'})} className={`bg-purple-600 text-white hover:bg-purple-700 ${btnClass}`}><Wrench size={14}/> Langsung Perbaiki</button>
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, outcome: 'VOID', partNote: '' }); setSelectedDifficulty(1); }}
                    title="Unit sudah dicek, ternyata tidak ada kerusakan yang perlu diperbaiki"
                    className={`bg-white border border-gray-300 text-gray-500 hover:bg-gray-50 hover:text-black ${btnClass}`}
                  >
                    <Ban size={14}/> Void
                  </button>
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, outcome: 'PART_DISCONTINUED', partNote: '' }); setSelectedDifficulty(1); }}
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

              {/* Silent: pelanggan belum dikabari di sini — notif "siap diambil" baru dikirim */}
              {/* saat Front Desk beneran set Ready Pickup, biar nggak dobel/nge-gantung janji. */}
              {t.status === 'In Repair' && (
                <>
                  <button onClick={() => { setPickupModal({ isOpen: true, outcome: 'REPAIR', partNote: '' }); setSelectedDifficulty(null); }} className={`bg-green-600 text-white hover:bg-green-700 ${btnClass}`}><CheckCircle2 size={14}/> Selesai & Lulus QC</button>
                  <button
                    onClick={() => { setPickupModal({ isOpen: true, outcome: 'PART_DISCONTINUED', partNote: '' }); setSelectedDifficulty(1); }}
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
    } 

    else {
      if (techAreaStatuses.includes(t.status)) {
         return (
            <div className="flex flex-col gap-2">
               {t.costStatus === 'Needs Pricing' ? (
                  <button onClick={() => {
                      // [+] FIX: Load item yang sudah ada, tandai isApproved jika costStatus sebelumnya sudah Approved
                      const existingItems = t.costDetails ? t.costDetails.map((i:any) => ({...i, isApproved: t.costStatus === 'Approved' || i.isApproved})) : [];
                      setCostModal({
                         isOpen: true, 
                         items: existingItems.length > 0 ? existingItems : [{name: '', price: '', isApproved: false}], 
                         notes: ''
                      });
                  }} className={`bg-green-600 text-white hover:bg-green-700  border-2 border-green-300 ${btnClass}`}>
                     <DollarSign size={14}/> Ajukan Harga / Tambahan Biaya
                  </button>
               ) : t.costStatus === 'Awaiting Approval' ? (
                  <button onClick={() => handleRetractCostProposal(t)} className={`bg-orange-50 text-orange-600 border-2 border-orange-200 hover:bg-orange-100 ${btnClass}`}>
                     <RotateCcw size={14}/> Tarik Pengajuan Harga
                  </button>
               ) : (
                  <div className={disabledClass}><Wrench size={14}/> Sedang Ditangani Teknisi</div>
               )}
            </div>
         );
      }

      return (
        <div className="flex flex-col gap-2">
          {t.status === 'Consultation' && (
            <>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'Awaiting Device', title: 'Terbitkan Tiket', message: 'Minta pelanggan mengirim perangkat?', autoMessage: `🛎️ Tiket diterbitkan. Silakan bawa perangkat ke Service Center, atau jika dikirim via kurir, tulis ID TIKET INI di luar paket.`})} className={`bg-black text-white hover:bg-gray-800 ${btnClass}`}><Package size={14}/> Terbitkan Tiket</button>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'Cancelled', title: 'Batalkan', message: 'Batalkan tiket ini?', autoMessage: '❌ Sesi perbaikan dibatalkan.'})} className={`bg-red-50 text-red-600 hover:bg-red-100 border border-red-100 ${btnClass}`}><Ban size={14}/> Cancel Tiket</button>
            </>
          )}

          {t.status === 'Awaiting Device' && t.origin === 'walk_in' && (
            // Walk-in dari cabang (bukan Service Center) — wajib dikirim internal dulu,
            // nggak boleh langsung "diterima" biar tetap ketrack unitnya lagi di transit.
            <>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'In Transit to Center', title: 'Kirim ke Service Center', message: `Kirim unit ini secara internal ke Service Center Pusat${(() => { const c = stores.find((s: any) => s.isServiceCenter); return c ? ` (${c.name})` : ''; })()}?`, autoMessage: '🚚 Perangkat Anda sedang dalam proses pengiriman internal menuju Service Center Pusat kami.'})} className={`bg-blue-600 text-white hover:bg-blue-700 ${btnClass}`}><Package size={14}/> Kirim ke Service Center</button>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'Consultation', title: 'Mundur ke Konsultasi', message: 'Kembalikan ke tahap Konsultasi?', autoMessage: '⏪ Status dikembalikan ke konsultasi awal.'})} className={`bg-white text-orange-600 border border-gray-200 hover:bg-orange-50 ${btnClass}`}><RotateCcw size={14}/> Mundur</button>
            </>
          )}

          {t.status === 'Awaiting Device' && t.origin !== 'walk_in' && (
            <>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'In Queue', title: 'Terima Unit', message: 'Masukkan ke antrean Teknisi?', autoMessage: '📦 Perangkat masuk antrean pengecekan teknisi.'})} className={`bg-blue-600 text-white hover:bg-blue-700 ${btnClass}`}><Wrench size={14}/> Terima Unit (Masuk Antrean)</button>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'Consultation', title: 'Mundur ke Konsultasi', message: 'Kembalikan ke tahap Konsultasi?', autoMessage: '⏪ Status dikembalikan ke konsultasi awal.'})} className={`bg-white text-orange-600 border border-gray-200 hover:bg-orange-50 ${btnClass}`}><RotateCcw size={14}/> Mundur</button>
            </>
          )}

          {t.status === 'In Transit to Center' && (
            <button onClick={() => setConfirmModal({isOpen: true, action: 'In Queue', title: 'Terima di Service Center', message: 'Konfirmasi unit sudah diterima di Service Center Pusat dan masuk ke antrean teknisi?', autoMessage: '✅ Perangkat Anda telah diterima di Service Center Pusat dan masuk ke antrean teknisi.'})} className={`bg-indigo-600 text-white hover:bg-indigo-700 ${btnClass}`}><Package size={14}/> Terima di Service Center</button>
          )}

          {t.status === 'Completed' && (() => {
            const isShip = t.pickupMethod === 'SHIP_TO_STORE';
            const action = isShip ? 'Ready to Ship' : 'Ready to Pickup';
            const autoMessage = t.partDiscontinued
              ? (isShip
                  ? '⚠️ Sparepart yang dibutuhkan untuk perbaikan unit ini sudah tidak diproduksi/tidak tersedia. Unit sedang dikemas untuk dikirim ke toko asal Anda.'
                  : '⚠️ Sparepart yang dibutuhkan untuk perbaikan unit ini sudah tidak diproduksi/tidak tersedia. Unit siap diambil di service center.')
              : t.voidCheck
              ? (isShip
                  ? '✅ Unit sudah diperiksa — tidak ditemukan kerusakan yang perlu diperbaiki. Sedang dikemas untuk dikirim ke toko asal Anda.'
                  : '✅ Unit sudah diperiksa — tidak ditemukan kerusakan yang perlu diperbaiki. Siap diambil di service center.')
              : (isShip
                  ? '✨ Perbaikan selesai! Perangkat Anda sedang dikemas dan akan dikirimkan ke toko asal Anda.'
                  : '🎉 Perangkat Anda sudah siap untuk diambil.');
            return (
              <button onClick={() => setConfirmModal({isOpen: true, action, title: isShip ? 'Set Ready Ship' : 'Set Ready Pickup', message: isShip ? 'Tandai barang siap dikirim ke toko asal?' : 'Tandai barang siap diambil?', autoMessage})} className={`bg-emerald-500 text-white hover:bg-emerald-600 ${btnClass}`}><CheckCircle2 size={14}/> {isShip ? 'Set Ready Ship' : 'Set Ready Pickup'}</button>
            );
          })()}

          {t.status === 'Ready to Pickup' && (
            <>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'Closed', title: 'Tutup (Walk-in)', message: 'Pelanggan sudah mengambil barang secara langsung (Walk-in)?', autoMessage: '✅ Perangkat telah diserahkan kembali kepada pelanggan di Front Desk. Sesi tiket ini telah ditutup permanen. Terima kasih!'})} className={`bg-black text-white hover:bg-gray-800 ${btnClass}`}><CheckCircle2 size={14}/> Diambil Pelanggan (Walk-in)</button>
              <button onClick={() => setShippingModal({isOpen: true, type: 'store', storeName: '', courier: '', trackingNumber: ''})} className={`bg-blue-600 text-white hover:bg-blue-700 ${btnClass}`}><Package size={14}/> Proses Kirim (Toko / Kurir)</button>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'Completed', title: 'Batal Ready', message: 'Batal Ready to Pickup?', autoMessage: ''})} className={`bg-white text-orange-600 border border-gray-200 hover:bg-orange-50 ${btnClass}`}><RotateCcw size={14}/> Batal Ready</button>
            </>
          )}

          {/* Sebelumnya kelewat — buka tiket status ini lewat Chat Room nampilin panel */}
          {/* kosong sama sekali, padahal di Ticket Manager tombolnya udah ada. */}
          {t.status === 'Ready to Ship' && (
            <button onClick={() => setConfirmModal({isOpen: true, action: 'Shipped to Store', title: 'Tiba di Toko', message: 'Konfirmasi perangkat sudah tiba di toko tujuan?', autoMessage: '🚚 Perangkat Anda sudah dikirimkan ke toko. Silakan ambil sesuai konfirmasi dari toko.'})} className={`bg-blue-600 text-white hover:bg-blue-700 ${btnClass}`}><Send size={14}/> Tiba di Toko</button>
          )}

          {t.status === 'Shipped to Store' && (
            <button onClick={() => setConfirmModal({isOpen: true, action: 'Closed', title: 'Terima & Arsipkan', message: 'Perangkat sudah tiba di cabang tujuan dan tiket bisa ditutup?', autoMessage: '✅ Perangkat telah tiba di cabang tujuan dan siap diambil pelanggan. Tiket servis diselesaikan.'})} className={`bg-emerald-600 text-white hover:bg-emerald-700 ${btnClass}`}><CheckCircle2 size={14}/> Terima Barang & Arsipkan</button>
          )}

          {t.status === 'Shipped to Customer' && (
            <button onClick={() => setConfirmModal({isOpen: true, action: 'Closed', title: 'Tutup Tiket', message: 'Tutup tiket pengiriman ini?', autoMessage: '✅ Perbaikan selesai dan tiket pengiriman telah ditutup. Terima kasih!'})} className={`bg-black text-white hover:bg-gray-800 ${btnClass}`}><Archive size={14}/> Tutup Tiket Pengiriman</button>
          )}

          {t.status === 'Waiting Cancel' && (
            <>
              <button onClick={() => handleRetractCostProposal(t)} className={`bg-orange-50 text-orange-600 border-2 border-orange-200 hover:bg-orange-100 ${btnClass}`}><RotateCcw size={14}/> Tarik Pengajuan Harga (Salah Harga)</button>
              <button onClick={() => setCancelModal({isOpen: true, fee: '150000'})} className={`bg-red-600 text-white hover:bg-red-700 ${btnClass}`}><DollarSign size={14}/> Tagih Cancel Fee</button>
              <button onClick={() => setConfirmModal({isOpen: true, action: 'Ready to Pickup', title: 'Batal Gratis', message: 'Batalkan tanpa biaya?', autoMessage: '✅ Tiket dibatalkan tanpa biaya. Perangkat Anda siap untuk diambil.'})} className={`bg-orange-500 text-white hover:bg-orange-600 ${btnClass}`}><Package size={14}/> Batal Gratis (Pickup)</button>
            </>
          )}

          {t.status === 'Cancelled - Pending Payment' && (
            <button onClick={() => setConfirmModal({isOpen: true, action: 'Ready to Pickup', title: 'Konfirmasi Bayar', message: 'Konfirmasi bukti transfer?', autoMessage: '✅ Pembayaran terkonfirmasi. Perangkat siap untuk diambil.'})} className={`bg-emerald-600 text-white hover:bg-emerald-700 ${btnClass}`}><CheckCircle2 size={14}/> Konfirmasi Bayar Cancel</button>
          )}

        </div>
      );
    }
  };


  return (
    <div className="h-full flex bg-[#F8FAFC]">
      
      {/* MODALS */}
      {costModal.isOpen && (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl max-w-lg w-full shadow-2xl relative max-h-[90vh] flex flex-col">
            <button onClick={() => setCostModal({isOpen: false, items: [{ name: '', price: '', isApproved: false, productId: '', coaId: '', coaQuery: '' }], notes: ''})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-green-50 text-green-600 rounded-full flex items-center justify-center mx-auto mb-4 shrink-0"><DollarSign size={32}/></div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black shrink-0">Pengajuan Harga</h3>
            
            <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar space-y-3 mb-6 mt-4">
              {costModal.items.map((item, index) => (
                <div key={index} className={`flex items-center gap-3 p-3 rounded-2xl border ${item.isApproved ? 'bg-green-50/50 border-green-100' : 'bg-gray-50 border-gray-100'}`}>
                  {item.isApproved ? (
                    // Tampilan Jika Item Sudah Pernah Disetujui (Terkunci)
                    <div className="flex-1 flex justify-between items-center px-2">
                       <div>
                         <p className="text-[11px] font-bold text-gray-700">{item.name}</p>
                         <span className="text-[8px] bg-green-100 text-green-700 font-black uppercase tracking-widest px-2 py-0.5 rounded mt-1 inline-block">Selesai Dibayar / Disetujui</span>
                       </div>
                       <p className="font-black text-gray-700 text-sm">Rp {Number(item.price).toLocaleString('id-ID')}</p>
                    </div>
                  ) : (
                    // Tampilan Input Untuk Item Baru
                    <div className="flex-1 space-y-2">
                      <SearchPickerInput
                        value={item.name}
                        placeholder="Cari Sparepart (Nama atau Product ID)..."
                        options={spareparts}
                        getLabel={sp => sp.name}
                        getSubLabel={sp => [sp.productId, sp.brand].filter(Boolean).join(' · ') || undefined as any}
                        getSearchText={sp => `${sp.name} ${sp.productId || ''}`}
                        onTextChange={(val) => {
                          const newItems: any[] = [...costModal.items];
                          newItems[index].name = val;
                          newItems[index].productId = '';
                          setCostModal({ ...costModal, items: newItems });
                        }}
                        onSelect={(sp) => {
                          const newItems: any[] = [...costModal.items];
                          newItems[index].name = sp.name;
                          newItems[index].price = sp.price;
                          newItems[index].productId = sp.productId || '';
                          newItems[index].coaId = sp.defaultCoaId || newItems[index].coaId || '';
                          const coa = coaList.find(c => c.id === newItems[index].coaId);
                          newItems[index].coaQuery = coa ? `${coa.code} — ${coa.name}` : '';
                          setCostModal({ ...costModal, items: newItems });
                        }}
                      />

                      <div className="flex items-center gap-2">
                        <span className="text-xs font-extrabold text-gray-400">Rp</span>
                        <input
                          type="number" placeholder="Nominal Harga"
                          value={item.price} onChange={(e) => {
                             const newItems = [...costModal.items];
                             newItems[index].price = e.target.value;
                             setCostModal({ ...costModal, items: newItems });
                          }}
                          className="w-full px-4 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black"
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="text" placeholder="Product ID (Opsional)"
                          value={item.productId || ''} onChange={(e) => {
                            const newItems: any[] = [...costModal.items];
                            newItems[index].productId = e.target.value;
                            setCostModal({ ...costModal, items: newItems });
                          }}
                          className="w-full px-4 py-2 bg-white border border-gray-200 rounded-xl text-xs font-bold focus:outline-none focus:border-black"
                        />
                        <SearchPickerInput
                          value={item.coaQuery ?? (coaList.find(c => c.id === item.coaId) ? `${coaList.find(c => c.id === item.coaId)?.code} — ${coaList.find(c => c.id === item.coaId)?.name}` : '')}
                          placeholder="Cari COA (Kode atau Nama)..."
                          options={coaList}
                          getLabel={c => c.code}
                          getSubLabel={c => c.name}
                          getSearchText={c => `${c.code} ${c.name}`}
                          onTextChange={(val) => {
                            const newItems: any[] = [...costModal.items];
                            newItems[index].coaQuery = val;
                            newItems[index].coaId = '';
                            setCostModal({ ...costModal, items: newItems });
                          }}
                          onSelect={(c) => {
                            const newItems: any[] = [...costModal.items];
                            newItems[index].coaId = c.id;
                            newItems[index].coaQuery = `${c.code} — ${c.name}`;
                            setCostModal({ ...costModal, items: newItems });
                          }}
                        />
                      </div>
                    </div>
                  )}
                  
                  {costModal.items.length > 1 && !item.isApproved && (
                    <button onClick={() => handleRemoveCostItem(index)} className="p-3 text-red-500 bg-red-50 rounded-xl hover:bg-red-100 transition"><Trash2 size={16}/></button>
                  )}
                </div>
              ))}

              <button onClick={handleAddCostItem} className="w-full py-3 border-2 border-dashed border-gray-300 text-gray-500 rounded-2xl text-[10px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition flex items-center justify-center gap-2">
                <Plus size={14}/> Tambah Komponen
              </button>
            </div>
            
            <div className="mb-4 px-2">
              <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block">Catatan Tambahan (Opsional)</label>
              <textarea 
                rows={2}
                value={costModal.notes}
                onChange={(e) => setCostModal({ ...costModal, notes: e.target.value })}
                className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-xs font-medium focus:outline-none focus:border-black resize-none"
              ></textarea>
            </div>

            <div className="pt-4 border-t border-gray-100 shrink-0">
               <div className="flex justify-between items-center mb-6 px-2">
                  <span className="text-sm font-extrabold text-gray-500 uppercase tracking-widest">Total Tagihan:</span>
                  <span className="text-2xl font-black text-black">
                     Rp {costModal.items.reduce((sum, item) => sum + Number(item.price || 0), 0).toLocaleString('id-ID')}
                  </span>
               </div>
               <div className="flex gap-3">
                  <button onClick={() => setCostModal({isOpen: false, items: [{ name: '', price: '', isApproved: false, productId: '', coaId: '', coaQuery: '' }], notes: ''})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
                  <button onClick={submitCostProposal} className="flex-[2] py-3.5 bg-black text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-800 transition flex items-center justify-center gap-2"><Send size={14}/> Ajukan ke Pelanggan</button>
               </div>
            </div>
          </div>
        </div>
      )}

      {reportModal.isOpen && (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl max-w-md w-full shadow-2xl relative">
            <button onClick={() => setReportModal({isOpen: false, techNotes: ''})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className="w-16 h-16 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mx-auto mb-4"><FileText size={32}/></div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black">Lapor Diagnosa</h3>
            <div className="space-y-4 mb-8 mt-4">
              <textarea 
                rows={4}
                placeholder="Contoh: Baterai kembung, butuh ganti unit Baterai..."
                value={reportModal.techNotes}
                onChange={(e) => setReportModal({...reportModal, techNotes: e.target.value})}
                className="w-full px-5 py-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black resize-none"
              ></textarea>
            </div>
            <div className="flex gap-3">
               <button onClick={() => setReportModal({isOpen: false, techNotes: ''})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={submitTechReport} disabled={!reportModal.techNotes.trim()} className="flex-1 py-3.5 bg-blue-600 text-white text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-blue-700 transition disabled:opacity-50">Kirim ke Admin</button>
            </div>
          </div>
        </div>
      )}

      {rejectWarrantyModal.isOpen && (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl max-w-sm w-full shadow-2xl relative">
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

      {confirmModal.isOpen && (
        <div className="fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl max-w-sm w-full shadow-2xl relative">
            <button onClick={() => setConfirmModal({isOpen: false, action:'', title:'', message:'', autoMessage:''})} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
            <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${confirmModal.action === 'Cancelled' ? 'bg-red-50 text-red-600' : 'bg-blue-50 text-blue-600'}`}>
               {confirmModal.action === 'Cancelled' ? <Ban size={32}/> : <Clock size={32}/>}
            </div>
            <h3 className="text-xl font-extrabold mb-2 uppercase tracking-widest text-center text-black">{confirmModal.title}</h3>
            <p className="text-gray-500 mb-8 text-sm text-center">{confirmModal.message}</p>
            <div className="flex gap-3">
               <button onClick={() => setConfirmModal({isOpen: false, action:'', title:'', message:'', autoMessage:''})} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
               <button onClick={executeQuickAction} className={`flex-1 py-3.5 text-white text-[10px] font-bold uppercase tracking-widest rounded-xl transition ${confirmModal.action === 'Cancelled' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}>Lanjutkan</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL PILIHAN METODE PENGAMBILAN (Repair Selesai / Void / Part Discontinued) */}
      {pickupModal.isOpen && (() => {
        const isNoRepair = pickupModal.outcome !== 'REPAIR';
        const closeModal = () => { setPickupModal({ isOpen: false, outcome: 'REPAIR', partNote: '' }); setSelectedDifficulty(null); };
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

      {cancelModal.isOpen && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
           <div className="bg-white rounded-3xl w-full max-w-md overflow-hidden shadow-2xl">
              <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-red-50">
                 <h3 className="font-black text-red-600 uppercase tracking-widest text-sm flex items-center gap-2"><Ban size={18}/> Proses Pembatalan</h3>
                 <button onClick={() => setCancelModal({isOpen: false, fee: '150000'})} className="text-red-400 hover:text-red-600"><X size={20}/></button>
              </div>
              <div className="p-6">
                 <p className="text-xs text-gray-500 mb-4 leading-relaxed">Masukkan nominal <b>Cancel Fee / Biaya Pengecekan</b> jika ada. Jika pelanggan digratiskan, ubah menjadi <b>0</b>.</p>
                 <div className="mb-6">
                    <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1 block">Nominal Tagihan (Rp)</label>
                    <input type="number" value={cancelModal.fee} onChange={e => setCancelModal({...cancelModal, fee: e.target.value})} placeholder="Cth: 150000" className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-black text-gray-800 focus:outline-none focus:border-red-300" />
                 </div>
                 <div className="flex gap-2">
                    <button onClick={() => setCancelModal({isOpen: false, fee: '150000'})} className="flex-1 py-3 text-xs font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition">Kembali</button>
                    <button onClick={handleProcessCancel} className="flex-1 py-3 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl transition ">Kirim & Proses</button>
                 </div>
              </div>
           </div>
        </div>
      )}

      {shippingModal.isOpen && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
           <div className="bg-white rounded-3xl w-full max-w-md overflow-hidden shadow-2xl">
              <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-blue-50">
                 <h3 className="font-black text-blue-600 uppercase tracking-widest text-sm flex items-center gap-2"><Package size={18}/> Proses Pengiriman</h3>
                 <button onClick={() => setShippingModal({isOpen: false, type: 'store', storeName: '', courier: '', trackingNumber: ''})} className="text-blue-400 hover:text-blue-600"><X size={20}/></button>
              </div>
              <div className="p-6">
                 
                 <div className="flex bg-gray-100 p-1 rounded-xl mb-6">
                   <button onClick={() => setShippingModal({...shippingModal, type: 'store'})} className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${shippingModal.type === 'store' ? 'bg-white shadow-sm text-black' : 'text-gray-400 hover:text-gray-600'}`}>Ke Cabang Toko</button>
                   <button onClick={() => setShippingModal({...shippingModal, type: 'customer'})} className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${shippingModal.type === 'customer' ? 'bg-white shadow-sm text-black' : 'text-gray-400 hover:text-gray-600'}`}>Ke Alamat Customer</button>
                 </div>

                 {shippingModal.type === 'store' ? (
                   <div className="mb-6 animate-in fade-in zoom-in-95 duration-200">
                      <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Pilih Cabang Tujuan</label>
                      <select value={shippingModal.storeName} onChange={(e) => setShippingModal({...shippingModal, storeName: e.target.value})} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300">
                        <option value="">-- Pilih Toko --</option>
                        {stores.map(store => (
                          <option key={store.id} value={store.name}>{store.name}</option>
                        ))}
                      </select>
                   </div>
                 ) : (
                   <div className="mb-6 space-y-4 animate-in fade-in zoom-in-95 duration-200">
                      <div>
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Pilih Kurir</label>
                        <select value={shippingModal.courier} onChange={(e) => setShippingModal({...shippingModal, courier: e.target.value})} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300">
                          <option value="">-- Pilih Kurir --</option>
                          <option value="JNE">JNE Express</option>
                          <option value="JNT">J&T Express</option>
                          <option value="Sicepat">SiCepat Ekspres</option>
                          <option value="Paxel">Paxel</option>
                          <option value="Lalamove">Lalamove / Grab / Gojek</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 block">Nomor Resi</label>
                        <input type="text" value={shippingModal.trackingNumber} onChange={e => setShippingModal({...shippingModal, trackingNumber: e.target.value.toUpperCase()})} placeholder="Masukkan Resi / Link Tracking" className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm text-gray-800 focus:outline-none focus:border-blue-300" />
                      </div>
                   </div>
                 )}

                 <div className="flex gap-2 border-t border-gray-100 pt-6">
                    <button onClick={() => setShippingModal({isOpen: false, type: 'store', storeName: '', courier: '', trackingNumber: ''})} className="flex-1 py-3.5 text-xs font-bold text-gray-500 bg-gray-100 hover:bg-gray-200 rounded-xl transition">Kembali</button>
                    <button onClick={handleProcessShipping} className="flex-[2] py-3.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition flex items-center justify-center gap-2"><Send size={14}/> Kirim & Informasikan</button>
                 </div>
              </div>
           </div>
        </div>
      )}

      {/* SIDEBAR TIKET */}
      <div className={`w-full md:w-80 bg-white border-r border-gray-200 flex flex-col shrink-0 transition-all ${selectedTicket ? 'hidden md:flex' : 'flex'}`}>
        <div className="p-6 border-b border-gray-100">
          <h2 className="text-xl font-black uppercase tracking-widest text-black flex items-center gap-2 mb-4">
            <MessageCircle className="text-blue-600"/> Room Chat
          </h2>
          <div className="relative mb-2">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" />
            <input type="text" placeholder="Cari Nama, Email, ID, PIN..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full pl-10 pr-4 py-3 bg-gray-50 border border-transparent rounded-xl text-xs font-semibold focus:outline-none focus:border-gray-300 focus:bg-white transition" />
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-xs font-bold text-gray-600 focus:outline-none focus:border-indigo-400 cursor-pointer">
             <option value="All">Semua Status</option>
             <option value="Consultation">Consultation</option>
             <option value="Awaiting Device">Awaiting Device</option>
             <option value="In Transit to Center">In Transit to Center</option>
             <option value="In Queue">In Queue</option>
             <option value="On Check">On Check</option>
             <option value="Waiting Sparepart">Waiting Sparepart</option>
             <option value="Waiting Approval">Waiting Approval</option>
             <option value="Waiting Cancel">Waiting Cancel</option>
             <option value="In Repair">In Repair</option>
             <option value="Ready to Pickup">Ready to Pickup</option>
             <option value="Completed">Completed</option>
             <option value="Cancelled - Pending Payment">Pending Payment (Cancel)</option>
             <option value="Closed">Closed</option>
             <option value="Cancelled">Cancelled</option>
          </select>
        </div>
        
        <div className="flex-1 overflow-y-auto custom-scrollbar">
          {filteredTickets.map(ticket => (
            <div key={ticket.id} onClick={() => handleSelectTicket(ticket)} className={`p-5 border-b border-gray-50 cursor-pointer transition-all border-l-4 ${selectedTicket?.id === ticket.id ? 'bg-indigo-50/50 border-l-indigo-600' : `hover:bg-gray-50 ${getStatusBorderColor(ticket.status)}`}`}>
              <div className="flex justify-between items-start mb-2">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest font-mono">{ticket.id}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[9px] font-bold text-gray-300" title={`Dibuat: ${getFullDate(ticket.createdAt)}`}>{getTimeElapsed(ticket.createdAt)}</span>
                  {ticket.unreadAdmin && <span title="Pesan baru dari pelanggan" className="w-2.5 h-2.5 bg-red-500 rounded-full"></span>}
                  {ticket.unreadAdminInternal && <span title="Pesan/diagnosa baru dari teknisi" className="w-2.5 h-2.5 bg-blue-500 rounded-full"></span>}
                </div>
              </div>
              <h3 className={`font-extrabold text-sm mb-1 line-clamp-1 ${selectedTicket?.id === ticket.id ? 'text-indigo-900' : 'text-black'}`}>{ticket.userName || 'Pelanggan'}</h3>
              <div className="flex flex-wrap items-center gap-1.5 mb-2 mt-1.5">
                 {ticket.brand && <span className="bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded text-[8px] font-bold uppercase tracking-widest border border-gray-200">{ticket.brand}</span>}
                 {ticket.isPriority && <span className="bg-red-50 text-red-600 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-red-100 flex items-center gap-1">🔥 PRIORITAS</span>}
                 {ticket.isWarranty && <span className="bg-amber-50 text-amber-600 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-amber-100 flex items-center gap-1">🛡️ GARANSI</span>}
                 {ticket.location && <span className="bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-widest border border-blue-100 flex items-center gap-1">📍 {getStoreName(ticket.location)}</span>}
              </div>
              <p className="text-[11px] text-gray-500 line-clamp-1 font-medium">{ticket.lastMessage || ticket.issueSummary}</p>
            </div>
          ))}
          {filteredTickets.length === 0 && <div className="p-8 text-center"><p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Tidak ada pesan</p></div>}
        </div>
      </div>

      {/* AREA CHAT */}
      <div className={`flex-1 flex flex-col h-full bg-[#F8FAFC] transition-all ${!selectedTicket ? 'hidden md:flex' : 'flex'}`}>
        {!selectedTicket ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <div className="w-24 h-24 bg-white rounded-full flex items-center justify-center text-gray-200 mb-6 border border-gray-100"><MessageCircle size={40} /></div>
            <h2 className="text-xl font-black text-gray-300 uppercase tracking-widest mb-2">Pilih Obrolan</h2>
            <p className="text-sm font-medium text-gray-400">Pilih tiket di sidebar untuk mulai merespon pelanggan.</p>
          </div>
        ) : (
          <>
            <div className="bg-white border-b border-gray-100 p-5 lg:px-8 flex items-center justify-between shrink-0 z-10">
              <div className="flex items-center gap-4">
                <button onClick={() => setSelectedTicket(null)} className="md:hidden p-2 -ml-2 text-gray-400 hover:text-black hover:bg-gray-50 rounded-xl transition"><ChevronLeft size={24} /></button>
                <div className="w-12 h-12 bg-gradient-to-tr from-indigo-100 to-blue-50 rounded-2xl flex items-center justify-center border border-indigo-50 shrink-0"><Users size={20} className="text-indigo-600" /></div>
                <div>
                  <h2 className="text-lg font-black text-black leading-tight flex items-center gap-2">{selectedTicket.userName || 'Pelanggan'} <span className="bg-black text-white text-[8px] px-2 py-0.5 rounded-full font-bold uppercase tracking-widest">{selectedTicket.status}</span></h2>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest flex items-center gap-1 font-mono" title={`Dibuat: ${getFullDate(selectedTicket.createdAt)}`}><Pin size={10}/> {selectedTicket.id}</span>
                    <span className="text-gray-300">•</span>
                    <span className="text-[10px] font-bold text-blue-600 uppercase tracking-widest bg-blue-50 px-2 py-0.5 rounded">{selectedTicket.productName}</span>
                    {selectedTicket.location && (
                      <>
                        <span className="text-gray-300">•</span>
                        <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-widest bg-emerald-50 px-2 py-0.5 rounded">📍 {getStoreName(selectedTicket.location)}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {selectedTicket.userEmail && (
                  <button onClick={handleResendEmail} title="Kirim ulang email notifikasi status ke pelanggan" className="flex items-center gap-2 bg-gray-50 hover:bg-gray-100 border border-gray-200 px-3.5 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest text-gray-600 transition">
                    <Send size={14}/> <span className="hidden sm:inline">Kirim Ulang Email</span>
                  </button>
                )}
                <button onClick={() => setShowInfoPanel(true)} className="flex items-center gap-2 bg-gray-50 hover:bg-gray-100 border border-gray-200 px-3.5 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest text-gray-600 transition">
                  <HelpCircle size={14}/> <span className="hidden sm:inline">Info & Aksi</span>
                </button>
              </div>
            </div>

            <div className="flex-1 flex overflow-hidden">
               <div className="flex-1 flex flex-col overflow-hidden">
                  <div className="bg-white/60 backdrop-blur-md border-b border-gray-100 p-2 flex justify-center gap-2 shrink-0">
                    {!isTechnician && (
                      <button onClick={() => setChatTab('customer')} className={`px-6 py-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest transition flex items-center gap-2 ${chatTab === 'customer' ? 'bg-black text-white ' : 'text-gray-500 hover:bg-gray-100'}`}><Headphones size={14}/> Pelanggan</button>
                    )}
                    <button onClick={() => setChatTab('internal')} className={`px-6 py-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest transition flex items-center gap-2 ${chatTab === 'internal' ? 'bg-indigo-600 text-white ' : 'text-gray-500 hover:bg-gray-100'}`}><Wrench size={14}/> Catatan Teknisi</button>
                    <button onClick={() => setChatTab('logs')} className={`px-6 py-2.5 rounded-full text-[10px] font-extrabold uppercase tracking-widest transition flex items-center gap-2 ${chatTab === 'logs' ? 'bg-gray-200 text-black ' : 'text-gray-500 hover:bg-gray-100'}`}><Activity size={14}/> Logs Sistem</button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-5 lg:p-8 space-y-6 custom-scrollbar bg-slate-50/50" ref={scrollRef}>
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
                                        <div className="flex items-center gap-2 bg-black/10 p-3 rounded-xl">
                                          <Paperclip size={16} className="opacity-70"/>
                                          <a href={msg.fileUrl || msg.imageUrl || msg.image} target="_blank" rel="noopener noreferrer" className="font-bold text-xs hover:underline line-clamp-1">
                                            {msg.fileName || 'Lampiran File/Gambar'}
                                          </a>
                                        </div>
                                        {(msg.fileType?.startsWith('image/') || msg.imageUrl || msg.image || String(msg.fileUrl || '').match(/\.(jpeg|jpg|gif|png|webp)($|\?)/i)) && (
                                          <img src={msg.fileUrl || msg.imageUrl || msg.image} alt="attachment" className="max-w-[200px] max-h-[200px] object-cover rounded-xl mt-2 border border-white/20" />
                                        )}
                                      </div>
                                    ) : (msg.text)}
                                 </div>
                                 {isMe && !msg.deleted && !msg.fileUrl && !msg.imageUrl && !msg.image && (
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

                  <div className="p-5 bg-white border-t border-gray-100 shrink-0">
                    {chatTab === 'logs' ? (
                      <div className="text-center py-4 bg-gray-50 rounded-2xl border border-gray-100"><p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Logs sistem tidak dapat dibalas</p></div>
                    ) : (
                      <div className="flex items-end gap-3 relative">
                        <button type="button" onClick={() => fileInputRef.current?.click()} className="w-12 h-12 rounded-full bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-500 hover:bg-gray-100 hover:text-black transition shrink-0"><Paperclip size={18} /></button>
                        <input type="file" ref={fileInputRef} onChange={handleFileUpload} className="hidden" accept="image/*,.pdf,.doc,.docx" />
                        
                        <textarea 
                          rows={2}
                          value={newMessage} 
                          onChange={handleMessageChange} 
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              if(newMessage.trim()) handleSendMessage(e);
                            }
                          }}
                          placeholder={chatTab === 'internal' ? "Ketik pesan ke teknisi... (Shift+Enter untuk baris baru)" : "Ketik pesan ke pelanggan... (Coba ketik /halo )"} 
                          className="w-full px-5 py-3.5 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black focus:bg-white focus:ring-4 focus:ring-black/5 transition resize-none custom-scrollbar"
                        />

                        <button onClick={handleSendMessage} disabled={!newMessage.trim() && !isUploading} className={`w-12 h-12 rounded-full flex items-center justify-center text-white transition shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${chatTab === 'internal' ? 'bg-indigo-600 hover:bg-indigo-700' : 'bg-black hover:bg-gray-800'}`}>
                          {isUploading ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : <Send size={18} className="-ml-1" />}
                        </button>
                      </div>
                    )}
                  </div>
               </div>

               {/* KANAN: DRAWER BANTUAN & AKSI (DIKIRIM ADMIN) — dipanggil lewat tombol "Info & Aksi", bukan permanen makan tempat */}
               {showInfoPanel && (
                 <div className="fixed inset-0 z-[110] flex justify-end" onClick={() => setShowInfoPanel(false)}>
                    <div className="absolute inset-0 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"></div>
                    <div onClick={(e) => e.stopPropagation()} className="relative w-full sm:w-96 max-w-full bg-white h-full shadow-2xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-right-full duration-200">
                       <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100 shrink-0">
                          <h3 className="text-[11px] font-black uppercase tracking-widest text-gray-400 flex items-center gap-2"><HelpCircle size={14}/> Info Perangkat & Keluhan</h3>
                          <button onClick={() => setShowInfoPanel(false)} className="text-gray-400 hover:text-black transition"><X size={18}/></button>
                       </div>
                       <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
                     <div className="bg-gray-50 border border-gray-100 rounded-xl p-4">
                       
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

                       {selectedTicket.serialNumber && selectedTicket.serialNumber !== '-' && (
                         <div className="mb-4 pb-4 border-b border-gray-200">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Serial Number (SN)</p>
                            <p className="text-xs font-black text-black tracking-widest font-mono">{selectedTicket.serialNumber}</p>
                         </div>
                       )}

                       {!isTechnician && (
                         <div className="mb-4 pb-4 border-b border-gray-200">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-2">Invoice</p>
                            <div className="flex gap-2">
                               <button onClick={handleDownloadInvoice} className="flex-1 bg-white border border-gray-200 text-gray-700 py-2.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:border-black hover:text-black transition flex items-center justify-center gap-1.5"><FileText size={12}/> Download</button>
                               <button onClick={handleSendInvoiceEmail} className="flex-1 bg-black text-white py-2.5 rounded-xl text-[9px] font-bold uppercase tracking-widest hover:bg-gray-800 transition flex items-center justify-center gap-1.5"><Send size={12}/> Kirim Invoice</button>
                            </div>
                         </div>
                       )}

                       {!isTechnician && !['Closed', 'Cancelled'].includes(selectedTicket.status) && (
                         <div className="mb-4 pb-4 border-b border-gray-200 flex items-center justify-between">
                            <div>
                               <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Prioritas</p>
                               <p className="text-xs font-bold text-gray-500">Bypass antrean FIFO, badge 🔥 di kartu</p>
                            </div>
                            <button
                              onClick={handleTogglePriority}
                              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${selectedTicket.isPriority ? 'bg-red-500' : 'bg-gray-200'}`}
                              title={selectedTicket.isPriority ? 'Cabut tanda Prioritas' : 'Tandai Prioritas'}
                            >
                              <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${selectedTicket.isPriority ? 'translate-x-5' : ''}`}/>
                            </button>
                         </div>
                       )}

                       <div className="mb-4 pb-4 border-b border-gray-200">
                          <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Tiket Dibuat Pada</p>
                          <p className="text-xs font-bold text-black">{getFullDate(selectedTicket.createdAt)}</p>
                       </div>

                       {/* GARANSI UNTUK ADMIN */}
                       {!isTechnician && selectedTicket.warrantyStatus === 'Pending' && (
                         <div className="mt-4 pt-4 border-t border-gray-200">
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
                       
                       <div className="mb-4 pb-4 border-b border-gray-200">
                          <div className="flex items-center justify-between mb-1">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Info Pelanggan</p>
                            {!editingCustomerInfo && (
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

                       {selectedTicket.location && (
                         <div className="mb-4 pb-4 border-b border-gray-200">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Cabang Asal (Walk-In)</p>
                            <p className="text-xs font-bold text-black">📍 {getStoreName(selectedTicket.location)}</p>
                         </div>
                       )}

                       {selectedTicket.kelengkapan && (
                         <div className="mb-4 pb-4 border-b border-gray-200">
                            <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest mb-1">Kelengkapan yang Disertakan</p>
                            <p className="text-xs font-bold text-black">{selectedTicket.kelengkapan}</p>
                         </div>
                       )}

                       <div className="flex items-center justify-between mb-1">
                         <p className="text-[9px] font-extrabold text-gray-400 uppercase tracking-widest">Deskripsi Keluhan:</p>
                         {!editingIssue && (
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

                       {(selectedTicket.techNotes || editingTechNotes) && (
                         <div className="mt-4 pt-4 border-t border-gray-200">
                           <div className="flex items-center justify-between mb-1.5">
                             <p className="text-[9px] font-extrabold text-indigo-500 uppercase tracking-widest">Diagnosa Teknisi:</p>
                             {!editingTechNotes && !isTechnician && (
                               <button
                                 onClick={() => { setTechNotesDraft(selectedTicket.techNotes || ''); setEditingTechNotes(true); }}
                                 className="text-gray-400 hover:text-black transition"
                                 title="Sempurnakan bahasa diagnosa sebelum invoice"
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
                                 placeholder="Rapikan bahasa diagnosa teknisi di sini..."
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
                           ) : (
                             <p className="text-xs font-semibold text-indigo-900 leading-relaxed italic">"{selectedTicket.techNotes}"</p>
                           )}
                         </div>
                       )}

                       {/* ---> TOMBOL AKSI PEMBATALAN (SAAT PELANGGAN TOLAK HARGA) <--- */}
                       {selectedTicket.status === 'Waiting Cancel' && !isTechnician && (
                         <div className="mt-4 pt-4 border-t border-gray-200">
                             <p className="text-[9px] font-extrabold text-red-500 uppercase tracking-widest mb-2">Aksi Pembatalan (Tolak Harga):</p>
                             <div className="flex flex-col gap-2">
                                <button onClick={() => handleRetractCostProposal(selectedTicket)} className="w-full bg-orange-50 text-orange-600 border-2 border-orange-200 py-2.5 rounded-xl text-[10px] font-bold uppercase hover:bg-orange-100 transition flex items-center justify-center gap-2">
                                   <RotateCcw size={14}/> Tarik Pengajuan Harga (Salah Harga)
                                </button>
                                <button onClick={() => setCancelModal({isOpen: true, fee: '150000'})} className="w-full bg-red-600 text-white py-2.5 rounded-xl text-[10px] font-bold uppercase hover:bg-red-700 transition">
                                   Tagih Cancel Fee
                                </button>
                                <button onClick={() => setConfirmModal({isOpen: true, action: 'Ready to Pickup', title: 'Batal Gratis (Pickup)', message: 'Batalkan tanpa biaya dan atur untuk Pick up / Kirim kembali?', autoMessage: '✅ Tiket dibatalkan tanpa biaya. Perangkat Anda siap untuk diambil atau dikoordinasikan untuk pengiriman kembali.'})} className="w-full bg-orange-500 text-white py-2.5 rounded-xl text-[10px] font-bold uppercase hover:bg-orange-600 transition flex items-center justify-center gap-2">
                                   <Package size={14}/> Batal Gratis (Pickup)
                                </button>
                             </div>
                         </div>
                       )}

                       {/* ---> TOMBOL KONFIRMASI BAYAR CANCEL (UBAH KE READY TO PICKUP) <--- */}
                       {selectedTicket.status === 'Cancelled - Pending Payment' && !isTechnician && (
                         <div className="mt-4 pt-4 border-t border-gray-200">
                             <button onClick={() => setConfirmModal({isOpen: true, action: 'Ready to Pickup', title: 'Konfirmasi Bayar', message: 'Konfirmasi bukti transfer dari pelanggan valid? Tiket akan dipindah ke status Ready to Pickup.', autoMessage: '✅ Pembayaran Cancel Fee terkonfirmasi. Perangkat Anda sekarang siap untuk diambil atau dikoordinasikan untuk pengiriman kembali.'})} className="w-full bg-emerald-600 text-white py-3 rounded-xl text-[10px] font-bold uppercase hover:bg-emerald-700 transition flex justify-center items-center gap-2">
                                <CheckCircle2 size={14}/> Konfirmasi Bayar
                             </button>
                         </div>
                       )}

                       {/* ---> TOMBOL TUTUP TIKET (SAAT BARANG SUDAH DIAMBIL) <--- */}
                       {selectedTicket.status === 'Ready to Pickup' && !isTechnician && (
                         <div className="mt-4 pt-4 border-t border-gray-200">
                             <button onClick={() => setConfirmModal({isOpen: true, action: 'Closed', title: 'Tutup Tiket', message: 'Perangkat sudah diserahkan kembali ke pelanggan? Tutup tiket secara permanen dan masukkan ke Arsip.', autoMessage: '✅ Perangkat telah diserahkan kembali. Sesi tiket ini telah ditutup permanen. Terima kasih!'})} className="w-full bg-black text-white py-3 rounded-xl text-[10px] font-bold uppercase hover:bg-gray-800 transition flex justify-center items-center gap-2">
                                <Archive size={14}/> Tutup & Arsipkan
                             </button>
                         </div>
                       )}

                       <div className="mt-4 pt-4 border-t border-gray-200">
                          <p className="text-[9px] font-extrabold text-blue-500 uppercase tracking-widest mb-2">Aksi Cepat (Flow):</p>
                          {renderKanbanActions()}
                       </div>

                     </div>
                       </div>
                    </div>
                 </div>
               )}
            </div>
          </>
        )}
      </div>
    </div>


  );
}