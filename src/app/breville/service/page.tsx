"use client";

import { escapeHtml } from '@/lib/escapeHtml';
import React, { useState, useEffect, Suspense } from 'react';
import { db, auth, storage } from '@/lib/firebase';
import { collection, doc, setDoc, getDocs, query, where, serverTimestamp, addDoc, getDoc } from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { onAuthStateChanged, updateProfile } from 'firebase/auth';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShieldCheck, ArrowLeft, ArrowRight, Upload } from 'lucide-react';
import Link from '@/components/AppLink';
import Image from 'next/image';
import toast, { Toaster } from 'react-hot-toast';
import ServiceProductAutocomplete from '@/components/ServiceProductAutocomplete';
import { PremiumAlert } from '@/lib/premiumAlert';
import { normalizePhone } from '@/lib/phone';
import { ensureSession } from '@/lib/ticketAccess';
import { SAVED_PIN_KEY } from '@/components/ServiceTicketRoom';
import { UNCLAIMED_POLICY_VERSION, unclaimedPolicyShort, unclaimedPolicyText } from '@/lib/unclaimedPolicy';
import { SERVICE_CENTER_ADDRESS } from '@/lib/bot/consultationEngine';
import { DEFAULT_ACCESSORY_PRESETS, DEFAULT_ISSUE_PRESETS_BREVILLE } from '@/lib/servicePresets';

function BrevilleServiceContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isCounterCheckIn = searchParams.get('checkin') === 'counter';
  const counterStoreId = searchParams.get('store') || '';
  const counterStoreName = searchParams.get('storeName') || '';
  
  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'track' | 'request'>('request'); // Default ke Request
  
  const [trackPin, setTrackPin] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [submissionMode, setSubmissionMode] = useState<'consultation' | 'direct_send'>('consultation');
  const [deliveryMethod, setDeliveryMethod] = useState<'courier_pik' | 'dropoff_pik' | 'dropoff_store'>('courier_pik');
  const [shippingProofFile, setShippingProofFile] = useState<File | null>(null);

  // Form Data & Master Products
  const [formData, setFormData] = useState({ name: '', email: '', phone: '', product: '', issue: '', kelengkapan: '' });
  // Unit yang udah "di-antre" lewat "+ Tambah Unit Lain" — formData di atas selalu
  // representasiin unit yang LAGI diisi sekarang (belum masuk antrean).
  const [units, setUnits] = useState<{ product: string; issue: string; kelengkapan: string }[]>([]);
  const [brevilleProducts, setBrevilleProducts] = useState<any[]>([]);

  // Non-null begitu PIN/hasil create nunjuk ke lebih dari 1 tiket sekaligus (pengajuan
  // banyak barang) — tampilin grid kartu, user pilih salah satu buat masuk ke ruang chatnya.
  // Ruang chat sendiri ada di /breville/service/[id] (komponen sama dengan Bose).
  const [batchTickets, setBatchTickets] = useState<any[] | null>(null);
  const [trackEmail, setTrackEmail] = useState('');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        ensureSession().catch(() => setLoading(false));
        return;
      }
      setUser(currentUser);
      if (!currentUser.isAnonymous) {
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

    return () => unsub();
  }, []);

  const openTicket = (ticketId: string, pin: string) => {
    localStorage.setItem(SAVED_PIN_KEY, pin);
    router.push(`/breville/service/${ticketId}`);
  };

  // Nomor tiket urut per bulan (cth BV0826001), reset otomatis tiap ganti bulan.
  // Direservasi lewat Admin SDK di server (bypass Firestore rules yang ngeblok
  // customer baca/tulis collection lain) — lihat src/app/api/service/reserve-ticket-id/route.ts.
  const reserveTicketIds = async (count: number): Promise<string[]> => {
    const res = await fetch('/api/service/reserve-ticket-id', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brand: 'Breville', count })
    });
    if (!res.ok) throw new Error('Gagal membuat nomor tiket');
    const data = await res.json();
    return data.ids as string[];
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

  const handleTrack = async (forcePin?: string) => {
    const pinToUse = forcePin || trackPin;
    if (pinToUse.length !== 6) return toast.error("Masukkan PIN 6 digit!");
    setIsSearching(true);
    try {
      const res = await fetch('/api/service/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'pin', value: pinToUse }),
      });
      const data = await res.json();
      if (!res.ok || !data.tickets || data.tickets.length === 0) {
        toast.error("PIN tidak valid atau tiket tidak ditemukan!");
        return;
      }
      // Akses tiket (grantTicketAccess) didaftarin di ruang chat-nya sendiri pakai
      // PIN tersimpan — sama kayak alur /service punya Bose.
      localStorage.setItem(SAVED_PIN_KEY, pinToUse);
      if (data.tickets.length === 1) {
        router.push(`/breville/service/${data.tickets[0].id}`);
      } else {
        setBatchTickets(data.tickets.map((t: any) => ({ ...t, trackingPin: pinToUse })));
      }
    } catch (error) {
      toast.error("Terjadi kesalahan sistem.");
    } finally {
      setIsSearching(false);
    }
  };

  // Lupa PIN — server kirim PIN ke email pemilik tiket (respons selalu sama, biar
  // nggak bisa dipakai ngecek email siapa yang punya tiket).
  const sendPinToEmail = async (email: string) => {
    await fetch('/api/service/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'resend_pin', value: email, brand: 'Breville' }),
    }).catch(() => {});
    PremiumAlert.fire({ title: 'Cek Email Anda', text: `Jika ada tiket Breville yang terdaftar dengan ${email}, PIN tracking-nya sudah kami kirim ke email tersebut.`, icon: 'success' });
  };

  const handleResendPin = async () => {
    if (!trackEmail.trim()) return toast.error("Masukkan alamat email Anda.");
    setIsSearching(true);
    try {
      await sendPinToEmail(trackEmail.trim());
    } finally {
      setIsSearching(false);
    }
  };

  // Auto-track dari link ?pin=XXXXXX (dipakai tombol "Lihat Status" di email
  // Walk-In) — biar customer nggak perlu ngetik ulang PIN-nya manual.
  useEffect(() => {
    if (isCounterCheckIn) {
      setActiveTab('request');
      setSubmissionMode('direct_send');
      setDeliveryMethod(counterStoreId ? 'dropoff_store' : 'dropoff_pik');
      return;
    }
    if (searchParams.get('tab')?.toUpperCase() === 'TRACK') setActiveTab('track');
    const urlPin = searchParams.get('pin');
    if (urlPin && urlPin.length === 6) {
      setActiveTab('track');
      setTrackPin(urlPin);
      handleTrack(urlPin);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCounterCheckIn) {
      if (!formData.name.trim() || !formData.phone.trim()) {
        return toast.error('Lengkapi nama lengkap dan no. telepon / WhatsApp.');
      }
      if (!policyAccepted) return toast.error("Centang persetujuan ketentuan pengambilan unit dulu.");
    } else {
      if (!formData.name.trim() || !formData.phone.trim() || !formData.email.trim() || !formData.product.trim() || !formData.issue.trim()) {
        return toast.error('Lengkapi form terlebih dahulu!');
      }
      if (!policyAccepted) return toast.error("Centang persetujuan ketentuan pengambilan unit dulu.");
    }

    setIsSubmitting(true);

    if (!isCounterCheckIn && formData.email.trim()) {
      try {
        const dupRes = await fetch('/api/service/lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'check_duplicate', value: formData.email, brand: 'Breville' }),
        });
        const dup = dupRes.ok ? await dupRes.json() : null;
        if (dup?.found) {
          const result = await PremiumAlert.fire({
            title: 'Tiket Aktif Ditemukan',
            html: `Email ini masih punya tiket aktif:<br><b>${escapeHtml(dup.ticketId)}</b> — ${escapeHtml(dup.productName)}<br><small>Status: ${escapeHtml(dup.status)}</small>`,
            icon: 'info',
            showCancelButton: true,
            confirmButtonText: 'Kirim PIN ke Email',
            cancelButtonText: 'Tetap Buat Baru',
          });
          if (result.isConfirmed) {
            await sendPinToEmail(formData.email);
            setActiveTab('track');
            setIsSubmitting(false);
            return;
          }
          if (result.dismiss && result.dismiss !== PremiumAlert.DismissReason.cancel) {
            setIsSubmitting(false);
            return;
          }
        }
      } catch {
        // Gagal cek duplikat — lanjut buat tiket baru
      }
    }

    const toastId = toast.loading("Memproses pengajuan...");

    try {
      let currentUser = user;
      if (!currentUser) {
        currentUser = await ensureSession();
        await updateProfile(currentUser, { displayName: formData.name });
        setUser(currentUser);
      }

      if (isCounterCheckIn) {
        const [customId] = await reserveTicketIds(1);
        const pin = generatePin();
        const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const cleanEmail = formData.email.trim().toLowerCase() || 'selfcheckin@store.local';
        const cleanName = formData.name.trim() || currentUser.displayName || 'Pelanggan';

        await setDoc(doc(db, "tickets", customId), {
          userId: currentUser.uid,
          userName: cleanName,
          userEmail: cleanEmail,
          phone: formData.phone ? normalizePhone(formData.phone) : '',
          productName: '',
          serialNumber: '',
          issueSummary: '',
          kelengkapan: '',
          brand: 'Breville',
          unclaimedPolicyAccepted: true,
          unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
          unclaimedPolicyAcceptedVia: 'self_checkin',
          trackingPin: pin,
          batchId,
          status: 'Awaiting Device',
          deliveryMethod,
          origin: 'self_checkin',
          selfCheckInPendingIntake: true,
          counterStoreId: counterStoreId || 'Pusat',
          counterStoreName: counterStoreName || 'Service Center',
          selfCheckInAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          unreadAdmin: true,
          unreadCustomer: false,
          totalCost: 0,
          lastMessage: 'Self Check-In Counter — Menunggu Resepsionis melengkapi data unit',
        });

        await addDoc(collection(db, `tickets/${customId}/messages`), {
          text: `✨ Halo ${cleanName}! Data diri Anda sudah masuk antrean Meja Resepsionis Breville Care (${counterStoreName || 'Service Center'}).\n\nID Tiket: ${customId}\nPIN Lacak: ${pin}\n\nSilakan serahkan unit Anda ke petugas Resepsionis untuk melengkapi data produk, keluhan, SN, garansi, dan kondisi fisik.\n\nKetentuan: ${unclaimedPolicyShort()}`,
          senderId: 'system', senderName: 'Breville Care', isSystem: true, createdAt: serverTimestamp()
        });

        toast.success("Data masuk antrean Resepsionis!", { id: toastId });
        localStorage.setItem(SAVED_PIN_KEY, pin);
        router.replace(`/breville/service/${customId}?pin=${pin}`);
        return;
      }

      // Semua unit yang di-antre + unit yang lagi diisi sekarang — jadi tiket TERPISAH
      // per unit, tapi berbagi 1 PIN & batchId biar cukup lacak sekali buat lihat semuanya.
      const allUnits = [...units, { product: formData.product, issue: formData.issue, kelengkapan: formData.kelengkapan }];
      const pin = generatePin();
      const batchId = `BATCH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const createdTickets: { id: string; productName: string }[] = [];
      const ticketIds = await reserveTicketIds(allUnits.length);
      const isDirectSend = submissionMode === 'direct_send';
      const cleanEmail = formData.email.trim().toLowerCase() || 'selfcheckin@store.local';

      let uploadedProofUrl = '';
      if (isDirectSend && shippingProofFile) {
        const storageRef = ref(storage, `shipping_proofs/${ticketIds[0]}/${Date.now()}_${shippingProofFile.name}`);
        const uploadTask = await uploadBytesResumable(storageRef, shippingProofFile);
        uploadedProofUrl = await getDownloadURL(uploadTask.ref);
      }

      for (let unitIndex = 0; unitIndex < allUnits.length; unitIndex++) {
        const unit = allUnits[unitIndex];
        const customId = ticketIds[unitIndex];

        // 1. BUAT TIKET BREVILLE
        await setDoc(doc(db, "tickets", customId), {
          userId: currentUser.uid,
          userName: formData.name,
          userEmail: cleanEmail,
          phone: formData.phone ? normalizePhone(formData.phone) : '',
          productName: unit.product,
          serialNumber: 'NO-SN', // SN Diabaikan
          issueSummary: unit.issue,
          kelengkapan: unit.kelengkapan,
          brand: 'Breville',
          unclaimedPolicyAccepted: true,
          unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
          unclaimedPolicyAcceptedVia: isCounterCheckIn ? 'self_checkin' : 'online_form',
          trackingPin: pin,
          batchId,
          status: isDirectSend ? 'Awaiting Device' : 'Consultation',
          ...(isDirectSend ? { deliveryMethod, ...(uploadedProofUrl ? { shippingProofUrl: uploadedProofUrl } : {}) } : {}),
          ...(isCounterCheckIn ? {
            origin: 'self_checkin',
            counterStoreId: counterStoreId || 'Pusat',
            counterStoreName: counterStoreName || 'Service Center',
            selfCheckInAt: serverTimestamp(),
          } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          unreadAdmin: isDirectSend,
          unreadCustomer: isDirectSend,
          totalCost: 0,
          lastMessage: isCounterCheckIn
            ? 'Self Check-In Counter — Menunggu serah terima di meja Resepsionis'
            : isDirectSend
            ? (uploadedProofUrl ? 'Langsung Kirim Unit (Resi Terlampir)' : 'Langsung Kirim Unit — Menunggu Pengiriman')
            : "Pendaftaran Layanan Perbaikan"
        });

        // 2. AUTO-VAULT LOGIC (Cek & Masukkan ke My Devices jika belum ada) — jangan
        // sampai gagal di sini bikin pesan sambutan & tiket berikutnya nggak kebikin.
        try {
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
        } catch (unitErr) {
          console.warn("Gagal simpan customer_units:", unitErr);
        }

        if (isCounterCheckIn) {
          await addDoc(collection(db, `tickets/${customId}/messages`), {
            text: `✨ Halo ${formData.name}! Pendaftaran Self Check-In Breville Care untuk ${unit.product} telah tercatat di ${counterStoreName || 'Service Center'}.\n\nID Tiket: ${customId}\nPIN: ${pin}\n\nSilakan tunjukkan ID Tiket / PIN ini kepada Resepsionis kami di meja.\n\nKetentuan: ${unclaimedPolicyShort()}`,
            senderId: 'system', senderName: 'Breville Care', isSystem: true, createdAt: serverTimestamp()
          });
        } else if (isDirectSend) {
          const deliveryLabel =
            deliveryMethod === 'dropoff_pik'
              ? 'Antar Langsung ke PIK'
              : deliveryMethod === 'dropoff_store'
              ? 'Titip di Store Resmi Terdekat'
              : 'Kirim via Kurir ke PIK';
          await addDoc(collection(db, `tickets/${customId}/messages`), {
            text: `📦 Halo ${formData.name}! Tiket pengiriman Breville Care untuk ${unit.product} telah terbit (${deliveryLabel}).\n\nTuliskan ID TIKET *${customId}* di luar kemasan paket dan kirim/antar ke:\n${SERVICE_CENTER_ADDRESS}\n\n${uploadedProofUrl ? 'Bukti resi sudah kami terima.' : 'Unggah foto resi lewat tombol "Upload Resi" di atas bila unit sudah dikirim.'}\n\nKetentuan: ${unclaimedPolicyShort()}`,
            ...(uploadedProofUrl ? { fileUrl: uploadedProofUrl, imageUrl: uploadedProofUrl } : {}),
            senderId: 'system', senderName: 'Breville Care', isSystem: true, createdAt: serverTimestamp()
          });
        } else {
          // 3. PESAN SISTEM AWAL
          await addDoc(collection(db, `tickets/${customId}/messages`), {
            text: `Halo ${formData.name}! Layanan Breville Care telah menerima pengajuan untuk produk ${unit.product} Anda.\n\nSilakan detailkan keluhan Anda di sini (bisa lampirkan foto). Tim teknisi kami akan segera merespon.\n\nJika tim kami menyarankan Anda untuk mengirimkan unit fisik, silakan gunakan tombol "Kirim Unit" yang ada di layar atas.\n\nKetentuan: ${unclaimedPolicyShort()}`,
            senderId: 'system', senderName: 'Breville Care', isSystem: true, createdAt: serverTimestamp()
          });

          // Respon awal otomatis dari Bot Konsultasi
          await fetch('/api/service/consultation-bot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ticketId: customId, pin, mode: 'initial' }),
          }).catch(() => {});
        }

        createdTickets.push({ id: customId, productName: unit.product });
      }

      // Salinan tertulis buat customer — nggak di-await, gagal kirim jangan ganggu tiketnya.
      if (formData.email.trim().includes('@') && !formData.email.trim().endsWith('.local')) {
        fetch('/api/send-service-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: formData.email.trim(), ticketId: createdTickets[0].id, action: 'TICKET_CREATED', pin }),
        }).catch(err => console.warn('Gagal kirim email konfirmasi tiket:', err));
      }

      // Auto WhatsApp konfirmasi tiket baru Breville (PIN, link tracking & ketentuan 3 bulan / 90 hari).
      fetch('/api/service/send-wa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await currentUser.getIdToken().catch(() => '')}` },
        body: JSON.stringify({
          event: 'TICKET_CREATED',
          ticketId: createdTickets[0].id,
          ticketIds: createdTickets.map(t => t.id),
          pin,
        }),
      }).catch(err => console.warn('Gagal kirim WA konfirmasi tiket Breville:', err));

      toast.success("Permintaan berhasil diajukan!", { id: toastId });
      setUnits([]);
      setShippingProofFile(null);
      localStorage.setItem(SAVED_PIN_KEY, pin);

      if (createdTickets.length === 1) {
        await PremiumAlert.fire({
          title: 'Tiket Berhasil Dibuat!',
          html: `ID Tiket: <b>${escapeHtml(createdTickets[0].id)}</b><br>PIN Tracking: <b style="font-size:24px; letter-spacing:4px;">${pin}</b><br><br><small>${isDirectSend ? 'Tulis ID Tiket ini di luar kemasan paket saat mengirim/menitipkan unit Anda.' : 'Simpan PIN ini untuk melacak status servis Anda kapan saja.'}</small>`,
          icon: 'success',
        });
        router.push(`/breville/service/${createdTickets[0].id}`);
      } else {
        const listHtml = createdTickets.map(t => `<div style="font-size:11px; font-weight:700; margin-top:4px;">${escapeHtml(t.id)} — ${escapeHtml(t.productName)}</div>`).join('');
        await PremiumAlert.fire({
          title: `${createdTickets.length} Tiket Berhasil Dibuat!`,
          html: `PIN Tracking (berlaku buat semua unit): <b style="font-size:24px; letter-spacing:4px;">${pin}</b><br><br>${listHtml}<br><br><small>Simpan PIN ini untuk melacak status servis Anda kapan saja.</small>`,
          icon: 'success',
        });
        setBatchTickets(createdTickets.map(t => ({ ...t, status: isDirectSend ? 'Awaiting Device' : 'Consultation', trackingPin: pin })));
      }

    } catch (error: any) {
      toast.error(`Gagal membuat tiket: ${error.message}`, { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) return <div className="min-h-screen bg-white flex items-center justify-center text-[#0F4C33] font-bold tracking-[0.2em] text-xs uppercase">Memuat Breville Care...</div>;

  return (
    <div className="min-h-screen bg-white flex flex-col font-sans text-black relative overflow-hidden">
      <Toaster position="top-center" />

      {/* Top Nav Bar */}
      {isCounterCheckIn ? (
        <header className="bg-[#111113] text-white px-5 h-14 border-b border-white/10 flex items-center shrink-0">
          <div className="max-w-[540px] w-full mx-auto flex items-center justify-between gap-3">
            <Image src="/favicon-breville.png" alt="Breville" width={104} height={24} className="h-4 w-auto object-contain brightness-0 invert" />
            <span className="text-xs font-medium text-white/65 truncate">{counterStoreName || 'Service Center'}</span>
          </div>
        </header>
      ) : (
        <nav className="relative z-20 flex items-center justify-between px-6 md:px-12 py-6 border-b border-black/[0.06] bg-white/95 backdrop-blur-sm shrink-0">
            <Link href="/" className="flex items-center gap-2 text-neutral-400 hover:text-black transition-colors text-[10px] font-bold uppercase tracking-[0.2em]">
              <ArrowLeft size={13} /> Bose Indonesia
            </Link>
            <div className="flex items-center">
              <Image src="/favicon-breville.png" alt="Breville" width={110} height={28} className="h-4 sm:h-[18px] w-auto object-contain" />
            </div>
            <button onClick={() => { setBatchTickets(null); setActiveTab('track'); }} className="text-[10px] font-bold uppercase tracking-[0.2em] text-neutral-400 hover:text-black transition-colors hidden sm:block">
              Lacak Status
            </button>
          </nav>
      )}

      <main className={`flex-grow flex flex-col items-center relative z-10 ${isCounterCheckIn ? 'py-6 sm:py-10 px-4 bg-[#f5f5f7]' : 'py-12 md:py-20 px-4 md:px-0'}`}>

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
                  onClick={() => openTicket(t.id, t.trackingPin || trackPin)}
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
        ) : (

          <div className={`w-full flex flex-col animate-in fade-in duration-500 ${isCounterCheckIn ? 'max-w-[540px]' : 'max-w-3xl'}`}>
            {/* Hero */}
            {!isCounterCheckIn && (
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
            )}

            <div className={`bg-white border border-black/[0.08] overflow-hidden ${isCounterCheckIn ? 'rounded-3xl shadow-xs' : 'rounded-tl-[8px] rounded-br-[8px] rounded-tr-[16%] rounded-bl-[16%] shadow-[0_40px_100px_-30px_rgba(0,0,0,0.2)]'}`}>
              {!isCounterCheckIn && (
                <div className="flex border-b border-black/[0.06] px-6 sm:px-10 md:px-14 pt-2">
                  <button onClick={() => setActiveTab('request')} className={`px-1 py-5 mr-10 text-xs font-bold uppercase tracking-[0.15em] transition-all border-b-2 -mb-px ${activeTab === 'request' ? 'text-black border-black' : 'text-neutral-300 border-transparent hover:text-neutral-500'}`}>Ajukan Servis</button>
                  <button onClick={() => setActiveTab('track')} className={`px-1 py-5 text-xs font-bold uppercase tracking-[0.15em] transition-all border-b-2 -mb-px ${activeTab === 'track' ? 'text-black border-black' : 'text-neutral-300 border-transparent hover:text-neutral-500'}`}>Lacak Status</button>
                </div>
              )}

              <div className={isCounterCheckIn ? 'p-6 sm:p-8' : 'p-6 sm:p-8 md:p-14'}>
                {isCounterCheckIn && (
                  <div className="text-center mb-6">
                    <h2 className="text-xl font-bold text-[#111113]">Self Check-In Breville</h2>
                    <p className="text-xs text-gray-500 mt-1">Isi data diri Anda. Data produk, keluhan, SN, garansi &amp; kondisi fisik akan dilengkapi oleh Resepsionis kami di meja.</p>
                  </div>
                )}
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
                        <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">
                          Email {isCounterCheckIn && <span className="font-normal text-neutral-400">(Opsional)</span>}
                        </label>
                        <input required={!isCounterCheckIn} type="email" value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} placeholder="nama@email.com" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-semibold outline-none focus:border-[#0F4C33] text-black transition" />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">No. Telepon / WhatsApp</label>
                        <input required type="text" value={formData.phone} onChange={e => setFormData({...formData, phone: e.target.value.replace(/[^0-9]/g, '')})} placeholder="0812xxxxxxxx" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-semibold outline-none focus:border-[#0F4C33] text-black transition" />
                      </div>
                      {!isCounterCheckIn && (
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
                      )}
                    </div>

                    {!isCounterCheckIn && (
                      <>
                        <div>
                          <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">Kendala / Kerusakan</label>
                          <textarea required rows={3} value={formData.issue} onChange={e => setFormData({...formData, issue: e.target.value})} placeholder="Pilih cepat di bawah atau ketik kendala..." className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-medium outline-none focus:border-[#0F4C33] text-black transition resize-none"></textarea>
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {DEFAULT_ISSUE_PRESETS_BREVILLE.slice(0, 7).map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setFormData({ ...formData, issue: preset })}
                                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                                  formData.issue === preset ? 'bg-[#0F4C33] text-white border-[#0F4C33]' : 'bg-neutral-50 text-neutral-700 border-black/10 hover:border-black'
                                }`}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">Kelengkapan yang Disertakan (Opsional)</label>
                          <input type="text" value={formData.kelengkapan} onChange={e => setFormData({...formData, kelengkapan: e.target.value})} placeholder="Cth: Unit Only, Portafilter, Tamper" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-medium outline-none focus:border-[#0F4C33] text-black transition" />
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {DEFAULT_ACCESSORY_PRESETS.slice(0, 5).map((acc) => (
                              <button
                                key={acc}
                                type="button"
                                onClick={() => setFormData({ ...formData, kelengkapan: acc })}
                                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                                  formData.kelengkapan === acc ? 'bg-[#0F4C33] text-white border-[#0F4C33]' : 'bg-neutral-50 text-neutral-700 border-black/10 hover:border-black'
                                }`}
                              >
                                {acc}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    {!isCounterCheckIn && (
                      <>
                        <div>
                          <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-3">Alur Layanan</label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <button
                              type="button"
                              onClick={() => setSubmissionMode('consultation')}
                              className={`p-4 rounded-xl border text-left transition ${submissionMode === 'consultation' ? 'bg-black text-white border-black' : 'bg-white text-black border-black/15 hover:border-black'}`}
                            >
                              <p className="text-xs font-bold uppercase tracking-wider">Konsultasi Dulu</p>
                              <p className={`text-[11px] mt-1 ${submissionMode === 'consultation' ? 'text-neutral-300' : 'text-neutral-500'}`}>Tanya asisten &amp; tim teknisi sebelum kirim unit.</p>
                            </button>
                            <button
                              type="button"
                              onClick={() => setSubmissionMode('direct_send')}
                              className={`p-4 rounded-xl border text-left transition ${submissionMode === 'direct_send' ? 'bg-black text-white border-black' : 'bg-white text-black border-black/15 hover:border-black'}`}
                            >
                              <p className="text-xs font-bold uppercase tracking-wider">Langsung Kirim / Antar Unit</p>
                              <p className={`text-[11px] mt-1 ${submissionMode === 'direct_send' ? 'text-neutral-300' : 'text-neutral-500'}`}>Sudah siap kirim ke PIK / titip store (tanpa konsultasi).</p>
                            </button>
                          </div>
                        </div>

                        {submissionMode === 'direct_send' && (
                          <div className="bg-[#0F4C33]/[0.04] border border-[#0F4C33]/15 rounded-xl p-4 space-y-3.5">
                            <div className="grid grid-cols-3 gap-2">
                              {[
                                { id: 'courier_pik' as const, label: 'Kurir ke PIK' },
                                { id: 'dropoff_pik' as const, label: 'Antar ke PIK' },
                                { id: 'dropoff_store' as const, label: 'Titip Store' },
                              ].map(opt => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => setDeliveryMethod(opt.id)}
                                  className={`py-2 px-2 rounded-lg text-[10px] font-bold uppercase tracking-wider border transition ${deliveryMethod === opt.id ? 'bg-[#0F4C33] text-white border-[#0F4C33]' : 'bg-white text-neutral-600 border-black/10 hover:border-black'}`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                            <div className="text-[11px] text-neutral-600 leading-relaxed whitespace-pre-line bg-white border border-black/10 rounded-lg p-3">
                              <b className="text-black block mb-1">Alamat Service Center (tulis ID Tiket di luar paket):</b>
                              {SERVICE_CENTER_ADDRESS}
                            </div>
                            <label className="flex items-center gap-2.5 bg-white border border-dashed border-black/20 hover:border-[#0F4C33] rounded-lg p-3 cursor-pointer text-[11px] text-neutral-600 transition">
                              <Upload size={14} className="shrink-0 text-[#0F4C33]" />
                              <span className="truncate">{shippingProofFile ? shippingProofFile.name : 'Unggah foto resi (opsional — boleh menyusul)'}</span>
                              <input type="file" accept="image/*,.pdf" className="hidden" onChange={e => setShippingProofFile(e.target.files?.[0] || null)} />
                            </label>
                          </div>
                        )}
                      </>
                    )}

                    <label className="flex items-start gap-3 bg-[#0F4C33]/[0.04] border border-[#0F4C33]/15 rounded-xl p-4 cursor-pointer select-none">
                      <input type="checkbox" checked={policyAccepted} onChange={e => setPolicyAccepted(e.target.checked)} className="accent-[#0F4C33] w-4 h-4 mt-0.5 shrink-0" />
                      <span className="text-[10px] text-neutral-500 font-medium leading-relaxed"><b className="text-black">Saya menyetujui ketentuan pengambilan unit:</b> {unclaimedPolicyText('Breville')}</span>
                    </label>

                    {!isCounterCheckIn && (
                      <button type="button" onClick={handleAddAnotherUnit} disabled={isSubmitting} className="w-full border-2 border-dashed border-black/15 text-neutral-500 rounded-full py-3.5 text-[11px] font-bold uppercase tracking-[0.15em] hover:border-black hover:text-black transition disabled:opacity-50">
                        + Tambah Unit Servis Lain
                      </button>
                    )}

                    <button type="submit" disabled={isSubmitting} className="w-full bg-black text-white py-5 rounded-full font-bold text-[11px] uppercase tracking-[0.25em] mt-2 hover:bg-[#0F4C33] transition shadow-lg flex items-center justify-center gap-2.5">
                      {isSubmitting ? 'Memproses...' : <><ShieldCheck size={15}/> {isCounterCheckIn ? 'Daftar Antrean' : units.length > 0 ? `Ajukan Semua (${units.length + 1} Unit)` : 'Ajukan Perbaikan'}</>}
                    </button>
                  </form>
                ) : (
                  <div className="max-w-sm mx-auto space-y-8">
                    <div>
                      <label className="text-[10px] font-bold text-[#0F4C33] uppercase tracking-[0.15em] block mb-2.5">PIN Rahasia</label>
                      <input type="text" maxLength={6} value={trackPin} onChange={e => setTrackPin(e.target.value.replace(/[^0-9]/g, ''))} onKeyDown={e => { if (e.key === 'Enter') handleTrack(); }} placeholder="6 digit" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-black outline-none focus:border-[#0F4C33] text-[#0F4C33] text-center tracking-[0.5em] transition" />
                    </div>
                    <button onClick={() => handleTrack()} disabled={isSearching || trackPin.length !== 6} className="w-full bg-black text-white py-5 rounded-full font-bold text-[11px] uppercase tracking-[0.25em] mt-2 hover:bg-[#0F4C33] transition shadow-lg disabled:opacity-50">Lacak Status</button>

                    <div className="flex items-center gap-4 pt-2">
                      <div className="flex-1 h-px bg-black/[0.08]"></div>
                      <span className="text-[10px] font-bold text-neutral-400 uppercase tracking-[0.2em]">Lupa PIN?</span>
                      <div className="flex-1 h-px bg-black/[0.08]"></div>
                    </div>
                    <div className="space-y-5">
                      <input type="email" value={trackEmail} onChange={e => setTrackEmail(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleResendPin(); }} placeholder="Email yang dipakai saat pengajuan" className="w-full bg-transparent border-b border-black/15 pb-3 text-sm font-semibold outline-none focus:border-[#0F4C33] text-black text-center transition" />
                      <button onClick={handleResendPin} disabled={isSearching || !trackEmail.trim()} className="w-full bg-white border border-black/[0.12] text-black py-4 rounded-full font-bold text-[11px] uppercase tracking-[0.2em] hover:border-black transition disabled:opacity-50">Kirim PIN ke Email</button>
                    </div>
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
  return <Suspense fallback={<div className="min-h-screen bg-white"></div>}><BrevilleServiceContent /></Suspense>;
}