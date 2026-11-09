import { signInAnonymously, type User } from 'firebase/auth';
import { auth } from '@/lib/firebase';

// Client-side. Pastikan ada sesi Firebase (anonymous kalau pelanggan nggak login),
// lalu daftarkan sesi itu sebagai viewer tiket lewat PIN — tanpa ini, firestore.rules
// nolak baca tiket / chat buat pelanggan yang buka link WA atau ketik PIN di HP lain.
// Satu promise bareng — listener auth halaman & grantTicketAccess bisa sama-sama
// manggil ini; dua signInAnonymously paralel bikin sesi pertama ketimpa, dan UID yang
// barusan didaftarkan ke viewerUids jadi bukan UID sesi yang aktif.
let pendingSession: Promise<User> | null = null;

export async function ensureSession(): Promise<User> {
  if (auth.currentUser) return auth.currentUser;
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  pendingSession ??= signInAnonymously(auth)
    .then(cred => cred.user)
    .finally(() => { pendingSession = null; });
  return pendingSession;
}

export async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/** true kalau PIN cocok & sesi ini sekarang boleh baca tiket-tiket tsb. */
export async function grantTicketAccess(ticketIds: string[], pin: string | null | undefined): Promise<boolean> {
  if (!pin || ticketIds.length === 0) return false;
  try {
    await ensureSession();
    const res = await fetch('/api/service/access', {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({ ticketIds, pin }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
