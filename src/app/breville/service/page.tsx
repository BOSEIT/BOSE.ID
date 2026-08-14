"use client";

import React, { useState, useEffect, useRef, Suspense } from 'react';
import { db, auth, storage } from '@/lib/firebase';
import { collection, doc, setDoc, getDocs, query, where, serverTimestamp, onSnapshot, orderBy, addDoc, getDoc } from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { onAuthStateChanged, signInAnonymously, updateProfile } from 'firebase/auth';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search, ShieldCheck, Send, Paperclip, ChevronLeft, Clock, Map, ArrowLeft, ArrowRight, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import toast, { Toaster } from 'react-hot-toast';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import { PremiumAlert } from '@/lib/premiumAlert';
import CostApprovalPopup from '@/components/CostApprovalPopup';
import { useChatFocusStore } from '@/store/chatFocus';

function BrevilleServiceContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'track' | 'request'>('request'); // Default ke Request
  
  const [trackPin, setTrackPin] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form Data & Master Products
  const [formData, setFormData] = useState({ name: '', email: '', phone: '', product: '', issue: '', kelengkapan: '' });
  // Unit yang udah "di-antre" lewat "+ Tambah Unit Lain" — formData di atas selalu
  // representasiin unit yang LAGI diisi sekarang (belum masuk antrean).
  const [units, setUnits] = useState<{ product: string; issue: string; kelengkapan: string }[]>([]);
  const [brevilleProducts, setBrevilleProducts] = useState<any[]>([]);

  // Chat Room States
  const [chatTicket, setChatTicket] = useState<any>(null);
  // Non-null begitu PIN/hasil create nunjuk ke lebih dari 1 tiket sekaligus (pengajuan
  // banyak barang) — tampilin grid kartu, bukan kartu tunggal.
  const [batchTickets, setBatchTickets] = useState<any[] | null>(null);
  // Setelah PIN ketemu, tiketnya ditaruh dulu sebagai kartu dashboard (kayak Service
  // Center di /account) — bukan langsung nyemplung ke ruang chat. Tiket yang baru
  // dibuat dari form tetap langsung ke chat (showChat: true), biar nggak ganggu alur
  // yang udah biasa dipakai pas baru submit keluhan.
  const [showChat, setShowChat] = useState(true);
  const [messages, setMessages] = useState<any[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  // Toggle manual "toko lagi tutup" dari System Settings — dibaca live.
  const [autoReplySettings, setAutoReplySettings] = useState<{ enabled: boolean; text: string }>({ enabled: false, text: '' });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Sembunyiin LiveChatWidget global selagi customer lagi aktif di ruang chat
  // servis — biar nggak numpuk. Nav bar atas juga disembunyiin (lihat JSX di
  // bawah), tombol back di header chat udah cukup buat balik.
  useEffect(() => {
    useChatFocusStore.getState().setChatFocused(!!chatTicket && showChat);
    return () => useChatFocusStore.getState().setChatFocused(false);
  }, [chatTicket, showChat]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        try {
          const userDoc = await getDoc(doc(db, "users", currentUser.uid));
          if (userDoc.exists()) {
            const data = userDoc.data();
            setFormData(prev => ({
              ...prev,
              name: data.fullName || data.firstName || '',
              email: currentUser.email || '',
              phone: data.mobile || ''
            }));
          }
        } catch (error) {
          console.error("Gagal load profile:", error);
        }
      }
      setLoading(false);
    });

    // Tarik master produk Breville dari warehouse (service_products)
    const fetchBrevilleProducts = async () => {
      try {
        const q = query(collection(db, "service_products"), where("brand", "==", "Breville"));
        const snap = await getDocs(q);
        const list = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));
        list.sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''));
        setBrevilleProducts(list);
      } catch (err) {
        console.warn("Gagal tarik produk Breville", err);
      }
    };
    fetchBrevilleProducts();

    const unsubSettings = onSnapshot(doc(db, "settings", "general"), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setAutoReplySettings({ enabled: !!data.autoReplyEnabled, text: data.holidayAutoReply || '' });
      }
    }, () => {});

    return () => { unsub(); unsubSettings(); };
  }, []);

  useEffect(() => {
    if (!chatTicket?.id) return;
    const q = query(collection(db, `tickets/${chatTicket.id}/messages`), orderBy("createdAt", "asc"));
    const unsub = onSnapshot(q, (snap) => {
      setMessages(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      setTimeout(() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' }), 100);
    }, () => {});
    return () => unsub();
  }, [chatTicket?.id]);

  // chatTicket sebelumnya cuma di-fetch sekali (getDoc) — nggak pernah update live,
  // jadi kalau CS ngajuin harga pas customer lagi buka chat, dia nggak bakal tau
  // sampe refresh manual. Dengerin live biar popup persetujuan biaya bisa otomatis muncul.
  useEffect(() => {
    if (!chatTicket?.id) return;
    const unsub = onSnapshot(doc(db, "tickets", chatTicket.id), (snap) => {
      if (snap.exists()) setChatTicket((prev: any) => (prev ? { id: snap.id, ...snap.data() } : prev));
    }, () => {});
    return () => unsub();
  }, [chatTicket?.id]);

  const generateBrevilleTicketId = () => {
    const today = new Date();
    const dateString = `${String(today.getDate()).padStart(2, '0')}${String(today.getMonth() + 1).padStart(2, '0')}${today.getFullYear()}`;
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    return `BREVILLE${dateString}-${randomSuffix}`;
  };

  // Satu PIN dipakai bareng buat SEMUA unit dalam satu pengajuan (batch).
  const generatePin = () => Math.floor(100000 + Math.random() * 900000).toString();

  const handleAddAnotherUnit = () => {
    if (!formData.product) return toast.error("Pilih produk dulu!");
    if (!formData.issue.trim()) return toast.error("Isi kendala/kerusakan dulu!");
    setUnits(prev => [...prev, { product: formData.product, issue: formData.issue, kelengkapan: formData.kelengkapan }]);
    setFormData(prev => ({ ...prev, product: '', issue: '', kelengkapan: '' }));
    toast.success("Unit ditambahkan ke antrean.");
  };

  const handleRemoveQueuedUnit = (index: number) => {
    setUnits(prev => prev.filter((_, i) => i !== index));
  };

  const handleTrack = async () => {
    if (trackPin.length !== 6) return toast.error("Masukkan PIN 6 digit!");
    setIsSearching(true);
    try {
      const res = await fetch('/api/service/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'pin', value: trackPin }),
      });
      const data = await res.json();
      if (!res.ok || !data.tickets || data.tickets.length === 0) {
        toast.error("PIN tidak valid atau tiket tidak ditemukan!");
        return;
      }
      if (data.tickets.length === 1) {
        const docSnap = await getDoc(doc(db, "tickets", data.tickets[0].id));
        if (docSnap.exists()) {
          setChatTicket({ id: docSnap.id, ...docSnap.data() });
          setShowChat(false);
        } else {
          toast.error("PIN tidak valid atau tiket tidak ditemukan!");
        }
      } else {
        setBatchTickets(data.tickets);
      }
    } catch (error) {
      toast.error("Terjadi kesalahan sistem.");
    } finally {
      setIsSearching(false);
    }
  };

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Guest diperbolehkan — sama kayak /service (Bose), nggak perlu udah punya akun.
    if (!formData.name || !formData.email || !formData.phone || !formData.product || !formData.issue) return toast.error("Lengkapi form terlebih dahulu!");

    setIsSubmitting(true);
    const toastId = toast.loading("Memproses pengajuan...");

    try {
      let currentUser = user;
      if (!currentUser) {
        const userCredential = await signInAnonymously(auth);
        currentUser = userCredential.user;
        await updateProfile(currentUser, { displayName: formData.name });
        setUser(currentUser);
      }

      // Semua unit yang di-antre + unit yang lagi diisi sekarang — jadi tiket TERPISAH
      // per unit, tapi berbagi 1 PIN & batchId biar cukup lacak sekali buat lihat semuanya.
      const allUnits = [...units, { product: formData.product, issue: formData.issue, kelengkapan: formData.kelengkapan }];
      const pin = generatePin();
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const createdTickets: { id: string; productName: string }[] = [];

      for (const unit of allUnits) {
        const customId = generateBrevilleTicketId();

        // 1. BUAT TIKET BREVILLE
        await setDoc(doc(db, "tickets", customId), {
          userId: currentUser.uid,
          userName: formData.name,
          userEmail: formData.email.toLowerCase(),
          phone: formData.phone,
          productName: unit.product,
          serialNumber: 'NO-SN', // SN Diabaikan
          issueSummary: unit.issue,
          kelengkapan: unit.kelengkapan,
          brand: 'Breville',
          trackingPin: pin,
          batchId,
          status: 'Consultation',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          unreadAdmin: true,
          unreadCustomer: false,
          totalCost: 0,
          lastMessage: "Pendaftaran Layanan Perbaikan"
        });

        // 2. AUTO-VAULT LOGIC (Cek & Masukkan ke My Devices jika belum ada)
        const qCheckUnit = query(collection(db, "customer_units"), where("userId", "==", currentUser.uid), where("productName", "==", unit.product));
        const snapCheck = await getDocs(qCheckUnit);

        if (snapCheck.empty) {
          await addDoc(collection(db, "customer_units"), {
            userId: currentUser.uid,
            productName: unit.product,
            brand: 'Breville',
            sn: 'NO-SN',
            createdAt: serverTimestamp()
          });
        }

        // 3. PESAN SISTEM AWAL
        await addDoc(collection(db, `tickets/${customId}/messages`), {
          text: `Halo ${formData.name}! Layanan Breville Care telah menerima pengajuan untuk produk ${unit.product} Anda.\n\nSilakan detailkan keluhan Anda di sini. Tim teknisi kami akan segera merespon.`,
          senderId: 'system', senderName: 'Breville Care', isSystem: true, createdAt: serverTimestamp()
        });

        createdTickets.push({ id: customId, productName: unit.product });
      }

      toast.success("Permintaan berhasil diajukan!", { id: toastId });
      setUnits([]);

      if (createdTickets.length === 1) {
        await PremiumAlert.fire({
          title: 'Tiket Berhasil Dibuat!',
          html: `ID Tiket: <b>${createdTickets[0].id}</b><br>PIN Tracking: <b style="font-size:24px; letter-spacing:4px;">${pin}</b><br><br><small>Simpan PIN ini untuk melacak status servis Anda kapan saja.</small>`,
          icon: 'success',
        });
        setChatTicket({ id: createdTickets[0].id, trackingPin: pin, status: 'Consultation', productName: createdTickets[0].productName });
        setShowChat(true);
      } else {
        const listHtml = createdTickets.map(t => `<div style="font-size:11px; font-weight:700; margin-top:4px;">${t.id} — ${t.productName}</div>`).join('');
        await PremiumAlert.fire({
          title: `${createdTickets.length} Tiket Berhasil Dibuat!`,
          html: `PIN Tracking (berlaku buat semua unit): <b style="font-size:24px; letter-spacing:4px;">${pin}</b><br><br>${listHtml}<br><br><small>Simpan PIN ini untuk melacak status servis Anda kapan saja.</small>`,
          icon: 'success',
        });
        setBatchTickets(createdTickets.map(t => ({ ...t, status: 'Consultation' })));
      }

    } catch (error: any) {
      toast.error(`Gagal membuat tiket: ${error.message}`, { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Sebelumnya Breville SAMA SEKALI nggak punya cara buat customer approve/reject
  // penawaran harga — CS bisa ngajuin tagihan tapi customer nggak pernah lihat
  // popup-nya. Field costStatus/status udah ditulis sendiri oleh <CostApprovalPopup>.
  const handleCostApproved = async () => {
    await addDoc(collection(db, `tickets/${chatTicket.id}/logs`), {
      text: `Pelanggan MENYETUJUI biaya perbaikan. Status pindah ke Waiting Sparepart.`, createdAt: serverTimestamp()
    });
    await addDoc(collection(db, `tickets/${chatTicket.id}/messages`), {
      text: "✅ Pelanggan telah menyetujui biaya perbaikan. Teknisi akan melanjutkan proses perbaikan.",
      senderId: 'system', senderName: 'Breville Care', isSystem: true, createdAt: serverTimestamp()
    });
    PremiumAlert.fire({ title: 'Disetujui', text: 'Terima kasih, perbaikan akan dilanjutkan.', icon: 'success' });
  };

  const handleCostRejected = async () => {
    await addDoc(collection(db, `tickets/${chatTicket.id}/logs`), {
      text: `Pelanggan MENOLAK penawaran biaya. Menunggu admin memproses pembatalan.`, createdAt: serverTimestamp()
    });
    await addDoc(collection(db, `tickets/${chatTicket.id}/messages`), {
      text: "⚠️ Anda menolak penawaran biaya perbaikan. Menunggu admin meninjau pembatalan tiket.",
      senderId: 'system', senderName: 'Breville Care', isSystem: true, createdAt: serverTimestamp()
    });
    PremiumAlert.fire({ title: 'Ditolak', text: 'Tiket diteruskan ke tim untuk dibatalkan.', icon: 'info' });
  };

  const handleSendMessage = async (e: React.FormEvent | null) => {
    if (e) e.preventDefault();
    if (!newMessage.trim()) return;

    try {
      await addDoc(collection(db, `tickets/${chatTicket.id}/messages`), {
        text: newMessage.trim(),
        senderId: user?.uid || 'guest',
        senderName: formData.name || 'Kustomer',
        isAdmin: false,
        createdAt: serverTimestamp()
      });
      setNewMessage('');

      // Auto-Reply toko lagi tutup — cuma sekali per "sesi nunggu", jangan spam tiap
      // pesan pelanggan. Skip kalau pesan TERAKHIR di chat ini udah auto-reply yang sama.
      if (autoReplySettings.enabled && autoReplySettings.text.trim()) {
        const lastMsg = messages[messages.length - 1];
        const alreadyReplied = lastMsg?.isSystem && lastMsg?.text === autoReplySettings.text;
        if (!alreadyReplied) {
          await addDoc(collection(db, `tickets/${chatTicket.id}/messages`), {
            text: autoReplySettings.text,
            senderId: 'system',
            senderName: 'Auto-Reply',
            isSystem: true,
            createdAt: serverTimestamp()
          });
        }
      }
    } catch (error) {
      toast.error("Gagal mengirim pesan.");
    }
  };

  if (loading) return <div className="min-h-screen bg-white flex items-center justify-center text-[#0F4C33] font-bold tracking-[0.2em] text-xs uppercase">Memuat Breville Care...</div>;

  return (
    <div className="min-h-screen bg-white flex flex-col font-sans text-black relative overflow-hidden">
      <Toaster position="top-center" />

      {chatTicket && (chatTicket.costStatus === 'Awaiting Approval' || chatTicket.status === 'Waiting Approval') && (
        <CostApprovalPopup ticketId={chatTicket.id} ticket={chatTicket} onApproved={handleCostApproved} onRejected={handleCostRejected} />
      )}

      {/* Top Nav Bar — disembunyiin selama chat aktif biar lebih lega, tombol back di header chat sudah cukup buat balik */}
      {(!chatTicket || !showChat) && (
        <nav className="relative z-20 flex items-center justify-between px-6 md:px-12 py-6 border-b border-black/[0.06] bg-white/95 backdrop-blur-sm shrink-0">
          <Link href="/" className="flex items-center gap-2 text-neutral-400 hover:text-black transition-colors text-[10px] font-bold uppercase tracking-[0.2em]">
            <ArrowLeft size={13} /> Bose Indonesia
          </Link>
          <div className="flex items-center">
            <Image src="/favicon-breville.png" alt="Breville" width={110} height={28} className="h-4 sm:h-[18px] w-auto object-contain" />
          </div>
          <Link href="/service" className="text-[10px] font-bold uppercase tracking-[0.2em] text-neutral-400 hover:text-black transition-colors hidden sm:block">
            Service Center
          </Link>
        </nav>
      )}

      <main className="flex-grow flex flex-col items-center py-12 md:py-20 px-4 md:px-0 relative z-10">

        {batchTickets ? (
          // DASHBOARD BATCH — 1 PIN nunjuk ke banyak tiket (pengajuan banyak barang
          // sekaligus). Guest nggak perlu daftar akun buat lihat semuanya.
          <div className="w-full max-w-2xl animate-in fade-in zoom-in-95 duration-300">
            <button onClick={() => setBatchTickets(null)} className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-neutral-400 hover:text-black transition-colors mb-6">
              <ArrowLeft size={13} /> Lacak Tiket Lain
            </button>
            <h3 className="text-lg font-black uppercase tracking-widest text-black mb-1">{batchTickets.length} Unit Servis Anda</h3>
            <p className="text-[11px] font-medium text-neutral-500 mb-6">Pilih salah satu unit untuk membuka ruang konsultasinya.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {batchTickets.map((t: any) => (
                <div
                  key={t.id}
                  onClick={async () => {
                    const docSnap = await getDoc(doc(db, "tickets", t.id));
                    if (docSnap.exists()) {
                      setChatTicket({ id: docSnap.id, ...docSnap.data() });
                      setBatchTickets(null);
                      setShowChat(true);
                    }
                  }}
                  className="relative bg-black rounded-tl-[10px] rounded-br-[10px] rounded-tr-[16%] rounded-bl-[16%] p-6 overflow-hidden group cursor-pointer shadow-[0_30px_80px_-30px_rgba(0,0,0,0.4)] hover:shadow-[0_40px_100px_-30px_rgba(0,0,0,0.5)] transition-all duration-500 ring-1 ring-white/[0.06]"
                >
                  <div className="absolute -top-16 -right-16 w-40 h-40 bg-[#3FA873]/10 rounded-full blur-3xl group-hover:bg-[#3FA873]/20 transition-colors pointer-events-none"></div>
                  <div className="flex justify-between items-start mb-5 relative z-10">
                    <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/10">
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#3FA873] opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-[#3FA873]"></span>
                      </span>
                      <span className="text-[9px] text-white font-bold uppercase tracking-widest">{t.status}</span>
                    </div>
                    <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white backdrop-blur-md border border-white/20 group-hover:bg-white group-hover:text-black transition-all shrink-0">
                      <ArrowRight size={14} />
                    </div>
                  </div>
                  <h3 className="text-lg font-black text-white tracking-tighter mb-1 line-clamp-1 relative z-10">{t.productName}</h3>
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest font-mono relative z-10">ID: {t.id}</p>
                </div>
              ))}
            </div>
          </div>
        ) : chatTicket && !showChat ? (
          // DASHBOARD — kartu ringkasan tiket abis PIN ketemu, sebelum masuk ruang chat
          // (gaya sama kayak "Active Services" di /account punya Bose).
          <div className="w-full max-w-md animate-in fade-in zoom-in-95 duration-300">
            <button onClick={() => setChatTicket(null)} className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-neutral-400 hover:text-black transition-colors mb-6">
              <ArrowLeft size={13} /> Lacak Tiket Lain
            </button>

            <div
              onClick={() => setShowChat(true)}
              className="relative bg-black rounded-tl-[10px] rounded-br-[10px] rounded-tr-[18%] rounded-bl-[18%] p-7 md:p-9 overflow-hidden group cursor-pointer shadow-[0_40px_100px_-30px_rgba(0,0,0,0.4)] hover:shadow-[0_50px_120px_-30px_rgba(0,0,0,0.5)] transition-all duration-500 ring-1 ring-white/[0.06]"
            >
              <div className="absolute -top-20 -right-20 w-56 h-56 bg-[#3FA873]/10 rounded-full blur-3xl group-hover:bg-[#3FA873]/20 transition-colors pointer-events-none"></div>

              <div className="flex justify-between items-start mb-8 relative z-10">
                <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/10">
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#3FA873] opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-[#3FA873]"></span>
                  </span>
                  <span className="text-[9px] text-white font-bold uppercase tracking-widest">{chatTicket.status}</span>
                </div>
                <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-white backdrop-blur-md border border-white/20 group-hover:bg-white group-hover:text-black transition-all">
                  <ArrowRight size={16} />
                </div>
              </div>

              <div className="relative z-10">
                <Image src="/favicon-breville.png" alt="Breville" width={90} height={22} className="h-3 w-auto object-contain brightness-0 invert mb-4" />
                <h3 className="text-xl md:text-2xl font-black text-white tracking-tighter mb-1 line-clamp-1">{chatTicket.productName}</h3>
                <p className="text-[11px] text-neutral-400 font-bold uppercase tracking-widest font-mono">ID: {chatTicket.id}</p>
              </div>

              <div className="mt-8 pt-5 border-t border-white/10 flex justify-between items-end relative z-10">
                <div>
                  <p className="text-[9px] text-neutral-500 font-bold uppercase tracking-widest mb-1">Last Update</p>
                  <p className="text-[11px] text-white font-bold">{chatTicket.updatedAt ? new Date(chatTicket.updatedAt.toDate ? chatTicket.updatedAt.toDate() : chatTicket.updatedAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Baru saja'}</p>
                </div>
                {chatTicket.unreadCustomer && (
                  <span className="bg-red-500 text-white text-[9px] px-2.5 py-1 rounded-md font-bold uppercase tracking-widest animate-pulse">Pesan Baru</span>
                )}
              </div>
            </div>

            <button onClick={() => setShowChat(true)} className="w-full mt-4 bg-white border border-black/[0.08] text-black py-4 rounded-full font-bold text-[11px] uppercase tracking-[0.2em] hover:bg-black hover:text-white transition-all shadow-sm flex items-center justify-center gap-2.5">
              <MessageCircle size={15} /> Buka Percakapan
            </button>
          </div>
        ) : chatTicket ? (
          <div className="w-full max-w-4xl bg-white border border-black/[0.08] rounded-tl-[8px] rounded-br-[8px] rounded-tr-[12%] rounded-bl-[12%] shadow-[0_40px_100px_-30px_rgba(0,0,0,0.25)] overflow-hidden flex flex-col h-[85dvh] animate-in zoom-in-95">
            {/* Header Chat Breville */}
            <div className="px-7 md:px-10 py-7 md:py-8 bg-black flex justify-between items-center z-10 shrink-0">
              <div className="flex items-center gap-4">
                <button onClick={() => setShowChat(false)} className="w-10 h-10 rounded-full border border-white/15 flex items-center justify-center text-white/70 hover:bg-white/10 hover:text-white transition"><ChevronLeft size={18}/></button>
                <div>
                  <Image src="/favicon-breville.png" alt="Breville" width={100} height={25} className="h-3.5 w-auto object-contain brightness-0 invert" />
                  <div className="flex items-center gap-2 mt-2">
                    <span className="w-1 h-1 rounded-full bg-[#3FA873]"></span>
                    <span className="text-[10px] font-mono font-bold text-neutral-400 tracking-widest">{chatTicket.id.slice(0,14)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Chat Area */}
            <div className="flex-1 overflow-y-auto p-7 md:p-10 space-y-7 custom-scrollbar bg-white" ref={scrollRef}>
              {messages.map((msg, index) => {
                const isMe = msg.senderId === user?.uid || (!msg.isAdmin && !msg.isSystem);
                if (msg.isSystem) return (
                  <div key={msg.id} className="flex justify-center my-6">
                    <div className="text-[10px] font-bold text-[#0F4C33] tracking-widest text-center border-t border-b border-[#0F4C33]/15 py-2 px-6">
                      {msg.text}
                    </div>
                  </div>
                );
                return (
                  <div key={msg.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                    <span className="text-[9px] font-bold text-neutral-400 uppercase tracking-widest mb-2 px-1">{msg.senderName}</span>
                    <div className={`px-5 py-4 text-[13px] md:text-sm whitespace-pre-wrap leading-relaxed max-w-[85%] ${isMe ? 'bg-black text-white rounded-tl-2xl rounded-bl-2xl rounded-tr-md rounded-br-2xl' : 'bg-neutral-50 text-black border border-black/[0.06] rounded-tr-2xl rounded-br-2xl rounded-tl-md rounded-bl-2xl'}`}>
                      {msg.text}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Input Chat */}
            <div className="px-7 md:px-10 py-6 bg-white border-t border-black/[0.06] flex items-end gap-4 shrink-0">
              <textarea
                rows={1} value={newMessage} onChange={(e) => setNewMessage(e.target.value)}
                placeholder="Ketik balasan..."
                className="w-full bg-transparent border-b border-black/15 pb-2.5 text-sm font-medium focus:outline-none focus:border-[#0F4C33] text-black placeholder-neutral-400 resize-none"
              />
              <button onClick={handleSendMessage} className="w-11 h-11 rounded-full bg-black flex items-center justify-center text-white hover:bg-[#0F4C33] transition shrink-0">
                 <Send size={16} className="-ml-0.5" />
              </button>
            </div>
          </div>
        ) : (

          <div className="w-full max-w-3xl flex flex-col animate-in fade-in duration-500">
            {/* Hero */}
            <div className="bg-black rounded-tl-[10px] rounded-br-[10px] rounded-tr-[28%] rounded-bl-[28%] px-6 sm:px-12 md:px-16 py-14 sm:py-16 md:py-20 mb-6 sm:mb-8 text-center relative overflow-hidden ring-1 ring-white/[0.06]">
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(15,76,51,0.5),transparent_60%)] pointer-events-none"></div>
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_right,rgba(63,168,115,0.15),transparent_55%)] pointer-events-none"></div>
              <div className="relative">
                <Image src="/favicon-breville.png" alt="Breville" width={220} height={54} className="h-7 sm:h-8 w-auto object-contain brightness-0 invert mx-auto mb-8" />
                <p className="text-[10px] sm:text-[11px] font-bold text-neutral-500 uppercase tracking-[0.3em] sm:tracking-[0.4em] mb-6">Concierge Service</p>
                <div className="w-10 h-px bg-[#3FA873] mx-auto mb-6"></div>
                <p className="text-[13px] sm:text-base text-neutral-400 font-medium max-w-md mx-auto leading-relaxed">Layanan perbaikan eksklusif untuk Coffee Machine, Cooking Appliances, dan Juicer & Blender Anda.</p>
              </div>
            </div>

            <div className="bg-white border border-black/[0.08] rounded-tl-[8px] rounded-br-[8px] rounded-tr-[16%] rounded-bl-[16%] overflow-hidden shadow-[0_40px_100px_-30px_rgba(0,0,0,0.2)]">
              <div className="flex border-b border-black/[0.06] px-6 sm:px-10 md:px-14 pt-2">
                <button onClick={() => setActiveTab('request')} className={`px-1 py-5 mr-10 text-xs font-bold uppercase tracking-[0.15em] transition-all border-b-2 -mb-px ${activeTab === 'request' ? 'text-black border-black' : 'text-neutral-300 border-transparent hover:text-neutral-500'}`}>Ajukan Servis</button>
                <button onClick={() => setActiveTab('track')} className={`px-1 py-5 text-xs font-bold uppercase tracking-[0.15em] transition-all border-b-2 -mb-px ${activeTab === 'track' ? 'text-black border-black' : 'text-neutral-300 border-transparent hover:text-neutral-500'}`}>Lacak Status</button>
              </div>

              <div className="p-6 sm:p-8 md:p-14">
                {activeTab === 'request' ? (
                  <form onSubmit={handleRequestSubmit} className="space-y-8">
                    {units.length > 0 && (
                      <div className="bg-[#0F4C33]/5 border border-[#0F4C33]/15 rounded-xl p-4 space-y-2">
                        <p className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em]">{units.length} Unit Siap Diajukan</p>
                        {units.map((u, i) => (
                          <div key={i} className="flex items-center justify-between bg-white rounded-lg px-3 py-2 border border-[#0F4C33]/10">
                            <span className="text-xs font-bold text-black line-clamp-1">{u.product}</span>
                            <button type="button" onClick={() => handleRemoveQueuedUnit(i)} className="text-[10px] font-bold text-red-400 hover:text-red-600 uppercase tracking-widest shrink-0 ml-2">Hapus</button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-8">
                      <div>
                        <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">Nama Lengkap</label>
                        <input required type="text" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-semibold outline-none focus:border-[#0F4C33] text-black transition" />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">Email</label>
                        <input required type="email" value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} placeholder="nama@email.com" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-semibold outline-none focus:border-[#0F4C33] text-black transition" />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">No. Telepon / WhatsApp</label>
                        <input required type="text" value={formData.phone} onChange={e => setFormData({...formData, phone: e.target.value.replace(/[^0-9]/g, '')})} placeholder="0812xxxxxxxx" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-semibold outline-none focus:border-[#0F4C33] text-black transition" />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">Pilih Produk</label>
                        <ServiceProductAutocomplete
                          required
                          products={brevilleProducts}
                          value={formData.product}
                          onChange={name => setFormData({ ...formData, product: name })}
                          placeholder="Ketik nama produk Breville..."
                          inputClassName="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-semibold outline-none focus:border-[#0F4C33] text-black transition"
                          dropdownClassName="absolute z-30 top-full left-0 right-0 mt-3 bg-white border border-black/[0.08] rounded-xl shadow-[0_20px_50px_-15px_rgba(0,0,0,0.2)] max-h-56 overflow-y-auto py-1"
                          itemClassName="w-full text-left px-4 py-2.5 text-sm font-semibold text-black hover:text-[#0F4C33] hover:bg-neutral-50 transition-colors"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">Kendala / Kerusakan</label>
                      <textarea required rows={3} value={formData.issue} onChange={e => setFormData({...formData, issue: e.target.value})} className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-medium outline-none focus:border-[#0F4C33] text-black transition resize-none"></textarea>
                    </div>

                    <div>
                      <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">Kelengkapan yang Disertakan (Opsional)</label>
                      <input type="text" value={formData.kelengkapan} onChange={e => setFormData({...formData, kelengkapan: e.target.value})} placeholder="Cth: Charger, tanpa box" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-medium outline-none focus:border-[#0F4C33] text-black transition" />
                    </div>

                    <button type="button" onClick={handleAddAnotherUnit} disabled={isSubmitting} className="w-full border-2 border-dashed border-black/15 text-neutral-500 rounded-full py-3.5 text-[11px] font-bold uppercase tracking-[0.15em] hover:border-black hover:text-black transition disabled:opacity-50">
                      + Tambah Unit Servis Lain
                    </button>

                    <button type="submit" disabled={isSubmitting} className="w-full bg-black text-white py-5 rounded-full font-bold text-[11px] uppercase tracking-[0.25em] mt-2 hover:bg-[#0F4C33] transition shadow-lg flex items-center justify-center gap-2.5">
                      {isSubmitting ? 'Memproses...' : <><ShieldCheck size={15}/> {units.length > 0 ? `Ajukan Semua (${units.length + 1} Unit)` : 'Ajukan Perbaikan'}</>}
                    </button>
                  </form>
                ) : (
                  <div className="max-w-sm mx-auto space-y-8">
                    <div>
                      <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">PIN Rahasia</label>
                      <input type="text" maxLength={6} value={trackPin} onChange={e => setTrackPin(e.target.value.replace(/[^0-9]/g, ''))} onKeyDown={e => { if (e.key === 'Enter') handleTrack(); }} placeholder="6 digit" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-black outline-none focus:border-[#0F4C33] text-[#0F4C33] text-center tracking-[0.5em] transition" />
                    </div>
                    <button onClick={handleTrack} disabled={isSearching || trackPin.length !== 6} className="w-full bg-black text-white py-5 rounded-full font-bold text-[11px] uppercase tracking-[0.25em] mt-2 hover:bg-[#0F4C33] transition shadow-lg disabled:opacity-50">Lacak Status</button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default function BrevillePortal() {
  return <Suspense fallback={<div className="min-h-screen bg-[#F6EFE1]"></div>}><BrevilleServiceContent /></Suspense>;
}