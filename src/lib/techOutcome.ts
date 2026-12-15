import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { auth, db } from '@/lib/firebase';
import { isPartApprovalPending, partApprovalFieldsFor, type PartTag } from '@/lib/partApproval';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { matchBoseSymptomCode } from '@/lib/boseSymptomCodes';
import { type ReadyAction } from '@/lib/ticketReady';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';

export type TechOutcomeType = 'REPAIR' | 'NEEDS_PRICING' | 'CHECK_FIRST' | 'NO_FAULT' | 'VOID' | 'PART_DISCONTINUED';

export const DIFFICULTY_OPTIONS: { value: 1 | 2 | 3; label: string }[] = [
  { value: 1, label: 'Gampang' },
  { value: 2, label: 'Sedang' },
  { value: 3, label: 'Lama' },
];

export interface TechStoreInfo {
  id: string;
  name?: string;
  isServiceCenter?: boolean;
  mapsLink?: string;
}

export interface TechAgentInfo {
  uid?: string;
  name?: string;
  email?: string;
}

export interface TechTicketInfo {
  id: string;
  status?: string;
  location?: string;
  serialNumber?: string;
  snReference?: { sn?: string };
  partApprovedItems?: PartTag[];
  partApprovalPending?: boolean;
  isCancelled?: boolean;
  noFaultFound?: boolean;
  voidCheck?: boolean;
  partDiscontinued?: boolean;
  partDiscontinuedNote?: string;
  costStatus?: string | null;
  completedAt?: unknown;
  userEmail?: string;
  userName?: string;
  productName?: string;
  brand?: string;
  phone?: string;
  customerPhone?: string;
  reviewEmailSent?: boolean;
  ticketType?: string;
  techNotes?: string;
  neededSpareparts?: PartTag[];
  difficulty?: 1 | 2 | 3;
  [key: string]: unknown;
}

export interface SubmitTechOutcomeParams {
  ticket: TechTicketInfo;
  outcome: TechOutcomeType;
  difficulty: 1 | 2 | 3 | null;
  diagnosisNotes: string;
  voidReason: string;
  partNote: string;
  chargeCheckFee?: boolean;
  serialNumber?: string;
  parts: PartTag[];
  principalSymptomCode?: string;
  agent: TechAgentInfo | null;
}

export function resolveReadyTargetForTicket(
  ticket: TechTicketInfo | null | undefined,
  stores: TechStoreInfo[]
): { readyStatus: ReadyAction; fromBranch: boolean; storeName: string } {
  const locStore = stores.find(s => s.id === ticket?.location);
  const fromBranch = !!locStore && !locStore.isServiceCenter;
  return {
    readyStatus: fromBranch ? 'Ready to Ship' : 'Ready to Pickup',
    fromBranch,
    storeName: locStore?.name || ticket?.location || '',
  };
}

export function hasPendingNewParts(ticket: TechTicketInfo | null | undefined, parts: PartTag[]): boolean {
  if (!parts || parts.length === 0) return false;
  const approvedIds = new Set((ticket?.partApprovedItems || []).map((p: PartTag) => p.sparepartId));
  return parts.some(p => !approvedIds.has(p.sparepartId));
}

/**
 * Menyimpan hasil pengecekan / perbaikan teknisi dan meneruskannya ke status
 * Completed agar After Sales memproses pilihan Siap Ambil / Kirim Toko / Arsip & WA.
 */
export async function submitTechOutcome({
  ticket,
  outcome,
  difficulty: requestedDifficulty,
  diagnosisNotes,
  voidReason,
  partNote,
  chargeCheckFee = false,
  serialNumber,
  parts,
  principalSymptomCode,
  agent,
}: SubmitTechOutcomeParams): Promise<boolean> {
  if (!ticket?.id) return false;
  if (outcome === 'VOID' && !voidReason.trim()) {
    toast.error('Isi alasan/hasil pemeriksaan dulu!');
    return false;
  }
  const pricing = outcome === 'NEEDS_PRICING' || outcome === 'CHECK_FIRST';
  if ((pricing || outcome === 'REPAIR' || outcome === 'NO_FAULT') && !diagnosisNotes.trim()) {
    toast.error(outcome === 'NO_FAULT' ? 'Catatan hasil pemeriksaan unit aman wajib diisi!' : 'Diagnosa / catatan hasil teknisi wajib diisi!');
    return false;
  }

  const hidesDifficulty = outcome === 'VOID' || outcome === 'PART_DISCONTINUED' || outcome === 'NO_FAULT';
  const clearsCost = outcome === 'VOID' || outcome === 'PART_DISCONTINUED' || (outcome === 'NO_FAULT' && !chargeCheckFee);
  const difficulty: 1 | 2 | 3 | null = hidesDifficulty ? 1 : requestedDifficulty;
  if (!difficulty) {
    toast.error('Pilih kategori kesulitan dulu!');
    return false;
  }

  const trimmedSn = (serialNumber || '').trim().toUpperCase();
  const prevSn = ticket?.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : '';
  const snChanged = !!trimmedSn && trimmedSn !== prevSn;
  const agentName = agent?.name || agent?.email?.split('@')[0] || agent?.uid || 'Teknisi';

  const toastId = toast.loading(
    pricing || (outcome === 'NO_FAULT' && chargeCheckFee)
      ? 'Meneruskan ke After Sales untuk input biaya...'
      : 'Menyelesaikan & meneruskan ke After Sales...'
  );

  try {
    const handoffNote =
      outcome === 'NO_FAULT'
        ? (chargeCheckFee ? 'Unit aman saat dicek · Ajukan biaya cek' : 'Unit aman saat dicek · Tanpa biaya (Set Ready)')
        : outcome === 'VOID' ? 'Void · Tidak ada kerusakan komponen'
        : outcome === 'PART_DISCONTINUED' ? `Part Discontinued${partNote.trim() ? `: ${partNote.trim()}` : ''}`
        : outcome === 'CHECK_FIRST' ? 'Sudah dicek · Tunggu harga (belum diperbaiki)'
        : outcome === 'NEEDS_PRICING' ? 'Sudah diperbaiki · Butuh harga'
        : 'Selesai perbaikan · Siap diproses After Sales';

    const targetStatus = outcome === 'VOID' ? 'Void' : outcome === 'CHECK_FIRST' ? 'Waiting Pricing' : 'Completed';
    const resolvedSymptom =
      (principalSymptomCode || '').trim() ||
      matchBoseSymptomCode({
        principalSymptomCode: ticket.principalSymptomCode,
        techNotes: outcome === 'VOID' ? voidReason : diagnosisNotes,
        voidReason,
        issueSummary: ticket.issueSummary,
        issue: ticket.issue,
        productName: ticket.productName,
        neededSpareparts: parts,
      }).code;

    await updateDoc(doc(db, 'tickets', ticket.id), {
      status: targetStatus,
      difficulty,
      principalSymptomCode: resolvedSymptom,
      ...(ticket.completedAt || outcome === 'CHECK_FIRST' ? {} : { completedAt: serverTimestamp() }),
      checkPhaseEndedAt: serverTimestamp(),
      ...buildWaitingTimeFields(ticket, targetStatus),
      ...(trimmedSn ? { serialNumber: trimmedSn } : {}),
      ...(outcome === 'NO_FAULT'
        ? {
            noFaultFound: true,
            voidCheck: false,
            partDiscontinued: false,
            techNotes: diagnosisNotes.trim(),
            neededSpareparts: [],
            unreadAdminInternal: true,
            ...(chargeCheckFee ? { costStatus: 'Needs Pricing' } : {}),
          }
        : {}),
      ...(outcome === 'VOID'
        ? {
            voidCheck: true,
            voidReason: voidReason.trim(),
            partDiscontinued: false,
            noFaultFound: false,
            techNotes: voidReason.trim(),
          }
        : {}),
      ...(outcome === 'PART_DISCONTINUED' ? { partDiscontinued: true, voidCheck: false, noFaultFound: false, partDiscontinuedNote: partNote.trim() || '' } : {}),
      ...(pricing ? { awaitingPart: false, noFaultFound: false, voidCheck: false, partDiscontinued: false, techNotes: diagnosisNotes.trim(), costStatus: 'Needs Pricing', unreadAdminInternal: true, neededSpareparts: parts } : {}),
      ...(outcome === 'REPAIR' ? { noFaultFound: false, voidCheck: false, partDiscontinued: false, techNotes: diagnosisNotes.trim(), neededSpareparts: parts } : {}),
      ...(clearsCost ? { costStatus: null, costDetails: [], totalCost: 0, repairCost: 0, costDiscount: 0 } : {}),
      ...(hidesDifficulty
        ? (isPartApprovalPending(ticket) ? { partApproval: null, partApprovalPending: false } : {})
        : partApprovalFieldsFor(ticket, parts, agent)),
      ...buildHandoffSignal({
        target: 'ADMIN',
        byRole: 'TECH',
        byName: agentName,
        note: handoffNote,
        timestampValue: serverTimestamp(),
      }),
      updatedAt: serverTimestamp(),
    });

    if (snChanged) {
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Teknisi ${agentName} memperbarui Serial Number (SN) menjadi ${trimmedSn}.`,
        createdAt: serverTimestamp(),
      });
    }

    const diffLabel = DIFFICULTY_OPTIONS.find(d => d.value === difficulty)?.label;
    const outcomeLog = outcome === 'NO_FAULT'
      ? (chargeCheckFee
          ? `Unit aman / normal saat dicek (kena biaya cek) — hasil: ${diagnosisNotes.trim()}. Tidak kembali ke teknisi lagi.`
          : `Unit aman / normal saat dicek (tanpa biaya) — hasil: ${diagnosisNotes.trim()}.`)
      : outcome === 'VOID'
      ? `Tiket di-Void — unit sudah dicek, tidak ada kerusakan yang perlu diperbaiki. Alasan: ${voidReason.trim()}`
      : outcome === 'PART_DISCONTINUED'
      ? `Tiket ditandai Part Discontinued — sparepart tidak diproduksi/tidak tersedia.${partNote.trim() ? ` Part: ${partNote.trim()}.` : ''}`
      : outcome === 'CHECK_FIRST'
      ? `Unit sudah dicek (kategori: ${diffLabel}), belum diperbaiki — menunggu pengajuan harga & ACC pelanggan.`
      : outcome === 'NEEDS_PRICING'
      ? `Unit sudah diperbaiki (kategori: ${diffLabel}) — diteruskan ke After Sales untuk pengajuan harga.`
      : `Repair selesai (kategori: ${diffLabel}). Diagnosa: ${diagnosisNotes.trim()}`;

    await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
      text: `${outcomeLog} Diteruskan ke tim After Sales.`,
      createdAt: serverTimestamp(),
    });

    const taggedPartsLine = parts.length ? `\n\nSparepart yang ditag: ${parts.map(p => p.name).join(', ')}` : '';
    if (outcome === 'NO_FAULT') {
      await addDoc(collection(db, `tickets/${ticket.id}/internalMessages`), {
        text: chargeCheckFee
          ? `[PRODUK AMAN · ADA BIAYA CEK → AFTER SALES]\nUnit dicek dalam kondisi normal / aman, tetapi dikenakan biaya cek / penanganan.\nHasil cek:\n${diagnosisNotes.trim()}\n\nMohon After Sales input biaya cek & ajukan ke pelanggan (setelah ACC tetap ditangani After Sales, tidak kembali ke teknisi).`
          : `[PRODUK AMAN · TANPA BIAYA → AFTER SALES]\nUnit dicek dalam kondisi normal / aman dan bebas biaya.\nHasil cek:\n${diagnosisNotes.trim()}\n\nMohon After Sales langsung memproses Siap Ambil / Kirim ke pelanggan.`,
        senderId: auth.currentUser?.uid || agent?.uid || 'tech',
        senderName: agentName,
        senderRole: 'TECH',
        isAdmin: true,
        createdAt: serverTimestamp(),
      });
    } else if (pricing) {
      await addDoc(collection(db, `tickets/${ticket.id}/internalMessages`), {
        text: `[DIAGNOSA TEKNISI]\n${outcome === 'CHECK_FIRST' ? 'Unit BELUM diperbaiki, menunggu ACC. Kendala & sparepart yang dibutuhkan:' : 'Unit sudah diperbaiki. Kendala & Sparepart yang dipakai:'}\n${diagnosisNotes.trim()}${taggedPartsLine}\n\nMohon Admin / After Sales meninjau & mengajukan harga ke pelanggan.`,
        senderId: auth.currentUser?.uid || agent?.uid || 'tech',
        senderName: agentName,
        senderRole: 'TECH',
        isAdmin: true,
        createdAt: serverTimestamp(),
      });
    } else if (outcome === 'REPAIR') {
      await addDoc(collection(db, `tickets/${ticket.id}/internalMessages`), {
        text: `[SELESAI DI TEKNISI → AFTER SALES]\nPerbaikan selesai (Kategori: ${diffLabel}).\nDiagnosa & Tindakan:\n${diagnosisNotes.trim()}${taggedPartsLine}`,
        senderId: auth.currentUser?.uid || agent?.uid || 'tech',
        senderName: agentName,
        senderRole: 'TECH',
        isAdmin: true,
        createdAt: serverTimestamp(),
      });
    }

    toast.success(
      outcome === 'NO_FAULT'
        ? (chargeCheckFee
            ? 'Unit aman · diteruskan ke After Sales untuk input biaya cek!'
            : 'Unit aman (tanpa biaya) · dilempar ke After Sales!')
        : outcome === 'VOID'
        ? 'Tiket ditandai Void & diteruskan ke After Sales!'
        : outcome === 'NEEDS_PRICING'
        ? 'Diagnosa dikirim ke After Sales untuk pengajuan harga!'
        : 'Selesai di teknisi — tiket dilempar ke After Sales!',
      { id: toastId }
    );
    return true;
  } catch (err) {
    console.error('submitTechOutcome error:', err);
    toast.error('Gagal memperbarui status.', { id: toastId });
    return false;
  }
}
