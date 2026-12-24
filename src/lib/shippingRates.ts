import { dbAdmin } from '@/lib/firebaseAdmin';

/** Ongkir dari RajaOngkir/Komerce. Dipakai /api/shipping (tampilan) dan /api/checkout (penagihan). */
export async function fetchShippingRates(
  destination: string, weight: number | string, courier: string,
): Promise<{ ok: true; costs: any } | { ok: false; status: number; error: string; detail?: string }> {
  const apiKey = process.env.RAJAONGKIR_API_KEY;
  if (!apiKey) return { ok: false, status: 500, error: 'API Key tidak ditemukan' };

  let originId = '152'; // Default Jakarta Pusat jika HQ belum diset
  try {
    const hq = await dbAdmin.collection('stores').where('type', '==', 'HQ').limit(1).get();
    const match = hq.docs[0]?.data().address?.match(/ID Kota RajaOngkir:\s*(\d+)/i);
    if (match?.[1]) originId = match[1];
  } catch (error) {
    console.error('Gagal menarik data Toko HQ:', error);
  }

  const response = await fetch('https://rajaongkir.komerce.id/api/v1/calculate/domestic-cost', {
    method: 'POST',
    headers: { Key: apiKey, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ origin: originId, destination: String(destination), weight: String(weight), courier }),
  });
  if (!response.ok) {
    return { ok: false, status: response.status, error: `Komerce Cost Error: ${response.status}`, detail: await response.text() };
  }
  const data = await response.json();
  return { ok: true, costs: data.data?.[0]?.costs || data.data };
}

/** Nominal satu opsi ongkir; bentuknya beda-beda antar kurir. */
export function rateValue(option: any): number {
  if (typeof option?.cost === 'number') return option.cost;
  if (typeof option?.value === 'number') return option.value;
  if (Array.isArray(option?.cost)) return Number(option.cost[0]?.value) || 0;
  return 0;
}
