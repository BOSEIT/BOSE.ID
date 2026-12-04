import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { db } from '@/lib/firebase';
import { partApprovalGate } from '@/lib/partApproval';
import { buildHandoffSignal } from '@/lib/ticketHandoff';

export type QuickFinishPreset = 'NORMAL' | 'WARRANTY' | 'NFF';

export const QUICK_FINISH_META: Record<QuickFinishPreset, {
  label: string;
  shortLabel: string;
  defaultNote: string;
  noFaultFound: boolean;
}> = {
  NORMAL: {
    label: 'Beres · Normal',
    shortLabel: 'Beres · Normal',
    defaultNote: 'Unit telah diperbaiki dan diuji — berfungsi normal.',
    noFaultFound: false,
  },
  WARRANTY: {
    label: 'Beres · Garansi',
    shortLabel: 'Beres · Garansi',
    defaultNote: 'Unit selesai ditangani (garansi / replace) dan lolos uji fungsi.',
    noFaultFound: false,
  },
  NFF: {
    label: 'Unit Aman (NFF)',
    shortLabel: 'Aman (NFF)',
    defaultNote: 'Tidak ditemukan kendala saat dicek (No Fault Found) — unit aman digunakan.',
    noFaultFound: true,
  },
};

export async function executeTechQuickFinish(params: {
  ticket: Parameters<typeof partApprovalGate>[0] & {
    id: string;
    productName?: string;
    techNotes?: string;
    assignedTechName?: string;
  };
  agent: { name?: string; email?: string; uid?: string } | null | undefined;
  preset: QuickFinishPreset;
}): Promise<{ ok: boolean; reason?: string }> {
  const { ticket, agent, preset } = params;
  const gate = partApprovalGate(ticket, 'complete');
  if (gate) {
    toast.error(gate, { duration: 6000 });
    return { ok: false, reason: gate };
  }

  const meta = QUICK_FINISH_META[preset];
  const actorName = String(agent?.name || agent?.email || 'Teknisi');
  const existingNote = String(ticket?.techNotes || '').trim();
  const finalNote = existingNote.length >= 4 ? existingNote : meta.defaultNote;

  await updateDoc(doc(db, 'tickets', ticket.id), {
    status: 'Completed',
    completedAt: serverTimestamp(),
    ...buildWaitingTimeFields(ticket as Record<string, unknown>, 'Completed'),
    updatedAt: serverTimestamp(),
    techNotes: finalNote,
    noFaultFound: meta.noFaultFound,
    techCompletedBy: actorName,
    assignedTechName: ticket?.assignedTechName || actorName,
    unreadAdminInternal: true,
    ...buildHandoffSignal({
      target: 'ADMIN',
      byRole: 'TECH',
      byName: actorName,
      note: `Quick Finish: ${meta.label}`,
      timestampValue: serverTimestamp(),
    }),
  });

  await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
    text: `Status diubah ke Completed (${meta.label}) via Quick Finish oleh ${actorName}. Catatan: ${finalNote}`,
    createdAt: serverTimestamp(),
  });

  await addDoc(collection(db, `tickets/${ticket.id}/internalMessages`), {
    text: `✅ [QUICK FINISH TEKNISI — ${meta.label.toUpperCase()}]\n${finalNote}\nDiselesaikan oleh ${actorName}. Unit siap diproses Front Desk.`,
    senderId: agent?.email || agent?.uid || 'tech',
    senderName: actorName,
    isAdmin: true,
    createdAt: serverTimestamp(),
  });

  toast.success(`${ticket.productName || ticket.id} ditandai Completed (${meta.label})`);
  return { ok: true };
}
