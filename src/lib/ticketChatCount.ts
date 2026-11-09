import type { DocumentReference } from 'firebase-admin/firestore';

// Server-only. Jumlah chat dari customer sendiri (bukan salinan hasil gabung sebelumnya) —
// PIN yang dipakai customer buat ngechat yang dipertahankan saat tiket digabung/disatukan.
export async function customerMessageCount(ref: DocumentReference): Promise<number> {
  const snap = await ref.collection('messages').where('isAdmin', '==', false).get();
  return snap.docs.filter(d => d.data().mergedFromTicketId === undefined).length;
}
