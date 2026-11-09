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
  const isZeroCost = !amount || amount === 0;
  const autoMessage = isCancelledReturn
    ? `✅ Perangkat telah diserahkan kembali kepada pelanggan${!isZeroCost ? ` dan Biaya Pengecekan Rp ${amount.toLocaleString('id-ID')} (${method}) telah diterima` : ''}. Pembatalan servis selesai. Terima kasih!`
    : !isZeroCost
    ? `✅ Perangkat telah diserahkan ke pelanggan dan pembayaran sebesar Rp ${amount.toLocaleString('id-ID')} (${method}) telah dikonfirmasi. Sesi tiket ini telah ditutup permanen. Terima kasih!`
    : `✅ Perangkat telah diserahkan kembali kepada pelanggan (${method}). Sesi tiket ini telah ditutup permanen. Terima kasih!`;

  await updateDoc(doc(db, "tickets", ticketId), {
    status: isCancelledReturn ? 'Cancelled' : 'Closed',
    ...(isCancelledReturn && amount > 0 ? { cancelFeePaid: true } : {}),
    updatedAt: serverTimestamp(),
    unreadCustomer: true,
    lastMessage: autoMessage,
    paymentConfirmed: true,
    paymentConfirmedAmount: amount,
    paymentMethod: method,
    paymentConfirmedAt: serverTimestamp(),
    paymentConfirmedBy: { uid: agent.uid, name: agent.name || agent.email || null, storeId: agent.storeId || null },
    pickupProofCustomerUrl: customerPhotoUrl,
    pickupProofItemUrl: itemPhotoUrl,
    pickupProofBypassed: photoBypassed,
    ...(photoBypassed ? { pickupProofBypassedBy: { uid: agent.uid, name: agent.name || agent.email || null } } : {}),
    closedAt: serverTimestamp(),
    closedByEmail: agent.email || agent.uid,
    closedByName: agent.name || agent.email?.split('@')[0] || agent.uid,
  });

  await addDoc(collection(db, `tickets/${ticketId}/messages`), {
    text: autoMessage, senderId: 'system', senderName: 'System Update', isSystem: true, createdAt: serverTimestamp()
  });
  await addDoc(collection(db, `tickets/${ticketId}/logs`), {
    text: isZeroCost
      ? `${agent.name || agent.email} mengkonfirmasi unit telah diserahkan kembali ke pelanggan (${method}). Tiket ditutup.`
      : `${agent.name || agent.email} mengkonfirmasi barang diambil pelanggan & pembayaran Rp ${amount.toLocaleString('id-ID')} (${method}). Tiket ditutup.`,
    createdAt: serverTimestamp()
  });

  return { isZeroCost };
}
