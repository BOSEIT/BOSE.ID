import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebaseAdmin';
import * as admin from 'firebase-admin';

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Akses Ditolak! Token autentikasi tidak ditemukan.' }, { status: 401 });
    }
    const idToken = authHeader.split('Bearer ')[1];

    let decodedToken;
    try {
      decodedToken = await admin.auth().verifyIdToken(idToken);
    } catch {
      return NextResponse.json({ error: 'Token tidak valid atau sudah kedaluwarsa. Silakan login ulang.' }, { status: 403 });
    }

    const executorDoc = await dbAdmin.collection('users').doc(decodedToken.uid).get();
    const executorData = executorDoc.data();
    if (executorData?.role !== 'SUPERADMIN' || executorData?.isApproved === false) {
      return NextResponse.json({ error: 'Akses Ditolak! Hanya Superadmin pusat yang memiliki otoritas untuk mereset password akun.' }, { status: 403 });
    }

    const body = await request.json();
    const { action, uids, newPassword } = body;

    if (action === 'reset-password' || action === 'bulk-reset-password') {
      if (!Array.isArray(uids) || uids.length === 0) {
        return NextResponse.json({ error: 'Daftar UID wajib disertakan.' }, { status: 400 });
      }

      const passwordToSet = (newPassword && typeof newPassword === 'string' && newPassword.trim().length >= 6)
        ? newPassword.trim()
        : 'boseindo26';

      let successCount = 0;
      const failures: { uid: string; error: string }[] = [];

      for (const uid of uids) {
        try {
          await admin.auth().updateUser(uid, { password: passwordToSet });
          successCount++;
        } catch (e: any) {
          failures.push({ uid, error: e.message || 'Gagal reset password' });
        }
      }

      return NextResponse.json({
        message: `Berhasil mereset password untuk ${successCount} akun.`,
        successCount,
        failureCount: failures.length,
        failures: failures.length > 0 ? failures : undefined,
        appliedPassword: passwordToSet,
      }, { status: 200 });
    }

    return NextResponse.json({ error: 'Action tidak dikenal' }, { status: 400 });
  } catch (error: any) {
    console.error("❌ [API USERS POST ERROR]:", error);
    return NextResponse.json({ error: error.message || 'Gagal memproses permintaan.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    // 1. TANGKAP KTP DIGITAL (TOKEN) DARI HEADER
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Akses Ditolak! Token autentikasi tidak ditemukan.' }, { status: 401 });
    }
    const idToken = authHeader.split('Bearer ')[1];

    // 2. VERIFIKASI KEASLIAN KTP (JWT VALIDATION)
    let decodedToken;
    try {
      decodedToken = await admin.auth().verifyIdToken(idToken);
    } catch (err) {
      return NextResponse.json({ error: 'Token tidak valid atau sudah kedaluwarsa. Silakan login ulang.' }, { status: 403 });
    }

    // 3. CEK JABATAN SANG PENEKSEKUSI (Hanya Superadmin yang boleh membunuh akun)
    const executorDoc = await dbAdmin.collection('users').doc(decodedToken.uid).get();
    const executorData = executorDoc.data();
    if (executorData?.role !== 'SUPERADMIN' || executorData?.isApproved === false) {
      return NextResponse.json({ error: 'Akses Ditolak! Hanya Superadmin pusat yang memiliki otoritas untuk menghapus akun.' }, { status: 403 });
    }

    // 4. JALANKAN PROSES EKSEKUSI (Jika lolos semua gerbang di atas)
    const { uid } = await request.json();

    if (!uid) {
      return NextResponse.json({ error: 'UID target wajib disertakan' }, { status: 400 });
    }

    // Cek kasta user yang mau dihapus terlebih dahulu
    const targetDoc = await dbAdmin.collection('users').doc(uid).get();
    const targetData = targetDoc.data();

    // PROTEKSI: Jika target yang mau dihapus juga SUPERADMIN, blokir!
    if (targetData?.role === 'SUPERADMIN') {
      return NextResponse.json({ error: 'Akses Ditolak! Akun Utama SUPERADMIN tidak boleh dihapus dari sistem.' }, { status: 403 });
    }

    // Hapus akun dari sistem autentikasi Firebase
    await admin.auth().deleteUser(uid);
    // Hapus dokumen profil dari Firestore
    await dbAdmin.collection('users').doc(uid).delete();

    return NextResponse.json({ message: 'Akun berhasil dihapus permanen dari sistem beserta otoritasnya.' }, { status: 200 });
    
  } catch (error: any) {
    console.error("❌ [API HAPUS USER ERROR]:", error);
    return NextResponse.json({ error: error.message || 'Gagal memproses permintaan hapus akun.' }, { status: 500 });
  }
}