import { FieldValue, Firestore } from 'firebase-admin/firestore';

/** Catatan pasif buat staf (lihat manual di Firestore) — kegagalan nulis tidak boleh mengganggu request utama. */
export async function flagSuspiciousActivity(
  dbAdmin: Firestore,
  params: { source: string; reason: string; detail?: Record<string, unknown> }
): Promise<void> {
  try {
    await dbAdmin.collection('security_events').add({
      source: params.source,
      reason: params.reason,
      detail: params.detail ?? {},
      createdAt: FieldValue.serverTimestamp(),
      resolved: false,
    });
  } catch (error) {
    console.error('[security_events] gagal mencatat:', error);
  }
}
