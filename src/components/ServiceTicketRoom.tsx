"use client";

import { useState, useEffect, useRef, Fragment } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { db, auth, storage } from '@/lib/firebase';
import { doc, collection, addDoc, query, orderBy, onSnapshot, serverTimestamp, updateDoc, getDoc } from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { onAuthStateChanged } from 'firebase/auth';
import { Send, CheckCircle2, ArrowLeft, ShieldCheck, Ban, Paperclip, X, Info, CheckCheck, Headphones, Coffee, Upload, Clock, ChevronDown, Map, Star, Wrench, CreditCard, RefreshCw, Store, Bookmark, Copy, Check } from 'lucide-react';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import CostApprovalPopup from '@/components/CostApprovalPopup';
import { FormattedChatText } from '@/components/FormattedChatText';
import { Plus_Jakarta_Sans } from 'next/font/google';
import ServiceFeedbackCard from '@/components/ServiceFeedbackCard';
import ServiceChatModeBar from '@/components/ServiceChatModeBar';
import { authHeaders, ensureSession, grantTicketAccess } from '@/lib/ticketAccess';
import { billedRepairAmount, isCancelledTicket } from '@/lib/serviceBilling';
import { useChatFocusStore } from '@/store/chatFocus';
import { UNCLAIMED_DAYS, needsCustomerPolicyResponse, unclaimedPolicyHandover, unclaimedPolicyText, isReadyForPickup, pickupReadySince, unclaimedDeadline, unclaimedDaysLeft, isUnclaimedOverdue, formatDateID, formatDeadlineID } from '@/lib/unclaimedPolicy';
import { processMediaForUpload, isVideoUrl } from '@/lib/mediaCompressor';
import { isDokuClientEnabled } from '@/lib/dokuConfig';

const custFont = Plus_Jakarta_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-cust', display: 'swap' });

export type ServiceBrand = 'Bose' | 'Breville';

// Ruang chat tiket servis customer — dipakai /service/[id] (Bose) dan
// /breville/service/[id] (Breville). Alurnya sama persis (chat, lampiran, klaim
// garansi, kirim unit, persetujuan biaya, progress, perangkat lain), yang beda
// cuma path, nama concierge, dan ikon. Breville nggak punya halaman akun sendiri,
// jadi tombol back selalu balik ke portal /breville/service.
const BRAND_CONFIG: Record<ServiceBrand, { basePath: string; conciergeName: string; Icon: typeof Headphones }> = {
  Bose: { basePath: '/service', conciergeName: 'Bose Concierge', Icon: Headphones },
  Breville: { basePath: '/breville/service', conciergeName: 'Breville Care', Icon: Coffee },
};

// PIN tersimpan dipakai bareng dua merk — ID tiket unik lintas merk, dan
// CostApprovalPopup / halaman akun juga baca key yang sama.
export const SAVED_PIN_KEY = 'saved_pin_bose';

const ticketPath = (ticketBrand: string | undefined, ticketId: string) =>
  `${BRAND_CONFIG[ticketBrand === 'Breville' ? 'Breville' : 'Bose'].basePath}/${ticketId}`;

export default function ServiceTicketRoom({ brand }: { brand: ServiceBrand }) {
  const params = useParams();
  const [isAnsweringPolicy, setIsAnsweringPolicy] = useState(false);
  const id = params.id as string;
  const router = useRouter();
  const { basePath, conciergeName, Icon: BrandIcon } = BRAND_CONFIG[brand];
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null); // [+] Ref baru khusus untuk container chat
  const invoiceInputRef = useRef<HTMLInputElement>(null);

  const [ticket, setTicket] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string>('');
  const [user, setUser] = useState<any>(null);
  // ID tiket yang sesi ini udah didaftarkan aksesnya (via PIN) — listener tiket & chat
  // baru dipasang setelahnya, kalau nggak firestore.rules nolak (tiket bukan publik lagi).
  const [accessFor, setAccessFor] = useState<string | null>(null);
  const [storeMapsLink, setStoreMapsLink] = useState('');
  // Tiket lain yang berbagi HP/email yang sama — customer belum tentu daftar akun,
  // jadi ini satu-satunya cara dia lihat SEMUA device servisnya tanpa keluar-masuk
  // ngetik PIN baru tiap ganti tiket (PIN beda per kunjungan/batch, bukan per orang).
  const [otherTickets, setOtherTickets] = useState<any[]>([]);
  // Toggle manual "toko lagi tutup" dari System Settings — dibaca live biar begitu admin
  // nyalain/matiin nggak perlu nunggu reload halaman ini.
  const [autoReplySettings, setAutoReplySettings] = useState<{ enabled: boolean; text: string }>({ enabled: false, text: '' });

  // Modals & UI States
  const [isMobileDetailsOpen, setIsMobileDetailsOpen] = useState(false);
  const [isDetailsExpanded, setIsDetailsExpanded] = useState(false);
  const [isProgressModalOpen, setIsProgressModalOpen] = useState(false);

  // Warranty States
  const [warrantyModal, setWarrantyModal] = useState(false);
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [isUploadingInvoice, setIsUploadingInvoice] = useState(false);

  // [+] Send Device States
  const [sendDeviceModal, setSendDeviceModal] = useState(false);
  const [shippingFile, setShippingFile] = useState<File | null>(null);
  const [isUploadingShipping, setIsUploadingShipping] = useState(false);

  // DOKU Payment States
  const dokuEnabled = isDokuClientEnabled();
  const [dokuActionBusy, setDokuActionBusy] = useState<'pay' | 'status' | 'switch' | null>(null);
  const dokuReturnCheckedRef = useRef<string | null>(null);
  // Push-to-human states saat jawaban bot dirasa masih kurang
  const [pushHumanOpen, setPushHumanOpen] = useState(false);
  const [pushHumanBusy, setPushHumanBusy] = useState(false);
  const [reconsulting, setReconsulting] = useState(false);
  const [copiedBookmark, setCopiedBookmark] = useState(false);

  // Ruang chat ini full-screen — Header situs sengaja nggak ditampilkan biar
  // lega, muncul lagi otomatis begitu customer pindah ke halaman lain.
  useEffect(() => {
    useChatFocusStore.getState().setChatFocused(true);
    return () => useChatFocusStore.getState().setChatFocused(false);
  }, []);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const queryPin = urlParams.get('pin')?.trim();
    if (queryPin) {
      localStorage.setItem(SAVED_PIN_KEY, queryPin);
    }
    const savedPin = queryPin || localStorage.getItem(SAVED_PIN_KEY);
    if (!savedPin) {
      router.push(basePath);
      return;
    }

    let cancelled = false;
    const unsubscribeAuth = onAuthStateChanged(auth, async (currentUser) => {
      if (!currentUser) {
        ensureSession().catch(() => {});
        return;
      }
      setUser(currentUser);
      // PIN salah tetap lanjut pasang listener — pemilik tiket yang login / staff tetap
      // boleh baca; kalau bukan, listener ditolak rules dan diarahkan balik ke /service.
      await grantTicketAccess([id], savedPin);
      if (!cancelled) setAccessFor(id);
    });

    const noop = () => {};
    const unsubSettings = onSnapshot(doc(db, "settings", "general"), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setAutoReplySettings({ enabled: !!data.autoReplyEnabled, text: data.holidayAutoReply || '' });
      }
    }, noop);

    return () => {
      cancelled = true;
      unsubscribeAuth();
      unsubSettings();
    };
  }, [id, router, basePath]);

  // Saat kembali dari halaman pembayaran DOKU (?doku=return) atau ada sesi pending, cek status otomatis sekali.
  useEffect(() => {
    if (!dokuEnabled) return;
    if (!ticket?.id || accessFor !== id) return;
    if (ticket.paymentConfirmed) return;
    const urlParams = new URLSearchParams(window.location.search);
    const dokuParam = urlParams.get('doku');
    const hasPendingDoku = Boolean(ticket.dokuPayment?.invoiceNumber && ticket.dokuPayment?.status === 'PENDING');
    if (dokuParam !== 'return' && !hasPendingDoku) return;

    const checkKey = `${ticket.id}:${ticket.dokuPayment?.invoiceNumber || 'return'}`;
    if (dokuReturnCheckedRef.current === checkKey) return;
    dokuReturnCheckedRef.current = checkKey;

    const pin = ticket.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
    (async () => {
      try {
        const res = await fetch('/api/service/doku/status', {
          method: 'POST',
          headers: await authHeaders(),
          body: JSON.stringify({ ticketId: ticket.id, pin }),
        });
        const data = await res.json().catch(() => ({}));
        if (dokuParam) {
          urlParams.delete('doku');
          urlParams.delete('inv');
          const qs = urlParams.toString();
          window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
        }
        if (res.ok && data.paid) {
          PremiumAlert.fire({
            title: 'Pembayaran Lunas!',
            text: `Pembayaran sebesar Rp ${Number(data.paymentConfirmedAmount || 0).toLocaleString('id-ID')} via ${data.paymentMethod || 'DOKU'} telah terverifikasi.`,
            icon: 'success',
          });
        } else if (dokuParam === 'return') {
          PremiumAlert.fire({
            title: 'Menunggu Konfirmasi Pembayaran',
            text: 'Jika Anda sudah menyelesaikan pembayaran di DOKU, tekan tombol "Cek Status" beberapa detik lagi.',
            icon: 'info',
          });
        }
      } catch {
        // abaikan gangguan sementara saat return check
      }
    })();
  }, [ticket?.id, ticket?.paymentConfirmed, ticket?.dokuPayment?.invoiceNumber, ticket?.dokuPayment?.status, ticket?.trackingPin, accessFor, id]);

  useEffect(() => {
    if (accessFor !== id) return;
    const savedPin = localStorage.getItem(SAVED_PIN_KEY);
    const unsubTicket = onSnapshot(doc(db, "tickets", id), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        if (data.trackingPin !== savedPin && !data.mergedPins?.includes(savedPin)) {
          localStorage.removeItem(SAVED_PIN_KEY);
          router.push(basePath);
          return;
        }
        // Link / PIN tiket lama yang sudah digabung — lanjutkan ke tiket utamanya.
        if (data.mergedIntoTicketId) {
          router.replace(ticketPath(data.brand, data.mergedIntoTicketId));
          return;
        }
        // Link merk yang salah (mis. tiket Breville dibuka dari /service/[id] lewat
        // halaman akun) — pindahin ke ruang chat merk yang bener, PIN tetap kepakai.
        if ((data.brand === 'Breville' ? 'Breville' : 'Bose') !== brand) {
          router.replace(ticketPath(data.brand, docSnap.id));
          return;
        }
        setTicket({ id: docSnap.id, ...data });
        if (data.unreadCustomer) {
          fetch('/api/service/cost-decision', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ticketId: id, pin: savedPin, action: 'mark_read' }),
          }).catch(() => {});
        }
      } else {
        router.push(basePath);
      }
    }, () => {
      // permission-denied: sesi ini bukan pemilik/staff & PIN tersimpan nggak cocok.
      localStorage.removeItem(SAVED_PIN_KEY);
      router.push(basePath);
    });
    return () => unsubTicket();
  }, [id, accessFor, router, basePath, brand]);

  // Sub-koleksi messages cuma boleh dibaca staff / pemilik / viewer tiket — tunggu
  // akses PIN didaftarkan dulu supaya listener tidak mati terkena permission-denied.
  useEffect(() => {
    if (accessFor !== id) return;
    const noop = () => {};
    const qMessages = query(collection(db, `tickets/${id}/messages`), orderBy("createdAt", "asc"));
    const unsubMessages = onSnapshot(qMessages, (snapshot) => {
      setMessages(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, noop);
    return () => unsubMessages();
  }, [id, accessFor]);

  // Link Google Maps toko (buat ajakan review) — diambil sekali begitu tau tiketnya
  // diproses di toko mana (ticket.location), bukan live-listen karena jarang berubah.
  useEffect(() => {
    if (!ticket?.location) return;
    getDoc(doc(db, "stores", ticket.location)).then((snap) => {
      if (snap.exists()) setStoreMapsLink(snap.data().mapsLink || '');
    }).catch(() => {});
  }, [ticket?.location]);

  // Tiket lain milik customer yang sama (by HP atau email) — cuma nemu tiket yang
  // dibuat SETELAH nomor HP mulai dinormalisasi; tiket lama nggak ikut kesambung.
  useEffect(() => {
    if (!ticket?.id || (!ticket?.phone && !ticket?.userEmail)) return;
    fetch('/api/service/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'siblings', excludeTicketId: ticket.id, pin: ticket.trackingPin || null }),
    })
      .then(res => res.json())
      .then(data => setOtherTickets(data.tickets || []))
      .catch(() => {});
  }, [ticket?.id, ticket?.phone, ticket?.userEmail, ticket?.trackingPin]);

  // Pindah ke tiket lain tanpa minta PIN baru — PIN tiket tujuan udah ketauan dari
  // hasil lookup siblings di atas (yang aksesnya sendiri udah tervalidasi lewat PIN
  // tiket ini), jadi tinggal disimpen ke localStorage kayak biasa habis PIN dicek.
  const switchToTicket = (targetId: string, targetPin: string, targetBrand?: string) => {
    if (targetPin) localStorage.setItem(SAVED_PIN_KEY, targetPin);
    router.push(ticketPath(targetBrand, targetId));
  };

  // [+] FIX BUG SCROLL: Scroll hanya pada container chat, bukan scroll window
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  }, [messages, ticket?.costStatus, ticket?.status]);

  const sendMessage = async (
    e: React.FormEvent | null, 
    fileUrl: string | null = null, 
    isSystemAuto = false, 
    systemText = '',
    fileType: string | null = null,
    fileName: string | null = null
  ) => {
    if (e) e.preventDefault();
    if (!isSystemAuto && !newMessage.trim() && !fileUrl) return;
    
    let finalSenderId = isSystemAuto ? 'system' : (user?.uid || 'guest');
    let finalSenderName = isSystemAuto ? 'System' : (user?.displayName || ticket?.userName || 'Pelanggan');
    let finalMessage = isSystemAuto ? systemText : newMessage;

    await addDoc(collection(db, `tickets/${id}/messages`), {
      text: finalMessage,
      imageUrl: fileUrl, // Tetap sediakan imageUrl agar kompatibel ke belakang
      fileUrl: fileUrl,
      fileType: fileType,
      fileName: fileName,
      senderId: finalSenderId,
      senderName: finalSenderName,
      createdAt: serverTimestamp(),
      isAdmin: false,
      isSystem: isSystemAuto
    });

    if (!isSystemAuto) {
      const pin = ticket?.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
      const isVideo = fileType?.startsWith('video/') || isVideoUrl(fileUrl, fileType);
      const isDoc = fileType?.includes('pdf') || fileType?.includes('document');
      const mediaLabel = isVideo ? 'Mengirim Video' : isDoc ? 'Mengirim Dokumen' : 'Mengirim Gambar';

      await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticketId: id,
          pin,
          action: 'message_meta',
          isMedia: Boolean(fileUrl),
          lastMessage: fileUrl ? mediaLabel : finalMessage,
        }),
      }).catch(() => {});

      // Asisten AI / Bot Service: biarkan server consultation-bot memutuskan kapan menahan (saat human aktif / baru minta staf)
      // dan kapan kembali aktif otomatis (setelah staf balas / jeda >10m / status berpindah).
      if (!fileUrl && ticket?.status && !['Closed', 'Cancelled', 'Void'].includes(ticket.status)) {
        fetch('/api/service/consultation-bot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ticketId: id,
            pin,
            mode: 'reply',
            message: finalMessage,
          }),
        }).catch(() => {});
      }

      // Auto-Reply toko lagi tutup — cuma sekali per "sesi nunggu", jangan spam tiap
      // pesan pelanggan. Skip kalau pesan TERAKHIR di chat ini udah auto-reply yang sama.
      if (autoReplySettings.enabled && autoReplySettings.text.trim()) {
        const lastMsg = messages[messages.length - 1];
        const alreadyReplied = lastMsg?.isSystem && lastMsg?.text === autoReplySettings.text;
        if (!alreadyReplied) {
          await addDoc(collection(db, `tickets/${id}/messages`), {
            text: autoReplySettings.text,
            senderId: 'system',
            senderName: 'Auto-Reply',
            createdAt: serverTimestamp(),
            isAdmin: true,
            isSystem: true,
          });
        }
      }
    }

    if (!isSystemAuto) setNewMessage('');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFile = e.target.files?.[0];
    if (!rawFile) return;

    // Reset input agar bisa re-upload file yang sama jika diinginkan
    e.target.value = '';

    setIsUploading(true);
    setUploadStatus('Memeriksa file...');

    try {
      const processed = await processMediaForUpload(rawFile, (statusText) => {
        setUploadStatus(statusText);
      });

      setUploadStatus('Mengunggah file...');
      const cleanFileName = `${Date.now()}_${processed.file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const storageRef = ref(storage, `tickets/${id}/${cleanFileName}`);
      const uploadTask = await uploadBytesResumable(storageRef, processed.file);
      const downloadURL = await getDownloadURL(uploadTask.ref);

      await sendMessage(
        null, 
        downloadURL, 
        false, 
        '', 
        processed.file.type || rawFile.type, 
        processed.file.name
      );
    } catch (error: any) {
      PremiumAlert.fire({ 
        title: 'Gagal Mengunggah', 
        text: error?.message || 'Terjadi kesalahan saat memproses file.', 
        icon: 'error' 
      });
    } finally {
      setIsUploading(false);
      setUploadStatus('');
    }
  };

  const submitWarrantyClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceFile) return PremiumAlert.fire({ title: 'Invalid', text: 'Invoice wajib dilampirkan!', icon: 'warning' });
    
    setIsUploadingInvoice(true);
    try {
      const storageRef = ref(storage, `invoices/${id}/${Date.now()}_${invoiceFile.name}`);
      const uploadTask = await uploadBytesResumable(storageRef, invoiceFile);
      const downloadURL = await getDownloadURL(uploadTask.ref);

      const pin = ticket?.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
      const res = await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: id, pin, action: 'warranty_claim', invoiceUrl: downloadURL }),
      });
      if (!res.ok) throw new Error('Gagal menyimpan klaim garansi');

      await sendMessage(null, downloadURL, true, "🛡️ [PENGAJUAN GARANSI]\nPelanggan telah mengajukan klaim garansi dan melampirkan bukti Invoice pembelian. Mohon tim Admin segera melakukan verifikasi dokumen.");
      
      await addDoc(collection(db, `tickets/${id}/logs`), { 
        text: `Pelanggan mengajukan klaim garansi dan mengunggah invoice.`, 
        createdAt: serverTimestamp() 
      });

      setWarrantyModal(false);
      setInvoiceFile(null);
      PremiumAlert.fire({ title: 'Terkirim!', text: 'Pengajuan garansi Anda sedang ditinjau.', icon: 'success' });
    } catch (error) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengunggah dokumen.', icon: 'error' });
    } finally {
      setIsUploadingInvoice(false);
    }
  };

  // [+] FUNGSI KIRIM BUKTI PENGIRIMAN
  const submitShippingProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shippingFile) return PremiumAlert.fire({ title: 'Invalid', text: 'Foto resi / bukti kirim wajib dilampirkan!', icon: 'warning' });
    
    setIsUploadingShipping(true);
    try {
      const storageRef = ref(storage, `shipping_proofs/${id}/${Date.now()}_${shippingFile.name}`);
      const uploadTask = await uploadBytesResumable(storageRef, shippingFile);
      const downloadURL = await getDownloadURL(uploadTask.ref);

      const pin = ticket?.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
      const res = await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: id, pin, action: 'shipping_proof', shippingProofUrl: downloadURL }),
      });
      if (!res.ok) throw new Error('Gagal menyimpan bukti pengiriman');

      await sendMessage(null, downloadURL, true, "📦 [KONFIRMASI PENGIRIMAN]\nPelanggan telah mengirimkan perangkat dan melampirkan bukti pengiriman. Status tiket berubah menjadi Menunggu Unit (Awaiting Device).");
      
      await addDoc(collection(db, `tickets/${id}/logs`), { 
        text: `Pelanggan mengunggah bukti resi pengiriman. Status pindah ke Awaiting Device.`, 
        createdAt: serverTimestamp() 
      });

      setSendDeviceModal(false);
      setShippingFile(null);
      PremiumAlert.fire({ title: 'Terkirim!', text: 'Bukti pengiriman berhasil diunggah. Kami akan meninjau unit Anda saat tiba.', icon: 'success' });
    } catch (error) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengunggah foto resi.', icon: 'error' });
    } finally {
      setIsUploadingShipping(false);
    }
  };

  // Field costStatus/status/costDetails/totalCost, log, dan pesan sistem di chat
  // udah ditulis lewat /api/service/cost-decision — di sini tinggal kirim email
  // konfirmasi & tampilkan notifikasi sukses.
  const handlePolicyResponse = async (accepted: boolean) => {
    if (!accepted) {
      const confirm = await PremiumConfirm.fire({
        title: 'Tidak Setuju?',
        text: 'Perbaikan unit tetap berjalan, dan tim kami akan menghubungi Anda untuk membahas ketentuan ini.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Ya, Tidak Setuju',
        cancelButtonText: 'Kembali',
      });
      if (!confirm.isConfirmed) return;
    }
    setIsAnsweringPolicy(true);
    try {
      const pin = ticket?.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
      const res = await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: id, pin, action: 'policy_response', accepted }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 409) throw new Error(data.error || 'Gagal menyimpan jawaban.');
    } catch (err: any) {
      PremiumAlert.fire({ title: 'Gagal', text: err.message || 'Gagal menyimpan jawaban. Coba lagi.', icon: 'error' });
    } finally {
      setIsAnsweringPolicy(false);
    }
  };

  const handleCostApproved = async (status?: string) => {
    const waitPart = status === 'Waiting Sparepart';
    if (ticket.userEmail && !ticket.userEmail.endsWith('.local')) {
      fetch('/api/send-service-email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ticket.userEmail, ticketId: ticket.id, pin: ticket.trackingPin, brand, status: waitPart ? 'Waiting Sparepart' : 'In Repair', message: waitPart ? 'Persetujuan biaya telah kami terima. Perbaikan dimulai setelah sparepart tiba.' : 'Pembayaran/Persetujuan biaya telah kami terima. Teknisi kami akan segera memulai proses perbaikan perangkat Anda.' })
      }).catch(err => console.warn("Email error:", err));
    }
    PremiumAlert.fire({ title: 'Disetujui', text: 'Terima kasih, perbaikan akan dilanjutkan.', icon: 'success' });
  };

  const handleCostRejected = async () => {
    PremiumAlert.fire({ title: 'Ditolak', text: 'Tiket diteruskan ke tim untuk dibatalkan.', icon: 'info' });
  };

  const handleReconsult = async () => {
    if (!ticket?.id || reconsulting) return;
    setReconsulting(true);
    try {
      const pin = ticket.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
      const res = await fetch('/api/service/reconsult', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId: ticket.id, pin }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ticketId) {
        throw new Error(data.error || 'Gagal membuka konsultasi ulang.');
      }
      if (data.pin) localStorage.setItem(SAVED_PIN_KEY, data.pin);
      router.push(ticketPath(data.brand, data.ticketId));
    } catch (err: any) {
      PremiumAlert.fire({
        title: 'Gagal',
        text: err?.message || 'Tidak dapat membuka konsultasi ulang.',
        icon: 'error',
      });
    } finally {
      setReconsulting(false);
    }
  };

  const handlePayWithDoku = async () => {
    if (!ticket?.id || dokuActionBusy) return;
    setDokuActionBusy('pay');
    try {
      const pin = ticket.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
      const res = await fetch('/api/service/doku/checkout', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId: ticket.id, pin, mode: 'customer' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.alreadyPaid) {
        PremiumAlert.fire({
          title: 'Sudah Lunas',
          text: 'Pembayaran untuk tiket ini sudah diterima & tercatat lunas.',
          icon: 'success',
        });
        return;
      }
      if (!res.ok || !data.paymentUrl) {
        throw new Error(data.error || 'Gagal membuka halaman pembayaran DOKU.');
      }
      window.location.href = data.paymentUrl;
    } catch (err: any) {
      PremiumAlert.fire({
        title: 'Gagal Memproses Pembayaran',
        text: err?.message || 'Tidak dapat terhubung ke DOKU. Silakan coba lagi.',
        icon: 'error',
      });
    } finally {
      setDokuActionBusy(null);
    }
  };

  const handleCheckDokuStatus = async () => {
    if (!ticket?.id || dokuActionBusy) return;
    setDokuActionBusy('status');
    try {
      const pin = ticket.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
      const res = await fetch('/api/service/doku/status', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId: ticket.id, pin }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal cek status pembayaran.');
      if (data.paid) {
        PremiumAlert.fire({
          title: 'Pembayaran Lunas!',
          text: `Pembayaran Rp ${Number(data.paymentConfirmedAmount || 0).toLocaleString('id-ID')} via ${data.paymentMethod || 'DOKU'} terverifikasi.`,
          icon: 'success',
        });
      } else if (data.status === 'EXPIRED' || data.status === 'FAILED') {
        PremiumAlert.fire({
          title: 'Link Pembayaran Kedaluwarsa',
          text: 'Sesi DOKU sebelumnya telah kedaluwarsa. Klik "Bayar Sekarang via DOKU" untuk membuat pembayaran baru.',
          icon: 'info',
        });
      } else {
        PremiumAlert.fire({
          title: 'Belum Terbayar',
          text: 'Pembayaran DOKU belum tercatat masuk. Selesaikan pembayaran di halaman DOKU lalu cek lagi.',
          icon: 'info',
        });
      }
    } catch (err: any) {
      PremiumAlert.fire({ title: 'Gagal Cek Status', text: err?.message || 'Terjadi kesalahan.', icon: 'error' });
    } finally {
      setDokuActionBusy(null);
    }
  };

  const handleSwitchToPayAtPickup = async () => {
    if (!ticket?.id || dokuActionBusy) return;
    setDokuActionBusy('switch');
    try {
      const pin = ticket.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
      const res = await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          ticketId: ticket.id,
          pin,
          action: 'switch_payment_preference',
          paymentPreference: 'PAY_AT_PICKUP',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal mengubah metode bayar.');
      PremiumAlert.fire({
        title: 'Dialihkan ke Bayar di Toko',
        text: 'Pembayaran akan diselesaikan melalui DOKU saat serah terima unit di toko.',
        icon: 'success',
      });
    } catch (err: any) {
      PremiumAlert.fire({ title: 'Info', text: err?.message || 'Gagal mengubah opsi bayar.', icon: 'info' });
    } finally {
      setDokuActionBusy(null);
    }
  };

  if (!ticket) return <div className="min-h-screen bg-[#f4f4f5] flex items-center justify-center"><div className="animate-spin border-4 border-black border-t-transparent w-8 h-8 rounded-full"></div></div>;

  const isTicketCancelled = isCancelledTicket(ticket);
  const totalBill = isTicketCancelled ? Math.max(0, Number(ticket.cancelFee) || 0) : Math.max(0, billedRepairAmount(ticket));
  const paidAmt =
    isTicketCancelled && ticket.cancelFeePaid
      ? totalBill
      : ticket.paymentConfirmed || ticket.paymentStatus === 'PAID'
      ? Math.max(0, Number(ticket.paymentConfirmedAmount) || totalBill)
      : ticket.paymentStatus === 'PARTIAL'
      ? Math.max(0, Number(ticket.paymentConfirmedAmount) || 0)
      : 0;
  const outstandingAmt = Math.max(0, totalBill - paidAmt);
  const isBillPaid = totalBill > 0 && outstandingAmt === 0;
  const showPaymentSection =
    totalBill > 0 && (isTicketCancelled ? true : ticket.costStatus === 'Approved');
  const hasPendingDokuSession = Boolean(ticket.dokuPayment?.invoiceNumber && ticket.dokuPayment?.status === 'PENDING');

  const steps = ['Consultation', 'Awaiting Device', 'In Queue', 'On Check', 'Waiting Sparepart', 'In Repair', 'Completed'];
  
  const isCustomerPendingPart =
    !isTicketCancelled &&
    !['Completed', 'Void', 'Closed', 'Cancelled', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(ticket.status) &&
    (ticket.status === 'Waiting Sparepart' || !!ticket.partApprovalPending || !!ticket.manualPendingPart);

  let currentMappedStatus = ticket.status;
  if (ticket.status === 'Waiting Approval' || ticket.status === 'Waiting Cancel' || ticket.status === 'Waiting Pricing') {
    currentMappedStatus = (ticket.partApprovalPending || ticket.manualPendingPart) ? 'Waiting Sparepart' : 'On Check';
  } else if (ticket.status === 'Approved - Ready to Repair') {
    currentMappedStatus = (ticket.partApprovalPending || ticket.manualPendingPart) ? 'Waiting Sparepart' : 'In Repair';
  } else if (['Void', 'Ready to Pickup', 'Cancelled - Pending Payment', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store'].includes(ticket.status)) currentMappedStatus = 'Completed';
  else if (ticket.status === 'In Transit to Center') currentMappedStatus = 'Awaiting Device';
  // Teknisi sekarang bisa langsung tandai "Completed" pas lapor diagnosa (unitnya
  // udah dibenerin di tempat), TAPI kalau biaya belum diajukan/di-ACC (costStatus
  // masih Needs Pricing/Awaiting Approval), jangan ditampilin sebagai udah beneran
  // kelar — customer bisa salah kira "siap diambil" padahal masih nunggu harga.
  else if (ticket.status === 'Completed' && ['Needs Pricing', 'Awaiting Approval'].includes(ticket.costStatus)) currentMappedStatus = 'On Check';
  
  const currentStepIndex = steps.indexOf(currentMappedStatus);
  const customerNameDisplay = ticket.userName !== 'Pelanggan' ? ticket.userName : (ticket.userEmail ? ticket.userEmail.split('@')[0] : 'Tamu');
  const isSelfCheckInWaiting = ticket.origin === 'self_checkin' && ticket.status === 'Awaiting Device';
  const bookmarkUrl = typeof window !== 'undefined'
    ? `${window.location.origin}${ticketPath(ticket.brand, ticket.id)}${ticket.trackingPin ? `?pin=${ticket.trackingPin}` : ''}`
    : '';
  const handleCopyBookmarkLink = async () => {
    if (!bookmarkUrl) return;
    try {
      await navigator.clipboard?.writeText(bookmarkUrl);
      setCopiedBookmark(true);
      setTimeout(() => setCopiedBookmark(false), 2500);
    } catch {
      // Abaikan jika clipboard ditolak
    }
  };
  const isAwaitingCostApproval =
    !['Approved', 'Offer Rejected', 'Rejected'].includes(ticket.costStatus) &&
    !['Waiting Cancel', 'Cancelled', 'Cancel Perbaikan'].includes(ticket.status) &&
    (ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval');
  const hasClaimedWarranty = ticket.isWarranty || ticket.warrantyStatus;

  // Tiket batal ikut dihitung — unitnya tetap wajib diambil dalam batas yang sama.
  const pickupInfo = isReadyForPickup(ticket) ? (() => {
    const readySince = pickupReadySince(ticket);
    const left = unclaimedDaysLeft(readySince);
    return {
      readySince,
      deadline: unclaimedDeadline(readySince),
      left,
      leftLabel: left === 0 ? 'hari terakhir' : `${left} hari lagi`,
      isOverdue: isUnclaimedOverdue(readySince),
      isNearDeadline: left <= 14,
    };
  })() : null;

  // LACI INFORMASI SEBELAH KIRI (Glassmorphism & Premium Design)
  const renderTicketDetailsPanel = () => (
    <div className="flex flex-col gap-5">
      <div className="svc-dark bg-black/90 backdrop-blur-2xl p-6 rounded-[2rem] border border-white/10 shadow-[0_10px_40px_rgba(0,0,0,0.15)] transition-all overflow-hidden relative">
        <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none"></div>
        
        <div className="flex justify-between items-start cursor-pointer group relative z-10" onClick={() => setIsDetailsExpanded(!isDetailsExpanded)}>
          <div>
            <h2 className="text-lg font-black text-white mb-1 leading-tight line-clamp-1">{ticket.productName || 'Menunggu Input Resepsionis'}</h2>
            <p className="text-[11px] font-bold uppercase tracking-widest text-gray-400">{customerNameDisplay}</p>
          </div>
          <div className={`w-8 h-8 rounded-full flex items-center justify-center transition-all shrink-0 ${isDetailsExpanded ? 'bg-white text-black shadow-[0_0_15px_rgba(255,255,255,0.3)]' : 'bg-white/10 text-white/50 group-hover:bg-white/20'}`}>
            <ChevronDown size={16} className={`transition-transform duration-500 ${isDetailsExpanded ? 'rotate-180' : ''}`} />
          </div>
        </div>

        <div className={`grid transition-all duration-500 ease-[cubic-bezier(0.4,0,0.2,1)] ${isDetailsExpanded ? 'grid-rows-[1fr] opacity-100 mt-6' : 'grid-rows-[0fr] opacity-0 mt-0'}`}>
          <div className="overflow-hidden">
            <div className="flex justify-between items-center bg-white/5 backdrop-blur-md p-4 rounded-2xl border border-white/10 mb-5 shadow-inner">
               <div>
                  <p className="text-[9px] font-bold text-white/50 uppercase tracking-widest mb-1">Ticket ID</p>
                  <p className="text-[11px] font-black text-white tracking-widest">{ticket.id.replace(/-/g, '')}</p>
               </div>
               <div className="text-right">
                  <p className="text-[9px] font-bold text-white/50 uppercase tracking-widest mb-1">Tracking PIN</p>
                  <p className="text-[12px] font-black text-white tracking-[0.3em] mb-1">{ticket.trackingPin || 'N/A'}</p>
                  {ticket.userEmail && (
                    <button
                      onClick={async () => {
                        try {
                          await fetch('/api/send-service-email', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              email: ticket.userEmail,
                              ticketId: ticket.id,
                              action: 'RESEND_PIN',
                              pin: ticket.trackingPin,
                              brand,
                              customerName: ticket.userName,
                              productName: ticket.productName,
                            }),
                          });
                          PremiumAlert.fire({ title: 'PIN Terkirim!', text: `PIN sudah dikirim ke ${ticket.userEmail}`, icon: 'success' });
                        } catch {
                          PremiumAlert.fire({ title: 'Error', text: 'Gagal kirim email PIN', icon: 'error' });
                        }
                      }}
                      className="text-[9px] font-bold text-white/40 hover:text-white/80 uppercase tracking-widest underline underline-offset-2 transition-colors"
                    >
                      Kirim ulang ke email
                    </button>
                  )}
               </div>
            </div>

            <div className="space-y-5 border-t border-white/10 pt-5">
              {ticket.previousTicketId && (
                <div className="bg-white/5 p-3.5 rounded-2xl border border-white/10 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-white/60 uppercase tracking-widest">Konsultasi Lanjutan</span>
                  <button
                    type="button"
                    onClick={() => switchToTicket(ticket.previousTicketId, ticket.trackingPin, ticket.brand)}
                    className="text-[11px] font-black text-emerald-400 hover:underline font-mono"
                  >
                    #{ticket.previousTicketId} →
                  </button>
                </div>
              )}
              <div>
                <p className="text-[10px] font-bold text-white/50 uppercase tracking-widest mb-2 flex items-center gap-1.5"><Info size={12}/> KELUHAN AWAL</p>
                <div className="bg-white/5 p-4 rounded-2xl border border-white/10 max-h-32 overflow-y-auto custom-scrollbar">
                  <p className="text-xs font-medium text-white/80 leading-relaxed">{ticket.issueSummary || 'Sedang dilengkapi Resepsionis di meja.'}</p>
                </div>
              </div>

              {ticket.kelengkapan && (
                <div>
                  <p className="text-[10px] font-bold text-white/50 uppercase tracking-widest mb-2 flex items-center gap-1.5"><Info size={12}/> KELENGKAPAN &amp; KONDISI FISIK</p>
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/10 max-h-32 overflow-y-auto custom-scrollbar">
                    <p className="text-xs font-medium text-white/80 leading-relaxed">{ticket.kelengkapan}</p>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleCopyBookmarkLink}
                className="w-full py-2.5 px-3.5 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-bold text-white flex items-center justify-center gap-2 transition"
              >
                {copiedBookmark ? <Check size={14} className="text-emerald-400" /> : <Bookmark size={14} />}
                <span>{copiedBookmark ? 'Link Status & Koordinasi Disalin!' : 'Salin Link untuk Bookmark'}</span>
              </button>

              {ticket.techNotes && (
                <div>
                  <p className="text-[10px] font-bold text-white/50 uppercase tracking-widest mb-2 flex items-center gap-1.5"><Wrench size={12}/> HASIL ANALISA TEKNISI</p>
                  <div className="bg-white/5 p-4 rounded-2xl border border-white/10 max-h-32 overflow-y-auto custom-scrollbar">
                    <p className="text-xs font-medium text-emerald-400 leading-relaxed">{ticket.techNotes}</p>
                  </div>
                </div>
              )}

              {(ticket.voidCheck || ticket.status === 'Void') && (
                <div className="p-4 rounded-2xl border flex items-center gap-3 backdrop-blur-md bg-white/5 border-white/10">
                  <Ban className="text-gray-400 shrink-0" size={20}/>
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-widest text-white/50">Status Pengecekan</p>
                    <p className="font-black text-xs mt-0.5 text-white">Tiket Void (Bebas Biaya Perbaikan)</p>
                  </div>
                </div>
              )}

              {ticket.noFaultFound && !ticket.voidCheck && ticket.status !== 'Void' && (
                <div className="p-4 rounded-2xl border flex items-center gap-3 backdrop-blur-md bg-emerald-500/10 border-emerald-500/20">
                  <ShieldCheck className="text-emerald-400 shrink-0" size={20}/>
                  <div>
                    <p className="text-[9px] font-bold uppercase tracking-widest text-emerald-400/70">Status Pengecekan</p>
                    <p className="font-black text-xs mt-0.5 text-emerald-300">Unit Aman / Normal Saat Dicek</p>
                  </div>
                </div>
              )}

              {ticket.totalCost > 0 && (
                <div className="bg-white/5 p-4 rounded-2xl border border-white/10 flex justify-between items-center">
                  <p className="text-[10px] font-bold text-white/50 uppercase tracking-widest">Total Tagihan</p>
                  <p className="font-black text-lg text-white">{`Rp ${ticket.totalCost.toLocaleString('id-ID')}`}</p>
                </div>
              )}

              {hasClaimedWarranty && (
                <div className={`p-4 rounded-2xl border flex items-center gap-3 backdrop-blur-md ${ticket.warrantyStatus === 'Rejected' ? 'bg-red-500/10 border-red-500/20' : 'bg-amber-500/10 border-amber-500/20'}`}>
                  {ticket.warrantyStatus === 'Rejected' ? <Ban className="text-red-400" size={20}/> : <ShieldCheck className="text-amber-400" size={20}/>}
                  <div>
                    <p className={`text-[9px] font-bold uppercase tracking-widest ${ticket.warrantyStatus === 'Rejected' ? 'text-red-400/70' : 'text-amber-400/70'}`}>Status Garansi</p>
                    <p className={`font-black text-xs mt-0.5 ${ticket.warrantyStatus === 'Rejected' ? 'text-red-400' : 'text-amber-400'}`}>
                       {ticket.warrantyStatus === 'Pending' ? 'Menunggu Verifikasi' : ticket.warrantyStatus === 'Approved' ? 'Garansi Aktif' : ticket.warrantyStatus === 'Rejected' ? 'Klaim Ditolak' : 'Klaim Garansi'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {otherTickets.length > 0 && (
        <div className="w-full bg-white/70 backdrop-blur-xl p-5 rounded-[2rem] border border-white shadow-[0_8px_30px_rgb(0,0,0,0.05)]">
          <h3 className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-3">Perangkat Lain Saya</h3>
          <div className="space-y-2">
            {otherTickets.map((t) => (
              <button
                key={t.id}
                onClick={() => switchToTicket(t.id, t.trackingPin, t.brand)}
                className="w-full flex items-center justify-between gap-3 bg-white/80 hover:bg-white p-3 rounded-2xl border border-gray-100 transition-all active:scale-[0.98] text-left"
              >
                <div className="min-w-0">
                  <p className="text-xs font-black text-black truncate">{t.productName}</p>
                  <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">{t.status}</p>
                </div>
                <ArrowLeft size={14} className="text-gray-300 rotate-180 shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}

      <button onClick={() => setIsProgressModalOpen(true)} className="w-full bg-white/70 backdrop-blur-xl p-5 rounded-[2rem] border border-white shadow-[0_8px_30px_rgb(0,0,0,0.05)] hover:bg-white transition-all flex items-center justify-between group active:scale-[0.98]">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-black rounded-full flex items-center justify-center text-white shadow-md"><Map size={18} /></div>
          <div className="text-left">
            <h3 className="text-sm font-black text-black tracking-tight uppercase">Service Progress</h3>
            <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest mt-1">
              {isCustomerPendingPart ? 'Menunggu Ketersediaan Sparepart' : 'Lacak Status Perbaikan'}
            </p>
          </div>
        </div>
        <ArrowLeft size={16} className="text-gray-400 rotate-180 group-hover:translate-x-1 group-hover:text-black transition-all" />
      </button>

      {isCustomerPendingPart && (
        <div className="w-full p-5 rounded-[2rem] border bg-amber-50/90 border-amber-200 shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-9 h-9 rounded-full bg-amber-500 text-white flex items-center justify-center shrink-0">
              <Clock size={16} />
            </div>
            <div>
              <h4 className="text-xs font-black uppercase tracking-wider text-amber-900">Menunggu Sparepart</h4>
              <p className="text-[10px] font-bold uppercase tracking-widest text-amber-700">
                {ticket.partApproval?.status === 'OUT_OF_STOCK' ? 'Stok Sparepart Sedang Dipesan' : 'Konfirmasi Ketersediaan Gudang'}
              </p>
            </div>
          </div>
          <p className="text-[11px] leading-relaxed font-medium text-amber-900/80">
            Perbaikan unit Anda sementara menunggu kesiapan komponen pengganti dari gudang kami. Kami akan segera melanjutkan pengerjaan dan mengabari Anda begitu sparepart siap.
          </p>
        </div>
      )}

      {/* Status Siap Diambil & Hitung Mundur Batas Pengambilan (lib/unclaimedPolicy) */}
      {pickupInfo && (
        <div className={`w-full p-5 rounded-[2rem] border transition-all ${pickupInfo.isOverdue ? 'bg-red-50/90 border-red-200' : pickupInfo.isNearDeadline ? 'bg-amber-50/90 border-amber-200' : 'bg-emerald-50/90 border-emerald-200'} shadow-[0_8px_30px_rgb(0,0,0,0.04)]`}>
          <div className="flex items-center gap-3 mb-2.5">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 shadow-sm ${pickupInfo.isOverdue ? 'bg-red-500 text-white' : pickupInfo.isNearDeadline ? 'bg-amber-500 text-white' : 'bg-emerald-500 text-white'}`}>
              <Clock size={18} />
            </div>
            <div>
              <h4 className={`text-xs font-black uppercase tracking-wider ${pickupInfo.isOverdue ? 'text-red-800' : pickupInfo.isNearDeadline ? 'text-amber-900' : 'text-emerald-900'}`}>
                {pickupInfo.isOverdue ? 'Batas Pengambilan Lewat' : 'Unit Siap Diambil'}
              </h4>
              <p className={`text-[10px] font-bold uppercase tracking-widest ${pickupInfo.isOverdue ? 'text-red-600' : pickupInfo.isNearDeadline ? 'text-amber-700' : 'text-emerald-700'}`}>
                {pickupInfo.isOverdue ? 'Segera hubungi kami' : `Batas: ${formatDateID(pickupInfo.deadline)} (${pickupInfo.leftLabel})`}
              </p>
            </div>
          </div>
          <p className={`text-[11px] leading-relaxed font-medium ${pickupInfo.isOverdue ? 'text-red-700' : 'text-gray-600'}`}>
            {pickupInfo.isOverdue
              ? `Telah melewati batas ${UNCLAIMED_DAYS} hari sejak siap diambil (${formatDateID(pickupInfo.readySince)}). Sesuai ketentuan, unit dapat didaur ulang/dimusnahkan tanpa ganti rugi. Segera hubungi kami kalau unit masih ingin diambil.`
              : `Mohon ambil unit paling lambat ${formatDeadlineID(pickupInfo.deadline)}. Sesuai ketentuan servis, batas waktu pengambilan adalah ${UNCLAIMED_DAYS} hari sebelum unit diproses daur ulang tanpa ganti rugi.`}
          </p>
        </div>
      )}

      {/* Ketentuan 90 hari selalu kelihatan selama tiket aktif, bukan baru pas unit siap diambil. */}
      {!['Closed', 'Cancelled'].includes(ticket.status) && (!pickupInfo || needsCustomerPolicyResponse(ticket)) && (
        <div className={`w-full p-5 rounded-[2rem] border bg-white/80 backdrop-blur-xl shadow-[0_8px_30px_rgb(0,0,0,0.05)] ${ticket.customerPolicyResponse?.accepted === false ? 'border-red-200' : 'border-gray-200/80'}`}>
          <h4 className="text-xs font-black uppercase tracking-wider text-black mb-2">Batas Pengambilan Unit {UNCLAIMED_DAYS} Hari</h4>
          <p className="text-[11px] leading-relaxed font-medium text-gray-600">{needsCustomerPolicyResponse(ticket) ? unclaimedPolicyText(brand) : unclaimedPolicyHandover().id}</p>
          {ticket.customerPolicyResponse?.accepted === true && <p className="text-[10px] font-bold text-emerald-700 mt-2">Anda sudah menyetujui ketentuan ini.</p>}
          {ticket.unclaimedPolicyAcceptedVia === 'online_form' && <p className="text-[10px] font-bold text-emerald-700 mt-2">Anda menyetujui ketentuan ini saat membuat tiket.</p>}
          {ticket.customerPolicyResponse?.accepted === false && <p className="text-[10px] font-bold text-red-600 mt-2">Anda belum menyetujui. Tim kami akan menghubungi Anda, dan perbaikan unit tetap berjalan.</p>}
          {needsCustomerPolicyResponse(ticket) && (
            <div className="flex gap-2 mt-3">
              <button type="button" disabled={isAnsweringPolicy} onClick={() => handlePolicyResponse(true)} className="flex-1 py-2.5 rounded-xl bg-black text-white text-[10px] font-black uppercase tracking-widest hover:bg-gray-800 transition disabled:opacity-50">Setuju</button>
              {ticket.customerPolicyResponse?.accepted !== false && (
                <button type="button" disabled={isAnsweringPolicy} onClick={() => handlePolicyResponse(false)} className="flex-1 py-2.5 rounded-xl bg-white border border-gray-300 text-gray-700 text-[10px] font-black uppercase tracking-widest hover:border-black transition disabled:opacity-50">Tidak Setuju</button>
              )}
            </div>
          )}
        </div>
      )}

      {storeMapsLink && ['Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Closed'].includes(ticket.status) && (
        <a
          href={storeMapsLink}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full bg-amber-50/80 backdrop-blur-xl p-5 rounded-[2rem] border border-amber-100 shadow-[0_8px_30px_rgb(0,0,0,0.05)] hover:bg-amber-50 transition-all flex items-center justify-between group active:scale-[0.98]"
        >
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-amber-400 rounded-full flex items-center justify-center text-white shadow-md"><Star size={18} /></div>
            <div className="text-left">
              <h3 className="text-sm font-black text-black tracking-tight uppercase">Puas Dengan Layanan Kami?</h3>
              <p className="text-[9px] text-amber-700 font-bold uppercase tracking-widest mt-1">Beri Ulasan di Google Maps</p>
            </div>
          </div>
          <ArrowLeft size={16} className="text-amber-400 rotate-180 group-hover:translate-x-1 group-hover:text-amber-600 transition-all" />
        </a>
      )}

      {ticket.status === 'Waiting Cancel' && (
        <div className="bg-red-50/80 backdrop-blur-md p-6 rounded-[2rem] border border-red-100 text-center">
          <Ban size={32} className="mx-auto mb-3 text-red-500" />
          <h3 className="text-xs font-black uppercase tracking-widest text-red-600 mb-2">Menunggu Batal</h3>
          <p className="text-[11px] font-medium text-red-500/80">Penawaran ditolak. Menunggu konfirmasi admin.</p>
        </div>
      )}

      {/* Batal tapi unit masih dalam proses dikembalikan — jangan sampai customer
          ngira ini "perbaikan selesai" cuma karena statusnya Ready to Pickup dsb. */}
      {ticket.isCancelled && ['Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(ticket.status) && (
        <div className="bg-red-50/80 backdrop-blur-md p-6 rounded-[2rem] border border-red-100 text-center">
          <Ban size={32} className="mx-auto mb-3 text-red-500" />
          <h3 className="text-xs font-black uppercase tracking-widest text-red-600 mb-2">Perbaikan Dibatalkan</h3>
          <p className="text-[11px] font-medium text-red-500/80">
            Unit sedang dalam proses pengembalian kepada Anda.
            {!ticket.cancelFeePaid && Number(ticket.cancelFee) > 0
              ? ` Biaya pengecekan Rp ${Number(ticket.cancelFee).toLocaleString('id-ID')} dibayarkan saat serah terima unit.`
              : ' Tidak ada biaya yang perlu dibayar.'}
          </p>
        </div>
      )}

      {showPaymentSection && (
        <div
          className={`w-full p-5 rounded-[2rem] border shadow-[0_8px_30px_rgb(0,0,0,0.05)] ${
            isBillPaid
              ? 'bg-emerald-50/90 border-emerald-200'
              : ticket.paymentPreference === 'PAY_AT_PICKUP'
              ? 'bg-white/90 border-blue-200'
              : 'bg-amber-50/90 border-amber-200'
          }`}
        >
          <div className="flex items-start justify-between gap-2 mb-2">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-gray-500">
                {isTicketCancelled ? 'Tagihan Biaya Pengecekan' : 'Status Pembayaran'}
              </p>
              <p className="text-lg font-black text-gray-900 mt-0.5 tabular-nums">
                Rp {totalBill.toLocaleString('id-ID')}
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                isBillPaid
                  ? 'bg-emerald-600 text-white'
                  : ticket.paymentPreference === 'PAY_AT_PICKUP'
                  ? 'bg-blue-100 text-blue-800'
                  : 'bg-amber-500 text-white'
              }`}
            >
              {isBillPaid
                ? 'Lunas'
                : ticket.paymentPreference === 'PAY_AT_PICKUP'
                ? 'Bayar di Toko'
                : 'Belum Lunas'}
            </span>
          </div>

          {isBillPaid ? (
            <div className="space-y-1 text-[11px] text-emerald-800 font-medium">
              <p>
                Metode: <b>{ticket.paymentMethod || 'DOKU'}</b>
              </p>
              {ticket.dokuPayment?.invoiceNumber && (
                <p className="font-mono text-[10px] text-emerald-700">
                  Ref: {ticket.dokuPayment.invoiceNumber}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {paidAmt > 0 && (
                <p className="text-[11px] text-amber-800 font-semibold">
                  Sudah dibayar Rp {paidAmt.toLocaleString('id-ID')} · Sisa{' '}
                  <b>Rp {outstandingAmt.toLocaleString('id-ID')}</b>
                </p>
              )}
              <p className="text-[11px] text-gray-600 leading-relaxed font-medium">
                {!dokuEnabled
                  ? 'Pembayaran dilakukan saat pengambilan unit di toko atau melalui konfirmasi dengan tim After Sales kami.'
                  : ticket.paymentPreference === 'PAY_AT_PICKUP'
                  ? 'Anda memilih bayar saat pengambilan di toko (via DOKU). Anda juga bisa langsung melunasinya sekarang secara online.'
                  : 'Selesaikan pembayaran tagihan Anda melalui DOKU (Virtual Account, QRIS, Kartu, atau E-Wallet).'}
              </p>
              {dokuEnabled && !['Closed', 'Cancelled'].includes(ticket.status) && (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    disabled={!!dokuActionBusy}
                    onClick={handlePayWithDoku}
                    className="w-full py-2.5 px-4 rounded-xl bg-black text-white text-[10px] font-black uppercase tracking-widest hover:bg-gray-800 transition flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <CreditCard size={13} />
                    {dokuActionBusy === 'pay' ? 'Menghubungkan DOKU...' : 'Bayar Sekarang via DOKU'}
                  </button>
                  <div className="flex gap-2">
                    {hasPendingDokuSession && (
                      <button
                        type="button"
                        disabled={!!dokuActionBusy}
                        onClick={handleCheckDokuStatus}
                        className="flex-1 py-2 px-3 rounded-xl bg-white border border-gray-200 text-gray-700 text-[10px] font-bold uppercase tracking-wider hover:border-black transition flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw size={11} className={dokuActionBusy === 'status' ? 'animate-spin' : ''} />
                        Cek Status
                      </button>
                    )}
                    {ticket.paymentPreference !== 'PAY_AT_PICKUP' && (
                      <button
                        type="button"
                        disabled={!!dokuActionBusy}
                        onClick={handleSwitchToPayAtPickup}
                        className="flex-1 py-2 px-3 rounded-xl bg-white border border-gray-200 text-gray-600 text-[10px] font-bold hover:border-black transition flex items-center justify-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        <Store size={11} />
                        Bayar di Toko
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {ticket.status === 'Cancelled - Pending Payment' && (
        <div className="bg-orange-50/80 backdrop-blur-md p-6 rounded-[2rem] border border-orange-100 text-center">
          <Clock size={32} className="mx-auto mb-3 text-orange-500" />
          <h3 className="text-xs font-black uppercase tracking-widest text-orange-600 mb-2">Menunggu Pembayaran</h3>
          <p className="text-[11px] font-medium text-orange-700/80">
            {dokuEnabled
              ? 'Silakan selesaikan biaya pengecekan via tombol Bayar DOKU di atas atau saat serah terima di toko.'
              : 'Silakan selesaikan biaya pengecekan saat serah terima unit di toko atau konfirmasi tim kami.'}
          </p>
        </div>
      )}
    </div>
  );

  return (
    // [+] FIX MOBILE: Menggunakan 100dvh dan overflow-hidden agar seluruh screen tidak bisa scroll, yang scroll hanya bagian chat
    <div className={`${custFont.variable} svc-cust flex flex-col h-[100dvh] bg-[#f8f8f9] lg:bg-gradient-to-br lg:from-[#ffffff] lg:to-[#f0f0f5] font-sans text-[#131317] overflow-hidden`}>
      {/* MODALS TETAP SAMA SEPERTI SEBELUMNYA ... */}
      {isProgressModalOpen && (
        <div className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-xl flex items-center justify-center p-4">
          <div className="bg-white/90 backdrop-blur-2xl p-8 rounded-[2rem] border border-white max-w-sm w-full shadow-2xl relative">
            <button onClick={() => setIsProgressModalOpen(false)} className="absolute top-5 right-5 w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-500 hover:text-black transition-colors"><X size={16} /></button>
            <div className="mb-8">
              <h3 className="text-xl font-black uppercase tracking-tight text-black mb-1">Service Progress</h3>
              <p className="text-[11px] font-bold uppercase tracking-widest text-gray-400">{ticket.productName}</p>
            </div>
            
            <div className="relative pl-6 space-y-8 before:absolute before:inset-0 before:ml-[11px] before:-translate-x-px before:h-[90%] before:mt-2 before:w-0.5 before:bg-gradient-to-b before:from-black before:via-gray-300 before:to-transparent">
              {steps.map((step, index) => {
                const isCompleted = index < currentStepIndex;
                const isActive = index === currentStepIndex;
                return (
                  <div key={step} className="relative z-10 flex items-center group">
                    <div className={`absolute -left-[30px] flex items-center justify-center w-5 h-5 rounded-full border-2 transition-all ${isCompleted ? 'border-black text-white bg-black' : isActive ? 'border-black bg-white ring-4 ring-black/10' : 'border-gray-300 bg-white'}`}>
                      {isCompleted && <CheckCircle2 size={12} className="text-white"/>}
                      {isActive && <div className="w-2 h-2 bg-black rounded-full"></div>}
                    </div>
                    <div>
                      <p className={`text-xs font-black uppercase tracking-widest transition-colors ${isActive ? 'text-black' : isCompleted ? 'text-gray-400' : 'text-gray-300'}`}>{step}</p>
                      {isActive && <p className="text-[9px] font-bold text-white bg-black uppercase tracking-widest inline-block px-2 py-0.5 rounded-md mt-1 shadow-sm">Current Phase</p>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {warrantyModal && (
        <div className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-xl flex items-center justify-center p-4">
          <div className="bg-white/90 backdrop-blur-2xl p-8 rounded-[2rem] border border-white max-w-sm w-full shadow-2xl relative">
            <button onClick={() => {setWarrantyModal(false); setInvoiceFile(null);}} className="absolute top-5 right-5 w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-500 hover:text-black transition-colors"><X size={16} /></button>
            <div className="w-14 h-14 bg-amber-50 text-amber-500 rounded-2xl flex items-center justify-center mb-6 border border-amber-100"><ShieldCheck size={24} /></div>
            <h3 className="text-xl font-black mb-2 uppercase tracking-tight text-black">Klaim Garansi</h3>
            <div className="bg-amber-50 border border-amber-100 p-4 rounded-xl mb-6">
               <p className="text-xs text-amber-800 font-medium leading-relaxed">
                 <strong className="font-black text-amber-600">Peringatan:</strong> Anda diwajibkan mengunggah bukti pembelian (Invoice/Nota).
               </p>
            </div>
            
            <form onSubmit={submitWarrantyClaim}>
               <div className="mb-6">
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Unggah Invoice (Foto/PDF)</label>
                  <div onClick={() => invoiceInputRef.current?.click()} className={`w-full border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${invoiceFile ? 'border-black bg-gray-50' : 'border-gray-200 hover:border-black bg-white hover:bg-gray-50'}`}>
                     <input type="file" required ref={invoiceInputRef} onChange={(e) => setInvoiceFile(e.target.files?.[0] || null)} className="hidden" accept="image/*,.pdf" />
                     {invoiceFile ? (
                        <div className="flex flex-col items-center gap-2">
                           <CheckCheck size={24} className="text-black"/>
                           <p className="text-[11px] font-bold text-black line-clamp-1">{invoiceFile.name}</p>
                        </div>
                     ) : (
                        <div className="flex flex-col items-center gap-2 text-gray-400">
                           <Upload size={24}/>
                           <p className="text-[10px] font-bold uppercase tracking-widest mt-1">Pilih File Invoice</p>
                        </div>
                     )}
                  </div>
               </div>

               <div className="flex gap-3">
                  <button type="button" onClick={() => {setWarrantyModal(false); setInvoiceFile(null);}} className="flex-1 py-4 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
                  <button type="submit" disabled={!invoiceFile || isUploadingInvoice} className="flex-1 py-4 bg-black text-white text-[10px] font-bold uppercase tracking-widest rounded-xl transition hover:bg-gray-800 disabled:opacity-50 flex justify-center items-center gap-2 shadow-md">
                    {isUploadingInvoice ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : 'Ajukan Klaim'}
                  </button>
               </div>
            </form>
          </div>
        </div>
      )}

      {/* [+] MODAL KIRIM PERANGKAT (UPLOAD RESI) */}
      {sendDeviceModal && (
        <div className="fixed inset-0 z-[100] bg-black/40 backdrop-blur-xl flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white/90 backdrop-blur-2xl p-8 rounded-[2rem] border border-white max-w-sm w-full shadow-2xl relative">
            <button onClick={() => {setSendDeviceModal(false); setShippingFile(null);}} className="absolute top-5 right-5 w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-500 hover:text-black transition-colors"><X size={16} /></button>
            <div className="w-14 h-14 bg-blue-50 text-blue-500 rounded-2xl flex items-center justify-center mb-6 border border-blue-100"><Upload size={24} /></div>
            <h3 className="text-xl font-black mb-2 uppercase tracking-tight text-black">Kirim Perangkat</h3>
            <div className="bg-blue-50 border border-blue-100 p-4 rounded-xl mb-6">
               <p className="text-[11px] text-blue-800 font-medium leading-relaxed">
                 Harap unggah <strong className="font-black text-blue-600">Foto Resi Kurir</strong> atau bukti serah terima jika Anda menitipkan ke cabang (Walk-in).
               </p>
            </div>
            
            <form onSubmit={submitShippingProof}>
               <div className="mb-6">
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Upload Bukti Resi</label>
                  <div onClick={() => document.getElementById('shippingInput')?.click()} className={`w-full border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${shippingFile ? 'border-black bg-gray-50' : 'border-gray-200 hover:border-black bg-white hover:bg-gray-50'}`}>
                     <input id="shippingInput" type="file" required onChange={(e) => setShippingFile(e.target.files?.[0] || null)} className="hidden" accept="image/*,.pdf" />
                     {shippingFile ? (
                        <div className="flex flex-col items-center gap-2">
                           <CheckCheck size={24} className="text-black"/>
                           <p className="text-[11px] font-bold text-black line-clamp-1">{shippingFile.name}</p>
                        </div>
                     ) : (
                        <div className="flex flex-col items-center gap-2 text-gray-400">
                           <Upload size={24}/>
                           <p className="text-[10px] font-bold uppercase tracking-widest mt-1">Pilih Foto Resi</p>
                        </div>
                     )}
                  </div>
               </div>

               <div className="flex gap-3">
                  <button type="button" onClick={() => {setSendDeviceModal(false); setShippingFile(null);}} className="flex-1 py-4 bg-gray-100 text-gray-600 text-[10px] font-bold uppercase tracking-widest rounded-xl hover:bg-gray-200 transition">Batal</button>
                  <button type="submit" disabled={!shippingFile || isUploadingShipping} className="flex-1 py-4 bg-black text-white text-[10px] font-bold uppercase tracking-widest rounded-xl transition hover:bg-gray-800 disabled:opacity-50 flex justify-center items-center gap-2 shadow-md">
                    {isUploadingShipping ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div> : 'Kirim Bukti'}
                  </button>
               </div>
            </form>
          </div>
        </div>
      )}

      {isAwaitingCostApproval && (
        <CostApprovalPopup ticketId={id as string} ticket={ticket} onApproved={handleCostApproved} onRejected={handleCostRejected} />
      )}

      {/* MAIN LAYOUT GLASSMORPHISM */}
      {/* Menggunakan flex-1 dan overflow-hidden agar tinggi mentok screen dan scroll terisolasi */}
      <div className="flex-1 max-w-[1600px] mx-auto w-full p-0 lg:p-4 lg:py-6 flex flex-col lg:grid lg:grid-cols-12 gap-0 lg:gap-6 relative overflow-hidden">
        
        {/* LACI DESKTOP */}
        <div className="hidden lg:flex lg:col-span-4 flex-col gap-6 overflow-y-auto custom-scrollbar pb-4 pr-2">
          <div className="bg-white/50 backdrop-blur-xl p-5 rounded-[2rem] border border-white flex items-center justify-between shadow-sm mb-2">
             <button onClick={() => router.push(brand === 'Bose' && user && !user.isAnonymous ? '/account?tab=service' : basePath)} className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:text-black transition group bg-white/50 px-4 py-2 rounded-xl shadow-sm">
               <ArrowLeft size={14} className="group-hover:-translate-x-1 transition-transform" /> Back
             </button>
             <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">ID: {ticket.id.replace(/-/g, '')}</span>
          </div>
          {renderTicketDetailsPanel()}
        </div>

        {/* LACI MOBILE BOTTOM SHEET */}
        <div className={`lg:hidden fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm transition-all duration-500 ${isMobileDetailsOpen ? 'opacity-100 visible' : 'opacity-0 invisible pointer-events-none'}`}>
           <div className={`svc-dark svc-sheet absolute bottom-0 w-full bg-[#131317] rounded-t-[2.5rem] max-h-[85vh] overflow-y-auto p-5 pb-10 transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${isMobileDetailsOpen ? 'translate-y-0' : 'translate-y-full'}`}>
              <div className="svc-sheethead sticky top-0 bg-[#131317] z-20 pb-4 mb-2 flex justify-between items-center border-b border-white/10 pt-2">
                  <h3 className="font-black text-lg tracking-tight text-white">Detail Sesi Layanan</h3>
                  <button onClick={() => setIsMobileDetailsOpen(false)} className="w-8 h-8 bg-white/10 rounded-full flex items-center justify-center text-white/70 hover:bg-white/20"><X size={16}/></button>
              </div>
              <div className="pt-4">
                {renderTicketDetailsPanel()}
              </div>
           </div>
        </div>

        {/* CHAT ROOM - PREMIUM CLEAN GLASSMORPHISM */}
        <div className="lg:col-span-8 bg-white border-t lg:border border-gray-200/80 lg:rounded-3xl flex flex-col h-full relative overflow-hidden lg:shadow-[0_8px_30px_rgba(0,0,0,0.05)]">

          {/* Chat Header Clean Luxury */}
          <div className="bg-white border-b border-gray-100 px-3 py-2.5 lg:px-6 lg:py-4 flex items-center justify-between gap-2 z-20 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <button onClick={() => router.push(brand === 'Bose' && user && !user.isAnonymous ? '/account?tab=service' : basePath)} className="lg:hidden flex items-center justify-center w-9 h-9 -ml-1 rounded-full text-black hover:bg-gray-100 active:bg-gray-100 transition shrink-0">
                <ArrowLeft size={16}/>
              </button>
              <div className="w-10 h-10 rounded-full bg-[#131317] text-white flex items-center justify-center shrink-0 relative">
                 <BrandIcon size={20} />
                 {/* Online Indicator Clean */}
                 <span className="absolute -bottom-0.5 -right-0.5 flex h-3 w-3">
                   <span className={`relative inline-flex rounded-full h-3 w-3 border-2 border-white ${['Closed', 'Cancelled'].includes(ticket.status) ? 'bg-gray-500' : 'bg-green-500'}`}></span>
                 </span>
              </div>
              <div className="min-w-0">
                 <h3 className="font-bold text-[15px] text-[#131317] leading-tight truncate">{brand === 'Bose' ? 'Concierge' : conciergeName}</h3>
                 <p className="text-[12px] text-gray-500 mt-0.5 flex items-center gap-1.5 min-w-0">
                   <span className="font-medium text-gray-700 shrink-0">{ticket.status}</span>
                   {ticket.productName && (<><span className="text-gray-300">•</span><span className="truncate">{ticket.productName}</span></>)}
                 </p>
              </div>
            </div>
            <div className="text-right flex items-center gap-3">
               {/* [+] TOMBOL KIRIM UNIT / UPLOAD RESI (SAAT KONSULTASI ATAU AWAITING DEVICE ONLINE TANPA RESI) */}
               {!isSelfCheckInWaiting && (ticket.status === 'Consultation' || (ticket.status === 'Awaiting Device' && !ticket.shippingProofUrl)) && (
                 <button onClick={() => setSendDeviceModal(true)} className="hidden md:flex items-center gap-2 bg-black text-white px-4 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest hover:bg-gray-800 transition shadow-md active:scale-95">
                   <Upload size={14} /> {ticket.status === 'Awaiting Device' ? 'Upload Resi' : 'Kirim Unit'}
                 </button>
               )}
               {!isSelfCheckInWaiting && (ticket.status === 'Consultation' || (ticket.status === 'Awaiting Device' && !ticket.shippingProofUrl)) && (
                 <button onClick={() => setSendDeviceModal(true)} className="md:hidden flex items-center justify-center w-10 h-10 bg-black shadow-sm rounded-full text-white active:scale-95 transition-transform">
                   <Upload size={16} />
                 </button>
               )}

               <button onClick={() => setIsMobileDetailsOpen(true)} className="lg:hidden flex items-center justify-center w-9 h-9 rounded-full text-black bg-gray-100 active:bg-gray-200 transition shrink-0">
                  <Info size={18}/>
               </button>
            </div>
          </div>

          {/* [+] "Perangkat Lain Saya" versi mobile — langsung keliatan di sini (bukan
              disembunyiin di balik tombol Info) soalnya ganti-ganti device itu aksi
              yang sering dipakai, jangan sampai perlu ketemu dulu ikon kecilnya. */}
          {otherTickets.length > 0 && (
            <div className="lg:hidden border-b border-gray-100 bg-white px-3 py-2 shrink-0 z-20">
              <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-2 px-1">Perangkat Lain Saya</p>
              <div className="flex gap-2 overflow-x-auto custom-scrollbar pb-1">
                {otherTickets.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => switchToTicket(t.id, t.trackingPin, t.brand)}
                    className="shrink-0 flex flex-col bg-white border border-gray-100 rounded-2xl px-3.5 py-2 shadow-sm active:scale-95 transition-transform min-w-[120px] text-left"
                  >
                    <span className="text-[11px] font-black text-black truncate max-w-[140px]">{t.productName}</span>
                    <span className="text-[8px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">{t.status}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Hitung mundur dipasang di luar area scroll — chat otomatis turun ke pesan
              terbaru, jadi kalau ditaruh di atas riwayat pesan bakal nggak kelihatan. */}
          {pickupInfo && (
            <div className={`shrink-0 z-20 border-b px-3 md:px-6 py-2.5 flex items-center gap-3 ${pickupInfo.isOverdue ? 'bg-red-50 border-red-200' : pickupInfo.isNearDeadline ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
              <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-white ${pickupInfo.isOverdue ? 'bg-red-600' : pickupInfo.isNearDeadline ? 'bg-amber-500' : 'bg-emerald-600'}`}>
                <Clock size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between flex-wrap gap-x-2 gap-y-1">
                  <h4 className={`text-[11px] md:text-xs font-black uppercase tracking-wider ${pickupInfo.isOverdue ? 'text-red-800' : pickupInfo.isNearDeadline ? 'text-amber-900' : 'text-emerald-950'}`}>
                    {pickupInfo.isOverdue ? 'Melewati Batas Pengambilan' : 'Unit Anda Siap Diambil'}
                  </h4>
                  <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${pickupInfo.isOverdue ? 'bg-red-200 text-red-900' : pickupInfo.isNearDeadline ? 'bg-amber-200 text-amber-900' : 'bg-emerald-200 text-emerald-900'}`}>
                    {pickupInfo.isOverdue ? `Lewat ${UNCLAIMED_DAYS} Hari` : pickupInfo.left === 0 ? 'Hari Terakhir' : `Sisa ${pickupInfo.left} Hari`}
                  </span>
                </div>
                <p className="text-[11px] md:text-xs text-gray-700 leading-snug font-medium mt-0.5">
                  {pickupInfo.isOverdue
                    ? <>Sesuai ketentuan, unit dapat didaur ulang/dimusnahkan <b>tanpa ganti rugi</b>. Segera hubungi kami.</>
                    : <>Ambil paling lambat <b>{formatDeadlineID(pickupInfo.deadline)}</b>. Lewat dari itu, unit diproses daur ulang <b>tanpa ganti rugi</b>.</>}
                </p>
              </div>
            </div>
          )}

          {/* Banner tagihan aktif di atas chat — pelanggan langsung lihat status lunas/bayar di desktop & mobile */}
          {showPaymentSection && !isBillPaid && !['Closed', 'Cancelled'].includes(ticket.status) && (
            <div className="shrink-0 z-20 border-b border-gray-100 bg-[#fafafa] px-3 md:px-6 py-2.5 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-[#131317] text-white flex items-center justify-center shrink-0">
                  <CreditCard size={15} />
                </div>
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-[#131317]">
                    Tagihan {isTicketCancelled ? 'Biaya Pengecekan' : 'Servis'}: Rp {outstandingAmt.toLocaleString('id-ID')}
                  </p>
                  <p className="text-[12px] text-gray-500 leading-snug">
                    {!dokuEnabled
                      ? 'Pembayaran dilakukan saat pengambilan unit atau lewat konfirmasi After Sales'
                      : ticket.paymentPreference === 'PAY_AT_PICKUP'
                      ? 'Pilihan: Bayar saat pengambilan di toko (atau bayar online sekarang)'
                      : 'Menunggu pelunasan pembayaran melalui DOKU'}
                  </p>
                </div>
              </div>
              {dokuEnabled && (
                <div className="flex items-center gap-2 shrink-0">
                  {hasPendingDokuSession && (
                    <button
                      type="button"
                      disabled={!!dokuActionBusy}
                      onClick={handleCheckDokuStatus}
                      className="px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-amber-900 text-[11px] font-bold hover:bg-amber-100 transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw size={11} className={dokuActionBusy === 'status' ? 'animate-spin' : ''} />
                      Cek Status
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!!dokuActionBusy}
                    onClick={handlePayWithDoku}
                    className="px-3.5 py-1.5 rounded-xl bg-black hover:bg-gray-800 text-white text-[11px] font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-2xs"
                  >
                    <CreditCard size={12} />
                    {dokuActionBusy === 'pay' ? 'Membuka DOKU...' : 'Bayar via DOKU'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* AREA PESAN: Menggunakan chatContainerRef */}
          <div ref={chatContainerRef} className="flex-1 overflow-y-auto px-3 py-3 md:px-8 md:py-6 bg-[#f4f4f5] relative custom-scrollbar overscroll-contain">
            <div className="relative z-10 flex flex-col justify-end min-h-full pb-4">
              
              {/* BANNERS CLEAN LUXURY */}
              {ticket.status === 'Consultation' && (
                <div className="mb-4 bg-white border border-gray-200/80 p-4 rounded-2xl w-full lg:w-[75%] relative overflow-hidden">
                  <div className="flex items-start gap-4 relative z-10">
                    <div className="w-10 h-10 bg-[#131317] rounded-full flex items-center justify-center shrink-0 shadow-md">
                      <Info className="text-white" size={18} />
                    </div>
                    <div>
                      <h4 className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em] mb-1.5">Tahap Konsultasi</h4>
                      <p className="text-[13px] text-[#131317] leading-relaxed font-medium">Tim spesialis kami siap melayani Anda. Diskusikan kendala perangkat secara detail sebelum mengirimkan unit.</p>
                      <p className="text-[11px] text-gray-500 mt-2 leading-relaxed">
                        Catatan: jika tidak ada balasan selama <b>5×24 jam</b>, sesi ini otomatis diarsipkan agar antrean tetap rapi — Anda tetap bisa klik <b>Konsultasi Ulang</b> kapan saja.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {ticket.status === 'Awaiting Device' && isSelfCheckInWaiting && (
                <div className="svc-dark mb-4 bg-[#131317] text-white p-5 sm:p-6 rounded-2xl w-full lg:w-[82%] relative overflow-hidden">
                  <div className="absolute top-0 right-0 w-48 h-48 bg-amber-400/10 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none"></div>
                  <div className="space-y-5 relative z-10">
                    <div className="flex items-start gap-4">
                      <div className="w-12 h-12 bg-amber-400/15 rounded-full flex items-center justify-center shrink-0 border border-amber-300/30">
                        <Clock size={22} className="text-amber-300 animate-pulse" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 text-amber-200 text-[10px] font-black uppercase tracking-widest mb-2">
                          Waiting Proses
                        </span>
                        <h4 className="text-base sm:text-lg font-black text-white leading-snug">
                          Menunggu Resepsionis Melengkapi Data Unit
                        </h4>
                        <p className="text-xs sm:text-[13px] text-gray-300 leading-relaxed font-medium mt-1.5">
                          Data diri Anda sudah masuk antrean Meja Resepsionis ({ticket.counterStoreName || 'Service Center'}). Silakan serahkan unit Anda ke petugas untuk pengecekan nama produk, keluhan, SN, garansi, dan kondisi fisik.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 bg-white/10 backdrop-blur-xl p-4 rounded-2xl border border-white/15">
                      <div>
                        <p className="text-[9px] font-bold uppercase tracking-widest text-white/55">Nomor Tiket</p>
                        <p className="font-mono text-sm sm:text-base font-black text-white mt-0.5 select-all">{ticket.id}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-[9px] font-bold uppercase tracking-widest text-white/55">PIN Lacak</p>
                        <p className="font-mono text-sm sm:text-base font-black tracking-[0.22em] text-white mt-0.5 select-all">{ticket.trackingPin || '-'}</p>
                      </div>
                    </div>

                    <div className="bg-white/8 border border-white/15 rounded-2xl p-4 space-y-3">
                      <div className="flex items-start gap-2.5">
                        <Bookmark size={16} className="text-emerald-300 shrink-0 mt-0.5" />
                        <div className="text-xs text-white/85 leading-relaxed">
                          <p className="font-bold text-white">Mohon bookmark halaman ini</p>
                          <p className="text-white/70 mt-0.5">
                            Setelah proses input di meja resepsionis selesai, halaman ini otomatis diperbarui. Anda dapat cek status perbaikan dan koordinasi seterusnya di sini.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleCopyBookmarkLink}
                          className="h-10 px-4 rounded-xl bg-white text-black hover:bg-gray-100 text-xs font-bold inline-flex items-center gap-1.5 transition active:scale-95"
                        >
                          {copiedBookmark ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                          <span>{copiedBookmark ? 'Link Disalin!' : 'Salin Link Halaman Ini'}</span>
                        </button>
                        <span className="text-[11px] text-white/60">
                          Atau ketuk menu browser (Bagikan / ⋮) → Tambah ke Bookmark.
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {ticket.status === 'Awaiting Device' && !isSelfCheckInWaiting && (
                <div className="svc-dark mb-4 bg-[#131317] text-white p-5 sm:p-6 rounded-2xl w-full lg:w-[75%] relative overflow-hidden">
                  <div className="absolute top-0 right-0 w-48 h-48 bg-white/10 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none"></div>
                  <div className="flex items-start gap-5 relative z-10">
                    <div className="w-12 h-12 bg-white/10 rounded-full flex items-center justify-center shrink-0 border border-white/20 shadow-inner">
                      <Map size={20} className="text-white" />
                    </div>
                    <div className="w-full">
                      <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-2">Menunggu Unit Fisik</h4>
                      <p className="text-[13px] text-gray-300 leading-relaxed font-medium mb-4">
                        {ticket.shippingProofUrl
                          ? 'Bukti resi telah kami terima. Sebagai pengingat, mohon tuliskan ID TIKET eksklusif ini di luar kemasan paket Anda:'
                          : 'Unit Anda ditunggu di Service Center PIK (Ruko Golf Island Blok E No. 181, Senin–Jumat 08.30–12.00 & 13.00–17.00 WIB, Telp 085156864781) atau titip di store resmi terdekat. Mohon tuliskan ID TIKET ini di luar kemasan paket Anda, dan unggah foto resi lewat tombol di atas bila sudah dikirim:'}
                      </p>
                      <div className="bg-white/10 backdrop-blur-xl px-6 py-4 rounded-2xl border border-white/20 text-center shadow-inner">
                        <p className="text-xl sm:text-2xl font-black tracking-[0.2em] sm:tracking-[0.3em] break-all text-white select-all">{ticket.id.replace(/-/g, '')}</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {messages.length === 0 && !isSelfCheckInWaiting && (
                <div className="flex justify-center mb-6 mt-8">
                  <div className="bg-white border border-gray-200/80 px-6 py-8 rounded-3xl text-center max-w-sm">
                    <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-5 bg-[#131317] text-white relative">
                      <BrandIcon size={26} strokeWidth={1.5}/>
                    </div>
                    <p className="text-xl font-bold text-[#131317] mb-2">Halo, {customerNameDisplay}.</p>
                    <p className="text-[13.5px] text-gray-500 leading-relaxed">Spesialis kami siap mendengarkan kendala perangkat Anda. Silakan mulai percakapan di bawah ini.</p>
                  </div>
                </div>
              )}

              {(() => {
                const lastBotMsgId = [...messages].reverse().find(m => m.isBot === true)?.id;
                const handleRequestHuman = async (reason: string) => {
                  if (pushHumanBusy || ticket?.humanRequested) return;
                  setPushHumanBusy(true);
                  try {
                    const pin = ticket?.trackingPin || localStorage.getItem(SAVED_PIN_KEY) || '';
                    const res = await fetch('/api/service/cost-decision', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ ticketId: id, pin, action: 'request_human', reason }),
                    });
                    if (res.ok) {
                      setPushHumanOpen(false);
                    }
                  } finally {
                    setPushHumanBusy(false);
                  }
                };
                const toDateSafe = (c: any): Date | null => {
                  if (!c) return null;
                  const d = c.toDate ? c.toDate() : new Date(c);
                  return isNaN(d.getTime()) ? null : d;
                };
                const dayLabel = (d: Date) => {
                  const now = new Date();
                  const y = new Date(); y.setDate(now.getDate() - 1);
                  if (d.toDateString() === now.toDateString()) return 'Hari ini';
                  if (d.toDateString() === y.toDateString()) return 'Kemarin';
                  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
                };
                return messages.map((msg, idx) => {
                const isSystem = msg.isSystem || msg.senderId === 'system';
                const mine = user && msg.senderId === user.uid;
                const d = toDateSafe(msg.createdAt);
                const prev = idx > 0 ? messages[idx - 1] : null;
                const prevD = prev ? toDateSafe(prev.createdAt) : null;
                const newDay = !!d && (!prevD || d.toDateString() !== prevD.toDateString());
                const prevIsSystem = !!prev && (prev.isSystem || prev.senderId === 'system');
                const sameSender = !!prev && !prevIsSystem && !newDay && !isSystem
                  && prev.senderId === msg.senderId && !!prev.isBot === !!msg.isBot && !!prev.isAdmin === !!msg.isAdmin;
                const timeText = d ? d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace('.', ':') : '';
                const dayDivider = newDay && d ? (
                  <div className="flex justify-center my-3">
                    <span className="text-[11px] font-semibold text-gray-500 bg-white border border-gray-200/70 px-3 py-1 rounded-full">{dayLabel(d)}</span>
                  </div>
                ) : null;

                if (isSystem) {
                  return (
                    <Fragment key={msg.id}>
                      {dayDivider}
                      <div className="flex justify-center my-2.5">
                        <div className="w-full max-w-[600px] rounded-2xl border border-gray-200/70 bg-white px-4 py-3">
                          <div className="flex items-center justify-between gap-3 pb-1.5 mb-1.5 border-b border-gray-100 text-[11px] text-gray-400">
                            <span className="flex items-center gap-1.5 font-semibold"><ShieldCheck size={13} className="text-blue-500 shrink-0" /> Info sistem</span>
                            {d && <span>{timeText}</span>}
                          </div>
                          <p className="text-[13px] leading-relaxed text-gray-700 break-words whitespace-pre-wrap">{String(msg.text || '').replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').replace(/\n{3,}/g, '\n\n')}</p>
                        </div>
                      </div>
                    </Fragment>
                  );
                }

                const bubbleStyle = mine
                  ? 'bg-blue-600 text-white rounded-2xl rounded-br-md'
                  : 'bg-white text-[#131317] border border-gray-200/70 rounded-2xl rounded-bl-md';

                return (
                  <Fragment key={msg.id}>
                  {dayDivider}
                  <div className={`flex flex-col ${mine ? 'items-end' : 'items-start'} ${sameSender ? 'mt-0.5' : 'mt-3'} relative`}>
                    {!sameSender && !mine && (
                      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 mb-1 mx-1">
                        {msg.isBot && <img src={brand === 'Breville' ? '/favicon-breville.png' : '/bose-favicon.png'} alt="" className="w-5 h-5 rounded-full object-cover" />}
                        {msg.isBot ? `${msg.senderName || conciergeName} · Asisten Otomatis` : msg.isAdmin ? conciergeName : msg.senderName}
                      </span>
                    )}

                    <div className={`max-w-[85%] md:max-w-[68%] px-3.5 pt-2 pb-1.5 text-[14.5px] md:text-[15px] leading-[1.45] ${bubbleStyle}`}>
                      {(() => {
                        const mediaUrl = msg.fileUrl || msg.imageUrl;
                        if (!mediaUrl) return null;
                        const isVideo = msg.fileType?.startsWith('video/') || isVideoUrl(mediaUrl, msg.fileType);
                        const isImage = msg.fileType?.startsWith('image/') || (!isVideo && (msg.imageUrl || /\.(jpe?g|png|webp|gif|bmp)($|\?)/i.test(mediaUrl)));

                        if (isVideo) {
                          return (
                            <div className="mb-2 rounded-xl overflow-hidden bg-black">
                              <video
                                src={mediaUrl}
                                controls
                                playsInline
                                preload="metadata"
                                className="w-full max-h-80 rounded-xl bg-black"
                              />
                            </div>
                          );
                        }

                        if (isImage) {
                          return (
                            <a href={mediaUrl} target="_blank" rel="noreferrer" className="block mb-2 rounded-xl overflow-hidden bg-black/5">
                              <img src={mediaUrl} alt="attachment" className="w-full max-h-72 object-contain"/>
                            </a>
                          );
                        }

                        return (
                          <a href={mediaUrl} target="_blank" rel="noopener noreferrer" className={`flex items-center gap-3 p-3 mb-2 rounded-xl transition border ${mine ? 'bg-white/10 hover:bg-white/20 border-white/20 text-white' : 'bg-black/5 hover:bg-black/10 border-black/10 text-gray-900'}`}>
                            <Paperclip size={18} className="shrink-0 opacity-70" />
                            <span className="font-bold text-xs truncate max-w-[220px]">{msg.fileName || 'Lampiran Dokumen'}</span>
                          </a>
                        );
                      })()}
                      <p className="whitespace-pre-wrap break-words"><FormattedChatText text={msg.text} /></p>
                      <div className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] leading-none ${mine ? 'text-white/55' : 'text-gray-400'}`}>
                        {timeText}
                        {mine && <CheckCheck size={12} />}
                      </div>
                    </div>

                    {msg.id === lastBotMsgId && !['Closed', 'Cancelled', 'Void'].includes(ticket.status) && (
                      <div className="mt-2.5 mx-4 max-w-[90%] md:max-w-[75%]">
                        {ticket.humanRequested ? (
                          <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold">
                            <Clock size={12} /> Menunggu balasan After Sales (otomatis ke Asisten AI dlm 10 mnt)
                          </span>
                        ) : !pushHumanOpen ? (
                          <button
                            type="button"
                            onClick={() => setPushHumanOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white hover:bg-gray-50 border border-gray-200 text-[#131317] text-[11px] font-bold shadow-2xs transition cursor-pointer"
                          >
                            Belum terjawab? Minta Staf Balas →
                          </button>
                        ) : (
                          <div className="bg-white border border-gray-200 rounded-2xl p-3 shadow-sm space-y-2">
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-[11px] font-bold text-[#131317]">Pilih topik untuk diteruskan ke tim Service Center:</p>
                              <button type="button" onClick={() => setPushHumanOpen(false)} className="text-[11px] font-bold text-gray-400 hover:text-black">Batal</button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {['Diagnosa / Kerusakan', 'Biaya / Sparepart', 'Garansi / Invoice', 'Status Unit', 'Pertanyaan Lain'].map((topic) => (
                                <button
                                  key={topic}
                                  type="button"
                                  disabled={pushHumanBusy}
                                  onClick={() => handleRequestHuman(topic)}
                                  className="px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-[#131317] hover:text-white text-[#131317] text-[11px] font-bold transition disabled:opacity-50 cursor-pointer"
                                >
                                  {topic}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  </Fragment>
                );
              });
              })()}
              
            </div>
          </div>

{/* INPUT AREA - CLEAN LUXURY FLOATING COMMAND BAR */}
          <div className="shrink-0 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6 md:pt-3 md:pb-5 w-full relative z-20 bg-white border-t border-gray-100">
            {ticket.status === 'Closed' && (
              <ServiceFeedbackCard ticket={{ id: String(id), status: ticket.status, customerRating: ticket.customerRating }} pin={ticket?.trackingPin || (typeof window !== 'undefined' ? localStorage.getItem(SAVED_PIN_KEY) || '' : '')} />
            )}
            {ticket.status === 'Closed' ? (
              <div className="max-w-3xl mx-auto bg-gray-50 border border-gray-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-[#131317]">
                    {ticket.closedReason === 'consultation_expired'
                      ? 'Sesi Konsultasi Diarsipkan Otomatis'
                      : 'Sesi Konsultasi Telah Ditutup'}
                  </p>
                  <p className="text-[12px] text-gray-500 mt-0.5 leading-snug">
                    Masih ada pertanyaan atau ingin lanjut servis untuk unit ini? Buka sesi baru tanpa isi form ulang.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={reconsulting}
                  onClick={handleReconsult}
                  className="shrink-0 px-5 py-3 rounded-2xl bg-[#131317] hover:bg-black text-white text-xs font-black uppercase tracking-wider transition active:scale-95 disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw size={14} className={reconsulting ? 'animate-spin' : ''} />
                  {reconsulting ? 'Membuka Sesi...' : 'Konsultasi Ulang'}
                </button>
              </div>
            ) : (
            <>
              <ServiceFeedbackCard ticket={{ id: String(id), status: ticket.status, customerRating: ticket.customerRating }} pin={ticket?.trackingPin || (typeof window !== 'undefined' ? localStorage.getItem(SAVED_PIN_KEY) || '' : '')} />
              <ServiceChatModeBar
                ticketId={id}
                pin={ticket?.trackingPin || (typeof window !== 'undefined' ? localStorage.getItem(SAVED_PIN_KEY) || '' : '')}
                ticket={ticket}
                variant="luxury"
              />
              <form onSubmit={(e) => sendMessage(e, null)} className="flex items-end gap-1 relative w-full max-w-4xl mx-auto bg-gray-100 border border-transparent focus-within:bg-white focus-within:border-gray-300 p-1.5 rounded-3xl transition">
              {isUploading && (
                <div className="absolute -top-11 left-6 bg-black text-white text-[11px] font-medium px-4 py-2 rounded-full shadow-xl flex items-center gap-2.5 z-30">
                  <div className="w-2.5 h-2.5 border-2 border-white border-t-transparent rounded-full animate-spin shrink-0" />
                  <span>{uploadStatus || 'Sedang memproses file...'}</span>
                </div>
              )}
              <input type="file" accept="image/*,video/*,.pdf,.doc,.docx" onChange={handleFileUpload} ref={fileInputRef} className="hidden" />
              
              <div className="flex gap-0.5 shrink-0">
                <button type="button" onClick={() => fileInputRef.current?.click()} disabled={ticket.status === 'Closed' || ticket.status === 'Cancelled' || isUploading} className="w-10 h-10 rounded-full flex items-center justify-center text-gray-500 hover:text-black hover:bg-black/5 transition disabled:opacity-50" title="Lampirkan Foto, Video, atau Dokumen">
                  <Paperclip size={18} />
                </button>

                <button 
                  type="button" 
                  onClick={() => setWarrantyModal(true)} 
                  disabled={hasClaimedWarranty || ticket.status === 'Closed' || ticket.status === 'Cancelled'} 
                  className={`w-10 h-10 rounded-full flex items-center justify-center transition ${hasClaimedWarranty ? 'text-gray-300 cursor-not-allowed' : 'text-gray-500 hover:text-black hover:bg-black/5'}`} 
                  title={hasClaimedWarranty ? "Garansi sudah diajukan" : "Ajukan Garansi"}
                >
                  <ShieldCheck size={18} />
                </button>
              </div>
              
              <textarea 
                value={newMessage} 
                onChange={(e) => {
                  setNewMessage(e.target.value);
                  e.target.style.height = 'auto';
                  e.target.style.height = `${Math.min(e.target.scrollHeight, 200)}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (newMessage.trim() || isUploading) sendMessage(null);
                    (e.target as HTMLTextAreaElement).style.height = 'auto';
                  }
                }}
                disabled={ticket.status === 'Closed' || ticket.status === 'Cancelled' || isUploading}
                placeholder={ticket.status === 'Closed' || ticket.status === 'Cancelled' ? "Sesi konsultasi telah ditutup." : "Tulis pesan..."} 
                className="flex-1 w-full px-2 py-2.5 min-h-[40px] bg-transparent focus:outline-none text-[#131317] placeholder-gray-400 text-base md:text-[15px] disabled:cursor-not-allowed resize-none overflow-y-auto custom-scrollbar" 
                rows={1}
              />
              
              <div className="shrink-0">
                <button type="submit" disabled={ticket.status === 'Closed' || ticket.status === 'Cancelled' || (!newMessage.trim() && !isUploading)} className="w-10 h-10 rounded-full flex items-center justify-center transition text-white active:scale-95 disabled:bg-gray-200 disabled:text-gray-400 bg-blue-600">
                  {isUploading ? <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin"></div> : <Send size={18} className="-ml-1" />}
                </button>
              </div>
            </form>
            </>
            )}
          </div>
        </div>
      </div>
      
      {/* Footer sengaja DIHAPUS SEPENUHNYA di halaman ini.
          Agar UI Chatroom bersifat "Full-Screen App-like" (seperti WA Web)
          dan area chat bisa memanjang maksimal tanpa ditekan dari bawah. */}
    </div>
  );
}