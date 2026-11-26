import * as admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';

export type AuthedUser = { uid: string; email?: string; name?: string };

/** Verifikasi header `Authorization: Bearer <Firebase ID token>`. null bila tidak ada/tidak valid. */
export async function verifyBearer(request: Request): Promise<AuthedUser | null> {
  const h = request.headers.get('Authorization');
  if (!h || !h.startsWith('Bearer ')) return null;
  try {
    const t = await admin.auth().verifyIdToken(h.slice(7));
    return { uid: t.uid, email: t.email, name: (t as any).name };
  } catch {
    return null;
  }
}

/** Peran staf dari dokumen users/{uid} (SUPERADMIN, ADMIN, AFTER_SALES, ...). Kosong bila bukan staf. */
export async function getStaffRole(uid: string): Promise<string> {
  const snap = await dbAdmin.collection('users').doc(uid).get();
  if (snap.data()?.isApproved === false) return ''; // staf PENDING / dicabut aksesnya
  return (snap.data()?.role as string) || '';
}

/** Samarkan nama penanya untuk tampilan publik: "Budi Santoso" -> "Bu**". */
export function maskName(name?: string | null): string {
  const n = (name || '').trim();
  if (!n) return 'Pelanggan';
  return n.slice(0, 2) + '*'.repeat(Math.max(2, Math.min(4, n.length - 2)));
}
