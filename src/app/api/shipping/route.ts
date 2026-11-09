import { NextResponse } from 'next/server';
import { isCheckoutPreviewServer, PREVIEW_SHIPPING } from '@/lib/previewMode';
import { createClient } from '@sanity/client';
import { dbAdmin } from '@/lib/firebaseAdmin'; // [+] Import dipindah ke paling atas!

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '', 
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { destination, weight, courier } = body;

    const apiKey = process.env.RAJAONGKIR_API_KEY;

    if (!apiKey && isCheckoutPreviewServer()) {
      return NextResponse.json([{ costs: PREVIEW_SHIPPING }]); // Mode preview: ongkir contoh
    }
    if (!apiKey) {
      return NextResponse.json({ error: 'API Key tidak ditemukan' }, { status: 500 });
    }

    // [+] LOGIKA ENTERPRISE: TARIK TITIK ORIGIN DARI TOKO HQ SECARA DINAMIS
    let originId = '152'; // Default fallback ke Jakarta Pusat (152) jika HQ belum diset
    
    try {
      const hqStoreSnap = await dbAdmin.collection('stores').where('type', '==', 'HQ').limit(1).get();
      if (!hqStoreSnap.empty) {
        const hqData = hqStoreSnap.docs[0].data();
        
        // Mengekstrak angka ID Kota dari teks alamat (Mencari format "ID Kota RajaOngkir: 153")
        const matchRegex = hqData.address?.match(/ID Kota RajaOngkir:\s*(\d+)/i);
        if (matchRegex && matchRegex[1]) {
          originId = matchRegex[1];
        }
      }
    } catch (error) {
      console.error("Gagal menarik data Toko HQ:", error);
    }

    // Nembak Ongkir ke URL KOMERCE V2
    const response = await fetch('https://rajaongkir.komerce.id/api/v1/calculate/domestic-cost', {
      method: 'POST',
      headers: {
        'Key': apiKey,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        origin: originId.toString(),
        destination: destination.toString(),
        weight: weight.toString(),
        courier: courier // jne, sicepat, dll
      }),
    });

    if (!response.ok) {
       const errText = await response.text();
       return NextResponse.json({ error: `Komerce Cost Error: ${response.status}`, detail: errText }, { status: response.status });
    }

    const data = await response.json();
    
    // Nangkep hasil ongkirnya. (Komerce biasanya pakai data.data[0].costs)
    const resultCosts = data.data?.[0]?.costs || data.data; 
    
    return NextResponse.json(resultCosts);
  } catch (error: any) {
    return NextResponse.json({ error: 'Gagal mengambil data ongkos kirim', detail: error.message }, { status: 500 });
  }
}