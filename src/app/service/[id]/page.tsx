"use client";

import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { db, auth, storage } from '@/lib/firebase';
import { doc, collection, addDoc, query, orderBy, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { onAuthStateChanged } from 'firebase/auth';
import { Send, CheckCircle2, ArrowLeft, ShieldCheck, Ban, Paperclip, X, Info, CreditCard, FileText, CheckCheck, Headphones, Upload, Clock, ChevronDown, Map } from 'lucide-react';
import { PremiumAlert } from '@/lib/premiumAlert';
import Footer from '@/components/Footer';
import CostApprovalPopup from '@/components/CostApprovalPopup';
import { useChatFocusStore } from '@/store/chatFocus';

export default function ServiceTrackingRoom() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatContainerRef = useRef<HTMLDivElement>(null); // [+] Ref baru khusus untuk container chat
  const invoiceInputRef = useRef<HTMLInputElement>(null);

  const [ticket, setTicket] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [user, setUser] = useState<any>(null);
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

  // Ruang chat ini full-screen — Header situs sengaja nggak ditampilkan biar
  // lega, muncul lagi otomatis begitu customer pindah ke halaman lain.
  useEffect(() => {
    useChatFocusStore.getState().setChatFocused(true);
    return () => useChatFocusStore.getState().setChatFocused(false);
  }, []);

  useEffect(() => {
    const savedPin = localStorage.getItem('saved_pin_bose');
    if (!savedPin) {
      router.push('/service');
      return;
    }

    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
    
    const noop = () => {};
    const unsubTicket = onSnapshot(doc(db, "tickets", id), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        if (data.trackingPin !== savedPin) {
          localStorage.removeItem('saved_pin_bose');
          router.push('/service');
          return;
        }
        setTicket({ id: docSnap.id, ...data });
        if (data.unreadCustomer) {
          updateDoc(doc(db, "tickets", id), { unreadCustomer: false });
        }
      } else {
        router.push('/service');
      }
    }, noop);

    const qMessages = query(collection(db, `tickets/${id}/messages`), orderBy("createdAt", "asc"));
    const unsubMessages = onSnapshot(qMessages, (snapshot) => {
      setMessages(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, noop);

    const unsubSettings = onSnapshot(doc(db, "settings", "general"), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setAutoReplySettings({ enabled: !!data.autoReplyEnabled, text: data.holidayAutoReply || '' });
      }
    }, noop);

    return () => {
      unsubscribeAuth();
      unsubTicket();
      unsubMessages();
      unsubSettings();
    };
  }, [id, router]);

  // [+] FIX BUG SCROLL: Scroll hanya pada container chat, bukan scroll window
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  }, [messages, ticket?.costStatus, ticket?.status]);

  const sendMessage = async (e: React.FormEvent | null, imageUrl: string | null = null, isSystemAuto = false, systemText = '') => {
    if (e) e.preventDefault();
    if (!isSystemAuto && !newMessage.trim() && !imageUrl) return;
    
    let finalSenderId = isSystemAuto ? 'system' : (user?.uid || 'guest');
    let finalSenderName = isSystemAuto ? 'System' : (user?.displayName || ticket?.userName || 'Pelanggan');
    let finalMessage = isSystemAuto ? systemText : newMessage;

    await addDoc(collection(db, `tickets/${id}/messages`), {
      text: finalMessage,
      imageUrl: imageUrl, 
      senderId: finalSenderId,
      senderName: finalSenderName,
      createdAt: serverTimestamp(),
      isAdmin: false,
      isSystem: isSystemAuto
    });

    if (!isSystemAuto) {
      await updateDoc(doc(db, "tickets", id), {
        unreadAdmin: true,
        lastMessage: imageUrl ? 'Mengirim Gambar' : finalMessage,
        updatedAt: serverTimestamp()
      });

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
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      const storageRef = ref(storage, `tickets/${id}/${Date.now()}_${file.name}`);
      const uploadTask = await uploadBytesResumable(storageRef, file);
      const downloadURL = await getDownloadURL(uploadTask.ref);
      await sendMessage(null, downloadURL); 
    } catch (error) {
      PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengunggah gambar', icon: 'error' });
    } finally {
      setIsUploading(false);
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

      await updateDoc(doc(db, "tickets", id), {
        isWarranty: true,
        warrantyStatus: 'Pending', 
        invoiceUrl: downloadURL,
        updatedAt: serverTimestamp()
      });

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

      await updateDoc(doc(db, "tickets", id), {
        status: 'Awaiting Device',
        shippingProofUrl: downloadURL,
        updatedAt: serverTimestamp()
      });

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

  // Field costStatus/status/costDetails/totalCost udah ditulis sendiri sama
  // <CostApprovalPopup> — di sini cuma nyusul hal yang brand-specific: log,
  // pesan sistem di chat, email konfirmasi.
  const handleCostApproved = async () => {
    await addDoc(collection(db, `tickets/${id}/logs`), {
      text: `Pelanggan MENYETUJUI biaya perbaikan. Status pindah ke Waiting Sparepart.`,
      createdAt: serverTimestamp()
    });
    await sendMessage(null, null, true, "✅ Pelanggan telah menyetujui biaya perbaikan. Teknisi akan melanjutkan proses perbaikan.");
    if (ticket.userEmail) {
      fetch('/api/send-service-email', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ticket.userEmail, ticketId: ticket.id, status: 'In Repair', message: 'Pembayaran/Persetujuan biaya telah kami terima. Teknisi kami akan segera memulai proses perbaikan perangkat Anda.' })
      }).catch(err => console.warn("Email error:", err));
    }
    PremiumAlert.fire({ title: 'Disetujui', text: 'Terima kasih, perbaikan akan dilanjutkan.', icon: 'success' });
  };

  const handleCostRejected = async () => {
    await addDoc(collection(db, `tickets/${id}/logs`), {
      text: `Pelanggan MENOLAK penawaran biaya. Menunggu admin memproses pembatalan.`,
      createdAt: serverTimestamp()
    });
    await sendMessage(null, null, true, "⚠️ Anda menolak penawaran biaya perbaikan. Menunggu admin meninjau pembatalan tiket dan memberikan instruksi pengembalian perangkat.");
    PremiumAlert.fire({ title: 'Ditolak', text: 'Tiket diteruskan ke tim untuk dibatalkan.', icon: 'info' });
  };

  if (!ticket) return <div className="min-h-screen bg-[#f4f4f5] flex items-center justify-center"><div className="animate-spin border-4 border-black border-t-transparent w-8 h-8 rounded-full"></div></div>;

  const steps = ['Consultation', 'Awaiting Device', 'In Queue', 'On Check', 'Waiting Sparepart', 'In Repair', 'Completed'];
  
  let currentMappedStatus = ticket.status;
  if (ticket.status === 'Waiting Approval' || ticket.status === 'Waiting Cancel') currentMappedStatus = 'On Check';
  else if (['Ready to Pickup', 'Cancelled - Pending Payment', 'Ready to Ship', 'Shipped to Store'].includes(ticket.status)) currentMappedStatus = 'Completed';
  else if (ticket.status === 'In Transit to Center') currentMappedStatus = 'Awaiting Device';
  
  const currentStepIndex = steps.indexOf(currentMappedStatus);
  const customerNameDisplay = ticket.userName !== 'Pelanggan' ? ticket.userName : (ticket.userEmail ? ticket.userEmail.split('@')[0] : 'Tamu');
  const isAwaitingCostApproval = ticket.costStatus === 'Awaiting Approval' || ticket.status === 'Waiting Approval';
  const hasClaimedWarranty = ticket.isWarranty || ticket.warrantyStatus;

  // LACI INFORMASI SEBELAH KIRI (Glassmorphism & Premium Design)
  const renderTicketDetailsPanel = () => (
    <div className="flex flex-col gap-5">
      <div className="bg-black/90 backdrop-blur-2xl p-6 rounded-[2rem] border border-white/10 shadow-[0_10px_40px_rgba(0,0,0,0.15)] transition-all overflow-hidden relative">
        <div className="absolute top-0 right-0 w-32 h-32 bg-white/5 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none"></div>
        
        <div className="flex justify-between items-start cursor-pointer group relative z-10" onClick={() => setIsDetailsExpanded(!isDetailsExpanded)}>
          <div>
            <h2 className="text-lg font-black text-white mb-1 leading-tight line-clamp-1">{ticket.productName}</h2>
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
              <div>
                <p className="text-[10px] font-bold text-white/50 uppercase tracking-widest mb-2 flex items-center gap-1.5"><Info size={12}/> DIAGNOSTIC NOTES</p>
                <div className="bg-white/5 p-4 rounded-2xl border border-white/10 max-h-32 overflow-y-auto custom-scrollbar">
                  <p className="text-xs font-medium text-white/80 leading-relaxed">{ticket.issueSummary}</p>
                </div>
              </div>

              {ticket.totalCost > 0 && (
                <div className="bg-white/5 p-4 rounded-2xl border border-white/10 flex justify-between items-center">
                  <p className="text-[10px] font-bold text-white/50 uppercase tracking-widest">Total Tagihan</p>
                  <p className="font-black text-white text-lg">Rp {ticket.totalCost.toLocaleString('id-ID')}</p>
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

      <button onClick={() => setIsProgressModalOpen(true)} className="w-full bg-white/70 backdrop-blur-xl p-5 rounded-[2rem] border border-white shadow-[0_8px_30px_rgb(0,0,0,0.05)] hover:bg-white transition-all flex items-center justify-between group active:scale-[0.98]">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-black rounded-full flex items-center justify-center text-white shadow-md"><Map size={18} /></div>
          <div className="text-left">
            <h3 className="text-sm font-black text-black tracking-tight uppercase">Service Progress</h3>
            <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest mt-1">Lacak Status Perbaikan</p>
          </div>
        </div>
        <ArrowLeft size={16} className="text-gray-400 rotate-180 group-hover:translate-x-1 group-hover:text-black transition-all" />
      </button>

      {ticket.status === 'Waiting Cancel' && (
        <div className="bg-red-50/80 backdrop-blur-md p-6 rounded-[2rem] border border-red-100 text-center">
          <Ban size={32} className="mx-auto mb-3 text-red-500" />
          <h3 className="text-xs font-black uppercase tracking-widest text-red-600 mb-2">Menunggu Batal</h3>
          <p className="text-[11px] font-medium text-red-500/80">Penawaran ditolak. Menunggu konfirmasi admin.</p>
        </div>
      )}

      {ticket.status === 'Cancelled - Pending Payment' && (
        <div className="bg-orange-50/80 backdrop-blur-md p-6 rounded-[2rem] border border-orange-100 text-center">
          <Clock size={32} className="mx-auto mb-3 text-orange-500" />
          <h3 className="text-xs font-black uppercase tracking-widest text-orange-600 mb-2">Menunggu Pembayaran</h3>
          <p className="text-[11px] font-medium text-orange-500/80">Silakan unggah bukti transfer biaya pengecekan.</p>
        </div>
      )}
    </div>
  );

  return (
    // [+] FIX MOBILE: Menggunakan 100dvh dan overflow-hidden agar seluruh screen tidak bisa scroll, yang scroll hanya bagian chat
    <div className="flex flex-col h-[100dvh] bg-[#f8f8f9] lg:bg-gradient-to-br lg:from-[#ffffff] lg:to-[#f0f0f5] font-sans text-[#131317] overflow-hidden">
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
             <button onClick={() => router.push(user ? '/account?tab=service' : '/service')} className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-gray-500 hover:text-black transition group bg-white/50 px-4 py-2 rounded-xl shadow-sm">
               <ArrowLeft size={14} className="group-hover:-translate-x-1 transition-transform" /> Back
             </button>
             <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">ID: {ticket.id.replace(/-/g, '')}</span>
          </div>
          {renderTicketDetailsPanel()}
        </div>

        {/* LACI MOBILE BOTTOM SHEET */}
        <div className={`lg:hidden fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm transition-all duration-500 ${isMobileDetailsOpen ? 'opacity-100 visible' : 'opacity-0 invisible pointer-events-none'}`}>
           <div className={`absolute bottom-0 w-full bg-[#131317] rounded-t-[2.5rem] max-h-[85vh] overflow-y-auto p-5 pb-10 transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${isMobileDetailsOpen ? 'translate-y-0' : 'translate-y-full'}`}>
              <div className="sticky top-0 bg-[#131317] z-20 pb-4 mb-2 flex justify-between items-center border-b border-white/10 pt-2">
                  <h3 className="font-black text-lg tracking-tight text-white">Detail Sesi Layanan</h3>
                  <button onClick={() => setIsMobileDetailsOpen(false)} className="w-8 h-8 bg-white/10 rounded-full flex items-center justify-center text-white/70 hover:bg-white/20"><X size={16}/></button>
              </div>
              <div className="pt-4">
                {renderTicketDetailsPanel()}
              </div>
           </div>
        </div>

        {/* CHAT ROOM - PREMIUM CLEAN GLASSMORPHISM */}
        <div className="lg:col-span-8 bg-white/60 backdrop-blur-[50px] border-t lg:border border-white/80 lg:rounded-[2.5rem] flex flex-col h-full relative overflow-hidden shadow-[0_20px_80px_rgba(0,0,0,0.06)] ring-1 ring-black/5">
          
          {/* Efek Cahaya Ambient Clean */}
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[80%] h-72 bg-white/80 rounded-full blur-[80px] pointer-events-none z-0"></div>

          {/* Chat Header Clean Luxury */}
          <div className="bg-white/40 backdrop-blur-3xl border-b border-white/80 p-5 lg:p-8 flex items-center justify-between z-20 shrink-0 shadow-[0_4px_30px_rgba(0,0,0,0.02)]">
            <div className="flex items-center gap-5">
              <button onClick={() => router.push(user ? '/account?tab=service' : '/service')} className="lg:hidden flex items-center justify-center w-10 h-10 bg-white border border-gray-100 shadow-sm rounded-full text-black active:scale-95 transition-transform shrink-0 hover:bg-gray-50">
                <ArrowLeft size={16}/>
              </button>
              <div className="w-12 h-12 rounded-full bg-white border border-gray-200 shadow-[0_10px_20px_rgba(0,0,0,0.05)] flex items-center justify-center text-black shrink-0 relative">
                 <Headphones size={20} />
                 {/* Online Indicator Clean */}
                 <span className="absolute bottom-0 right-0 flex h-3.5 w-3.5">
                   <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${['Closed', 'Cancelled'].includes(ticket.status) ? 'bg-gray-400' : 'bg-green-400'}`}></span>
                   <span className={`relative inline-flex rounded-full h-3.5 w-3.5 border-2 border-white ${['Closed', 'Cancelled'].includes(ticket.status) ? 'bg-gray-500' : 'bg-green-500'}`}></span>
                 </span>
              </div>
              <div>
                 <h3 className="font-black text-sm md:text-base text-[#131317] tracking-widest uppercase">Concierge</h3>
                 <p className="text-[10px] text-gray-500 uppercase tracking-[0.2em] mt-1.5 font-bold flex items-center gap-1.5">
                   Status: <span className="text-[#131317]">{ticket.status}</span>
                 </p>
              </div>
            </div>
            <div className="text-right flex items-center gap-3">
               {/* [+] TOMBOL KIRIM UNIT (HANYA MUNCUL SAAT KONSULTASI) */}
               {ticket.status === 'Consultation' && (
                 <button onClick={() => setSendDeviceModal(true)} className="hidden md:flex items-center gap-2 bg-black text-white px-4 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-widest hover:bg-gray-800 transition shadow-md active:scale-95">
                   <Upload size={14} /> Kirim Unit
                 </button>
               )}
               {ticket.status === 'Consultation' && (
                 <button onClick={() => setSendDeviceModal(true)} className="md:hidden flex items-center justify-center w-10 h-10 bg-black shadow-sm rounded-full text-white active:scale-95 transition-transform">
                   <Upload size={16} />
                 </button>
               )}

               <button onClick={() => setIsMobileDetailsOpen(true)} className="lg:hidden flex items-center justify-center w-10 h-10 bg-white shadow-sm border border-white rounded-full text-black active:scale-95 transition-transform">
                  <Info size={18}/>
               </button>
            </div>
          </div>

          {/* AREA PESAN: Menggunakan chatContainerRef */}
          <div ref={chatContainerRef} className="flex-1 overflow-y-auto p-4 md:p-8 space-y-6 relative custom-scrollbar">
            <div className="relative z-10 flex flex-col justify-end min-h-full pb-4">
              
              {/* BANNERS CLEAN LUXURY */}
              {ticket.status === 'Consultation' && (
                <div className="mb-8 bg-white/80 backdrop-blur-2xl border border-white p-6 rounded-[2rem] rounded-bl-sm shadow-[0_15px_40px_rgba(0,0,0,0.06)] w-[90%] lg:w-[75%] relative overflow-hidden">
                  <div className="absolute top-0 right-0 w-32 h-32 bg-gray-50 rounded-full blur-2xl -mr-10 -mt-10 pointer-events-none"></div>
                  <div className="flex items-start gap-4 relative z-10">
                    <div className="w-10 h-10 bg-[#131317] rounded-full flex items-center justify-center shrink-0 shadow-md">
                      <Info className="text-white" size={18} />
                    </div>
                    <div>
                      <h4 className="text-[10px] font-black text-gray-500 uppercase tracking-[0.2em] mb-1.5">Tahap Konsultasi</h4>
                      <p className="text-[13px] text-[#131317] leading-relaxed font-medium">Tim spesialis kami siap melayani Anda. Diskusikan kendala perangkat secara detail sebelum mengirimkan unit.</p>
                    </div>
                  </div>
                </div>
              )}

              {ticket.status === 'Awaiting Device' && (
                <div className="mb-8 bg-[#131317] text-white p-8 rounded-[2rem] rounded-bl-sm shadow-[0_20px_50px_rgba(0,0,0,0.15)] w-[90%] lg:w-[75%] relative overflow-hidden">
                  <div className="absolute top-0 right-0 w-48 h-48 bg-white/10 rounded-full blur-3xl -mr-10 -mt-10 pointer-events-none"></div>
                  <div className="flex items-start gap-5 relative z-10">
                    <div className="w-12 h-12 bg-white/10 rounded-full flex items-center justify-center shrink-0 border border-white/20 shadow-inner">
                      <Map size={20} className="text-white" />
                    </div>
                    <div className="w-full">
                      <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-2">Menunggu Unit Fisik</h4>
                      <p className="text-[13px] text-gray-300 leading-relaxed font-medium mb-6">Bukti resi telah kami terima. Sebagai pengingat, mohon tuliskan ID TIKET eksklusif ini di luar kemasan paket Anda:</p>
                      <div className="bg-white/10 backdrop-blur-xl px-6 py-4 rounded-2xl border border-white/20 text-center shadow-inner">
                        <p className="text-2xl font-black tracking-[0.3em] text-white select-all">{ticket.id.replace(/-/g, '')}</p>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {messages.length === 0 && (
                <div className="flex justify-center mb-10 mt-20">
                  <div className="bg-white/80 backdrop-blur-[60px] border border-white px-10 py-12 rounded-[3rem] text-center max-w-md shadow-[0_30px_100px_rgba(0,0,0,0.08)]">
                    <div className="w-24 h-24 rounded-full flex items-center justify-center mx-auto mb-8 bg-[#131317] border border-gray-800 text-white shadow-[0_15px_40px_rgba(0,0,0,0.2)] relative">
                      <Headphones size={36} strokeWidth={1.5}/>
                    </div>
                    <p className="text-3xl font-black text-[#131317] mb-4 tracking-tighter">Halo, {customerNameDisplay}.</p>
                    <p className="text-[14px] text-gray-500 leading-relaxed font-medium">Spesialis kami siap mendengarkan kendala perangkat Anda. Silakan mulai percakapan di bawah ini.</p>
                  </div>
                </div>
              )}

              {messages.map((msg) => {
                const isSystem = msg.isSystem || msg.senderId === 'system';
                const mine = user && msg.senderId === user.uid;

                if (isSystem) {
                  return (
                    <div key={msg.id} className="flex justify-center my-8">
                       <div className="bg-transparent border-b border-gray-200 px-8 py-3 flex items-center gap-4 max-w-[90%] text-center">
                          <ShieldCheck size={16} className="text-gray-400 shrink-0" />
                          <p className="text-[9px] font-bold text-gray-400 leading-relaxed uppercase tracking-[0.2em]">{msg.text}</p>
                       </div>
                    </div>
                  );
                }

                // Desain VIP Bubble Chat (CLEAN HIGH CONTRAST)
                const bubbleStyle = mine 
                  ? 'bg-[#131317] text-white border border-gray-900 rounded-[2.5rem] rounded-tr-md shadow-[0_15px_40px_rgba(0,0,0,0.15)]' // Customer: Stark Black VIP
                  : 'bg-white backdrop-blur-2xl border border-gray-100 text-[#131317] rounded-[2.5rem] rounded-tl-md shadow-[0_15px_40px_rgba(0,0,0,0.06)]'; // Concierge: Clean White

                return (
                  <div key={msg.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'} mb-8 group relative z-10`}>
                    <span className={`text-[9px] font-black uppercase tracking-[0.25em] mb-2 mx-4 ${mine ? 'text-gray-400' : 'text-gray-400'}`}>
                      {msg.isAdmin ? `Bose Concierge` : msg.senderName}
                    </span>
                    
                    <div className={`relative max-w-[90%] md:max-w-[75%] px-8 py-6 text-[15px] md:text-[16px] leading-loose font-medium min-w-[150px] transition-transform duration-300 hover:scale-[1.01] ${bubbleStyle}`}>
                      {msg.imageUrl && (
                        <a href={msg.imageUrl} target="_blank" rel="noreferrer" className="block mb-5 rounded-2xl overflow-hidden border border-gray-200 shadow-lg bg-gray-50">
                          <img src={msg.imageUrl} alt="attachment" className="w-full max-h-72 object-contain hover:scale-105 transition duration-500"/>
                        </a>
                      )}
                      {/* [+] FIX: Tambahkan break-words agar teks yang terlalu panjang otomatis turun ke bawah */}
                      <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                    </div>

                    {/* [+] FIX: Pindahkan tanggal & waktu ke luar bubble chat dan tambahkan format tanggal */}
                    <div className={`text-[9px] mt-2.5 mx-4 flex items-center gap-1.5 font-bold tracking-[0.15em] uppercase text-gray-400`}>
                       {msg.createdAt ? new Date(msg.createdAt.toDate ? msg.createdAt.toDate() : msg.createdAt).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(/\./g, ':') : ''}
                       {mine && <CheckCheck size={14} className="text-gray-400" />}
                    </div>
                  </div>
                );
              })}
              
            </div>
          </div>

{/* INPUT AREA - CLEAN LUXURY FLOATING COMMAND BAR */}
          <div className="shrink-0 p-4 md:p-6 lg:p-8 w-full relative z-20 bg-gradient-to-t from-white via-white/80 to-transparent">
            
            <form onSubmit={(e) => sendMessage(e, null)} className="flex items-end gap-3 relative w-full max-w-5xl mx-auto bg-white/90 backdrop-blur-3xl border border-gray-200 p-3 rounded-[2.5rem] shadow-[0_20px_60px_rgba(0,0,0,0.08)] ring-1 ring-black/5">
              <input type="file" accept="image/*" onChange={handleFileUpload} ref={fileInputRef} className="hidden" />
              
              <div className="flex gap-2 shrink-0 pb-1 pl-1">
                <button type="button" onClick={() => fileInputRef.current?.click()} disabled={ticket.status === 'Closed' || ticket.status === 'Cancelled' || isUploading} className="w-12 h-12 bg-white border border-gray-200 rounded-full flex items-center justify-center text-gray-500 hover:text-black hover:bg-gray-50 shadow-sm transition-all disabled:opacity-50" title="Lampirkan Gambar">
                  <Paperclip size={18} />
                </button>

                <button 
                  type="button" 
                  onClick={() => setWarrantyModal(true)} 
                  disabled={hasClaimedWarranty || ticket.status === 'Closed' || ticket.status === 'Cancelled'} 
                  className={`w-12 h-12 rounded-full flex items-center justify-center transition-all shadow-sm ${hasClaimedWarranty ? 'bg-gray-50 text-gray-400 border border-gray-100 cursor-not-allowed' : 'bg-white border border-amber-200 text-amber-500 hover:bg-amber-50 hover:border-amber-300'}`} 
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
                placeholder={ticket.status === 'Closed' || ticket.status === 'Cancelled' ? "Sesi konsultasi telah ditutup." : "Tulis pesan eksklusif Anda..."} 
                className="flex-1 w-full px-6 py-4 min-h-[50px] bg-transparent focus:outline-none transition-all text-[#131317] placeholder-gray-400 text-[15px] font-medium disabled:cursor-not-allowed resize-none overflow-y-auto custom-scrollbar" 
                rows={1}
              />
              
              <div className="shrink-0 pb-0.5 pr-0.5">
                <button type="submit" disabled={ticket.status === 'Closed' || ticket.status === 'Cancelled' || (!newMessage.trim() && !isUploading)} className="w-12 h-12 rounded-full flex items-center justify-center transition-all text-white transform hover:scale-105 active:scale-95 disabled:bg-gray-200 disabled:text-gray-400 disabled:shadow-none bg-[#131317] shadow-[0_10px_20px_rgba(0,0,0,0.15)]">
                  {isUploading ? <div className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin"></div> : <Send size={18} className="-ml-1" />}
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
      
      {/* Footer sengaja DIHAPUS SEPENUHNYA di halaman ini.
          Agar UI Chatroom bersifat "Full-Screen App-like" (seperti WA Web)
          dan area chat bisa memanjang maksimal tanpa ditekan dari bawah. */}
    </div>
  );
}