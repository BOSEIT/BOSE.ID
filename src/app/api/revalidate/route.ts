import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';

export async function POST(request: Request) {
  try {
    // 1. Ambil secret token dari header (Biar ga sembarang orang bisa nembak API ini)
    const secret = request.headers.get('authorization');
    const expectedSecret = process.env.SANITY_WEBHOOK_SECRET;

    if (!expectedSecret) {
      console.error('[WEBHOOK] SANITY_WEBHOOK_SECRET tidak di-set di environment!');
      return NextResponse.json({ message: 'Server misconfiguration' }, { status: 500 });
    }

    if (secret !== `Bearer ${expectedSecret}`) {
      return NextResponse.json({ message: 'Akses Ditolak: Invalid Token' }, { status: 401 });
    }

    // 2. Baca data dari Sanity (Hanya untuk log/info)
    const body = await request.json();
    console.log(`♻️ [WEBHOOK] Sanity mengupdate data: ${body._type} (${body.slug?.current || 'N/A'})`);

    // 3. Hancurkan Cache Seluruh Web! 
    // Menggunakan ('/', 'layout') akan mereset seluruh halaman yang di-cache di bawah Root Layout
    revalidatePath('/', 'layout');

    return NextResponse.json({ revalidated: true, now: Date.now() });
  } catch (err: any) {
    console.error('Error revalidating:', err.message);
    return NextResponse.json({ message: 'Error revalidating' }, { status: 500 });
  }
}