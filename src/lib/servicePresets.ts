// Preset keluhan & kelengkapan yang dirangkum dari kebiasaan data tiket nyata Bose & Breville,
// menggunakan bahasa sederhana sehari-hari agar resepsionis cukup klik atau ketik kata mirip.

export const DEFAULT_ISSUE_PRESETS_BOSE: string[] = [
  'Mati total / tidak nyala',
  'Cek all (pengecekan menyeluruh)',
  'Blink merah / indikator baterai merah',
  'Tidak bisa charge / gagal mengisi daya',
  'Baterai cepat habis / drop',
  'Sebelah kiri mati / tidak ada suara',
  'Sebelah kanan mati / tidak ada suara',
  'Suara sember / pecah / kresek',
  'Tidak keluar suara / no sound',
  'Bluetooth gagal connect / sering putus',
  'Ganti spons / busa / cushion / earpad',
  'Putus-nyambung / mati mendadak',
  'ANC / Noise Cancelling bermasalah',
  'Kerusakan fisik / patah / engsel lepas',
  'Tombol tidak berfungsi / macet',
  'Mic tidak berfungsi / suara kecil',
  'Charging case mati / tidak mengisi',
  'Firmware error / gagal reset',
  'Kena air / cairan / korosi',
];

export const DEFAULT_ISSUE_PRESETS_BREVILLE: string[] = [
  'Cek all (pengecekan menyeluruh)',
  'Mati total / tidak nyala',
  'Pompa lemah / air tidak keluar',
  'Bocor / seal grup head rembes',
  'Tidak panas / heater bermasalah',
  'Grinder macet / tidak berputar',
  'Lampu error / kedip terus',
  'Steam / frother tidak keluar uap',
  'Descaling / pembersihan rutin',
];

export const DEFAULT_ACCESSORY_PRESETS: string[] = [
  'Unit Only',
  'Fullset / Dus Lengkap',
  'Kabel Power / Adaptor',
  'Charging Case',
  'Kabel USB-C / Charger',
  'Remote Control',
  'Kabel AUX / Audio',
  'Carrying Case / Pouch',
  'Box / Dus Asli',
];

export const DEFAULT_CONDITION_CHIPS: string[] = [
  'Mulus / Bagus',
  'Lecet Pemakaian',
  'Body Kotor',
  'Ada Retak / Penyok',
  'Sudah Pernah Bongkar',
];

export function mergeUniquePresets(defaults: string[], custom: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: unknown) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  defaults.forEach(push);
  if (Array.isArray(custom)) custom.forEach(push);
  return out;
}

/** Pencarian kata mirip sederhana (cocokkan semua kata atau substring). */
export function matchPresets(query: string, presets: string[]): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return presets;
  const tokens = q.split(/\s+/).filter(Boolean);
  return presets
    .map((item) => {
      const low = item.toLowerCase();
      if (low === q) return { item, score: 100 };
      if (low.startsWith(q)) return { item, score: 80 };
      if (low.includes(q)) return { item, score: 60 };
      const matchedTokens = tokens.filter((tk) => low.includes(tk)).length;
      if (matchedTokens === tokens.length) return { item, score: 50 };
      if (matchedTokens > 0) return { item, score: 20 + matchedTokens * 5 };
      return null;
    })
    .filter((x): x is { item: string; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}
