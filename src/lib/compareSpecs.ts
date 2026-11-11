/**
 * Perbandingan produk: menyatukan nama spesifikasi yang artinya sama (Sanity berisi campuran Inggris/Indonesia,
 * mis. "Battery Life" = "Daya Tahan Baterai") dan mengelompokkannya. Nilai TIDAK diubah/ditebak — hanya label
 * baris yang disatukan; nilai "Yes/No" diterjemahkan jadi "Ya/Tidak". Spesifikasi yang tidak dikenal tetap
 * tampil dengan namanya sendiri di grup "Lainnya".
 */

export const SPEC_GROUPS = ['Ringkasan', 'Suara & kontrol', 'Baterai & pengisian', 'Konektivitas', 'Material & ketahanan', 'Ukuran & isi kemasan', 'Lainnya'] as const;
export type SpecGroup = (typeof SPEC_GROUPS)[number];

type Canon = { key: string; label: string; group: SpecGroup; aliases: string[] };

const CANON: Canon[] = [
  { key: 'weight', label: 'Berat', group: 'Ringkasan', aliases: ['weight', 'berat'] },
  { key: 'fit', label: 'Cara pemakaian', group: 'Suara & kontrol', aliases: ['headphone fit'] },
  { key: 'headband', label: 'Headband', group: 'Suara & kontrol', aliases: ['headband'] },
  { key: 'anc', label: 'Peredam bising', group: 'Suara & kontrol', aliases: ['noise cancelling', 'peredam bising'] },
  { key: 'anctype', label: 'Tipe kontrol kebisingan', group: 'Suara & kontrol', aliases: ['noise control type', 'tipe kontrol kebisingan'] },
  { key: 'mic', label: 'Mikrofon', group: 'Suara & kontrol', aliases: ['microphones', 'microphone', 'mikrofon'] },
  { key: 'talk', label: 'Waktu bicara maksimum', group: 'Suara & kontrol', aliases: ['maximum talk time'] },
  { key: 'app', label: 'Aplikasi', group: 'Suara & kontrol', aliases: ['aplikasi', 'application', 'bose app'] },
  { key: 'rechargeable', label: 'Dapat diisi ulang', group: 'Baterai & pengisian', aliases: ['rechargeable', 'dapat diisi ulang'] },
  { key: 'battery', label: 'Daya tahan baterai', group: 'Baterai & pengisian', aliases: ['battery life', 'daya tahan baterai'] },
  { key: 'batterycharge', label: 'Baterai / waktu pengisian', group: 'Baterai & pengisian', aliases: ['baterai / waktu pengisian'] },
  { key: 'chargetime', label: 'Waktu pengisian', group: 'Baterai & pengisian', aliases: ['battery charge time', 'waktu pengisian baterai'] },
  { key: 'chargeport', label: 'Antarmuka pengisian', group: 'Baterai & pengisian', aliases: ['charging interface(s)', 'charging interface'] },
  { key: 'chargeacc', label: 'Aksesori pengisian', group: 'Baterai & pengisian', aliases: ['aksesori pengisian daya'] },
  { key: 'case', label: 'Fungsi case', group: 'Baterai & pengisian', aliases: ['case'] },
  { key: 'wireless', label: 'Konektivitas nirkabel', group: 'Konektivitas', aliases: ['wireless connectivity', 'konektivitas nirkabel'] },
  { key: 'wired', label: 'Konektivitas kabel', group: 'Konektivitas', aliases: ['wired input connectivity'] },
  { key: 'aux', label: 'Port aux', group: 'Konektivitas', aliases: ['aux port'] },
  { key: 'cable', label: 'Kabel audio disertakan', group: 'Konektivitas', aliases: ['audio cable included'] },
  { key: 'water', label: 'Tahan air', group: 'Material & ketahanan', aliases: ['water resistant', 'tahan air'] },
  { key: 'material', label: 'Material', group: 'Material & ketahanan', aliases: ['materials', 'product material', 'material produk'] },
  { key: 'casematerial', label: 'Material case', group: 'Material & ketahanan', aliases: ['product case material'] },
  { key: 'cushions', label: 'Bantalan', group: 'Material & ketahanan', aliases: ['cushions'] },
  { key: 'cushionmaterial', label: 'Material bantalan', group: 'Material & ketahanan', aliases: ['material ear cushion'] },
  { key: 'budsize', label: 'Ukuran earbud', group: 'Ukuran & isi kemasan', aliases: ['bud single', 'ukuran earbuds', 'ukuran earbud'] },
  { key: 'casesize', label: 'Ukuran case', group: 'Ukuran & isi kemasan', aliases: ['ukuran case'] },
  { key: 'hpsize', label: 'Ukuran headphones', group: 'Ukuran & isi kemasan', aliases: ['ukuran headphones'] },
  { key: 'size', label: 'Ukuran keseluruhan', group: 'Ukuran & isi kemasan', aliases: ['ukuran keseluruhan', 'keseluruhan sistem produk'] },
];

const INDEX = new Map<string, Canon>();
CANON.forEach((c) => c.aliases.forEach((a) => INDEX.set(a, c)));

// nilai dari Sanity bisa bukan teks (mis. angka) → selalu diubah ke string dulu
const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

export type SpecRowDef = { key: string; label: string; group: SpecGroup };

export function canonSpec(rawName: unknown): SpecRowDef {
  const n = clean(rawName);
  const hit = INDEX.get(n.toLowerCase());
  if (hit) return { key: hit.key, label: hit.label, group: hit.group };
  return { key: 'x:' + n.toLowerCase(), label: n, group: 'Lainnya' };
}

/** "Yes"/"No" (persis) → "Ya"/"Tidak"; selain itu nilai apa adanya (spasi dirapikan). */
export function formatSpecValue(raw: unknown): string {
  const v = clean(raw);
  if (/^yes$/i.test(v)) return 'Ya';
  if (/^no$/i.test(v)) return 'Tidak';
  return v;
}

export type CompareApiProduct = {
  slug: string;
  name: string;
  tagline?: string;
  price: number;
  originalPrice?: number;
  status?: string;
  weight?: string | number;
  img?: string;
  categories?: string[];
  variants?: { colorName?: string; colorHex?: string }[];
  specs?: { specName?: string; specValue?: string }[];
  box?: string[];
  mini?: { title?: string; subtitle?: string }[];
  features?: string[];
};

export type CompareRow = { key: string; label: string; group: SpecGroup; values: string[]; differs: boolean };

/** Baris perbandingan dari spesifikasi teknis semua produk (urut: grup, lalu urutan kanonik/kemunculan). */
export function buildSpecRows(products: CompareApiProduct[]): CompareRow[] {
  const rows = new Map<string, CompareRow>();
  const order = new Map(CANON.map((c, i) => [c.key, i]));
  products.forEach((p, pi) => {
    const add = (rawName: unknown, rawValue: unknown) => {
      const v = formatSpecValue(rawValue);
      if (!clean(rawName) || !v) return;
      const def = canonSpec(rawName);
      let row = rows.get(def.key);
      if (!row) { row = { ...def, values: products.map(() => ''), differs: false }; rows.set(def.key, row); }
      if (!row.values[pi]) row.values[pi] = v; // spesifikasi ganda dengan arti sama: pakai yang pertama
    };
    (p.specs || []).forEach((s) => add(s.specName, s.specValue));
    if (p.weight !== undefined && p.weight !== null && String(p.weight).trim()) add('Weight', p.weight);
  });
  const list = [...rows.values()];
  list.forEach((r) => {
    const filled = r.values.filter(Boolean).map((v) => v.toLowerCase());
    r.differs = filled.length < products.length || new Set(filled).size > 1;
  });
  const gi = (g: SpecGroup) => SPEC_GROUPS.indexOf(g);
  return list.sort((a, b) => gi(a.group) - gi(b.group) || (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999) || a.label.localeCompare(b.label));
}
