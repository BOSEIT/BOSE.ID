export interface SparepartMasterItem {
  id: string;
  name?: string;
  partNumber?: string;
  brand?: string;
  productId?: string;
  relatedProduct?: string;
  category?: string;
  stock?: number;
  unlimitedStock?: boolean;
  defaultCoaId?: string;
  costPrice?: number;
  price?: number;
  hsCode?: string;
  suggestedQty?: number;
  defaultNote?: string;
}

export interface ServiceProductItem {
  id: string;
  name?: string;
  brand?: string;
  category?: string | null;
  isPartBom?: boolean;
}

export interface BrandItem {
  id: string;
  name: string;
}

export type SparepartPOStatus = 'DRAFT' | 'ORDERED' | 'PARTIAL' | 'RECEIVED' | 'CANCELLED';

export interface POArrivalEntry {
  qty: number;
  date: string; // YYYY-MM-DD
  note?: string;
  receivedBy?: string;
  receivedByUid?: string;
  recordedAt?: string;
}

export interface SparepartPORecord {
  id: string;
  poNumber: string;
  sparepartId: string;
  sku: string;
  sparepartName: string;
  brand: string;
  relatedProductId?: string;
  relatedProduct?: string;
  productCategory?: string;
  requestQty: number;
  unit?: string;
  costPrice: number;
  sellingPrice: number;
  status: SparepartPOStatus;
  requestDate: string; // YYYY-MM-DD or ''
  requestedBy?: string;
  supplier?: string;
  note?: string;
  arrivalQty: number;
  arrivalDate: string; // YYYY-MM-DD or ''
  arrivals?: POArrivalEntry[];
  hsCode?: string;
  stockSynced?: boolean;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
}

export const PO_STATUS_META: Record<
  SparepartPOStatus,
  { label: string; badgeCls: string; dotCls: string }
> = {
  DRAFT: {
    label: 'Draft',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-200',
    dotCls: 'bg-slate-400',
  },
  ORDERED: {
    label: 'Ordered',
    badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',
    dotCls: 'bg-blue-500',
  },
  PARTIAL: {
    label: 'Partial',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    dotCls: 'bg-amber-500 animate-pulse',
  },
  RECEIVED: {
    label: 'Received',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotCls: 'bg-emerald-500',
  },
  CANCELLED: {
    label: 'Cancelled',
    badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
    dotCls: 'bg-rose-500',
  },
};

export function normalizePOStatus(raw?: string | null): SparepartPOStatus {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'APPROVED' || s === 'ORDERED' || s === 'REQUESTED' || s === 'ON ORDER' || s === 'IN TRANSIT') {
    return 'ORDERED';
  }
  if (s === 'PARTIAL' || s === 'SEBAGIAN') return 'PARTIAL';
  if (s === 'RECEIVED' || s === 'DONE' || s === 'DITERIMA' || s === 'COMPLETED') return 'RECEIVED';
  if (s === 'CANCELLED' || s === 'CANCEL' || s === 'BATAL') return 'CANCELLED';
  return 'DRAFT';
}

export function isActivePOStatus(status?: string | null): boolean {
  const norm = normalizePOStatus(status);
  return norm === 'DRAFT' || norm === 'ORDERED' || norm === 'PARTIAL';
}

const MONTHS_SHORT_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, january: 1, januari: 1,
  feb: 2, february: 2, februari: 2,
  mar: 3, march: 3, maret: 3,
  apr: 4, april: 4,
  may: 5, mei: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  aug: 8, august: 8, ags: 8, agu: 8, agustus: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, okt: 10, oktober: 10,
  nov: 11, november: 11,
  dec: 12, december: 12, des: 12, desember: 12,
};

export function formatDateShortID(val?: string | null): string {
  if (!val) return '—';
  const str = String(val).trim();
  if (!str) return '—';
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const monthIdx = parseInt(m[2], 10) - 1;
    return `${m[3]} ${MONTHS_SHORT_ID[monthIdx] || m[2]} ${m[1]}`;
  }
  const d = new Date(str);
  if (isNaN(d.getTime())) return str;
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS_SHORT_ID[d.getMonth()]} ${d.getFullYear()}`;
}

export function parseExcelDateToYMD(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number' && val > 20000 && val < 90000) {
    // Excel serial date (days since 1899-12-30)
    const utcDays = Math.floor(val - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (!s || s === '-' || s === '—') return '';

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) {
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  // "13 Nov 2026" or "13 November 2026"
  m = s.match(/^(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})$/);
  if (m) {
    const month = MONTH_NAME_MAP[m[2].toLowerCase()];
    if (month) {
      return `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    }
  }

  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

/**
 * Generates next PO Number matching YYMM-NNN (e.g. 2611-001) consistent with 2607-001.
 */
export function formatNextPONumber(
  existingPOs: Array<{ poNumber?: string }>,
  now = new Date()
): string {
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const prefix = `${yy}${mm}-`;
  let maxSeq = 0;
  for (const po of existingPOs) {
    const num = String(po.poNumber || '').trim();
    if (num.startsWith(prefix)) {
      const seq = parseInt(num.slice(prefix.length), 10);
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export function sanitizePartDocId(sku: string): string {
  return sku
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
}

/**
 * Splits composite part numbers like "763580-001S / 763580-003S" or
 * "740558-0010 -> 886037-001S (new)" into searchable SKU tokens.
 */
export function parsePartNumberTokens(partNumber?: string | null): string[] {
  if (!partNumber) return [];
  const raw = String(partNumber)
    .replace(/\(new\)|\(old\)|\(lama\)|\(baru\)/gi, ' ')
    .replace(/→|->|\/|,|;|\|/g, ' ');
  return raw
    .split(/\s+/)
    .map(t => t.trim().toUpperCase())
    .filter(t => t.length >= 4);
}

export function matchSparepartRecord<
  T extends { id: string; name?: string; partNumber?: string; brand?: string }
>(sku: string, name: string, spareparts: T[]): T | null {
  const cleanSku = String(sku || '').trim().toUpperCase();
  const cleanName = String(name || '').trim().toLowerCase();

  if (cleanSku) {
    const exact = spareparts.find(
      p => String(p.partNumber || '').trim().toUpperCase() === cleanSku
    );
    if (exact) return exact;

    const tokenHit = spareparts.find(p =>
      parsePartNumberTokens(p.partNumber).includes(cleanSku)
    );
    if (tokenHit) return tokenHit;

    const cleanTokens = parsePartNumberTokens(cleanSku);
    if (cleanTokens.length > 0) {
      const reverseHit = spareparts.find(p => {
        const pTokens = parsePartNumberTokens(p.partNumber);
        return cleanTokens.some(t => pTokens.includes(t));
      });
      if (reverseHit) return reverseHit;
    }
  }

  if (cleanName) {
    const byName = spareparts.find(
      p => String(p.name || '').trim().toLowerCase() === cleanName
    );
    if (byName) return byName;
  }

  return null;
}

const PRODUCT_ALIAS_MAP: Record<string, string[]> = {
  BMA: ['BOSE MUSIC AMPLIFIER', 'MUSIC AMPLIFIER'],
  'SMART ULTRA SOUNDBAR': ['BOSE SMART ULTRA SOUNDBAR', 'SMART ULTRA SOUNDBAR'],
  'SOUNDBAR SMART ULTRA': ['BOSE SMART ULTRA SOUNDBAR', 'SMART ULTRA SOUNDBAR'],
  'SOUNDLINK MAX': ['BOSE SOUNDLINK MAX', 'SOUNDLINK MAX'],
  'HOME 300': ['HOME SPEAKER 300', 'BOSE HOME SPEAKER 300'],
  'HOME 500': ['HOME SPEAKER 500', 'BOSE HOME SPEAKER 500'],
  'BASS 300 / 700': ['BASS MODULE 300 / 700', 'BASS MODULE 700', 'BASS MODULE 300'],
  'BASS 500': ['BOSE BASS MODULE 500', 'BASS MODULE 500'],
  'BASS 700': ['BOSE BASS MODULE 700', 'BASS MODULE 700'],
  'S1 PRO +': ['S1 PRO +', 'S1 PRO+', 'BOSE S1 PRO+'],
  'S1 PRO': ['S1 PRO', 'BOSE S1 PRO'],
  'QC ULTRA': ['BOSE QUIETCOMFORT ULTRA HEADPHONES', 'QUIETCOMFORT ULTRA', 'QC ULTRA HEADPHONES'],
  'QC 45': ['QUIETCOMFORT 45', 'QC45'],
  'QC 35': ['QUIETCOMFORT 35', 'QC35', 'NC700 / QC35'],
};

// Kata kunci lini Bose Professional berdasarkan daftar produk nyata di service_products
const PRO_HINT_RE =
  /\b(s1\s?pro|l1(?:\s?pro)?|f1|t4s?|t8s?|tonematch|b1|b2|sub\s?[12]|ma12|msa\s?12x?|panaray|designmax|freespace|fs\s?360\w*|powershare|power\s?share|ps\s?60[24]|powerspace|powermatch|control\s?space|esp[- ]?00|ex[- ]?\d{3,4}[a-z]?|showmatch|packlite|videobar|vb\s?1|vbs|mb4|mb12|mb24|mb210|amm|ams|amu|iza|ds16\w*|ds40\w*|ds100\w*|dm\s?(?:2|3|5|6|8|10|25)[a-z0-9]*|room\s?match|arena\s?match|edgemax|em\s?(?:90|180)|402|502|802)\b/i;

export function inferProductCategory(
  productName?: string | null,
  brand?: string | null,
  explicitCategory?: string | null
): string {
  const exp = String(explicitCategory || '').trim().toUpperCase();
  if (exp === 'CE' || exp === 'PRO') return exp;
  if (exp === 'BREVILLE' || String(brand || '').trim().toLowerCase() === 'breville') {
    return 'Breville';
  }
  const name = String(productName || '').trim();
  if (!name) return '';
  if (PRO_HINT_RE.test(name)) return 'PRO';
  if (String(brand || '').trim().toLowerCase() === 'bose') return 'CE';
  return '';
}

/**
 * Resolves the effective category (`CE`, `PRO`, `Breville`) using explicit product category,
 * sparepart category, linked product metadata, or smart keyword inference.
 */
export function resolveCategoryFromContext(params: {
  explicitCategory?: string | null;
  product?: { name?: string; brand?: string; category?: string | null } | null;
  sparepart?: { name?: string; brand?: string; category?: string | null; relatedProduct?: string } | null;
  relatedProductName?: string | null;
  brand?: string | null;
}): string {
  const brand = params.brand || params.product?.brand || params.sparepart?.brand || '';
  if (String(brand).trim().toLowerCase() === 'breville') return 'Breville';

  const directExp = String(params.explicitCategory || '').trim().toUpperCase();
  if (directExp === 'CE' || directExp === 'PRO') return directExp;
  if (directExp === 'BREVILLE') return 'Breville';

  if (params.product) {
    const fromProd = inferProductCategory(params.product.name, brand || params.product.brand, params.product.category);
    if (fromProd) return fromProd;
  }

  const spCat = String(params.sparepart?.category || '').trim().toUpperCase();
  if (spCat === 'CE' || spCat === 'PRO') return spCat;

  const targetName =
    params.relatedProductName ||
    params.product?.name ||
    params.sparepart?.relatedProduct ||
    params.sparepart?.name ||
    '';

  return inferProductCategory(targetName, brand, null);
}

export function matchServiceProduct<
  P extends { id: string; name?: string; brand?: string; category?: string | null }
>(
  relatedName: string,
  brandHint: string,
  products: P[]
): { product: P | null; resolvedName: string; category: string } {
  const clean = String(relatedName || '').replace(/\s+/g, ' ').trim();
  if (!clean || clean === '-') {
    return { product: null, resolvedName: '', category: '' };
  }

  const upper = clean.toUpperCase();
  const brandLower = String(brandHint || '').trim().toLowerCase();
  const candidates = brandLower
    ? products.filter(p => String(p.brand || '').trim().toLowerCase() === brandLower)
    : products;
  const pool = candidates.length > 0 ? candidates : products;

  // 1. Exact match
  const exact = pool.find(p => String(p.name || '').trim().toUpperCase() === upper);
  if (exact) {
    return {
      product: exact,
      resolvedName: exact.name || clean,
      category: inferProductCategory(exact.name, exact.brand, exact.category),
    };
  }

  // 2. Alias lookup
  const aliases = PRODUCT_ALIAS_MAP[upper];
  if (aliases) {
    for (const alias of aliases) {
      const hit = pool.find(p => String(p.name || '').trim().toUpperCase() === alias);
      if (hit) {
        return {
          product: hit,
          resolvedName: hit.name || clean,
          category: inferProductCategory(hit.name, hit.brand, hit.category),
        };
      }
    }
  }

  // 3. Normalized substring / contains match
  const stripBose = (s: string) => s.toUpperCase().replace(/\bBOSE\b/g, '').replace(/\s+/g, ' ').trim();
  const normClean = stripBose(clean);
  const partial = pool.find(p => {
    const pNorm = stripBose(String(p.name || ''));
    return pNorm === normClean || (normClean.length >= 5 && pNorm.includes(normClean));
  });
  if (partial) {
    return {
      product: partial,
      resolvedName: partial.name || clean,
      category: inferProductCategory(partial.name, partial.brand, partial.category),
    };
  }

  return {
    product: null,
    resolvedName: clean,
    category: inferProductCategory(clean, brandHint),
  };
}

export interface ParsedPOExcelRow {
  poNumber: string;
  sku: string;
  sparepartName: string;
  brand: string;
  relatedProduct: string;
  productCategory: string;
  requestQty: number;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  status: SparepartPOStatus;
  requestDate: string;
  requestedBy: string;
  supplier: string;
  note: string;
  arrivalQty: number;
  arrivalDate: string;
  hsCode: string;
}

function parseNumberLoose(val: unknown): number {
  if (typeof val === 'number') return isFinite(val) ? val : 0;
  const raw = String(val ?? '').trim().replace(/[^0-9.,-]/g, '');
  if (!raw) return 0;
  let normalized = raw;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw)) {
    normalized = raw.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) {
    normalized = raw.replace(/,/g, '');
  } else if (/^-?\d+,\d+$/.test(raw)) {
    normalized = raw.replace(',', '.');
  }
  const n = Number(normalized);
  return isFinite(n) ? n : 0;
}

/**
 * Parses both:
 * 1) PO Sheet format like 2607-001.xlsx:
 *    - Metadata lines above table ("ARRIVAL DATE: 13 Nov 2026", "PO NUMBER: 2607-001")
 *    - Header row: NO | PART NUMBER | DESCRIPTIONS | QTY | [UNIT] | RELATED PRODUCT | REQ BY
 * 2) Standard flat table export format:
 *    - NO | NO PO | SKU | NAMA PRODUK | RELATED PRODUK | PRODUK KATEGORI | QTY REQUEST | MODAL | HARGA JUAL | STATUS | TANGGAL REQUEST | NOTE | ARRIVAL QTY | ARRIVAL DATE | HS CODE
 */
export function parsePOExcelRows(
  rows: unknown[][],
  opts?: { defaultPoNumber?: string; defaultBrand?: string }
): {
  poNumberFromMeta: string;
  arrivalDateFromMeta: string;
  requestDateFromMeta: string;
  supplierFromMeta: string;
  items: ParsedPOExcelRow[];
} {
  let poNumberFromMeta = opts?.defaultPoNumber || '';
  let arrivalDateFromMeta = '';
  let requestDateFromMeta = '';
  let supplierFromMeta = '';

  // Scan top 10 rows for metadata labels like "ARRIVAL DATE: 13 Nov 2026", "PO NUMBER: 2607-001"
  let headerIdx = -1;
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const row = rows[i] || [];
    const cells = row.map(c => String(c ?? '').trim());
    const joined = cells.filter(Boolean).join(' ').trim();

    if (
      cells.some(c => /^(part number|sku|kode part)$/i.test(c)) &&
      cells.some(c => /^(descriptions?|nama produk|nama item|sparepart)$/i.test(c))
    ) {
      headerIdx = i;
      break;
    }

    for (let j = 0; j < cells.length; j++) {
      const cell = cells[j];
      if (!cell) continue;
      const arrMatch = cell.match(/^arrival\s*date\s*:\s*(.+)$/i);
      if (arrMatch) {
        arrivalDateFromMeta = parseExcelDateToYMD(arrMatch[1]) || arrivalDateFromMeta;
      } else if (/^arrival\s*date\s*:?$/i.test(cell) && cells[j + 1]) {
        arrivalDateFromMeta = parseExcelDateToYMD(cells[j + 1]) || arrivalDateFromMeta;
      }

      const poMatch = cell.match(/^po\s*(?:number|no\.?)\s*:\s*(.+)$/i);
      if (poMatch) {
        poNumberFromMeta = poMatch[1].trim() || poNumberFromMeta;
      } else if (/^po\s*(?:number|no\.?)\s*:?$/i.test(cell) && cells[j + 1]) {
        poNumberFromMeta = cells[j + 1].trim() || poNumberFromMeta;
      }

      const reqMatch = cell.match(/^(?:request|tanggal)\s*date\s*:\s*(.+)$/i);
      if (reqMatch) {
        requestDateFromMeta = parseExcelDateToYMD(reqMatch[1]) || requestDateFromMeta;
      }

      const supMatch = cell.match(/^supplier\s*:\s*(.+)$/i);
      if (supMatch) {
        supplierFromMeta = supMatch[1].trim() || supplierFromMeta;
      }
    }

    if (!poNumberFromMeta && /po\s*number/i.test(joined)) {
      const m = joined.match(/po\s*number\s*:\s*([A-Za-z0-9/_-]+)/i);
      if (m) poNumberFromMeta = m[1].trim();
    }
  }

  if (headerIdx === -1) {
    return {
      poNumberFromMeta,
      arrivalDateFromMeta,
      requestDateFromMeta,
      supplierFromMeta,
      items: [],
    };
  }

  const header = (rows[headerIdx] || []).map(c => String(c ?? '').trim().toLowerCase());
  const findCol = (re: RegExp) => header.findIndex(h => re.test(h));

  const colPo = findCol(/^(no\.?\s*po|po\s*number|number\s*po)$/);
  const colSku = findCol(/^(part\s*number|sku|kode\s*part)$/);
  const colName = findCol(/^(descriptions?|nama\s*produk|nama\s*item|sparepart|nama\s*sparepart)$/);
  const colBrand = findCol(/^brand$/);
  const colRelated = findCol(/related\s*prod|untuk\s*produk/);
  const colCat = findCol(/kategori|category/);
  const colQtyReq = findCol(/^(qty\s*request|qty|jumlah)$/);
  const colModal = findCol(/^(modal|cost|hpp|harga\s*modal)$/);
  const colSell = findCol(/^(harga\s*jual|selling\s*price|price|harga)$/);
  const colStatus = findCol(/^status$/);
  const colReqDate = findCol(/tanggal\s*request|tgl\s*request|request\s*date/);
  const colReqBy = findCol(/req\s*by|requested\s*by|pemohon/);
  const colSupplier = findCol(/^supplier$/);
  const colNote = findCol(/^note|catatan|keterangan$/);
  const colArrQty = findCol(/arrival\s*qty|qty\s*datang/);
  const colArrDate = findCol(/arrival\s*date|tgl\s*datang|tanggal\s*datang/);
  const colHsCode = findCol(/hs\s*code|hscode/);

  // Detect optional unit column right after QTY (like `["QTY", "", "RELATED PRODUCT"]` with `["10", "PCS", "BMA"]`)
  const colUnit =
    colQtyReq !== -1 && header[colQtyReq + 1] === '' ? colQtyReq + 1 : findCol(/^(unit|satuan|uom)$/);

  const items: ParsedPOExcelRow[] = [];

  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const sku = colSku !== -1 ? String(row[colSku] ?? '').replace(/\s+/g, ' ').trim() : '';
    const name = colName !== -1 ? String(row[colName] ?? '').replace(/\s+/g, ' ').trim() : '';
    if (!sku && !name) continue;
    if (/^(total|grand total)/i.test(name) || /^(total|grand total)/i.test(sku)) continue;

    const poNum = (colPo !== -1 ? String(row[colPo] ?? '').trim() : '') || poNumberFromMeta;
    const reqQty = colQtyReq !== -1 ? Math.max(0, Math.round(parseNumberLoose(row[colQtyReq]))) : 0;
    if (reqQty <= 0 && !sku) continue;

    const unit = colUnit !== -1 ? String(row[colUnit] ?? '').trim() : 'PCS';
    const related = colRelated !== -1 ? String(row[colRelated] ?? '').replace(/\s+/g, ' ').trim() : '';
    const catRaw = colCat !== -1 ? String(row[colCat] ?? '').trim().toUpperCase() : '';
    const modal = colModal !== -1 ? Math.max(0, parseNumberLoose(row[colModal])) : 0;
    const sell = colSell !== -1 ? Math.max(0, parseNumberLoose(row[colSell])) : 0;
    const reqDate =
      (colReqDate !== -1 ? parseExcelDateToYMD(row[colReqDate]) : '') || requestDateFromMeta;
    const arrDate =
      (colArrDate !== -1 ? parseExcelDateToYMD(row[colArrDate]) : '') || arrivalDateFromMeta;
    const reqBy = colReqBy !== -1 ? String(row[colReqBy] ?? '').trim() : '';
    const supplier =
      (colSupplier !== -1 ? String(row[colSupplier] ?? '').trim() : '') || supplierFromMeta;
    const note = colNote !== -1 ? String(row[colNote] ?? '').trim() : '';
    const hsCode = colHsCode !== -1 ? String(row[colHsCode] ?? '').trim() : '';

    let arrQty = colArrQty !== -1 ? Math.max(0, Math.round(parseNumberLoose(row[colArrQty]))) : 0;
    let status: SparepartPOStatus =
      colStatus !== -1 ? normalizePOStatus(String(row[colStatus] ?? '')) : 'DRAFT';

    // If sheet has ARRIVAL DATE in metadata (e.g. 2607-001.xlsx) and no explicit ARRIVAL QTY column,
    // treat all requested qty as arrived on that arrival date!
    if (colArrQty === -1 && arrDate && colStatus === -1) {
      arrQty = reqQty;
      status = 'RECEIVED';
    } else if (colStatus === -1 && arrQty > 0) {
      status = arrQty >= reqQty ? 'RECEIVED' : 'PARTIAL';
    }

    const brand =
      (colBrand !== -1 ? String(row[colBrand] ?? '').trim() : '') ||
      (sku.toUpperCase().startsWith('SP') ? 'Breville' : opts?.defaultBrand || 'Bose');

    items.push({
      poNumber: poNum,
      sku,
      sparepartName: name || sku,
      brand,
      relatedProduct: related === '-' ? '' : related,
      productCategory: catRaw === 'CE' || catRaw === 'PRO' || catRaw === 'BREVILLE' ? (catRaw === 'BREVILLE' ? 'Breville' : catRaw) : '',
      requestQty: Math.max(1, reqQty),
      unit: unit || 'PCS',
      costPrice: modal,
      sellingPrice: sell,
      status,
      requestDate: reqDate,
      requestedBy: reqBy,
      supplier,
      note,
      arrivalQty: arrQty,
      arrivalDate: arrDate,
      hsCode,
    });
  }

  return {
    poNumberFromMeta,
    arrivalDateFromMeta,
    requestDateFromMeta,
    supplierFromMeta,
    items,
  };
}
