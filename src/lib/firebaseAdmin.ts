import admin from 'firebase-admin';

if (!admin.apps.length) {
  try {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        // Replace wajib dipakai agar Vercel membaca Enter (\n) di dalam Private Key dengan benar
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
    console.log('✅ [FIREBASE ADMIN] Berhasil Inisialisasi');
  } catch (error) {
    console.error('❌ [FIREBASE ADMIN] Gagal Inisialisasi', error);
  }
}

const dbAdmin = admin.firestore();
const adminAuth = admin.auth();

const STAFF_ROLES = ['ADMIN', 'SUPERADMIN', 'AFTER_SALES', 'TECH', 'SALES'];

/**
 * Verifies a Firebase ID token from the Authorization header and checks staff role.
 * Returns { uid, role } on success, or null if unauthorized.
 */
async function verifyAdminRequest(request: Request): Promise<{ uid: string; role: string } | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7);
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const userDoc = await dbAdmin.collection('users').doc(decoded.uid).get();
    if (!userDoc.exists) return null;
    const role: string = userDoc.data()?.role ?? '';
    if (userDoc.data()?.isApproved === false) return null; // staf PENDING / dicabut aksesnya
    if (userDoc.data()?.permissions?.viewerOnly) return null; // mode viewer: dilarang memanggil API tulis/proses admin
    if (!STAFF_ROLES.includes(role)) return null;
    return { uid: decoded.uid, role };
  } catch {
    return null;
  }
}

async function verifyFirebaseToken(request: Request): Promise<{ uid: string; email: string } | null> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7);
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return { uid: decoded.uid, email: decoded.email ?? '' };
  } catch {
    return null;
  }
}

export { dbAdmin, adminAuth, verifyAdminRequest, verifyFirebaseToken };