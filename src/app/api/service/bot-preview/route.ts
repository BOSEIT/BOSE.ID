import { tooManyRequests } from '@/lib/rateLimit';
import { NextResponse } from 'next/server';
import {
  buildConsultationFollowUpReply,
  buildInitialConsultationReply,
  getProductServiceNotice,
} from '@/lib/bot/consultationEngine';

/**
 * POST /api/service/bot-preview
 * Menjawab pertanyaan/triage servis di bubble Asisten Bose TANPA membuat dokumen tiket di Firestore.
 * Tiket baru dibuat hanya jika customer memilih lanjut ke Service Center atau langsung kirim unit.
 */
export async function POST(request: Request) {
  if (tooManyRequests(request, 'bot-preview', 30)) {
    return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi beberapa menit.' }, { status: 429 });
  }
  let body: {
    mode?: 'initial' | 'reply';
    brand?: string;
    productName?: string;
    issueSummary?: string;
    message?: string;
    userName?: string;
    unitOrigin?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  const ctx = {
    brand: body.brand || 'Bose',
    productName: String(body.productName || '').trim(),
    issueSummary: String(body.issueSummary || '').trim(),
    unitOrigin: body.unitOrigin || 'DN',
    userName: body.userName,
    isPreview: true,
  };

  const reply =
    body.mode === 'reply'
      ? buildConsultationFollowUpReply(String(body.message || ''), ctx)
      : buildInitialConsultationReply(ctx);

  const notice = getProductServiceNotice(ctx.productName, ctx.brand);

  return NextResponse.json({
    ok: true,
    ...reply,
    notice,
  });
}
