import { NextResponse } from 'next/server';
import { createSign } from 'crypto';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';

// Tanda tangan perintah cetak QZ Tray. Wajib staf: yang bisa dapat tanda tangan ini bisa
// nyuruh QZ di komputer toko nyetak tanpa pop-up izin.
export async function POST(request: Request) {
  if (!(await verifyAdminRequest(request))) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 401 });
  }

  const privateKey = process.env.QZ_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!privateKey) {
    return NextResponse.json({ error: 'Kunci cetak belum dikonfigurasi.' }, { status: 500 });
  }

  const body = await request.json().catch(() => null);
  if (typeof body?.request !== 'string' || !body.request) {
    return NextResponse.json({ error: 'Data tidak valid.' }, { status: 400 });
  }

  const signature = createSign('RSA-SHA512').update(body.request).sign(privateKey, 'base64');
  return NextResponse.json({ signature });
}
