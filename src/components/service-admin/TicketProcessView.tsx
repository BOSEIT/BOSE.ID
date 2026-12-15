"use client";

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { auth, db } from '@/lib/firebase';
import { addDoc, collection, doc, getDoc, runTransaction, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  ArrowRightCircle, Ban, Bell, Check, CheckCircle2, Eye, FileText, MessageCircle, Package, RotateCcw,
  Send, ShieldAlert, ShieldCheck, Wrench, X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { partApprovalFieldsFor, isPartApprovalPending, type PartTag } from '@/lib/partApproval';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { getTicketFlowActions, type TicketAction } from '@/lib/ticketActions';
import { canOverrideTechOwnership, isFrontlinerAgent, isTechnicianAgent } from '@/lib/serviceRoles';
import {
  UNCLAIMED_DAYS, isReadyForPickup, readyAtOf, unclaimedDeadline,
  unclaimedDaysLeft, formatDateID, formatDeadlineID,
} from '@/lib/unclaimedPolicy';
import { normalizePhone } from '@/lib/phone';
import { getWAReminderMessage } from '@/lib/waMessage';
import { SparepartTagPicker } from './SparepartTagPicker';
import { TicketActionIcon, useTicketActions } from './useTicketActions';
import TechOutcomeModal, { type TechModalMode } from './TechOutcomeModal';
import { isTechReadyForRepair,
  buildHandoffSignal, clearHandoffUnreadFor, formatHandoffAgo,
  getAdminHandoff, getTechHandoff, handoffToneClass, isCostPendingTicket, isUnreadHandoffFor,
} from '@/lib/ticketHandoff';
import { resolveReadyTargetForTicket } from '@/lib/techOutcome';
import { triggerTicketWa } from '@/lib/ticketWaClient';
import { useAdminNav } from '@/components/admin/AdminNavContext';
import { maskName, PII_BLUR_CLASS } from '@/lib/piiMask';
import { executeTechQuickFinish, QUICK_FINISH_META, type QuickFinishPreset } from '@/lib/techQuickFinish';

//eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyTicket = Record<string, any> & { id: string };
//eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAgent = Record<string, any> | null;
//eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStore = Record<string, any> & { id: string; name?: string; isServiceCenter?: boolean };
type SparepartOption = { id: string; name: string; partNumber?: string; productId?: string; stock?: number };

export interface TicketProcessViewProps {
  ticket: AnyTicket;
  agent: AnyAgent;
  stores: AnyStore[];
  spareparts: SparepartOption[];
  queueTickets?: AnyTicket[];
  workspaceScope?: 'tech' | 'frontdesk';
  readOnly?: boolean;
  hideSummary?: boolean;
  layoutMode?: 'stack' | 'split';
  onOpenInfo?: () => void;
  onOpenChat?: () => void;
}

const ROLE_ORIGIN_LABELS: Record<string, string> = {
  TECH: 'Teknisi',
  ADMIN: 'After Sales',
  CUSTOMER: 'Pelanggan',
  WAREHOUSE: 'Gudang',
};

function getPreviousStatus(status: string): string | null {
  if (status === 'On Check') return 'In Queue';
  if (status === 'Waiting Sparepart') return 'On Check';
  if (status === 'In Repair') return 'On Check';
  if (status === 'Completed' || status === 'Void') return 'On Check';
  return null;
}

/**
 * Panel perubahan status tiket yang dipakai baik di Center Popup Modal maupun sidebar Chat Room.
 * Sengaja dipisah dari metadata Info, Cetak Dokumen, dan Chat agar staff fokus menyelesaikan status.
 */
export default function TicketProcessView({
  ticket,
  agent,
  stores,
  spareparts,
  queueTickets = [],
  workspaceScope,
  readOnly: readOnlyProp = false,
  hideSummary = false,
  layoutMode = 'stack',
  onOpenInfo,
  onOpenChat,
}: TicketProcessViewProps) {
  const { viewerOnly } = useAdminNav();
  const isTechnician = isTechnicianAgent(agent);
  const actAsTechnician = workspaceScope ? workspaceScope === 'tech' : isTechnician;
  const readOnly = readOnlyProp || isFrontlinerAgent(agent);
  const canEdit = !readOnly;

  const [techOutcomeModal, setTechOutcomeModal] = useState<{ isOpen: boolean; mode: TechModalMode }>({
    isOpen: false,
    mode: 'REPAIR',
  });
  const [reportModal, setReportModal] = useState<{ isOpen: boolean; techNotes: string; parts: PartTag[] }>({
    isOpen: false,
    techNotes: '',
    parts: [],
  });
  const [rejectWarrantyModal, setRejectWarrantyModal] = useState<{ isOpen: boolean; notes: string }>({
    isOpen: false,
    notes: '',
  });
  const [markingRead, setMarkingRead] = useState(false);
  const [sendingWaFinished, setSendingWaFinished] = useState(false);
  const [quickFinishing, setQuickFinishing] = useState(false);

  const ticketActions = useTicketActions({
    agent,
    stores,
    onOpenChat: onOpenChat ? () => onOpenChat() : undefined,
  });

  const getStoreName = (code?: string) => (code ? stores.find(s => s.id === code)?.name || code : '');
  const audience = isTechnician ? 'TECH' : 'ADMIN';
  const hasUnreadHandoff = isUnreadHandoffFor(ticket, audience);
  const handoffAgo = formatHandoffAgo(ticket.lastHandoffAt);
  const handoff = isTechnician
    ? getTechHandoff(ticket, (agent?.email || agent?.uid) as string | undefined)
    : getAdminHandoff(ticket);
  const ownerLabel = ({
    ADMIN: 'Giliran After Sales',
    TECH: 'Giliran Teknisi',
    CUSTOMER: 'Tunggu Pelanggan',
    WAREHOUSE: 'Tunggu Gudang',
    BRANCH: 'Cabang Toko',
    DONE: 'Selesai',
  } as const)[handoff.owner];

  const handleMarkHandoffRead = async () => {
    if (!hasUnreadHandoff || markingRead) return;
    setMarkingRead(true);
    try {
      await updateDoc(doc(db, 'tickets', ticket.id), clearHandoffUnreadFor(audience));
      toast.success('Notifikasi ditandai sudah dicek');
    } catch {
      toast.error('Gagal memperbarui status baca');
    } finally {
      setMarkingRead(false);
    }
  };

  const handleSendWaFinished = async () => {
    if (!ticket?.phone) {
      toast.error('Nomor WhatsApp pelanggan belum diisi.');
      return;
    }
    setSendingWaFinished(true);
    const toastId = toast.loading('Mengirim WhatsApp...');
    try {
      const targetStatus = ['Ready to Pickup', 'Ready to Ship', 'Arrived at Store'].includes(String(ticket.status || ''))
        ? String(ticket.status)
        : resolveReadyTargetForTicket(ticket, stores).readyStatus;
      const res = await triggerTicketWa({
        event: 'TICKET_FINISHED',
        ticketId: ticket.id,
        targetStatus,
        force: true,
      });
      if (res.sent) {
        toast.success('WhatsApp berhasil dikirim!', { id: toastId });
      } else {
        toast.error(res.error || res.skipped || 'WhatsApp belum terkirim.', { id: toastId });
      }
    } catch {
      toast.error('Gagal mengirim WhatsApp.', { id: toastId });
    } finally {
      setSendingWaFinished(false);
    }
  };

  const approveWarranty = async () => {
    const toastId = toast.loading('Memproses persetujuan garansi...');
    try {
      await updateDoc(doc(db, 'tickets', ticket.id), {
        warrantyStatus: 'Approved',
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: 'Klaim Garansi Disetujui',
      });
      await addDoc(collection(db, `tickets/${ticket.id}/messages`), {
        text: '✅ [GARANSI DISETUJUI]\nKlaim garansi Anda telah kami verifikasi dan disetujui. Bagian yang ditanggung garansi akan tercantum gratis di rincian biaya.',
        senderId: 'system',
        senderName: 'Admin Warranty',
        isSystem: true,
        createdAt: serverTimestamp(),
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: 'Admin menyetujui klaim garansi pelanggan.',
        createdAt: serverTimestamp(),
      });
      toast.success('Garansi berhasil disetujui!', { id: toastId });
    } catch {
      toast.error('Gagal menyetujui garansi.', { id: toastId });
    }
  };

  const submitRejectWarranty = async () => {
    if (!rejectWarrantyModal.notes.trim()) return toast.error('Catatan penolakan wajib diisi!');
    const toastId = toast.loading('Memproses penolakan garansi...');
    try {
      await updateDoc(doc(db, 'tickets', ticket.id), {
        isWarranty: false,
        warrantyStatus: 'Rejected',
        warrantyRejectNotes: rejectWarrantyModal.notes,
        updatedAt: serverTimestamp(),
        unreadCustomer: true,
        lastMessage: 'Informasi Status Garansi',
      });
      await addDoc(collection(db, `tickets/${ticket.id}/messages`), {
        text: `[INFORMASI GARANSI]\nMohon maaf, pengajuan klaim garansi Anda *DITOLAK* dengan alasan:\n"${rejectWarrantyModal.notes}"\n\nTiket ini akan dilanjutkan sebagai perbaikan berbayar (Reguler).`,
        senderId: 'system',
        senderName: 'Admin Warranty',
        isSystem: true,
        createdAt: serverTimestamp(),
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Admin menolak klaim garansi. Alasan: ${rejectWarrantyModal.notes}`,
        createdAt: serverTimestamp(),
      });
      toast.success('Garansi berhasil ditolak.', { id: toastId });
      setRejectWarrantyModal({ isOpen: false, notes: '' });
    } catch {
      toast.error('Gagal memproses penolakan.', { id: toastId });
    }
  };

  const assignToMe = async () => {
    const myEmail = agent?.email || agent?.uid;
    const isSupervisor = canOverrideTechOwnership(agent);
    const activeTickets = queueTickets.filter(x => x.agentEmail === myEmail && ['In Queue', 'On Check'].includes(x.status));
    if (!isSupervisor && activeTickets.length >= 2) {
      return toast.error('Maksimal 2 tiket antrean/pengecekan aktif yang dapat dipegang bersamaan.');
    }
    const agentName = agent?.name || agent?.email?.split('@')[0] || agent?.uid || 'Teknisi';
    const agentId = agent?.email || agent?.uid;
    const ticketRef = doc(db, 'tickets', ticket.id);
    const autoMessage = '⚙️ Teknisi mengambil tiket ini dan langsung mulai melakukan pengecekan menyeluruh pada perangkat Anda.';
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.agentEmail && data.agentEmail !== agentId) throw new Error('ALREADY_TAKEN');
        if (!isSupervisor && data.requestTakeBy && data.requestTakeBy !== agentId && ['Pending', 'Approved'].includes(data.requestTakeStatus)) {
          throw new Error('RESERVED');
        }
        tx.update(ticketRef, {
          agentEmail: agentId,
          agentName,
          requestTakeBy: null,
          requestTakeName: null,
          requestTakeStatus: null,
          status: 'On Check',
          assignedAt: serverTimestamp(),
          firstQueuedAt: data.firstQueuedAt || data.techQueuedAt || data.deviceArrivedAt || data.inQueueAt || serverTimestamp(),
          techQueuedAt: data.techQueuedAt || serverTimestamp(),
          handoffUnreadForTech: false,
          unreadCustomer: true,
          lastMessage: autoMessage,
          updatedAt: serverTimestamp(),
        });
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Teknisi ${agentName} mengambil alih tiket ini dan langsung memulai pengecekan.`,
        createdAt: serverTimestamp(),
      });
      await addDoc(collection(db, `tickets/${ticket.id}/messages`), {
        text: autoMessage,
        senderId: 'system',
        senderName: 'System',
        isSystem: true,
        createdAt: serverTimestamp(),
      });
      toast.success('Tiket diambil & pengecekan dimulai!');
      (async () => {
        try {
          const tSnap = await getDoc(ticketRef);
          if (tSnap.exists() && tSnap.data().userEmail) {
            const ticketData = tSnap.data();
            await fetch('/api/send-service-email', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
              body: JSON.stringify({
                email: ticketData.userEmail,
                ticketId: ticket.id,
                status: 'On Check',
                brand: ticketData.brand,
                customerName: ticketData.userName,
                productName: ticketData.productName,
                message: autoMessage,
              }),
            });
          }
        } catch (err) {
          console.warn('Email notif error:', err);
        }
      })();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'ALREADY_TAKEN') toast.error('Gagal — tiket ini baru saja diambil teknisi lain.');
      else if (msg === 'RESERVED') toast.error('Gagal — tiket ini sedang di-request teknisi lain.');
      else toast.error('Gagal mengambil tiket.');
    }
  };

  const claimOrphan = async () => {
    const agentId = agent?.email || agent?.uid;
    if (!agentId) return;
    const agentName = agent?.name || agent?.email?.split('@')[0] || agent?.uid || 'Teknisi';
    const ticketRef = doc(db, 'tickets', ticket.id);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        if (snap.data().agentEmail) throw new Error('ALREADY_TAKEN');
        tx.update(ticketRef, { agentEmail: agentId, agentName, updatedAt: serverTimestamp() });
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Teknisi ${agentName} memegang tiket yang belum punya teknisi (status tetap ${ticket.status}).`,
        createdAt: serverTimestamp(),
      });
      toast.success('Tiket sekarang Anda pegang.');
    } catch (err: unknown) {
      toast.error(err instanceof Error && err.message === 'ALREADY_TAKEN' ? 'Tiket baru saja dipegang teknisi lain.' : 'Gagal memegang tiket.');
    }
  };

  const requestTakeTicket = async () => {
    const agentName = agent?.name || agent?.email?.split('@')[0] || agent?.uid || 'Teknisi';
    const agentId = agent?.email || agent?.uid;
    const toastId = toast.loading('Mengirim request...');
    const ticketRef = doc(db, 'tickets', ticket.id);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.agentEmail) throw new Error('ALREADY_TAKEN');
        if (data.status !== 'In Queue') throw new Error('NOT_IN_QUEUE');
        if (data.requestTakeStatus === 'Pending' && data.requestTakeBy !== agentId) throw new Error('ALREADY_REQUESTED');
        if (data.requestTakeStatus === 'Pending' && data.requestTakeBy === agentId) throw new Error('ALREADY_MY_REQUEST');
        tx.update(ticketRef, {
          requestTakeBy: agentId,
          requestTakeName: agentName,
          requestTakeStatus: 'Pending',
          unreadAdminInternal: true,
          updatedAt: serverTimestamp(),
        });
      });
      await addDoc(collection(db, `tickets/${ticket.id}/internalMessages`), {
        text: `[REQUEST AMBIL TIKET] Teknisi ${agentName} meminta izin untuk memproses tiket ini lebih dulu (Bypass Antrean). Mohon ACC di menu Approval Ambil Tiket.`,
        senderId: auth.currentUser?.uid || agent?.uid || 'tech',
        senderName: agentName,
        senderRole: 'TECH',
        isAdmin: true,
        createdAt: serverTimestamp(),
      });
      toast.success('Request ambil duluan terkirim, menunggu ACC Admin.', { id: toastId });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'ALREADY_TAKEN') toast.error('Tiket ini sudah diambil teknisi lain.', { id: toastId });
      else if (msg === 'NOT_IN_QUEUE') toast.error('Tiket sudah tidak berada di Antrean Masuk.', { id: toastId });
      else if (msg === 'ALREADY_REQUESTED') toast.error('Sudah ada teknisi lain yang request duluan.', { id: toastId });
      else if (msg === 'ALREADY_MY_REQUEST') toast.success('Request Anda sudah tercatat & menunggu ACC Admin.', { id: toastId });
      else toast.error('Gagal mengirim request.', { id: toastId });
    }
  };

  const submitTechReport = async () => {
    if (!reportModal.techNotes.trim()) return toast.error('Catatan sparepart yang dibutuhkan wajib diisi!');
    const toastId = toast.loading('Mengirim laporan ke After Sales...');
    const agentName = agent?.name || agent?.email?.split('@')[0] || agent?.uid || 'Teknisi';
    try {
      await updateDoc(doc(db, 'tickets', ticket.id), {
        techNotes: reportModal.techNotes,
        costStatus: 'Needs Pricing',
        status: 'Waiting Sparepart',
        unreadAdminInternal: true,
        neededSpareparts: reportModal.parts,
        ...partApprovalFieldsFor(ticket, reportModal.parts, agent),
        checkPhaseEndedAt: serverTimestamp(),
        ...buildWaitingTimeFields(ticket, 'Waiting Sparepart'),
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'TECH',
          byName: agentName,
          note: 'Butuh sparepart & pengajuan harga',
          timestampValue: serverTimestamp(),
        }),
        updatedAt: serverTimestamp(),
      });
      const taggedPartsLine = reportModal.parts.length ? `\n\nSparepart yang ditag: ${reportModal.parts.map(p => p.name).join(', ')}` : '';
      await addDoc(collection(db, `tickets/${ticket.id}/internalMessages`), {
        text: `[BUTUH SPAREPART]\nUnit belum bisa diperbaiki, sparepart yang dibutuhkan:\n${reportModal.techNotes}${taggedPartsLine}\n\nMohon Admin / After Sales untuk meninjau dan mengajukan penawaran harga.`,
        senderId: auth.currentUser?.uid || agent?.uid || 'tech',
        senderName: agentName,
        senderRole: 'TECH',
        isAdmin: true,
        createdAt: serverTimestamp(),
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: 'Teknisi menandai tiket butuh sparepart & mengirimkan catatan ke After Sales.',
        createdAt: serverTimestamp(),
      });
      toast.success('Laporan terkirim ke After Sales!', { id: toastId });
      setReportModal({ isOpen: false, techNotes: '', parts: [] });
    } catch {
      toast.error('Gagal mengirim laporan', { id: toastId });
    }
  };

  const runConfirmStatus = ({ action, title, message, autoMessage }: { action: string; title: string; message: string; autoMessage: string }) => {
    ticketActions.run(ticket, { effect: { kind: 'status', action, title, message, autoMessage } });
  };

  const renderStatusButton = ({
    keyProp,
    onClick,
    disabled,
    icon,
    label,
    sublabel,
    tone = 'default',
  }: {
    keyProp?: string;
    onClick?: () => void;
    disabled?: boolean;
    icon: React.ReactNode;
    label: string;
    sublabel?: string;
    tone?: 'primary' | 'emerald' | 'blue' | 'purple' | 'amber' | 'orange' | 'danger' | 'warning' | 'default' | 'muted';
  }) => {
    const toneStyle =
      tone === 'primary' ? 'bg-gray-900 border-gray-900 text-white hover:bg-black shadow-xs'
      : tone === 'emerald' ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700 shadow-xs'
      : tone === 'blue' ? 'bg-blue-600 border-blue-600 text-white hover:bg-blue-700 shadow-xs'
      : tone === 'purple' ? 'bg-purple-600 border-purple-600 text-white hover:bg-purple-700 shadow-xs'
      : tone === 'amber' ? 'bg-amber-500 border-amber-500 text-white hover:bg-amber-600 shadow-xs'
      : tone === 'orange' ? 'bg-white border-orange-200 text-orange-700 hover:bg-orange-50'
      : tone === 'warning' ? 'bg-amber-50/40 border-amber-200 text-amber-900 hover:bg-amber-50'
      : tone === 'danger' ? 'bg-rose-50/50 border-rose-200 text-rose-700 hover:bg-rose-50 hover:border-rose-300'
      : tone === 'muted' ? 'bg-gray-100 border-gray-200 text-gray-400 cursor-not-allowed'
      : 'bg-white border-gray-200 text-gray-800 hover:border-gray-900';
    const isSolid = ['primary', 'emerald', 'blue', 'purple', 'amber'].includes(tone);
    return (
      <button
        key={keyProp}
        type="button"
        disabled={disabled}
        onClick={onClick}
        className={`w-full px-3.5 py-2.5 ${isSolid ? 'min-h-[56px]' : 'min-h-[44px]'} rounded-xl border text-left transition flex items-center gap-2.5 disabled:opacity-60 ${toneStyle}`}
      >
        <span className="shrink-0">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className={`block ${isSolid ? 'text-sm' : 'text-xs'} font-bold leading-snug`}>{label}</span>
          {sublabel && (
            <span className={`block text-[11px] font-medium leading-snug mt-0.5 ${isSolid ? 'text-white/75' : 'text-gray-500'}`}>
              {sublabel}
            </span>
          )}
        </span>
      </button>
    );
  };

  const renderFlowButton = (action: TicketAction, primary: boolean) =>
    renderStatusButton({
      keyProp: action.id,
      onClick: () => ticketActions.run(ticket, action),
      icon: <TicketActionIcon name={action.icon} size={15} />,
      label: action.label,
      sublabel: action.sublabel,
      tone: primary ? 'primary' : action.variant === 'danger' ? 'danger' : action.variant === 'warning' ? 'warning' : 'default',
    });

  const renderTechActions = () => {
    const t = ticket;
    if (['Closed', 'Cancelled'].includes(t.status)) {
      const reopen = getTicketFlowActions(t).primary;
      return reopen?.id === 'reopen' ? renderFlowButton(reopen, true) : (
        <div className="w-full py-2.5 px-3.5 rounded-xl bg-gray-100 border border-gray-200 text-xs font-bold text-gray-500 flex items-center justify-center gap-2">
          <ShieldCheck size={14} /> Tiket Diarsipkan
        </div>
      );
    }

    const techAreaStatuses = ['In Queue', 'On Check', 'Waiting Pricing', 'Waiting Sparepart', 'Waiting Approval', 'Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan', 'Completed', 'Void'];
    const partBanner = isPartApprovalPending(t) && !t.isCancelled ? (
      <div className="w-full bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
        <p className="text-xs font-bold text-amber-700">{t.partApproval?.status === 'OUT_OF_STOCK' ? 'Sparepart Stok Kosong' : 'Menunggu ACC Warehouse'}</p>
        <p className="text-[11px] font-medium text-amber-900 mt-0.5">{(t.partApproval?.items || []).map((i: { name: string; qty?: number }) => `${i.name} x${i.qty || 1}`).join(', ')}</p>
      </div>
    ) : null;

    if (!techAreaStatuses.includes(t.status)) {
      return (
        <div className="w-full py-3 px-3.5 rounded-xl bg-slate-50 border border-gray-200 text-xs font-semibold text-gray-600 flex items-center justify-center gap-2">
          <ShieldCheck size={14} />
          {['Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(t.status)
            ? 'Sudah ditangani After Sales'
            : 'Di luar area kerja teknisi'}
        </div>
      );
    }

    if (t.status === 'Void' || (t.status === 'Completed' && !!t.voidCheck)) {
      const prevStatus = getPreviousStatus(t.status);
      return (
        <div className="space-y-2.5">
          {partBanner}
          <div className="rounded-xl px-3.5 py-3 border bg-slate-100 border-slate-300 text-slate-900">
            <p className="text-xs font-bold flex items-center gap-1.5">
              <Ban size={14} className="shrink-0 text-slate-700" />
              Tiket Ditandai Void · Diteruskan ke After Sales
            </p>
            <p className="text-[11px] opacity-80 mt-1 leading-relaxed">
              Pemeriksaan Void tanpa perbaikan/biaya — tim After Sales memproses Siap Diambil / Kirim ke Toko Asal / Tukar Baru / Arsip &amp; kirim WA pelanggan.
            </p>
          </div>
          {prevStatus && renderStatusButton({
            onClick: () => runConfirmStatus({
              action: prevStatus,
              title: 'Mundur Status',
              message: `Kembalikan tiket Void ke tahap ${prevStatus}?`,
              autoMessage: `⏪ Teknisi mengembalikan tiket Void ke ${prevStatus} untuk pengecekan ulang.`,
            }),
            icon: <RotateCcw size={14} />,
            label: 'Kembali ke Sedang Dicek',
            sublabel: 'Tarik ulang ke meja teknisi jika perlu revisi',
            tone: 'orange',
          })}
        </div>
      );
    }

    if (t.status === 'Completed') {
      const prevStatus = getPreviousStatus(t.status);
      const pendingCost = handoff.owner === 'ADMIN' && (t.costStatus === 'Needs Pricing' || t.costStatus === 'Offer Rejected');
      return (
        <div className="space-y-2.5">
          {partBanner}
          <div className={`rounded-xl px-3.5 py-3 border ${pendingCost || t.costStatus === 'Awaiting Approval' ? 'bg-violet-50/70 border-violet-200 text-violet-900' : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'}`}>
            <p className="text-xs font-bold flex items-center gap-1.5">
              <CheckCircle2 size={14} className="shrink-0" />
              {t.costStatus === 'Needs Pricing'
                ? 'Diagnosa dikirim · Tunggu Harga After Sales'
                : t.costStatus === 'Offer Rejected'
                ? 'Penawaran Ditolak · Ditangani After Sales'
                : t.costStatus === 'Awaiting Approval'
                ? 'Tunggu ACC Pelanggan'
                : 'Selesai di Teknisi · Dilempar ke After Sales'}
            </p>
            <p className="text-[11px] opacity-80 mt-1 leading-relaxed">
              {t.costStatus === 'Needs Pricing' || t.costStatus === 'Awaiting Approval'
                ? 'After Sales akan mengajukan biaya ke pelanggan sebelum proses selanjutnya.'
                : 'Tim After Sales memproses pilihan Siap Diambil / Kirim ke Toko Asal / Tukar Baru / Arsip & kirim WA pelanggan.'}
            </p>
          </div>
          {prevStatus && renderStatusButton({
            onClick: () => runConfirmStatus({
              action: prevStatus,
              title: 'Mundur Status',
              message: `Kembalikan tiket ke tahap ${prevStatus}?`,
              autoMessage: `⏪ Teknisi mengembalikan status tiket ke ${prevStatus} untuk peninjauan ulang.`,
            }),
            icon: <RotateCcw size={14} />,
            label: 'Kembali ke Sedang Dicek',
            sublabel: 'Tarik ulang ke meja teknisi jika perlu revisi',
            tone: 'orange',
          })}
        </div>
      );
    }

    const myId = agent?.email || agent?.uid;
    const isTechSupervisor = canOverrideTechOwnership(agent);
    const isMine = t.agentEmail === myId;
    const canActAsTech = isMine || isTechSupervisor;
    const isUnassigned = !t.agentEmail;
    const isReservedForOther = (x: AnyTicket) => !!x.requestTakeBy && x.requestTakeBy !== myId && ['Pending', 'Approved'].includes(x.requestTakeStatus);
    const oldestQueueTicket = queueTickets.filter(x => x.status === 'In Queue' && !x.agentEmail && !isReservedForOther(x)).sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0))[0];
    const isOldest = oldestQueueTicket && oldestQueueTicket.id === t.id;
    const isPriority = t.isPriority && !isReservedForOther(t);
    const isApproved = t.requestTakeBy === myId && t.requestTakeStatus === 'Approved';
    const hasPendingRequest = t.requestTakeBy === myId && t.requestTakeStatus === 'Pending';
    const isRequestedByOther = t.requestTakeBy && t.requestTakeBy !== myId && t.requestTakeStatus === 'Pending';
    const prevStatus = getPreviousStatus(t.status);

    return (
      <div className="space-y-2.5">
        {partBanner}
        {isUnassigned && t.status !== 'In Queue' ? (
          // Tiket yatim (tanpa teknisi tapi sudah lewat antrean, mis. dilepas sebelum perbaikan ini):
          // tidak ada FIFO/ACC yang relevan, cukup pegang tanpa mengubah status.
          renderStatusButton({
            onClick: claimOrphan,
            icon: <Wrench size={15} />,
            label: 'Pegang Tiket',
            sublabel: `Tiket belum ada teknisi (status ${t.status}) — pegang tanpa mengubah status`,
            tone: 'primary',
          })
        ) : isUnassigned ? (
          isOldest || isPriority || isApproved || isTechSupervisor ? (
            renderStatusButton({
              onClick: assignToMe,
              icon: <Wrench size={15} />,
              label: isApproved ? 'Ambil Tiket (Telah di-ACC)' : 'Ambil & Mulai Cek',
              sublabel: 'Klaim unit ini ke meja kerja Anda sekarang',
              tone: 'primary',
            })
          ) : hasPendingRequest ? (
            renderStatusButton({ disabled: true, icon: <CheckCircle2 size={14} />, label: 'Menunggu ACC Admin', sublabel: 'Permintaan ambil duluan sedang ditinjau', tone: 'muted' })
          ) : isRequestedByOther ? (
            renderStatusButton({ disabled: true, icon: <ShieldAlert size={14} />, label: 'Di-Request Teknisi Lain', tone: 'muted' })
          ) : (
            renderStatusButton({
              onClick: requestTakeTicket,
              icon: <Send size={14} />,
              label: 'Request Ambil Duluan',
              sublabel: 'Antrean bukan yang paling lama — ajukan izin Admin',
              tone: 'default',
            })
          )
        ) : canActAsTech ? (
          <div className="space-y-2">
            {!isMine && isTechSupervisor && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-900">
                Akses Penuh ({agent?.email}) — dapat memproses &amp; mengubah tiket milik {t.agentName || t.agentEmail}
              </div>
            )}
            {['On Check', 'Approved - Ready to Repair', 'In Repair'].includes(t.status) && (
              <div className="rounded-xl bg-emerald-50/75 border border-emerald-200 p-2.5 space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-emerald-800 px-0.5">
                  Quick Finish 1-Tap → Completed
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['NORMAL', 'WARRANTY', 'NFF'] as QuickFinishPreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={quickFinishing}
                      onClick={async () => {
                        setQuickFinishing(true);
                        try { await executeTechQuickFinish({ ticket: t, agent, preset }); }
                        finally { setQuickFinishing(false); }
                      }}
                      className="px-2 py-2 rounded-lg bg-white hover:bg-emerald-600 hover:text-white text-emerald-800 border border-emerald-200 text-[11px] font-bold transition active:scale-95 disabled:opacity-50 leading-tight text-center"
                    >
                      {QUICK_FINISH_META[preset].shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {t.status === 'In Queue' && renderStatusButton({
              onClick: () => runConfirmStatus({
                action: 'On Check',
                title: 'Mulai Pengecekan',
                message: 'Mulai proses pengecekan?',
                autoMessage: '⚙️ Teknisi mulai melakukan pengecekan menyeluruh pada perangkat Anda.',
              }),
              icon: <Wrench size={15} />,
              label: 'Mulai Pengecekan',
              sublabel: 'Catat mulai fase diagnosa teknisi',
              tone: 'amber',
            })}

            {t.status === 'On Check' && (
              <>
                {renderStatusButton({
                  onClick: () => setTechOutcomeModal({ isOpen: true, mode: 'REPAIR' }),
                  icon: <CheckCircle2 size={15} />,
                  label: 'Selesai · Lempar After Sales',
                  sublabel: 'Unit selesai / garansi / tanpa biaya — teruskan ke After Sales',
                  tone: 'emerald',
                })}
                {renderStatusButton({
                  onClick: () => setTechOutcomeModal({ isOpen: true, mode: 'NO_FAULT' }),
                  icon: <ShieldCheck size={15} />,
                  label: 'Produk Aman Saat Dicek',
                  sublabel: 'Unit normal — pilih tanpa biaya / ada biaya cek → langsung ke Admin',
                  tone: 'emerald',
                })}
                {renderStatusButton({
                  onClick: () => setTechOutcomeModal({ isOpen: true, mode: 'CHECK_FIRST' }),
                  icon: <FileText size={15} />,
                  label: 'Cek Dulu, Tunggu Harga',
                  sublabel: 'Belum diperbaiki — dikerjakan setelah pelanggan ACC',
                  tone: 'blue',
                })}
                {renderStatusButton({
                  onClick: () => setTechOutcomeModal({ isOpen: true, mode: 'NEEDS_PRICING' }),
                  icon: <CheckCircle2 size={15} />,
                  label: 'Sudah Diperbaiki, Tinggal Harga',
                  sublabel: 'Selesai dikerjakan — After Sales ajukan biaya',
                  tone: 'default',
                })}
                {renderStatusButton({
                  onClick: () => setReportModal({ isOpen: true, techNotes: t.techNotes || '', parts: t.neededSpareparts || [] }),
                  icon: <Package size={15} />,
                  label: 'Butuh Sparepart',
                  sublabel: 'Tandai unit menunggu pengadaan part dari Warehouse',
                  tone: 'orange',
                })}
                <div className="pt-2 border-t border-gray-100">
                  {renderStatusButton({
                    onClick: () => setTechOutcomeModal({ isOpen: true, mode: 'UNAVAILABLE' }),
                    icon: <Ban size={15} />,
                    label: 'Tidak Bisa Diperbaiki (Void / Part Habis)',
                    sublabel: 'Popup pilih Void atau Part Discontinued → After Sales',
                    tone: 'danger',
                  })}
                </div>
              </>
            )}

            {t.status === 'Waiting Approval' && (
              <div className="rounded-xl bg-slate-50 border border-gray-200 px-3.5 py-2.5 text-xs font-semibold text-gray-600 text-center">
                ⏳ Menunggu persetujuan biaya oleh pelanggan
              </div>
            )}

            {t.status === 'Waiting Pricing' && (
              <div className="rounded-xl bg-slate-50 border border-gray-200 px-3.5 py-2.5 text-xs font-semibold text-gray-600 text-center">
                ⏳ Menunggu After Sales mengajukan harga
              </div>
            )}

            {t.status === 'Approved - Ready to Repair' && (
              <>
                {renderStatusButton({
                  onClick: () => runConfirmStatus({
                    action: 'In Repair',
                    title: 'Mulai Perbaikan',
                    message: 'Mulai proses perbaikan sekarang?',
                    autoMessage: '🔧 Persetujuan biaya sudah diterima. Teknisi mulai melakukan perbaikan perangkat Anda.',
                  }),
                  icon: <Wrench size={15} />,
                  label: 'Mulai Perbaikan',
                  sublabel: 'Biaya disetujui — kerjakan unit sekarang',
                  tone: 'purple',
                })}
                {renderStatusButton({
                  onClick: () => runConfirmStatus({
                    action: 'Waiting Sparepart',
                    title: 'Tunggu Sparepart',
                    message: 'Tandai tiket ini menunggu ketersediaan sparepart?',
                    autoMessage: '⏳ Perbaikan menunggu ketersediaan sparepart. Kami akan update begitu sparepart siap.',
                  }),
                  icon: <Package size={15} />,
                  label: 'Tunggu Sparepart',
                  sublabel: 'Biaya ACC tetapi part belum siap',
                  tone: 'orange',
                })}
              </>
            )}

            {t.status === 'Waiting Sparepart' && (
              t.costStatus === 'Needs Pricing' ? (
                <div className="rounded-xl bg-slate-50 border border-gray-200 px-3.5 py-2.5 text-xs font-semibold text-gray-600 text-center">⏳ Tunggu After Sales ajukan harga</div>
              ) : t.costStatus === 'Awaiting Approval' ? (
                <div className="rounded-xl bg-slate-50 border border-gray-200 px-3.5 py-2.5 text-xs font-semibold text-gray-600 text-center">⏳ Menunggu ACC Pelanggan</div>
              ) : t.costStatus === 'Rejected' || t.costStatus === 'Offer Rejected' ? (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700 text-center">❌ Penawaran Ditolak Pelanggan</div>
              ) : (
                renderStatusButton({
                  onClick: () => runConfirmStatus({
                    action: 'In Repair',
                    title: 'Mulai Perbaikan',
                    message: 'Mulai proses perbaikan sekarang?',
                    autoMessage: '🔧 Persetujuan / Sparepart telah siap. Teknisi mulai melakukan perbaikan.',
                  }),
                  icon: <Wrench size={15} />,
                  label: 'Mulai Perbaikan',
                  sublabel: isTechReadyForRepair(t) ? 'Part siap — lanjutkan perbaikan unit' : 'Klik hanya kalau part sudah di tangan',
                  tone: 'purple',
                })
              )
            )}

            {t.status === 'Cancel Perbaikan' && (() => {
              const { readyStatus, fromBranch, storeName } = resolveReadyTargetForTicket(t, stores);
              return (
                <div className="space-y-2">
                  <div className="bg-rose-50 border border-rose-200 text-rose-800 px-3.5 py-2.5 rounded-xl">
                    <p className="text-xs font-bold flex items-center gap-1.5">
                      <Ban size={13} className="shrink-0" /> Cancel Perbaikan · Copot Part
                    </p>
                    <p className="text-[11px] text-rose-700 mt-0.5 leading-snug">
                      Perbaikan dibatalkan. Lepas sparepart terpasang &amp; kembalikan unit ke kondisi semula.
                    </p>
                  </div>
                  {renderStatusButton({
                    onClick: () => runConfirmStatus({
                      action: readyStatus,
                      title: 'Part Selesai Dicopot',
                      message: `Konfirmasi sparepart sudah dicopot dan unit siap ${fromBranch ? `dikirim ke ${storeName}` : 'diambil pelanggan'}?`,
                      autoMessage: `⚠️ Perbaikan dibatalkan. Sparepart telah dicopot oleh teknisi dan perangkat dikembalikan ke kondisi semula. Unit siap ${fromBranch ? `dikirim ke ${storeName}` : 'diambil di Service Center'}.`,
                    }),
                    icon: <CheckCircle2 size={15} />,
                    label: `Part Dicopot → ${fromBranch ? 'Siap Kirim' : 'Siap Ambil'} & WA`,
                    tone: 'emerald',
                  })}
                </div>
              );
            })()}

            {t.status === 'In Repair' && (
              <>
                {renderStatusButton({
                  onClick: () => setTechOutcomeModal({ isOpen: true, mode: 'REPAIR' }),
                  icon: <CheckCircle2 size={15} />,
                  label: 'Selesai · Lempar After Sales',
                  sublabel: 'Lulus QC — teruskan ke After Sales untuk Siap Ambil / Kirim',
                  tone: 'emerald',
                })}
                <div className="pt-2 border-t border-gray-100">
                  {renderStatusButton({
                    onClick: () => setTechOutcomeModal({ isOpen: true, mode: 'UNAVAILABLE' }),
                    icon: <Ban size={15} />,
                    label: 'Tidak Bisa Diperbaiki (Part Habis / Void)',
                    tone: 'danger',
                  })}
                </div>
              </>
            )}

            {prevStatus && (
              <div className="grid grid-cols-1 gap-2 pt-2 border-t border-gray-100">
                {prevStatus && (
                  <button
                    type="button"
                    onClick={() => runConfirmStatus({
                      action: prevStatus,
                      title: 'Mundur Status',
                      message: `Kembalikan tiket ke tahap ${prevStatus}?`,
                      autoMessage: `⏪ Teknisi mengembalikan status tiket ke ${prevStatus} untuk peninjauan ulang.`,
                    })}
                    className="py-2 px-3 rounded-xl border border-gray-200 bg-white text-orange-600 hover:bg-orange-50 text-xs font-bold transition flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw size={13} /> Mundur
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl bg-gray-50 border border-gray-200 px-3.5 py-2.5 text-xs font-semibold text-gray-500 text-center">
            Dikerjakan teknisi lain ({t.agentName || t.agentEmail?.split('@')[0]})
          </div>
        )}
      </div>
    );
  };

  const renderFrontDeskActions = () => {
    const t = ticket;
    const locStore = stores.find(st => st.id === t.location);
    const flow = getTicketFlowActions(t, { storeName: t.location ? getStoreName(t.location) : '', fromBranch: !!locStore && !locStore.isServiceCenter });
    const readyAt = isReadyForPickup(t) ? readyAtOf(t) : null;
    const daysLeft = readyAt ? unclaimedDaysLeft(readyAt) : 0;
    const normalSecondary = flow.secondary.filter(a => a.variant !== 'danger');
    const dangerSecondary = flow.secondary.filter(a => a.variant === 'danger');

    return (
      <div className="space-y-3">
        {isPartApprovalPending(t) && !t.isCancelled && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
            <p className="text-xs font-bold text-amber-700">{t.partApproval?.status === 'OUT_OF_STOCK' ? 'Sparepart Stok Kosong' : 'Menunggu ACC Warehouse'}</p>
            <p className="text-[11px] font-medium text-amber-900 mt-0.5">{(t.partApproval?.items || []).map((i: { name: string; qty?: number }) => `${i.name} x${i.qty || 1}`).join(', ')}</p>
          </div>
        )}
        {t.status === 'Cancel Perbaikan' && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
            <p className="text-xs font-bold text-amber-800">Dioper ke Teknisi</p>
            <p className="text-[11px] font-medium text-amber-900 mt-0.5">Unit di meja teknisi untuk pencopotan sparepart &amp; pemulihan ke kondisi semula.</p>
          </div>
        )}
        {t.costStatus === 'Offer Rejected' && !['Cancel Perbaikan', 'Closed', 'Cancelled'].includes(t.status) && (
          <div className="bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
            <p className="text-xs font-bold text-rose-700">Penawaran Ditolak Pelanggan</p>
            <p className="text-[11px] font-medium text-rose-900 mt-0.5">Negosiasi lewat chat atau revisi biaya. Jika fix batal, oper ke teknisi untuk copot part.</p>
          </div>
        )}
        {t.status === 'Ready to Pickup' && t.scheduledShipDate && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
            <p className="text-xs font-bold text-amber-700">Terjadwal Kirim</p>
            <p className="text-[11px] font-semibold text-amber-900 mt-0.5">{t.scheduledShipStore} · {new Date(t.scheduledShipDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
          </div>
        )}
        {readyAt && (
          <div className={`rounded-xl px-3.5 py-2.5 border ${t.unclaimedOverdue ? 'bg-rose-50 border-rose-200' : daysLeft <= 7 ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-gray-200'}`}>
            <p className={`text-[11px] font-bold ${t.unclaimedOverdue ? 'text-rose-700' : daysLeft <= 7 ? 'text-amber-700' : 'text-gray-500'}`}>
              {t.unclaimedOverdue ? `Melewati Batas ${UNCLAIMED_DAYS} Hari` : `Batas Pengambilan Unit (${UNCLAIMED_DAYS} Hari)`}
            </p>
            <p className="text-xs font-bold text-gray-900 mt-0.5">
              {t.unclaimedOverdue
                ? `Siap sejak ${formatDateID(readyAt)} — catat keputusan akhir.`
                : `${formatDeadlineID(unclaimedDeadline(readyAt))} · ${daysLeft === 0 ? 'hari terakhir' : `${daysLeft} hari lagi`}${t.unclaimedReminderAt ? ' · pengingat terkirim' : ''}`}
            </p>
          </div>
        )}

        {flow.primary && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-gray-400">Langkah Utama</p>
            {renderFlowButton(flow.primary, true)}
          </div>
        )}

        {normalSecondary.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-gray-400">Opsi Status Lain</p>
            <div className="space-y-1.5">{normalSecondary.map(a => renderFlowButton(a, false))}</div>
          </div>
        )}

        {dangerSecondary.length > 0 && (
          <div className="pt-2.5 border-t border-gray-100 space-y-1.5">
            {dangerSecondary.map(a => renderFlowButton(a, false))}
          </div>
        )}

        {!flow.primary && flow.secondary.length === 0 && t.status !== 'Cancel Perbaikan' && (
          <div className="w-full py-3 px-3.5 rounded-xl bg-slate-50 border border-gray-200 text-xs font-semibold text-gray-600 flex items-center justify-center gap-2">
            <Wrench size={14} /> Sedang Ditangani Teknisi
          </div>
        )}
      </div>
    );
  };

  const ticketCostTotal = Number(ticket.totalCost ?? ticket.repairCost ?? 0);
  const ticketSn = ticket.serialNumber && ticket.serialNumber !== '-'
    ? ticket.serialNumber
    : (ticket.snReference?.sn || '-');

  const handoffCard = (
    <div className={`rounded-2xl border border-l-4 ${handoff.accentBorder} p-3.5 bg-white shadow-2xs space-y-2`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${handoffToneClass(handoff.badgeTone)}`}>
          {handoff.actionNeeded && <span className="w-1.5 h-1.5 rounded-full bg-current" />}
          {handoff.badgeLabel}
        </span>
        <span className="text-[11px] font-bold text-gray-500 shrink-0">{ownerLabel}</span>
      </div>
      <p className="text-xs text-gray-600 leading-relaxed">{handoff.actionHint}</p>

      {(ticket.lastHandoffNote || hasUnreadHandoff) && (
        <div className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px] border ${hasUnreadHandoff ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-slate-50 border-gray-100 text-gray-600'}`}>
          <div className="flex items-center gap-1.5 min-w-0">
            <Bell size={12} className={`shrink-0 ${hasUnreadHandoff ? 'text-amber-600' : 'text-gray-400'}`} />
            <span className="truncate">
              {hasUnreadHandoff && <strong className="text-amber-800 mr-1">BARU ·</strong>}
              <b>{ROLE_ORIGIN_LABELS[String(ticket.lastHandoffByRole || '')] || 'Update'}</b>
              {handoffAgo ? ` (${handoffAgo})` : ''}: {ticket.lastHandoffNote}
            </span>
          </div>
          {hasUnreadHandoff && !readOnly && (
            <button
              type="button"
              disabled={markingRead}
              onClick={handleMarkHandoffRead}
              className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-amber-300 text-amber-800 font-bold hover:bg-amber-100 transition disabled:opacity-50"
            >
              <Check size={11} /> Tandai Dibaca
            </button>
          )}
        </div>
      )}
    </div>
  );

  const warrantyCard = canEdit && !isTechnician && ticket.warrantyStatus === 'Pending' ? (
    <div className="bg-amber-50 border border-amber-200 p-4 rounded-2xl relative overflow-hidden">
      <div className="absolute -right-4 -top-4 text-amber-500/10"><ShieldCheck size={72} /></div>
      <p className="text-xs font-bold text-amber-700 mb-2 relative z-10">Verifikasi Garansi Baru</p>
      {ticket.invoiceUrl && (
        <a href={ticket.invoiceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 bg-white px-3 py-1.5 rounded-lg border border-blue-100 hover:bg-blue-50 transition mb-3 relative z-10">
          <FileText size={13} /> Lihat Bukti Invoice
        </a>
      )}
      <div className="flex gap-2 relative z-10">
        <button type="button" onClick={approveWarranty} className="flex-1 bg-emerald-600 text-white py-2 rounded-xl text-xs font-bold hover:bg-emerald-700 transition">Terima Garansi</button>
        <button type="button" onClick={() => setRejectWarrantyModal({ isOpen: true, notes: '' })} className="flex-1 bg-rose-600 text-white py-2 rounded-xl text-xs font-bold hover:bg-rose-700 transition">Tolak</button>
      </div>
    </div>
  ) : null;

  const statusActionCard = !readOnly ? (
    <section className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs">
      <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-gray-100">
        <h3 className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
          <ArrowRightCircle size={14} className="text-gray-500" />
          <span>Perubahan Status</span>
        </h3>
        <span className="text-[11px] font-bold text-gray-700 bg-gray-100 px-2.5 py-0.5 rounded-full">{ticket.status}</span>
      </div>
      {actAsTechnician ? renderTechActions() : renderFrontDeskActions()}
    </section>
  ) : (
    <div className="bg-gray-100 border border-gray-200 rounded-2xl px-4 py-3 flex items-center gap-2 text-gray-600">
      <Eye size={14} className="shrink-0" />
      <p className="text-xs font-bold">Mode lihat saja · Status: {ticket.status}</p>
    </div>
  );

  const summaryCard = !hideSummary ? (
    <section className="bg-white border border-gray-200/80 rounded-2xl p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap mb-1">
            <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-gray-100 text-gray-700">{ticket.brand || 'Bose'}</span>
            {(ticket.voidCheck || ticket.status === 'Void') && <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-900 text-white">VOID</span>}
            {ticket.partDiscontinued && <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-600 text-white">PART DISCONT</span>}
            {ticket.noFaultFound && <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-teal-600 text-white">UNIT AMAN</span>}
            {ticket.isExchange && <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500 text-white">Tukar Baru</span>}
            {ticket.isWarranty && <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">Garansi</span>}
          </div>
          <p className="text-xs font-extrabold text-gray-900 truncate">{ticket.productName || '-'}</p>
          <p className="text-[11px] text-gray-500 truncate mt-0.5">
            SN <span className="font-mono font-semibold text-gray-700">{ticketSn}</span>
            {' · '}
            <span className={viewerOnly ? PII_BLUR_CLASS : ''}>
              {viewerOnly ? maskName(ticket.userName || 'Walk-In') : (ticket.userName || 'Walk-In')}
            </span>
            {ticket.location ? ` · ${getStoreName(ticket.location)}` : ''}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-xs font-extrabold text-gray-900">
            {ticket.isWarranty && ticketCostTotal === 0 ? 'Gratis' : `Rp ${ticketCostTotal.toLocaleString('id-ID')}`}
          </p>
          <span className={`inline-block mt-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full ${
            ticket.costStatus === 'Approved' ? 'bg-emerald-100 text-emerald-700'
            : ticket.costStatus === 'Awaiting Approval' ? 'bg-amber-100 text-amber-700'
            : ticket.costStatus === 'Needs Pricing' ? 'bg-violet-100 text-violet-700'
            : ticket.costStatus === 'Offer Rejected' || ticket.costStatus === 'Rejected' ? 'bg-rose-100 text-rose-700'
            : 'bg-gray-100 text-gray-500'
          }`}>
            {ticket.costStatus === 'Approved' ? 'Biaya ACC'
              : ticket.costStatus === 'Awaiting Approval' ? 'Tunggu ACC'
              : ticket.costStatus === 'Needs Pricing' ? 'Perlu Harga'
              : ticket.costStatus === 'Offer Rejected' || ticket.costStatus === 'Rejected' ? 'Ditolak'
              : 'Belum Diatur'}
          </span>
        </div>
      </div>

      <div className="rounded-xl bg-slate-50 border border-gray-100 p-3 space-y-2 text-[11px]">
        <div>
          <span className="font-bold text-gray-400 block">Keluhan</span>
          <p className="text-gray-800 font-medium leading-relaxed mt-0.5">{ticket.issueSummary || 'Belum diisi'}</p>
        </div>
        <div className="pt-2 border-t border-gray-200/60">
          <span className="font-bold text-indigo-600 block">Diagnosa Teknisi</span>
          <p className={`mt-0.5 leading-relaxed ${ticket.techNotes ? 'text-indigo-950 font-semibold' : 'text-gray-400 italic'}`}>
            {ticket.techNotes || 'Belum ada diagnosa teknisi'}
          </p>
        </div>
        {Array.isArray(ticket.costDetails) && ticket.costDetails.length > 0 && (
          <div className="pt-2 border-t border-gray-200/60 space-y-1">
            <span className="font-bold text-gray-500 block">Rincian Biaya</span>
            {ticket.costDetails.map((item: { name?: string; qty?: number; price?: number; isFree?: boolean }, idx: number) => {
              const qty = Math.max(1, Number(item.qty || 1));
              const subtotal = item.isFree ? 0 : Number(item.price || 0) * qty;
              return (
                <div key={`${item.name || 'item'}-${idx}`} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-gray-700 truncate">
                    {item.name || '-'}{qty > 1 ? ` ×${qty}` : ''}
                  </span>
                  <span className="font-mono font-semibold text-gray-900 shrink-0">
                    {item.isFree ? 'Gratis' : `Rp ${subtotal.toLocaleString('id-ID')}`}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  ) : null;

  const canSendWaFinished =
    ['Completed', 'Void', 'Ready to Pickup', 'Ready to Ship', 'Arrived at Store'].includes(String(ticket.status || '')) &&
    !isCostPendingTicket(ticket);
  const waFinishedSent = !!(ticket.readyWaSentAt || ticket.arrivedStoreWaSentAt);

  const waNotificationCard =
    canEdit &&
    !isTechnician &&
    !['Closed', 'Cancelled'].includes(String(ticket.status || '')) &&
    ticket.ticketType !== 'INTERNAL_STOCK_REPAIR' ? (
      <section className="bg-white border border-gray-200/80 rounded-2xl p-4 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-gray-100">
          <h3 className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
            <MessageCircle size={14} className="text-emerald-600" />
            <span>WhatsApp Pelanggan</span>
          </h3>
          {waFinishedSent && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              WA Selesai ✓
            </span>
          )}
        </div>

        {!viewerOnly && (ticket.phone ? (
          <div className={canSendWaFinished ? 'grid grid-cols-2 gap-2' : ''}>
            {canSendWaFinished && (
              <button
                type="button"
                onClick={handleSendWaFinished}
                disabled={sendingWaFinished}
                title="Kirim WhatsApp pemberitahuan unit selesai / siap diambil"
                className="bg-emerald-600 hover:bg-emerald-700 text-white py-2 px-2.5 rounded-xl text-[11px] font-bold transition flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <MessageCircle size={12} />
                <span>{sendingWaFinished ? 'Mengirim...' : waFinishedSent ? 'Kirim Ulang WA Selesai' : 'Kirim WA Selesai'}</span>
              </button>
            )}
            <a
              href={`https://wa.me/${normalizePhone(ticket.phone)}?text=${encodeURIComponent(getWAReminderMessage(ticket))}`}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full bg-emerald-50/80 border border-emerald-200 text-emerald-800 py-2 px-2.5 rounded-xl text-[11px] font-bold hover:bg-emerald-100 transition flex items-center justify-center gap-1.5"
            >
              <MessageCircle size={12} /> Chat WA Manual
            </a>
          </div>
        ) : (
          <p className="text-xs text-gray-400 italic">Nomor WhatsApp pelanggan belum tersedia.</p>
        ))}
      </section>
    ) : null;

  const jumpLinks = !hideSummary && (onOpenInfo || onOpenChat) ? (
    <div className="flex items-center justify-between gap-2 px-1 text-xs font-bold">
      {onOpenInfo ? (
        <button type="button" onClick={onOpenInfo} className="text-gray-600 hover:text-black transition underline-offset-4 hover:underline">
          Buka Info &amp; Cetak →
        </button>
      ) : <span />}
      {onOpenChat && (
        <button type="button" onClick={onOpenChat} className="text-indigo-600 hover:text-indigo-800 transition underline-offset-4 hover:underline">
          {isTechnician ? 'Chat Internal →' : 'Chat Pelanggan →'}
        </button>
      )}
    </div>
  ) : null;

  return (
    <>
      {ticketActions.modals}
      {typeof document !== 'undefined' && createPortal(
        <>
          {reportModal.isOpen && (
            <div className="svc-mobile fixed inset-0 z-[210] bg-black/60 flex items-end md:items-center justify-center md:p-4">
              <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-md w-full shadow-2xl relative">
                <button aria-label="Tutup" onClick={() => setReportModal({ isOpen: false, techNotes: '', parts: [] })} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
                <div className="w-16 h-16 bg-orange-50 text-orange-600 rounded-full flex items-center justify-center mx-auto mb-4"><Package size={32} /></div>
                <h3 className="text-xl font-bold mb-2 uppercase tracking-widest text-center text-black">Butuh Sparepart</h3>
                <p className="text-gray-500 mb-2 text-sm text-center">Unit belum bisa diperbaiki sekarang — tulis sparepart yang dibutuhkan untuk dibaca After Sales.</p>
                <div className="space-y-4 mb-8 mt-4">
                  <textarea
                    rows={4}
                    placeholder="Contoh: Baterai kembung, butuh ganti unit Baterai..."
                    value={reportModal.techNotes}
                    onChange={(e) => setReportModal({ ...reportModal, techNotes: e.target.value })}
                    className="w-full px-5 py-4 bg-gray-50 border border-gray-200 rounded-2xl text-sm font-medium focus:outline-none focus:border-black resize-none"
                  />
                  <div>
                    <label className="text-xs font-bold text-gray-500 mb-1.5 block">Tag Sparepart (Opsional)</label>
                    <SparepartTagPicker tags={reportModal.parts} onChange={(parts) => setReportModal({ ...reportModal, parts })} spareparts={spareparts} />
                  </div>
                </div>
                <div className="flex gap-3">
                  <button type="button" onClick={() => setReportModal({ isOpen: false, techNotes: '', parts: [] })} className="flex-1 py-3.5 bg-gray-100 text-gray-600 text-xs font-bold rounded-xl hover:bg-gray-200 transition">Batal</button>
                  <button type="button" onClick={submitTechReport} disabled={!reportModal.techNotes.trim()} className="flex-1 py-3.5 bg-blue-600 text-white text-xs font-bold rounded-xl hover:bg-blue-700 transition disabled:opacity-50">Kirim ke After Sales</button>
                </div>
              </div>
            </div>
          )}

          {rejectWarrantyModal.isOpen && (
            <div className="svc-mobile fixed inset-0 z-[210] bg-black/60 flex items-end md:items-center justify-center md:p-4">
              <div className="bg-white p-8 max-md:p-5 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-md:max-h-[92dvh] max-md:overflow-y-auto max-w-sm w-full shadow-2xl relative">
                <button aria-label="Tutup" onClick={() => setRejectWarrantyModal({ isOpen: false, notes: '' })} className="absolute top-5 right-5 text-gray-400 hover:text-black"><X size={20} /></button>
                <div className="w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4"><ShieldAlert size={32} /></div>
                <h3 className="text-xl font-bold mb-2 uppercase tracking-widest text-center text-black">Tolak Garansi</h3>
                <div className="mb-6 mt-4">
                  <textarea rows={3} placeholder="Alasan penolakan..." value={rejectWarrantyModal.notes} onChange={(e) => setRejectWarrantyModal({ ...rejectWarrantyModal, notes: e.target.value })} className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium focus:outline-none focus:border-red-500 resize-none" />
                </div>
                <div className="flex gap-3">
                  <button type="button" onClick={() => setRejectWarrantyModal({ isOpen: false, notes: '' })} className="flex-1 py-3 bg-gray-100 text-gray-600 text-xs font-bold rounded-xl hover:bg-gray-200 transition">Batal</button>
                  <button type="button" onClick={submitRejectWarranty} className="flex-1 py-3 bg-red-600 text-white text-xs font-bold rounded-xl hover:bg-red-700 transition">Tolak</button>
                </div>
              </div>
            </div>
          )}

          <TechOutcomeModal
            isOpen={techOutcomeModal.isOpen}
            ticket={ticket}
            initialMode={techOutcomeModal.mode}
            agent={agent}
            spareparts={spareparts}
            allowSnEdit={isTechnician}
            onClose={() => setTechOutcomeModal({ isOpen: false, mode: 'REPAIR' })}
          />
        </>,
        document.body
      )}

      {layoutMode === 'split' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 space-y-3.5">
            {handoffCard}
            {warrantyCard}
            {statusActionCard}
          </div>
          <div className="lg:col-span-5 space-y-3.5">
            {summaryCard}
            {waNotificationCard}
            {jumpLinks}
          </div>
        </div>
      ) : (
        <div className="space-y-3.5">
          {handoffCard}
          {warrantyCard}
          {statusActionCard}
          {waNotificationCard}
          {summaryCard}
          {jumpLinks}
        </div>
      )}
    </>
  );
}
