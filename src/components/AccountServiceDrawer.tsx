"use client";

import { useState, useEffect, useRef } from 'react';
import Link from '@/components/AppLink';
import {
  X, Send, Paperclip, Upload, ShieldCheck, CheckCheck, Clock,
  ChevronDown, ArrowUpRight, RefreshCw, CreditCard, Wrench, CheckCircle2,
} from 'lucide-react';
import { db, storage } from '@/lib/firebase';
import { doc, collection, addDoc, query, orderBy, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import CostApprovalPopup from '@/components/CostApprovalPopup';
import { FormattedChatText } from '@/components/FormattedChatText';
import ServiceChatModeBar from '@/components/ServiceChatModeBar';
import { authHeaders, grantTicketAccess } from '@/lib/ticketAccess';
import { billedRepairAmount, isCancelledTicket } from '@/lib/serviceBilling';
import { isReadyForPickup, pickupReadySince, unclaimedDeadline, isUnclaimedOverdue, formatDateID, formatDeadlineID, UNCLAIMED_DAYS } from '@/lib/unclaimedPolicy';
import { processMediaForUpload, isVideoUrl } from '@/lib/mediaCompressor';
import { isDokuClientEnabled } from '@/lib/dokuConfig';
import { PremiumAlert, PremiumToast } from '@/lib/premiumAlert';

interface AccountServiceDrawerProps {
  initialTicket: any;
  user: any;
  onClose: () => void;
  onTicketCreated?: (newTicketId: string) => void;
}

const PROGRESS_STEPS = [
  { id: 'Consultation', label: 'Konsultasi' },
  { id: 'Awaiting Device', label: 'Kirim Unit' },
  { id: 'In Queue', label: 'Antrean' },
  { id: 'On Check', label: 'Dicek' },
  { id: 'In Repair', label: 'Perbaikan' },
  { id: 'Completed', label: 'Selesai' },
];

function mapStepIndex(ticket: any): number {
  const s = String(ticket?.status || 'Consultation');
  if (s === 'Consultation') return 0;
  if (s === 'Awaiting Device' || s === 'In Transit to Center') return 1;
  if (s === 'In Queue') return 2;
  if (['On Check', 'Waiting Approval', 'Waiting Cancel', 'Waiting Pricing', 'Waiting Sparepart'].includes(s)) return 3;
  if (['Approved - Ready to Repair', 'In Repair'].includes(s)) return 4;
  if (['Completed', 'Void', 'Ready to Pickup', 'Cancelled - Pending Payment', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Closed'].includes(s)) {
    if (s === 'Completed' && ['Needs Pricing', 'Awaiting Approval'].includes(String(ticket?.costStatus || ''))) return 3;
    return 5;
  }
  return 0;
}

export default function AccountServiceDrawer({ initialTicket, user, onClose, onTicketCreated }: AccountServiceDrawerProps) {
  const [ticket, setTicket] = useState<any>(initialTicket);
  const [messages, setMessages] = useState<any[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadLabel, setUploadLabel] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [activeUploadMode, setActiveUploadMode] = useState<'shipping' | 'warranty' | null>(null);
  const [pushHumanOpen, setPushHumanOpen] = useState(false);
  const [pushHumanBusy, setPushHumanBusy] = useState(false);
  const [reconsulting, setReconsulting] = useState(false);
  const [costPopupKey, setCostPopupKey] = useState(0);
  const [dokuBusy, setDokuBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const actionFileInputRef = useRef<HTMLInputElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  const dokuEnabled = isDokuClientEnabled();
  const ticketId = String(initialTicket?.id || '');
  const pin = String(ticket?.trackingPin || initialTicket?.trackingPin || localStorage.getItem('saved_pin_bose') || '');

  useEffect(() => {
    setTicket(initialTicket);
    setShowDetails(false);
    setActiveUploadMode(null);
    setPushHumanOpen(false);
  }, [initialTicket?.id]);

  useEffect(() => {
    if (!ticketId) return;
    let active = true;
    let unsubTicket: (() => void) | undefined;
    let unsubMessages: (() => void) | undefined;

    (async () => {
      if (pin) {
        await grantTicketAccess([ticketId], pin).catch(() => {});
      }
      if (!active) return;

      fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId, pin, action: 'mark_read' }),
      }).catch(() => {});

      unsubTicket = onSnapshot(doc(db, 'tickets', ticketId), (snap) => {
        if (snap.exists()) setTicket({ id: snap.id, ...snap.data() });
      });

      const qMsg = query(collection(db, `tickets/${ticketId}/messages`), orderBy('createdAt', 'asc'));
      unsubMessages = onSnapshot(qMsg, (snap) => {
        setMessages(snap.docs.map(d => ({ id: d.id, ...d.data() })));
      });
    })();

    return () => {
      active = false;
      unsubTicket?.();
      unsubMessages?.();
    };
  }, [ticketId]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  const sendMessage = async (textOverride?: string, media?: { url: string; type: string; name: string }) => {
    const trimmed = String(textOverride ?? newMessage).trim();
    if (!trimmed && !media) return;
    if (isSending || !user) return;
    setIsSending(true);
    try {
      const displayMsg = trimmed || (media ? '' : '');
      await addDoc(collection(db, `tickets/${ticketId}/messages`), {
        text: displayMsg,
        senderId: user.uid,
        senderName: ticket?.userName || user.displayName || 'Pelanggan',
        createdAt: serverTimestamp(),
        isAdmin: false,
        isSystem: false,
        ...(media ? { fileUrl: media.url, fileType: media.type, fileName: media.name } : {}),
      });
      if (!textOverride) setNewMessage('');

      const mediaLabel = media
        ? (media.type.startsWith('video/') || isVideoUrl(media.url, media.type))
          ? 'Mengirim Video'
          : media.type.includes('pdf')
            ? 'Mengirim Dokumen'
            : 'Mengirim Gambar'
        : trimmed;

      await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticketId,
          pin,
          action: 'message_meta',
          isMedia: Boolean(media),
          lastMessage: media ? mediaLabel : trimmed,
        }),
      }).catch(() => {});

      if (!media && ticket?.status && !['Closed', 'Cancelled', 'Void'].includes(ticket.status)) {
        fetch('/api/service/consultation-bot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticketId, pin, mode: 'reply', message: trimmed }),
        }).catch(() => {});
      }
    } catch {
      PremiumToast.fire({ icon: 'error', title: 'Gagal mengirim pesan' });
    } finally {
      setIsSending(false);
    }
  };

  const handleChatMediaChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    setUploadLabel('Mengunggah lampiran…');
    try {
      const processedFile = (await processMediaForUpload(file)).file;
      const storageRef = ref(storage, `tickets/${ticketId}/${Date.now()}_${processedFile.name}`);
      const task = uploadBytesResumable(storageRef, processedFile);
      await new Promise<void>((resolve, reject) => {
        task.on('state_changed', undefined, reject, async () => {
          const url = await getDownloadURL(task.snapshot.ref);
          await sendMessage(newMessage.trim(), { url, type: processedFile.type, name: processedFile.name });
          resolve();
        });
      });
    } catch {
      PremiumAlert.fire({ title: 'Upload Gagal', text: 'Gagal mengunggah file. Pastikan ukuran file wajar.', icon: 'error' });
    } finally {
      setIsUploading(false);
      setUploadLabel('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSpecialFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeUploadMode) return;
    const mode = activeUploadMode;
    setIsUploading(true);
    setUploadLabel(mode === 'shipping' ? 'Mengunggah resi pengiriman…' : 'Mengunggah invoice garansi…');
    try {
      const processedFile = file.type.startsWith('image/') ? (await processMediaForUpload(file)).file : file;
      const folder = mode === 'shipping' ? 'shipping' : 'invoice';
      const storageRef = ref(storage, `${folder}/${ticketId}/${Date.now()}_${processedFile.name}`);
      const snap = await uploadBytesResumable(storageRef, processedFile);
      const url = await getDownloadURL(snap.ref);

      const action = mode === 'shipping' ? 'shipping_proof' : 'warranty_claim';
      const payload = mode === 'shipping' ? { ticketId, pin, action, shippingProofUrl: url } : { ticketId, pin, action, invoiceUrl: url };
      const res = await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d?.error || 'Gagal menyimpan dokumen');
      }

      await addDoc(collection(db, `tickets/${ticketId}/messages`), {
        text: mode === 'shipping'
          ? '📦 [KONFIRMASI PENGIRIMAN]\nPelanggan mengunggah bukti resi pengiriman unit.'
          : '🛡️ [PENGAJUAN GARANSI]\nPelanggan melampirkan invoice pembelian untuk klaim garansi resmi.',
        senderId: user.uid,
        senderName: ticket?.userName || user.displayName || 'Pelanggan',
        isAdmin: false,
        isSystem: false,
        fileUrl: url,
        fileType: processedFile.type,
        fileName: processedFile.name,
        createdAt: serverTimestamp(),
      });
      setActiveUploadMode(null);
      PremiumToast.fire({
        icon: 'success',
        title: mode === 'shipping' ? 'Resi pengiriman tersimpan' : 'Invoice garansi terkirim',
      });
    } catch (err: any) {
      PremiumAlert.fire({ title: 'Gagal', text: err?.message || 'Gagal mengunggah dokumen.', icon: 'error' });
    } finally {
      setIsUploading(false);
      setUploadLabel('');
      if (actionFileInputRef.current) actionFileInputRef.current.value = '';
    }
  };

  const handleRequestHuman = async (reason: string) => {
    if (pushHumanBusy || ticket?.humanRequested) return;
    setPushHumanBusy(true);
    try {
      const res = await fetch('/api/service/cost-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId, pin, action: 'request_human', reason }),
      });
      if (res.ok) {
        setPushHumanOpen(false);
        const data = await res.json().catch(() => ({}));
        PremiumToast.fire(
          data?.deferredUntilMessage
            ? { icon: 'info', title: 'Tulis pertanyaan Anda untuk diteruskan ke staf' }
            : { icon: 'success', title: 'Diteruskan ke tim Service Center' }
        );
      }
    } finally {
      setPushHumanBusy(false);
    }
  };

  const handleReconsult = async () => {
    if (reconsulting) return;
    setReconsulting(true);
    try {
      const res = await fetch('/api/service/reconsult', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId, pin }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal membuka konsultasi ulang');
      if (data.pin) localStorage.setItem('saved_pin_bose', data.pin);
      PremiumToast.fire({ icon: 'success', title: `Sesi baru #${data.ticketId} dibuka` });
      onTicketCreated?.(data.ticketId);
    } catch (err: any) {
      PremiumAlert.fire({ title: 'Gagal', text: err?.message || 'Tidak dapat membuka konsultasi ulang.', icon: 'error' });
    } finally {
      setReconsulting(false);
    }
  };

  const handlePayDoku = async () => {
    if (dokuBusy) return;
    setDokuBusy(true);
    try {
      const res = await fetch('/api/service/doku/checkout', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({ ticketId, pin, returnUrl: window.location.href }),
      });
      const data = await res.json();
      if (!res.ok || !data?.paymentUrl) throw new Error(data?.error || 'Gagal membuat link pembayaran');
      window.location.href = data.paymentUrl;
    } catch (err: any) {
      PremiumAlert.fire({ title: 'Pembayaran', text: err?.message || 'Gagal membuka DOKU.', icon: 'error' });
    } finally {
      setDokuBusy(false);
    }
  };

  const isClosedOrCancelled = ['Closed', 'Cancelled', 'Void'].includes(ticket?.status);
  const currentStepIdx = mapStepIndex(ticket);
  const pickupInfo = isReadyForPickup(ticket) ? (() => {
    const readySince = pickupReadySince(ticket);
    return {
      deadline: unclaimedDeadline(readySince),
      isOverdue: isUnclaimedOverdue(readySince),
    };
  })() : null;
  const isBillPaid = Boolean(ticket?.paymentConfirmed || ticket?.paymentStatus === 'PAID');
  const billed = billedRepairAmount(ticket);
  const canPayNow = billed > 0 && !isBillPaid && ['Approved - Ready to Repair', 'In Repair', 'Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Cancelled - Pending Payment'].includes(ticket?.status);
  const isAwaitingCostApproval =
    !isCancelledTicket(ticket) &&
    !['Approved', 'Offer Rejected', 'Rejected'].includes(String(ticket?.costStatus || '')) &&
    (ticket?.costStatus === 'Awaiting Approval' || ticket?.status === 'Waiting Approval');

  const canUploadReceipt = ticket?.status === 'Consultation' || (ticket?.status === 'Awaiting Device' && !ticket?.shippingProofUrl);
  const canClaimWarranty = !ticket?.warrantyStatus && !isClosedOrCancelled;
  const lastBotMsgId = [...messages].reverse().find(m => m.isBot === true)?.id;
  const portalHref = `${ticket?.brand === 'Breville' ? '/breville/service' : '/service'}/${ticketId}`;

  return (
    <>
      {isAwaitingCostApproval && (
        <CostApprovalPopup
          key={costPopupKey}
          ticketId={ticketId}
          ticket={ticket}
          onApproved={() => PremiumToast.fire({ icon: 'success', title: 'Biaya disetujui' })}
          onRejected={() => PremiumToast.fire({ icon: 'success', title: 'Penawaran dibatalkan' })}
        />
      )}

      <div className="fixed inset-0 z-[100] bg-black/30 backdrop-blur-[2px] flex justify-end animate-in fade-in duration-200">
        <div className="w-full md:max-w-[580px] h-full bg-white/94 backdrop-blur-2xl md:border-l border-black/10 flex flex-col animate-in slide-in-from-right duration-300">
          {/* GLASS STICKY HEADER */}
          <div className="shrink-0 px-5 md:px-7 py-4 border-b border-black/[0.08] bg-white/80 backdrop-blur-xl flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6E6E73]">
                <span className="font-mono text-black">{ticketId}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1.5 text-black">
                  <span className={`w-1.5 h-1.5 rounded-full ${isClosedOrCancelled ? 'bg-neutral-400' : 'bg-emerald-600 animate-pulse'}`} />
                  {ticket?.status}
                </span>
              </div>
              <p className="text-[17px] font-bold text-black truncate mt-0.5">{ticket?.productName || 'Perangkat Bose'}</p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Link
                href={portalHref}
                className="hidden sm:inline-flex items-center gap-1 text-[12px] font-semibold text-[#6E6E73] hover:text-black px-2.5 py-1.5"
                title="Buka halaman servis layar penuh"
              >
                Layar penuh <ArrowUpRight size={13} />
              </Link>
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup panel servis"
                className="w-9 h-9 rounded-full border border-black/10 flex items-center justify-center text-black/60 hover:text-black hover:border-black transition-colors cursor-pointer"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* EXPANDABLE PROGRESS & INFO (TERSEMBUNYI DEFAULT SUPAYA CHAT LEGA) */}
          <div className="shrink-0 border-b border-black/[0.08] px-5 md:px-7">
            <button
              type="button"
              onClick={() => setShowDetails(v => !v)}
              className="w-full py-3 flex items-center justify-between text-[12px] font-semibold text-[#6E6E73] hover:text-black cursor-pointer"
            >
              <span>Progres perbaikan &amp; detail tiket</span>
              <span className="inline-flex items-center gap-1 text-black">
                {showDetails ? 'Tutup' : 'Lihat'}
                <ChevronDown size={14} className={`transition-transform ${showDetails ? 'rotate-180' : ''}`} />
              </span>
            </button>

            {showDetails && (
              <div className="pb-5 pt-2 space-y-4 border-t border-black/[0.06] animate-in fade-in duration-200">
                <div className="grid grid-cols-6 gap-1">
                  {PROGRESS_STEPS.map((st, idx) => {
                    const done = idx <= currentStepIdx;
                    return (
                      <div key={st.id} className="space-y-1.5">
                        <div className={`h-1 rounded-full ${done ? 'bg-black' : 'bg-black/10'}`} />
                        <p className={`text-[10px] leading-tight ${done ? 'font-semibold text-black' : 'text-[#86868B]'}`}>
                          {st.label}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[12px]">
                  <div>
                    <span className="text-[#6E6E73] block text-[10px] uppercase tracking-wider">PIN Tracking</span>
                    <span className="font-mono font-bold text-black">{ticket?.trackingPin || '-'}</span>
                  </div>
                  <div>
                    <span className="text-[#6E6E73] block text-[10px] uppercase tracking-wider">Serial Number</span>
                    <span className="font-mono font-semibold text-black">{ticket?.serialNumber || '-'}</span>
                  </div>
                  {billed > 0 && (
                    <div>
                      <span className="text-[#6E6E73] block text-[10px] uppercase tracking-wider">Biaya Servis</span>
                      <span className="font-semibold text-black">
                        Rp {billed.toLocaleString('id-ID')} {isBillPaid ? '(Lunas)' : '(Belum lunas)'}
                      </span>
                    </div>
                  )}
                  {ticket?.previousTicketId && (
                    <div>
                      <span className="text-[#6E6E73] block text-[10px] uppercase tracking-wider">Tiket Sebelumnya</span>
                      <span className="font-mono font-semibold text-black">#{ticket.previousTicketId}</span>
                    </div>
                  )}
                </div>

                {ticket?.issueSummary && (
                  <p className="text-[12px] text-[#6E6E73] leading-relaxed">
                    <span className="font-semibold text-black">Keluhan:</span> {ticket.issueSummary}
                  </p>
                )}

                <div className="pt-1 flex flex-wrap gap-4 text-[12px] font-semibold">
                  <Link href={portalHref} className="text-black underline underline-offset-4 inline-flex items-center gap-1">
                    Buka halaman tiket lengkap <ArrowUpRight size={12} />
                  </Link>
                </div>
              </div>
            )}
          </div>

          {/* SMART ACTION STRIP (MUNCUL HANYA BILA ADA AKSI NYATA) */}
          {(pickupInfo || isAwaitingCostApproval || canPayNow || canUploadReceipt || canClaimWarranty) && (
            <div className="shrink-0 px-5 md:px-7 py-3 bg-[#F9F9FB] border-b border-black/[0.08] space-y-2.5">
              {pickupInfo && (
                <div className={`text-[12px] flex items-center justify-between gap-3 ${pickupInfo.isOverdue ? 'text-[#D70902] font-semibold' : 'text-emerald-800 font-semibold'}`}>
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={13} />
                    {pickupInfo.isOverdue
                      ? `Melewati batas pengambilan ${UNCLAIMED_DAYS} hari`
                      : `Unit siap diambil · batas ${formatDeadlineID(pickupInfo.deadline)}`}
                  </span>
                  <span className="text-[11px]">{formatDateID(pickupInfo.deadline)}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                {isAwaitingCostApproval && (
                  <button
                    type="button"
                    onClick={() => setCostPopupKey(k => k + 1)}
                    className="bg-black text-white px-4 py-1.5 rounded-full text-[12px] font-semibold hover:bg-neutral-800 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <CheckCircle2 size={13} /> Review &amp; ACC Biaya
                  </button>
                )}

                {canPayNow && dokuEnabled && (
                  <button
                    type="button"
                    disabled={dokuBusy}
                    onClick={handlePayDoku}
                    className="bg-black text-white px-4 py-1.5 rounded-full text-[12px] font-semibold hover:bg-neutral-800 transition-colors cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <CreditCard size={13} /> {dokuBusy ? 'Membuka…' : `Bayar Rp ${billed.toLocaleString('id-ID')}`}
                  </button>
                )}

                {canUploadReceipt && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveUploadMode('shipping');
                      setTimeout(() => actionFileInputRef.current?.click(), 50);
                    }}
                    className="px-3.5 py-1.5 rounded-full border border-black/20 text-[12px] font-semibold text-black hover:border-black transition-colors cursor-pointer inline-flex items-center gap-1.5 bg-white"
                  >
                    <Upload size={12} /> {ticket?.status === 'Awaiting Device' ? 'Upload Resi' : 'Kirim Unit & Upload Resi'}
                  </button>
                )}

                {canClaimWarranty && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveUploadMode('warranty');
                      setTimeout(() => actionFileInputRef.current?.click(), 50);
                    }}
                    className="px-3.5 py-1.5 rounded-full border border-black/20 text-[12px] font-semibold text-black hover:border-black transition-colors cursor-pointer inline-flex items-center gap-1.5 bg-white"
                  >
                    <ShieldCheck size={12} /> Upload Invoice Garansi
                  </button>
                )}
              </div>

              <input
                ref={actionFileInputRef}
                type="file"
                accept="image/*,.pdf"
                onChange={handleSpecialFileUpload}
                className="hidden"
              />
            </div>
          )}

          {/* KOLOM CHAT LIVE (BOT & AFTER SALES) */}
          <div ref={chatScrollRef} className="flex-1 overflow-y-auto px-5 md:px-7 py-6 space-y-5">
            {messages.length === 0 ? (
              <div className="py-16 text-center">
                <Wrench className="w-7 h-7 text-black/25 mx-auto mb-3" strokeWidth={1.5} />
                <p className="text-[14px] font-semibold text-black">Mulai percakapan dengan tim Service Center</p>
                <p className="text-[13px] text-[#6E6E73] mt-1">Jelaskan detail kendala atau lampirkan foto/video perangkat Anda di bawah.</p>
              </div>
            ) : (
              messages.map(msg => {
                const isSystem = msg.isSystem || msg.senderId === 'system';
                const mine = user && msg.senderId === user.uid;

                if (isSystem) {
                  return (
                    <div key={msg.id} className="py-2 border-y border-black/[0.06] text-center">
                      <p className="text-[11px] text-[#6E6E73] leading-relaxed">{msg.text}</p>
                    </div>
                  );
                }

                const mediaUrl = msg.fileUrl || msg.imageUrl;
                const isVideo = mediaUrl && (msg.fileType?.startsWith('video/') || isVideoUrl(mediaUrl, msg.fileType));
                const isImage = mediaUrl && !isVideo && (msg.fileType?.startsWith('image/') || msg.imageUrl || /\.(jpe?g|png|webp|gif)($|\?)/i.test(mediaUrl));

                return (
                  <div key={msg.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#86868B] mb-1.5 px-1">
                      {msg.isBot && <img src={msg.senderName?.includes('Breville') ? '/favicon-breville.png' : '/bose-favicon.png'} alt="" className="w-5 h-5 rounded-full object-cover" />}
                      {msg.isBot
                        ? `${msg.senderName || 'Asisten Service'} · Otomatis`
                        : msg.isAdmin
                          ? 'Tim Service Center'
                          : (msg.senderName || 'Anda')}
                    </span>

                    <div
                      className={`max-w-[88%] px-4 py-3 text-[14px] leading-relaxed whitespace-pre-wrap break-words ${
                        mine
                          ? 'bg-black text-white rounded-2xl rounded-tr-sm'
                          : 'bg-[#F5F5F7] text-[#131317] rounded-2xl rounded-tl-sm border border-black/[0.06]'
                      }`}
                    >
                      {mediaUrl && isVideo && (
                        <video src={mediaUrl} controls playsInline preload="metadata" className="w-full max-h-60 rounded-xl mb-2 bg-black" />
                      )}
                      {mediaUrl && isImage && (
                        <a href={mediaUrl} target="_blank" rel="noreferrer" className="block mb-2">
                          <img src={mediaUrl} alt="Lampiran" className="max-h-56 rounded-xl object-contain bg-white" />
                        </a>
                      )}
                      {mediaUrl && !isVideo && !isImage && (
                        <a
                          href={mediaUrl}
                          target="_blank"
                          rel="noreferrer"
                          className={`inline-flex items-center gap-2 text-[12px] font-semibold underline mb-1.5 ${mine ? 'text-white' : 'text-black'}`}
                        >
                          <Paperclip size={13} /> {msg.fileName || 'Dokumen lampiran'}
                        </a>
                      )}
                      {msg.text && <FormattedChatText text={msg.text} />}
                    </div>

                    <div className="mt-1 px-1 flex items-center gap-1.5 text-[10px] text-[#86868B]">
                      {msg.createdAt
                        ? new Date(msg.createdAt.toDate ? msg.createdAt.toDate() : msg.createdAt).toLocaleString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'Mengirim…'}
                      {mine && <CheckCheck size={12} />}
                    </div>

                    {msg.id === lastBotMsgId && !isClosedOrCancelled && (
                      <div className="mt-2.5 max-w-[88%]">
                        {ticket?.humanRequested ? (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 border-b border-amber-300 pb-0.5">
                            <Clock size={12} /> Menunggu balasan After Sales (otomatis ke Asisten AI dlm 10 mnt)
                          </span>
                        ) : !pushHumanOpen ? (
                          <button
                            type="button"
                            onClick={() => setPushHumanOpen(true)}
                            className="text-[12px] font-semibold text-black hover:underline underline-offset-4 cursor-pointer"
                          >
                            Belum terjawab? Minta Staf Balas →
                          </button>
                        ) : (
                          <div className="pt-2 border-t border-black/10 space-y-2">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-[11px] font-semibold text-[#6E6E73]">Pilih topik untuk tim:</span>
                              <button type="button" onClick={() => setPushHumanOpen(false)} className="text-[11px] font-semibold text-[#6E6E73] hover:text-black cursor-pointer">
                                Batal
                              </button>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {['Diagnosa / Kerusakan', 'Biaya / Sparepart', 'Garansi / Invoice', 'Status Unit', 'Pertanyaan Lain'].map(topic => (
                                <button
                                  key={topic}
                                  type="button"
                                  disabled={pushHumanBusy}
                                  onClick={() => handleRequestHuman(topic)}
                                  className="px-3 py-1 rounded-full bg-white border border-black/15 hover:border-black text-[11px] font-semibold text-black transition cursor-pointer disabled:opacity-50"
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
                );
              })
            )}
          </div>

          {/* BOTTOM GLASS COMPOSER */}
          <div className="shrink-0 px-5 md:px-7 py-4 border-t border-black/[0.08] bg-white/85 backdrop-blur-xl">
            {isUploading && (
              <p className="text-[11px] font-semibold text-black mb-2">{uploadLabel || 'Mengunggah…'}</p>
            )}

            {ticket?.status === 'Closed' ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-[12px] text-[#6E6E73]">Sesi tiket ini sudah ditutup. Buka sesi baru tanpa isi form ulang?</p>
                <button
                  type="button"
                  disabled={reconsulting}
                  onClick={handleReconsult}
                  className="bg-black text-white px-5 py-2.5 rounded-full text-[12px] font-semibold hover:bg-neutral-800 transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <RefreshCw size={13} className={reconsulting ? 'animate-spin' : ''} />
                  {reconsulting ? 'Membuka…' : 'Konsultasi Ulang'}
                </button>
              </div>
            ) : ticket?.status === 'Cancelled' ? (
              <p className="text-[12px] text-[#6E6E73] text-center">Tiket ini telah dibatalkan.</p>
            ) : (
              <>
                <ServiceChatModeBar
                  ticketId={ticketId}
                  pin={pin}
                  ticket={ticket}
                  variant="minimal"
                />
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendMessage();
                  }}
                  className="flex items-center gap-3"
                >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*,.pdf,.doc,.docx"
                  onChange={handleChatMediaChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  title="Lampirkan foto, video, atau dokumen"
                  className="w-9 h-9 rounded-full border border-black/15 flex items-center justify-center text-[#6E6E73] hover:text-black hover:border-black transition-colors shrink-0 cursor-pointer disabled:opacity-40"
                >
                  <Paperclip size={15} />
                </button>
                <input
                  type="text"
                  value={newMessage}
                  onChange={e => setNewMessage(e.target.value)}
                  placeholder="Tulis pesan untuk Service Center…"
                  className="flex-1 py-2 border-b border-black/20 focus:border-black outline-none text-[14px] bg-transparent placeholder:text-[#86868B]"
                />
                <button
                  type="submit"
                  disabled={(!newMessage.trim() && !isUploading) || isSending}
                  aria-label="Kirim pesan"
                  className="w-9 h-9 rounded-full bg-black text-white flex items-center justify-center hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer disabled:opacity-30"
                >
                  <Send size={14} />
                </button>
              </form>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
