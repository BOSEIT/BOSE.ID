import { after, NextResponse } from 'next/server';
import { syncChanges } from '@/lib/serialIndex';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_ROUNDS = 15;

// Cron harian: salin nomor seri dari DO/Faktur Accurate yang baru berubah (hanya baca).
// Sehari bisa lebih dari satu giliran 60 detik, jadi route ini memanggil dirinya lagi sampai selesai.
export async function GET(request: Request) {
  const auth = `Bearer ${process.env.CRON_SECRET}`;
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== auth) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  const url = new URL(request.url);
  const round = Number(url.searchParams.get('round') ?? 1);
  try {
    const result = await syncChanges(40_000);
    if (!result.done && !result.skipped && round < MAX_ROUNDS) {
      url.searchParams.set('round', String(round + 1));
      after(async () => {
        // Cukup memastikan giliran berikutnya mulai; tidak menunggu sampai selesai.
        await fetch(url, { headers: { Authorization: auth }, signal: AbortSignal.timeout(5_000) }).catch(() => {});
      });
    }
    return NextResponse.json({ ok: true, round, ...result });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
