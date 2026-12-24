import { escapeHtml } from '@/lib/escapeHtml';
import { db } from '@/lib/firebase';
import { doc, updateDoc, addDoc, collection, serverTimestamp } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { canRestoreCancel, restoreFields, restorePreviousStatus, queueStatusFor, type RestoreTarget } from '@/lib/ticketCancel';
import { buildHandoffSignal } from '@/lib/ticketHandoff';

export { canRestoreCancel };

// Pulihkan tiket yang terlanjur dibatalin (mis. ternyata masuk garansi, atau pelanggan
// berubah pikiran). Tiket balik ke kondisi persis sebelum batal (snapshot preCancel),
// dengan rincian biaya terbaru — lihat restoreFields di lib/ticketCancel.

function restoreOptions(t: any): Partial<Record<RestoreTarget, string>> {
  const prev = restorePreviousStatus(t);
  const queue = queueStatusFor(t);
  const opts: Partial<Record<RestoreTarget, string>> = {
    previous: `Kembali ke kondisi sebelum dibatalkan (${prev})${t?.preCancel ? '' : ' — perkiraan'}`,
  };
  if (queue !== prev) opts.queue = `Unit dikerjakan ulang — kembali ke ${queue === 'In Queue' ? 'antrean teknisi (In Queue)' : 'Konsultasi'}`;
  return opts;
}

const customerMessage: Record<RestoreTarget, string> = {
  previous: '🔄 Pembatalan tiket dibatalkan — tiket Anda kembali diproses seperti sebelumnya.',
  queue: '🔄 Pembatalan tiket dibatalkan — perangkat Anda kembali masuk antrean pengerjaan teknisi.',
};

/** Tampilkan pilihan tujuan, lalu pulihkan tiket. Return true kalau berhasil. */
export async function promptRestoreCancelledTicket(t: any, byName: string): Promise<boolean> {
  if (t?.mergedIntoTicketId) {
    toast.error(`Tiket ini sudah digabung ke ${t.mergedIntoTicketId}.`);
    return false;
  }
  const options = restoreOptions(t);
  const fee = Number(t?.cancelFee) || 0;
  const warn = (text: string) => `<p style="margin-top:10px;color:#b45309;font-size:12px"><b>Perhatian:</b> ${text}</p>`;
  const paidWarning = (t?.cancelFeePaid && fee > 0
    ? warn(`Cancel Fee Rp ${fee.toLocaleString('id-ID')} sudah tercatat LUNAS — pastikan dikembalikan / diperhitungkan ke tagihan perbaikan.`)
    : '') + (t?.status === 'Cancelled'
    ? warn('Tiket sudah diarsip — unit kemungkinan sudah diserahkan kembali ke pelanggan.')
    : '');

  const result = await PremiumConfirm.fire({
    title: 'Pulihkan Tiket?',
    html: `Pembatalan tiket <b>${escapeHtml(t.id)}</b> akan dihapus, dan tiket dilanjutkan ke:${paidWarning}`,
    icon: 'question',
    input: 'select',
    inputOptions: options,
    inputValue: Object.keys(options)[0],
    confirmButtonText: 'Ya, Pulihkan',
    cancelButtonText: 'Batal',
  });
  if (!result.isConfirmed) return false;

  const target = result.value as RestoreTarget;
  const toastId = toast.loading('Memulihkan tiket...');
  try {
    const fields = restoreFields(t, target);
    const msg = customerMessage[target];
    const techRestore = ['In Queue', 'Approved - Ready to Repair', 'On Check', 'In Repair'].includes(String(fields.status || ''));
    await updateDoc(doc(db, 'tickets', t.id), {
      ...fields,
      ...(techRestore ? buildHandoffSignal({
        target: 'TECH',
        byRole: 'ADMIN',
        byName,
        note: 'Tiket dipulihkan · Kembali ke teknisi',
        timestampValue: serverTimestamp(),
      }) : {}),
      unreadCustomer: true,
      lastMessage: msg,
    });
    await addDoc(collection(db, `tickets/${t.id}/messages`), {
      text: msg, senderId: 'system', senderName: 'System Update', isSystem: true, createdAt: serverTimestamp(),
    });
    await addDoc(collection(db, `tickets/${t.id}/logs`), {
      text: `${byName} memulihkan tiket yang dibatalkan (status sebelumnya: ${t.status}${fee > 0 ? `, Cancel Fee Rp ${fee.toLocaleString('id-ID')}${t.cancelFeePaid ? ' lunas' : ''}` : ''}) → ${fields.status}.`,
      createdAt: serverTimestamp(),
    });
    toast.success(`Tiket dipulihkan → ${fields.status}`, { id: toastId });
    return true;
  } catch (e: any) {
    toast.error(e?.message || 'Gagal memulihkan tiket.', { id: toastId });
    return false;
  }
}
