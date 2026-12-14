/**
 * Mencocokkan produk web (nama + warna dari Sanity) ke kode barang Accurate SIM.
 * Nama di Accurate tidak seragam ("BOSE CE SOUNDLINK FLEX II, SPKR WRLS, BLACK, WW",
 * "BOSE CE QuietComfort Ultra Earbuds (2nd Gen), Black"), jadi dicocokkan per kata:
 * semua kata model & warna produk harus ada, dan barang tidak boleh punya kata model
 * lain (supaya "QuietComfort Headphones" tidak kena "QuietComfort Ultra Headphones").
 * Hanya yang cocok tepat satu yang dipasang otomatis; sisanya dipilih admin.
 */

export type AccurateItem = { no: string; name: string };
/** Saran untuk admin; sameColor false = nama barangnya tidak memuat warna varian (kemungkinan warna itu belum ada di Accurate). */
export type SuggestedItem = AccurateItem & { sameColor?: boolean };

const NOISE = new Set(['BOSE', 'CE', 'WW', 'EU', 'AP', 'APAC', '230V', '220V', '240V', 'SPKR', 'WRLS', 'BT', 'PORTABLE', 'SPEAKER', 'SPEAKERS', 'WIRELESS', 'W', 'IN', 'CEILING', 'THE']);
// Kata yang membedakan model. Barang Accurate dengan kata ini yang tidak ada di nama produk = model lain.
const MODEL = new Set(['ULTRA', 'OPEN', 'SPORT', 'SMART', 'G2', 'MAX', 'FLEX', 'MINI', 'MICRO', 'EARBUDS', 'HEADPHONES', 'HEADPHONE', 'HDPHN', 'HEADSET', 'SOUNDBAR', 'BASS', 'MODULE', 'AMPLIFIER', 'MUSIC', 'REVOLVE', 'PLUS', 'COLOR', 'SE', 'LE', 'QC', 'II', 'III', 'TLA']);
const ACCESSORY = /\b(FIT KIT|COVER|CASE|CHARGER|CRADLE|BAG|BATTERY|ADAPTER|ACCESSOR(Y|YS|IES)|REPLACEMENT|TIPS)\b/;
const COLOR_ALIAS: Record<string, string[]> = {
  BLACK: ['BLACK', 'BLK'],
  WHITE: ['WHITE', 'WHT', 'WHITES'],
  GREY: ['GREY', 'GRY', 'GRAY'],
  GRAY: ['GREY', 'GRY', 'GRAY'],
  GREEN: ['GREEN', 'GRN'],
  SILVER: ['SILVER', 'SLV'],
};

function tokens(s: string): string[] {
  const up = s
    .toUpperCase()
    .replace(/\(?\s*2ND\s+GEN\s*\)?/g, ' G2 ')
    .replace(/\bII\b/g, ' G2 ')
    .replace(/[^A-Z0-9 ]+/g, ' ');
  return up.split(/\s+/).filter((t) => t && !NOISE.has(t));
}

const isModelWord = (t: string) => MODEL.has(t) || /^\d+$/.test(t);

/**
 * `siblingCodes` = kode warna lain dari produk yang sama (mis. 888507-0200): kalau ragu,
 * pilih yang satu keluarga kode. `singleVariant` = produk cuma satu warna, jadi barang
 * Accurate tanpa nama warna (mis. "VIRTUALLY INVISIBLE 791 IN-CEILING SPEAKER") boleh.
 */
export function matchAccurateItem(
  productName: string,
  color: string,
  items: AccurateItem[],
  opts: { siblingCodes?: string[]; singleVariant?: boolean } = {}
): AccurateItem[] {
  const hits = matchByName(productName, color, items);
  const families = new Set((opts.siblingCodes ?? []).filter((c) => c && c !== '-').map((c) => c.split('-')[0]));
  const taken = new Set(opts.siblingCodes ?? []);
  if (hits.length > 1 && families.size) {
    const same = hits.filter((h) => families.has(h.no.split('-')[0]));
    if (same.length === 1) return same;
  }
  if (hits.length) return hits;

  if (families.size) {
    // Nama warna di Accurate disingkat/beda ejaan ("WHITES"): cari kode keluarga yang belum dipakai dengan salah satu kata warnanya.
    const alias = tokens(color).flatMap((w) => COLOR_ALIAS[w] ?? [w]);
    const fam = items.filter((i) => families.has(i.no.split('-')[0]) && !taken.has(i.no) && !/\dA$/.test(i.no) && !ACCESSORY.test(i.name.toUpperCase()));
    const byColor = fam.filter((i) => tokens(i.name).some((t) => alias.includes(t)));
    if (byColor.length === 1) return byColor;
  }
  if (opts.singleVariant) {
    const loose = matchByName(productName, '', items);
    if (loose.length === 1) return loose;
  }
  return [];
}

function matchByName(productName: string, color: string, items: AccurateItem[]): AccurateItem[] {
  const prod = tokens(productName);
  const colorWords = tokens(color);
  // "Arctic White" di web = "WHT" di Accurate: warna dicocokkan per kata, kata
  // pertama yang cuma variasi nama (ARCTIC) boleh hilang asalkan kata dasarnya ada.
  const colorOk = (it: Set<string>) => {
    const all = colorWords.every((w) => (COLOR_ALIAS[w] ?? [w]).some((a) => it.has(a)));
    if (all) return true;
    const base = colorWords[colorWords.length - 1];
    return colorWords.length > 1 && Boolean(COLOR_ALIAS[base]) && (COLOR_ALIAS[base] ?? [base]).some((a) => it.has(a)) && !colorWords.slice(0, -1).some((w) => w === 'SMOKE');
  };
  const allowed = new Set([...prod, ...colorWords.flatMap((w) => COLOR_ALIAS[w] ?? [w])]);

  const hits = items.filter((item) => {
    if (ACCESSORY.test(item.name.toUpperCase())) return false;
    const it = tokens(item.name);
    const set = new Set(it);
    if (!prod.every((t) => set.has(t))) return false;
    if (it.some((t) => isModelWord(t) && !allowed.has(t))) return false;
    return colorOk(set);
  });
  // Kode berakhiran "A" (mis. 805746-0010A) = duplikat lama; pakai kode utamanya kalau ada.
  const main = hits.filter((h) => !/\dA$/.test(h.no));
  const list = main.length ? main : hits;
  // Warna persis lebih diutamakan daripada kecocokan kata dasar saja.
  const exact = list.filter((h) => {
    const set = new Set(tokens(h.name));
    return colorWords.every((w) => (COLOR_ALIAS[w] ?? [w]).some((a) => set.has(a)));
  });
  return exact.length ? exact : list;
}

/**
 * Tebakan untuk varian yang tidak cocok persis, mis. web "Noise Cancelling Wired Earbuds"
 * vs Accurate "CE Wired Earbuds - Black". Diurutkan dari kata model & warna yang paling
 * banyak sama. Hanya saran untuk admin, TIDAK dipasang otomatis.
 */
export function suggestAccurateItems(
  productName: string,
  color: string,
  items: AccurateItem[],
  opts: { siblingCodes?: string[]; max?: number } = {}
): SuggestedItem[] {
  const prod = new Set(tokens(productName));
  const colorTokens = tokens(color);
  const colorWords = new Set(colorTokens.flatMap((w) => COLOR_ALIAS[w] ?? [w]));
  const taken = new Set(opts.siblingCodes ?? []);
  const families = new Set([...taken].filter((c) => c && c !== '-').map((c) => c.split('-')[0]));
  const scored: { item: SuggestedItem; score: number }[] = [];
  for (const item of items) {
    // Kode yang sudah dipakai warna lain di produk ini bukan jawabannya.
    if (taken.has(item.no) || ACCESSORY.test(item.name.toUpperCase())) continue;
    const it = tokens(item.name);
    const set = new Set(it);
    const shared = [...prod].filter((t) => set.has(t));
    if (!shared.length) continue;
    const extraModel = it.filter((t) => isModelWord(t) && !prod.has(t) && !colorWords.has(t)).length;
    // Warna sama = SEMUA kata warnanya ada ("Ice Blue" bukan "Stone Blue", "Olive Green" bukan "Cypress Grn").
    const fullColor = colorTokens.length > 0 && colorTokens.every((w) => (COLOR_ALIAS[w] ?? [w]).some((a) => set.has(a)));
    const partColor = [...colorWords].some((w) => set.has(w));
    const score =
      shared.length * 2 +
      shared.filter(isModelWord).length -
      extraModel * 2 +
      (fullColor ? 3 : partColor ? 1 : 0) +
      (families.has(item.no.split('-')[0]) ? 2 : 0) -
      (/\dA$/.test(item.no) ? 1 : 0);
    if (score > 2) scored.push({ item: { no: item.no, name: item.name, sameColor: fullColor }, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length)
    .slice(0, opts.max ?? 8)
    .map((s) => s.item);
}

/** Kode toko web (stores/{id}) → nama gudang di Accurate SIM. */
export function defaultWarehouse(storeId: string, code?: string | null): string | null {
  const special: Record<string, string> = {
    lodan: 'Utama',
    'gudang-utama': 'Utama',
    canggu: 'CGU',
    'bose-the-hudson': 'HUD',
    'pascal-hyper-square': 'PHS',
  };
  return special[storeId] ?? (code ? code.toUpperCase() : null);
}
