import { revalidatePath, revalidateTag } from 'next/cache';
import { NextResponse } from 'next/server';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';
import { syncCatalogToFirestore } from '@/lib/sanityCatalogSync';

const ALLOWED_STAFF = new Set(['SUPERADMIN', 'ADMIN', 'AFTER_SALES']);

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('authorization');
    const expectedSecret = process.env.SANITY_WEBHOOK_SECRET;
    const isWebhookAuthorized = Boolean(expectedSecret && authHeader === `Bearer ${expectedSecret}`);

    if (!isWebhookAuthorized) {
      const staff = await verifyAdminRequest(request);
      if (!staff || !ALLOWED_STAFF.has(String(staff.role || '').toUpperCase())) {
        if (!expectedSecret && !staff) {
          console.error('[WEBHOOK] SANITY_WEBHOOK_SECRET tidak di-set di environment!');
        }
        return NextResponse.json({ message: 'Akses Ditolak: Invalid Token' }, { status: 401 });
      }
    }

    const body = await request.json().catch(() => ({}));
    console.log(`♻️ [REVALIDATE] Refresh Sanity cache & katalog: ${body?._type || 'manual'} (${body?.slug?.current || 'all'})`);

    let catalogSynced = false;
    let productCount = 0;
    let catalogSource: string | undefined;

    try {
      const synced = await syncCatalogToFirestore();
      catalogSynced = true;
      productCount = synced.products.length;
      catalogSource = synced.source;
    } catch (err) {
      console.warn('[REVALIDATE] Gagal sync katalog harga ke Firestore:', err instanceof Error ? err.message : err);
    }

    revalidateTag('sanity', 'max');
    revalidatePath('/', 'layout');

    return NextResponse.json({
      revalidated: true,
      catalogSynced,
      productCount,
      catalogSource,
      now: Date.now(),
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error revalidating';
    console.error('Error revalidating:', message);
    return NextResponse.json({ message: 'Error revalidating' }, { status: 500 });
  }
}
