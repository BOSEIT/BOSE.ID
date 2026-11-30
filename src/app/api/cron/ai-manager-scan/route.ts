import { NextResponse } from 'next/server';
import { runAutonomousManagerChatScan } from '@/lib/aiManagerAutopilot';

const CRON_SECRET = process.env.CRON_SECRET;

/**
 * Cron opsional — AI Manager otomatis meninjau chat terakhir (pelanggan, AI, & staf)
 * yang belum diaudit dibanding status tiket saat ini, lalu menandai & mem-push
 * tiket yang butuh eskalasi (mis. tolak trade-in, minta serah terima cabang, janji staf macet).
 */
export async function GET(request: Request) {
  if (CRON_SECRET && request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await runAutonomousManagerChatScan({
      maxTickets: 18,
      autoPush: true,
      triggeredBy: 'AI Manager Autopilot',
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[CRON ai-manager-scan]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal menjalankan AI scan.' },
      { status: 500 }
    );
  }
}
