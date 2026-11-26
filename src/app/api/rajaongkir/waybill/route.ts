import { NextResponse } from 'next/server';

// Lacak resi lewat RajaOngkir (Komerce) — memakai RAJAONGKIR_API_KEY yang sama dengan ongkir.
// Format balasan RajaOngkir sudah sama dengan yang dipakai TrackingTimeline
// (delivery_status + manifest), jadi diteruskan apa adanya.
export async function POST(request: Request) {
  try {
    const { waybill, courier, lastPhone } = await request.json();

    if (!waybill || !courier) {
      return NextResponse.json({ error: 'Nomor resi dan kurir wajib dikirim' }, { status: 400 });
    }

    const apiKey = process.env.RAJAONGKIR_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'Layanan lacak resi belum dikonfigurasi' }, { status: 503 });
    }

    const params = new URLSearchParams({
      awb: String(waybill).trim(),
      courier: String(courier).toLowerCase(),
    });
    // Sebagian kurir (mis. JNE) meminta 5 digit terakhir HP penerima.
    const last5 = String(lastPhone || '').replace(/\D/g, '').slice(-5);
    if (last5.length === 5) params.set('last_phone_number', last5);

    const response = await fetch(`https://rajaongkir.komerce.id/api/v1/track/waybill?${params.toString()}`, {
      method: 'POST',
      headers: { Key: apiKey },
    });
    const data = await response.json().catch(() => null);

    if (data?.meta?.code === 200 && data.data) {
      return NextResponse.json({
        delivery_status: data.data.delivery_status || { status: data.data.summary?.status || '-' },
        manifest: Array.isArray(data.data.manifest) ? data.data.manifest : [],
      });
    }

    const notFound = data?.meta?.code === 404;
    return NextResponse.json(
      { error: notFound ? 'Nomor resi belum ditemukan di sistem kurir.' : (data?.meta?.message || 'Gagal melacak resi') },
      { status: notFound ? 404 : 502 }
    );
  } catch (error: any) {
    console.error('[API WAYBILL ERROR]:', error?.message);
    return NextResponse.json({ error: 'Terjadi kesalahan server internal' }, { status: 500 });
  }
}
