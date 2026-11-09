import { NextResponse } from 'next/server';

export async function POST(request: Request) {
  try {
    const { waybill, courier } = await request.json();

    if (!waybill || !courier) {
      return NextResponse.json({ error: 'Nomor resi dan kurir wajib dikirim' }, { status: 400 });
    }

    // 1. MENGGUNAKAN URL ENDPOINT KOMERCE TERBARU
    const apiUrl = `https://api.collaborator.komerce.id/order/api/v1/orders/history-airway-bill?shipping=${courier.toLowerCase()}&airway_bill=${waybill}`;

    // 2. FETCH KE KOMERCE
    const response = await fetch(apiUrl, {
      method: 'GET',
      headers: {
        'x-api-key': process.env.RAJAONGKIR_API_KEY || '' // Komerce pakai x-api-key
      }
    });

    const data = await response.json();

    // 3. MAPPING RESPONSE KOMERCE KE FORMAT FRONTEND KITA
    if (data.meta && data.meta.code === 200) {
      const mappedData = {
        delivery_status: { status: data.data.last_status },
        manifest: data.data.history.map((item: any) => {
           // Komerce ngirim "YYYY-MM-DD HH:MM:SS", kita pecah jadi tgl & jam
           const [datePart, timePart] = item.date.split(' ');
           return {
             manifest_code: item.code,
             manifest_description: item.desc,
             city_name: item.status, 
             manifest_date: datePart,
             manifest_time: timePart
           }
        })
      };
      
      return NextResponse.json(mappedData);
    } else {
      return NextResponse.json(
        { error: data.meta?.message || 'Gagal melacak resi di Komerce' }, 
        { status: 400 }
      );
    }

  } catch (error: any) {
    console.error("❌ [API KOMERCE ERROR]:", error);
    return NextResponse.json({ error: 'Terjadi kesalahan server internal' }, { status: 500 });
  }
}