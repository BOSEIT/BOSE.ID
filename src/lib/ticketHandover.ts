import { db } from '@/lib/firebase';
import { doc, updateDoc, addDoc, collection, serverTimestamp } from 'firebase/firestore';

// Penutup tiket via serah terima unit (+ catat nominal & metode bayar). Satu sumber
// buat Kanban (TicketManagement), Chat Room, dan Quick Chat Drawer — sebelumnya tiap
// tempat punya salinan sendiri, dan Quick Chat malah nutup tiket tanpa nyatet bayar.
// Tiket batal (isCancelled) ditutup sebagai 'Cancelled', bukan 'Closed'.
export async function confirmTicketHandover({
  ticket, agent, amount, method, customerPhotoUrl, itemPhotoUrl, photoBypassed,
}: {
  ticket: any; agent: any; amount: number; method: string;
  customerPhotoUrl: string; itemPhotoUrl: string; photoBypassed: boolean;
}): Promise<{ isZeroCost: boolean }> {
  const ticketId = ticket.id;
  const isCancelledReturn = !!ticket.isCancelled;
  const alreadyConfirmedViaDoku =
    !!ticket.paymentConfirmed &&
    String(ticket.paymentMethod || '').toUpperCase().startsWith('DOKU') &&
    Number(ticket.paymentConfirmedAmount || 0) >= Number(amount || 0);
  // Sudah ada pembayaran sebagian (mis. DOKU) tapi belum lunas: jangan ditimpa, tambahkan sisanya.
  const priorPaid = !ticket.paymentConfirmed && !isCancelledReturn ? Math.max(0, Number(ticket.paymentConfirmedAmount) || 0) : 0;
  const priorMethod = priorPaid > 0 ? String(ticket.paymentMethod || '') : '';
  const finalAmount = alreadyConfirmedViaDoku ? Number(ticket.paymentConfirmedAmount || amount) : priorPaid + amount;
  const finalMethod = alreadyConfirmedViaDoku ? String(ticket.paymentMethod || method) : priorMethod && priorMethod !== method ? `${priorMethod} + ${method}` : method;
  const isZeroCost = !finalAmount || finalAmount === 0;
  const autoMessage = isCancelledReturn
    ? `✅ Perangkat telah diserahkan kembali kepada pelanggan${!isZeroCost ? ` dan Biaya Pengecekan Rp ${finalAmount.toLocaleString('id-ID')} (${finalMethod}) telah diterima` : ''}. Pembatalan servis selesai. Terima kasih!`
    : alreadyConfirmedViaDoku
    ? `✅ Perangkat telah diserahkan kembali kepada pelanggan (pembayaran Rp ${finalAmount.toLocaleString('id-ID')} via ${finalMethod} sudah lunas). Sesi tiket ini telah ditutup permanen. Terima kasih!`
    : !isZeroCost
    ? `✅ Perangkat telah diserahkan ke pelanggan dan pembayaran sebesar Rp ${finalAmount.toLocaleString('id-ID')} (${finalMethod}) telah dikonfirmasi. Sesi tiket ini telah ditutup permanen. Terima kasih!`
    : `✅ Perangkat telah diserahkan kembali kepada pelanggan (${finalMethod}). Sesi tiket ini telah ditutup permanen. Terima kasih!`;

  await updateDoc(doc(db, "tickets", ticketId), {
    status: isCancelledReturn ? 'Cancelled' : 'Closed',
    ...(isCancelledReturn && finalAmount > 0 ? { cancelFeePaid: true } : {}),
    updatedAt: serverTimestamp(),
    unreadCustomer: true,
    lastMessage: autoMessage,
    ...(alreadyConfirmedViaDoku
      ? {}
      : {
          paymentConfirmed: true,
          paymentConfirmedAmount: finalAmount,
          paymentMethod: finalMethod,
          paymentStatus: 'PAID',
          paymentConfirmedAt: serverTimestamp(),
          paymentConfirmedBy: { uid: agent.uid, name: agent.name || agent.email || null, storeId: agent.storeId || null },
        }),
    handoverBy: { uid: agent.uid, name: agent.name || agent.email || null, storeId: agent.storeId || null },
    pickupProofCustomerUrl: customerPhotoUrl,
    pickupProofItemUrl: itemPhotoUrl,
    pickupProofBypassed: photoBypassed,
    ...(photoBypassed ? { pickupProofBypassedBy: { uid: agent.uid, name: agent.name || agent.email || null } } : {}),
    closedAt: serverTimestamp(),
    closedByEmail: agent.email || agent.uid,
    closedByName: agent.name || agent.email?.split('@')[0] || agent?.uid,
  });

  await addDoc(collection(db, `tickets/${ticketId}/messages`), {
    text: autoMessage, senderId: 'system', senderName: 'System Update', isSystem: true, createdAt: serverTimestamp()
  });
  await addDoc(collection(db, `tickets/${ticketId}/logs`), {
    text: isZeroCost
      ? `${agent.name || agent.email} mengkonfirmasi unit telah diserahkan kembali ke pelanggan (${finalMethod}). Tiket ditutup.`
      : alreadyConfirmedViaDoku
      ? `${agent.name || agent.email} mengkonfirmasi serah terima fisik unit (sudah lunas Rp ${finalAmount.toLocaleString('id-ID')} via ${finalMethod}). Tiket ditutup.`
      : `${agent.name || agent.email} mengkonfirmasi barang diambil pelanggan & pembayaran Rp ${finalAmount.toLocaleString('id-ID')} (${finalMethod}). Tiket ditutup.`,
    createdAt: serverTimestamp()
  });

  return { isZeroCost };
}
