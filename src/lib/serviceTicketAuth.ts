import { verifyAdminRequest, verifyFirebaseToken } from '@/lib/firebaseAdmin';

// Server-only. Satu tempat buat nentuin siapa yang boleh bertindak atas nama pelanggan
// di sebuah tiket servis: pemegang PIN tracking, pemilik tiket (userId / email akun),
// sesi yang udah pernah buka tiket ini pakai PIN (viewerUids), atau staff.
//
// PIN sekarang nggak lagi kebaca publik — `tickets/{id}` cuma bisa di-get sama
// staff / pemilik / viewerUids (lihat firestore.rules) — jadi PIN kembali jadi bukti
// akses yang sah, bukan sekadar field yang bisa diintip siapa aja yang nebak ID tiket.

// mergedPins: PIN tiket lama yang sudah digabung ke tiket ini tetap berlaku.
export const pinMatches = (t: any, pin: unknown) => {
  if (!pin) return false;
  const value = String(pin).trim();
  return (!!t?.trackingPin && value === String(t.trackingPin).trim())
    || (Array.isArray(t?.mergedPins) && t.mergedPins.includes(value));
};

export async function authorizeTicketRequest(request: Request, t: any, pin: unknown): Promise<boolean> {
  if (pinMatches(t, pin)) return true;

  const user = await verifyFirebaseToken(request);
  if (user) {
    if (t.userId && user.uid === t.userId) return true;
    if (Array.isArray(t.viewerUids) && t.viewerUids.includes(user.uid)) return true;
    if (t.userEmail && user.email && user.email.toLowerCase() === String(t.userEmail).toLowerCase()) return true;
  }

  return !!(await verifyAdminRequest(request));
}
