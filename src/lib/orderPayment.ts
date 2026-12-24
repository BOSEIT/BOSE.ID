import { dbAdmin } from '@/lib/firebaseAdmin';
import { FieldValue, type DocumentReference } from 'firebase-admin/firestore';

/** Nominal yang dibayar di Midtrans harus sama dengan tagihan order (toleransi pembulatan Rp 1). */
export function paidAmountMatches(order: any, gross: unknown): boolean {
  const expected = Number(order?.grossAmount ?? order?.totalAmount);
  return Number.isFinite(expected) && Math.abs(Number(gross) - Math.max(1, expected)) <= 1;
}

/** Kembalikan poin order batal/hangus. Aman dipanggil berkali-kali: hanya sekali per order. */
export async function refundOrderPoints(ref: DocumentReference): Promise<void> {
  const order = (await ref.get()).data();
  if (!order || !(order.pointsUsed > 0) || !order.customerEmail) return;
  const user = await dbAdmin.collection('users').where('email', '==', order.customerEmail).limit(1).get();
  if (user.empty) return;
  await dbAdmin.runTransaction(async (tx) => {
    if ((await tx.get(ref)).data()?.pointsRefunded) return;
    tx.update(user.docs[0].ref, { bosePoints: FieldValue.increment(order.pointsUsed) });
    tx.update(ref, { pointsRefunded: true });
  });
}
