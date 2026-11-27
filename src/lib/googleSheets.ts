import crypto from 'crypto';
import { billedRepairAmount, displayInvoiceNumber, invoiceDateOf, isCancelledTicket } from '@/lib/serviceBilling';
import { normalizePhone } from '@/lib/phone';
import { PRO_PRODUCT_RE, inferServiceCategory, isTicketPendingPart } from '@/lib/serviceSummaryMetrics';

export const DEFAULT_SERVICE_SPREADSHEET_ID =
  process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '10cKixBp9BbxO1CftQKwqzbMk_A0mTBR-TZhRKAlkQZA';
export const DEFAULT_SERVICE_SHEET_GID = Number(process.env.GOOGLE_SHEETS_GID || 1896170491);
export const DEFAULT_BREVILLE_SPREADSHEET_ID =
  process.env.BREVILLE_SHEETS_SPREADSHEET_ID || '1LEX-uKySE3vetEb5UlzFHaOrAonGVvWVF9SuCAcZ_NM';

const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

const MONTH_TAB_NAMES = ['Jan', 'Feb', 'Mar', 'April', 'May', 'Jun', 'Jul', 'Ags', 'Sept', 'Okt', 'Nov', 'Des'];
const PROTECTED_SUMMARY_TITLES = new Set(['summary service']);

// Row 9 & Row 10 template sesuai Laporan Service Bose Data 2026 (tab Okt26)
export const BOSE_SHEET_SECTION_ROW: string[] = (() => {
  const row = new Array(38).fill('');
  row[0] = 'Admin';
  row[18] = 'Teknisi';
  row[19] = 'Teknisi';
  row[25] = 'Admin';
  return row;
})();

export const BOSE_SHEET_HEADERS: string[] = [
  'No', // A (0)
  'Tanggal Masuk', // B (1)
  'Nama Pelanggan', // C (2)
  'Toko', // D (3)
  'Telepon', // E (4)
  'Kategori Produk (CE/PRO)', // F (5)
  'Jenis Produk', // G (6)
  'Nama Produk', // H (7)
  'Kelengkapan', // I (8)
  'Kondisi Barang', // J (9)
  'Qty', // K (10)
  'Nomor Seri', // L (11)
  'Keluhan', // M (12)
  '2x masuk (Yes atau kosongkan jika tidak)', // N (13)
  'DOA (Y)', // O (14)
  'D/LN', // P (15)
  'W/NW', // Q (16)
  'Catatan', // R (17)
  'Kategori waktu selesa', // S (18)
  'Teknisi', // T (19)
  'Keterangan Kerusakan', // U (20)
  'Nomor Part', // V (21)
  'Status', // W (22)
  'Catatan', // X (23)
  'Tanggal Selesai', // Y (24)
  'Harga Material', // Z (25)
  'Catatan', // AA (26)
  'No Invoice', // AB (27)
  'Status', // AC (28)
  'Tulis "Part Kosong" jika ada part yang masih pending', // AD (29)
  'tanngal pengiriman kembali', // AE (30)
  'Region Status', // AF (31)
  'Service Status', // AG (32)
  'Item Status', // AH (33)
  '2nd Status', // AI (34)
  'Pending Status', // AJ (35)
  'Progress Day', // AK (36)
  'Reasons', // AL (37)
];

function getServiceAccountCredentials(): {
  configured: boolean;
  clientEmail: string | null;
  privateKey: string | null;
  source: string | null;
} {
  const candidates = [
    {
      source: 'GOOGLE_SHEETS',
      email: process.env.GOOGLE_SHEETS_CLIENT_EMAIL,
      key: process.env.GOOGLE_SHEETS_PRIVATE_KEY,
    },
    {
      source: 'FIREBASE',
      email: process.env.FIREBASE_CLIENT_EMAIL,
      key: process.env.FIREBASE_PRIVATE_KEY,
    },
    {
      source: 'GA4',
      email: process.env.GA4_CLIENT_EMAIL,
      key: process.env.GA4_PRIVATE_KEY,
    },
  ];
  for (const c of candidates) {
    if (c.email && c.key) {
      return {
        configured: true,
        clientEmail: c.email,
        privateKey: c.key.replace(/\\n/g, '\n'),
        source: c.source,
      };
    }
  }
  return { configured: false, clientEmail: null, privateKey: null, source: null };
}

export function getGoogleSheetsStatus() {
  const creds = getServiceAccountCredentials();
  return {
    configured: creds.configured,
    clientEmail: creds.clientEmail,
    credentialSource: creds.source,
    defaultSpreadsheetId: DEFAULT_SERVICE_SPREADSHEET_ID,
    defaultGid: DEFAULT_SERVICE_SHEET_GID,
  };
}

function base64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getGoogleAccessToken(): Promise<string> {
  const creds = getServiceAccountCredentials();
  if (!creds.configured || !creds.clientEmail || !creds.privateKey) {
    throw new Error('Kredensial Google Service Account belum dikonfigurasi.');
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64Url(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: SHEETS_SCOPE,
      aud: TOKEN_URL,
      exp: now + 3600,
      iat: now,
    })
  );
  const signingInput = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64Url(signer.sign(creds.privateKey));

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${signingInput}.${signature}`,
    }),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Gagal mendapatkan token OAuth Google.');
  }
  return data.access_token;
}

async function sheetsFetch(path: string, accessToken: string, init?: RequestInit) {
  const res = await fetch(`${SHEETS_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const msg = json?.error?.message || `Google Sheets API error (${res.status})`;
    const err: any = new Error(msg);
    err.status = res.status;
    err.googleReason = json?.error?.status;
    throw err;
  }
  return json;
}

export function monthKeyToSheetTabName(monthKey: string): string {
  const parts = monthKey.split('-');
  if (parts.length !== 2) return '';
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!year || month < 1 || month > 12) return '';
  return `${MONTH_TAB_NAMES[month - 1]}'${String(year).slice(-2)}`;
}

const normalizeTabTitle = (title: string) => title.replace(/'/g, '').trim().toLowerCase();

const toDateObj = (val: any): Date | null => {
  if (!val) return null;
  if (typeof val.toDate === 'function') return val.toDate();
  if (typeof val._seconds === 'number') return new Date(val._seconds * 1000);
  if (typeof val.seconds === 'number') return new Date(val.seconds * 1000);
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d;
};

const formatJakartaYMD = (val: any): string => {
  const d = toDateObj(val);
  if (!d) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
};

export const invoiceMonthKeyWIB = (t: any): string | null => {
  const ymd = formatJakartaYMD(invoiceDateOf(t));
  return ymd ? ymd.slice(0, 7) : null;
};

export const createdMonthKeyWIB = (t: any): string | null => {
  const ymd = formatJakartaYMD(t?.createdAt || t?.updatedAt);
  return ymd ? ymd.slice(0, 7) : null;
};

export function ticketMonthKeyWIB(t: any, dateBasis: 'selesai' | 'masuk' = 'masuk'): string | null {
  return dateBasis === 'masuk' ? createdMonthKeyWIB(t) : invoiceMonthKeyWIB(t);
}

const SHEET_STORE_CODE_ALIASES: Record<string, string> = {
  pusat: 'PIK',
  pik: 'PIK',
  'bose-pik': 'PIK',
  'bose-the-hudson': 'HUDSON',
  hudson: 'HUDSON',
  'pascal-hyper-square': 'PASCAL',
  pascal: 'PASCAL',
  lodan: 'LODAN',
};

export function normalizeSheetStoreCode(raw: unknown, storeCodeMap: Record<string, string> = {}): string {
  const key = String(raw || '').trim();
  if (!key) return 'PIK';
  const lower = key.toLowerCase();
  if (SHEET_STORE_CODE_ALIASES[lower]) return SHEET_STORE_CODE_ALIASES[lower];
  const mapped = storeCodeMap[key] || storeCodeMap[lower] || key;
  const mappedLower = mapped.trim().toLowerCase();
  return SHEET_STORE_CODE_ALIASES[mappedLower] || mapped.trim().toUpperCase();
}

export function buildStoreCodeMap(
  docs: Array<{ id: string; data: () => Record<string, any> | undefined }>
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [k, v] of Object.entries(SHEET_STORE_CODE_ALIASES)) {
    map[k] = v;
  }
  for (const d of docs) {
    const data = d.data() || {};
    const idLower = d.id.toLowerCase();
    map[d.id] =
      SHEET_STORE_CODE_ALIASES[idLower] ||
      String(data.shortCode || data.code || d.id).toUpperCase();
  }
  return map;
}

export function inferSheetCategory(t: any): 'BRV' | 'PRO' | 'CE' {
  return inferServiceCategory(t);
}

function inferProductType(productName: string, category: string): string {
  const name = (productName || '').toLowerCase();
  if (category === 'BRV' || category === 'Breville') return 'Espresso / Appliances';
  if (category === 'PRO' || PRO_PRODUCT_RE.test(name)) {
    return 'Professional';
  }
  if (/\b(earbud|ultra open|sport earbud|sleepbud|soundsport free)\b/i.test(name)) return 'Earbuds';
  if (/\b(headphone|quietcomfort|qc\s?\d+|nc\s?700|700|ae2|soundtrue|frames)\b/i.test(name)) return 'Headphones';
  if (/\b(soundbar|tv speaker|cine|lifestyle|solo\s?\d+|bose smart soundbar)\b/i.test(name)) return 'Audio for Video';
  if (/\b(speaker|soundlink|portable|home speaker|bass|wave|flex|max|micro|revolve)\b/i.test(name)) return 'Speakers';
  return '';
}

function collectPartNumbers(t: any): string {
  const tokens = new Set<string>();
  const addFrom = (arr: any) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (typeof item === 'string' && item.trim()) tokens.add(item.trim());
      else if (item?.partNumber) tokens.add(String(item.partNumber).trim());
      else if (item?.sku) tokens.add(String(item.sku).trim());
      else if (item?.name) tokens.add(String(item.name).trim());
    }
  };
  addFrom(t.partApprovedItems);
  addFrom(t.neededSpareparts);
  if (tokens.size === 0 && Array.isArray(t.costDetails)) {
    for (const c of t.costDetails) {
      if (c?.partNumber) tokens.add(String(c.partNumber).trim());
    }
  }
  return Array.from(tokens).join(', ');
}

function formatRowValuesForTicket(
  t: any,
  rowNum: number,
  dataStartRow: number,
  storeCodeMap: Record<string, string>,
  existingRow: string[] = []
): (string | number)[] {
  const preserve = (idx: number, computed: string | number): string | number => {
    if (computed !== '' && computed !== undefined && computed !== null) return computed;
    return existingRow[idx] ?? '';
  };

  const finishedStatuses = [
    'Completed', 'Void', 'Closed', 'Ready to Pickup', 'Ready to Ship',
    'Shipped to Store', 'Arrived at Store', 'Shipped to Customer',
  ];
  const isDone = !isCancelledTicket(t) && finishedStatuses.includes(t.status);
  const isCancelled = isCancelledTicket(t);

  const rawLoc = t.location || t.originStore || t.createdByStoreId || t.storeId || 'PIK';
  const storeCode = normalizeSheetStoreCode(rawLoc, storeCodeMap);
  const phone = t.phone ? normalizePhone(t.phone) : (t.customerPhone ? normalizePhone(t.customerPhone) : '');
  const category = inferSheetCategory(t);
  const sn = t.serialNumber && t.serialNumber !== '-' ? String(t.serialNumber) : (t.snReference?.sn || '-');
  const originCode = t.unitOrigin === 'LN' ? 'LN' : 'D';
  const warrantyCode = t.isWarranty ? 'W' : 'NW';
  const difficultyLabel = typeof t.difficulty === 'number'
    ? (({ 1: 'Gampang', 2: 'Sedang', 3: 'Lama' } as Record<number, string>)[t.difficulty] || String(t.difficulty))
    : '';
  const techName = t.agentName || (t.agentEmail ? String(t.agentEmail).split('@')[0] : '');
  const partNumbers = collectPartNumbers(t);
  const doneDateStr = formatJakartaYMD(invoiceDateOf(t) || (isDone ? t.updatedAt : null));
  const repairAmt = billedRepairAmount(t);
  const cancelFeeAmt = isCancelled ? (Number(t.cancelFee) || 0) : 0;
  const materialAmount = repairAmt > 0 ? repairAmt : (cancelFeeAmt > 0 ? cancelFeeAmt : '');

  const isVoid = !!(t.voidCheck || t.status === 'Void');
  const techStatus = isVoid
    ? 'VOID'
    : t.partDiscontinued
    ? 'PART DISCONTINUED'
    : isDone
    ? 'DONE'
    : isCancelled
    ? 'CANCEL'
    : (t.status || '');

  const adminOutcomeTag = isVoid
    ? 'VOID'
    : t.isExchange
    ? 'REPLACE'
    : t.partDiscontinued
    ? 'PART DISCONTINUED'
    : t.noFaultFound
    ? 'UNIT AMAN'
    : isCancelled
    ? 'CANCEL'
    : isDone
    ? 'REPAIR'
    : '';

  const invNo = displayInvoiceNumber(t);
  const invoiceCell = invNo && invNo !== t.id ? `${t.id} / ${invNo}` : t.id;
  const adminStatus = isVoid ? 'VOID' : isDone ? 'DONE' : isCancelled ? 'CANCEL' : (t.status || '');
  const isPendingPart = !!t.manualPendingPart || (!isDone && !isCancelled && isTicketPendingPart(t));
  const partPendingNote = isPendingPart ? 'Part Kosong' : '';
  const returnShipDate = formatJakartaYMD(t.shippedAt || t.handedOverAt || t.arrivedAtStoreAt);

  const row = new Array(38).fill('');
  row[0] = `=IF(B${rowNum}<>"",COUNTA($B$${dataStartRow}:B${rowNum}),"")`; // A: No
  row[1] = formatJakartaYMD(t.createdAt || t.updatedAt); // B: Tanggal Masuk
  row[2] = t.userName || t.guestName || t.userEmail || 'Tamu'; // C: Nama Pelanggan
  row[3] = storeCode; // D: Toko
  row[4] = phone; // E: Telepon
  row[5] = category; // F: Kategori Produk (CE/PRO)
  row[6] = preserve(6, inferProductType(t.productName || '', category)); // G: Jenis Produk
  row[7] = t.productName || ''; // H: Nama Produk
  row[8] = t.kelengkapan || 'UNIT ONLY'; // I: Kelengkapan
  row[9] = preserve(9, ''); // J: Kondisi Barang (manual sheet edit preserved)
  row[10] = 1; // K: Qty
  row[11] = sn; // L: Nomor Seri
  row[12] = t.issueSummary || t.issue || ''; // M: Keluhan
  row[13] = preserve(13, t.isRepeatEntry ? 'Yes' : ''); // N: 2x masuk
  row[14] = preserve(14, t.isExchange ? 'Y' : ''); // O: DOA (Y)
  row[15] = originCode; // P: D/LN
  row[16] = warrantyCode; // Q: W/NW
  row[17] = preserve(17, ''); // R: Catatan Admin
  row[18] = difficultyLabel; // S: Kategori waktu selesa
  row[19] = techName; // T: Teknisi
  row[20] = t.techNotes || ''; // U: Keterangan Kerusakan
  row[21] = partNumbers; // V: Nomor Part
  row[22] = techStatus; // W: Status Teknisi
  row[23] = preserve(23, ''); // X: Catatan Teknisi
  row[24] = doneDateStr; // Y: Tanggal Selesai
  row[25] = materialAmount !== '' ? materialAmount : preserve(25, ''); // Z: Harga Material
  row[26] = adminOutcomeTag || preserve(26, ''); // AA: Catatan (VOID/REPLACE/CANCEL)
  row[27] = invoiceCell; // AB: No Invoice / Ticket ID
  row[28] = adminStatus; // AC: Status Admin
  // Jika sudah selesai/batal atau manualPendingPart dicabut eksplisit, bersihkan kolom AD agar tidak menyisakan 'Part Kosong' basi.
  row[29] = isPendingPart
    ? partPendingNote
    : (isDone || isCancelled || t.manualPendingPart === false ? '' : preserve(29, '')); // AD: Part Kosong
  row[30] = returnShipDate || preserve(30, ''); // AE: Tanggal pengiriman kembali
  const isPreService = ['Consultation', 'Awaiting Device'].includes(String(t?.status || ''));
  // Formula columns AF..AK sesuai template Summary Service (CE, PRO, dan BRV); Consultation & Awaiting Device dikecualikan
  row[31] = isPreService ? '' : `=IF(F${rowNum}="PRO",IF(P${rowNum}="D","Local PRO",IF(P${rowNum}="LN","Overseas PRO","")),IF(F${rowNum}="CE",IF(P${rowNum}="D","Local CE",IF(P${rowNum}="LN","Overseas CE","")),IF(F${rowNum}="BRV",IF(P${rowNum}="D","Local BRV",IF(P${rowNum}="LN","Overseas BRV","")),"")))`; // AF
  row[32] = isPreService ? '' : `=IF(F${rowNum}="PRO",IF(Q${rowNum}="W","Warranty Pro",IF(Q${rowNum}="NW","Non Warranty Pro","")),IF(F${rowNum}="CE",IF(Q${rowNum}="W","Warranty CE",IF(Q${rowNum}="NW","Non Warranty CE","")),IF(F${rowNum}="BRV",IF(Q${rowNum}="W","Warranty BRV",IF(Q${rowNum}="NW","Non Warranty BRV","")),"")))`; // AG
  row[33] = isPreService ? '' : `=IF(F${rowNum}="PRO",IF(OR(Z${rowNum}="VOID",AA${rowNum}="VOID"),"Void Pro",IF(OR(Z${rowNum}="REPLACE",AA${rowNum}="REPLACE"),"Replace Pro","")),IF(F${rowNum}="CE",IF(OR(Z${rowNum}="VOID",AA${rowNum}="VOID"),"Void CE",IF(OR(Z${rowNum}="REPLACE",AA${rowNum}="REPLACE"),"Replace CE","")),IF(F${rowNum}="BRV",IF(OR(Z${rowNum}="VOID",AA${rowNum}="VOID"),"Void BRV",IF(OR(Z${rowNum}="REPLACE",AA${rowNum}="REPLACE"),"Replace BRV","")),"")))`; // AH
  row[34] = isPreService ? '' : `=IF(UPPER(N${rowNum})="YES",IF(F${rowNum}="PRO","Second Pro",IF(F${rowNum}="CE","Second CE",IF(F${rowNum}="BRV","Second BRV",""))),"")`; // AI: 2nd Status
  row[35] = isPreService ? '' : `=IF(UPPER(AD${rowNum})="PART KOSONG",IF(F${rowNum}="PRO","Pending Part PRO",IF(F${rowNum}="CE","Pending Part CE",IF(F${rowNum}="BRV","Pending Part BRV",""))),"")`; // AJ: Pending Status
  row[36] = `=IF(B${rowNum}="","",IF(Y${rowNum}="","",Y${rowNum}-B${rowNum}+1))`; // AK: Progress Day
  const manualReason = String(t.manualPendingPartNote || '').trim();
  row[37] = manualReason ? manualReason : preserve(37, ''); // AL: Reasons
  return row;
}

function colLetter(indexZeroBased: number): string {
  let n = indexZeroBased + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function escapeSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

export async function syncTicketsToGoogleSheet(params: {
  spreadsheetId?: string;
  sheetTitle?: string;
  gid?: number;
  tickets: any[];
  storeCodeMap?: Record<string, string>;
}): Promise<{
  spreadsheetId: string;
  sheetTitle: string;
  createdTab: boolean;
  updatedCount: number;
  insertedCount: number;
  totalSynced: number;
}> {
  const spreadsheetId = (params.spreadsheetId || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
  const storeCodeMap = params.storeCodeMap || {};
  const accessToken = await getGoogleAccessToken();

  // 1. Ambil metadata sheet untuk mencari tab target atau memastikan tab tersedia.
  const meta = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties`, accessToken);
  const sheets: { sheetId: number; title: string; rowCount: number }[] = (meta.sheets || []).map((s: any) => ({
    sheetId: s.properties?.sheetId,
    title: s.properties?.title,
    rowCount: Number(s.properties?.gridProperties?.rowCount || 2000),
  }));

  let targetTitle = params.sheetTitle?.trim() || '';
  if (!targetTitle && params.gid !== undefined) {
    const byGid = sheets.find(s => s.sheetId === params.gid);
    if (byGid && !PROTECTED_SUMMARY_TITLES.has(byGid.title.trim().toLowerCase())) {
      targetTitle = byGid.title;
    }
  }
  if (!targetTitle) {
    const fallbackDataSheet = sheets.find(s => !PROTECTED_SUMMARY_TITLES.has(s.title.trim().toLowerCase()));
    targetTitle = fallbackDataSheet ? 'Data Service App' : 'Data Service';
  }
  if (PROTECTED_SUMMARY_TITLES.has(targetTitle.trim().toLowerCase())) {
    throw new Error('Tab Summary Service berisi rumus ringkasan dan tidak boleh ditimpa langsung dengan baris tiket.');
  }

  let createdTab = false;
  let targetSheetId: number | undefined;
  let targetRowCount = 2000;
  // Cocokkan persis atau tanpa tanda petik (mis. "Okt'26" vs "Okt26")
  const existingSheet =
    sheets.find(s => s.title === targetTitle) ||
    sheets.find(s => normalizeTabTitle(s.title) === normalizeTabTitle(targetTitle));
  if (existingSheet) {
    targetTitle = existingSheet.title;
    targetSheetId = existingSheet.sheetId;
    targetRowCount = existingSheet.rowCount;
  } else {
    const initialRowCount = Math.max(2000, params.tickets.length + 500);
    const addRes = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [{ addSheet: { properties: { title: targetTitle, gridProperties: { columnCount: 40, rowCount: initialRowCount, frozenRowCount: 10 } } } }],
      }),
    });
    const newSheetId: number | undefined = addRes?.replies?.[0]?.addSheet?.properties?.sheetId;
    targetSheetId = newSheetId;
    targetRowCount = initialRowCount;
    createdTab = true;
    // Tulis row 9 (penanda Admin/Teknisi) & row 10 (header 38 kolom) sesuai template Okt'26.
    await sheetsFetch(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(targetTitle)}!A9:AL10`)}?valueInputOption=USER_ENTERED`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({
          values: [BOSE_SHEET_SECTION_ROW, BOSE_SHEET_HEADERS],
        }),
      }
    );
    if (typeof newSheetId === 'number') {
      const dateColReq = (colIdx: number) => ({
        repeatCell: {
          range: { sheetId: newSheetId, startRowIndex: 10, startColumnIndex: colIdx, endColumnIndex: colIdx + 1 },
          cell: { userEnteredFormat: { numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' } } },
          fields: 'userEnteredFormat.numberFormat',
        },
      });
      await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: { sheetId: newSheetId, startRowIndex: 9, endRowIndex: 10, startColumnIndex: 0, endColumnIndex: 38 },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.94, green: 0.95, blue: 0.97 },
                    textFormat: { bold: true, fontSize: 10 },
                    verticalAlignment: 'MIDDLE',
                  },
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment)',
              },
            },
            dateColReq(1),  // B: Tanggal Masuk
            dateColReq(24), // Y: Tanggal Selesai
            dateColReq(30), // AE: Tanggal pengiriman kembali
            {
              repeatCell: {
                range: { sheetId: newSheetId, startRowIndex: 10, startColumnIndex: 4, endColumnIndex: 5 },
                cell: { userEnteredFormat: { numberFormat: { type: 'TEXT', pattern: '@' } } },
                fields: 'userEnteredFormat.numberFormat',
              },
            },
            {
              repeatCell: {
                range: { sheetId: newSheetId, startRowIndex: 10, startColumnIndex: 25, endColumnIndex: 26 },
                cell: { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '#,##0' } } },
                fields: 'userEnteredFormat.numberFormat',
              },
            },
            {
              repeatCell: {
                range: { sheetId: newSheetId, startRowIndex: 10, startColumnIndex: 36, endColumnIndex: 37 },
                cell: { userEnteredFormat: { numberFormat: { type: 'NUMBER', pattern: '0' } } },
                fields: 'userEnteredFormat.numberFormat',
              },
            },
          ],
        }),
      });
    }
  }

  // 2. Baca sheet target untuk mendeteksi baris header & baris tiket yang sudah ada (kolom AB).
  const readRes = await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(targetTitle)}!A1:AL`)}?valueRenderOption=UNFORMATTED_VALUE`,
    accessToken
  );
  const existingRows: any[][] = readRes.values || [];

  // Deteksi baris header ('Nama Pelanggan' di kolom C / 'Tanggal Masuk' di kolom B).
  let headerRowNum = existingRows.findIndex(r =>
    String(r[1] || '').trim().toLowerCase() === 'tanggal masuk' &&
    String(r[2] || '').trim().toLowerCase() === 'nama pelanggan'
  ) + 1;

  if (headerRowNum <= 0) {
    // Jika sheet benar-benar kosong (belum ada header template), tulis header standar di baris 9-10.
    const startHeader = existingRows.length === 0 ? 9 : existingRows.length + 1;
    await sheetsFetch(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(targetTitle)}!A${startHeader}:AL${startHeader + 1}`)}?valueInputOption=USER_ENTERED`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [BOSE_SHEET_SECTION_ROW, BOSE_SHEET_HEADERS] }),
      }
    );
    headerRowNum = startHeader + 1;
  }

  const dataStartRow = headerRowNum + 1;
  const rowIndexByToken = new Map<string, number>();
  let lastUsedRow = headerRowNum;

  for (let i = dataStartRow - 1; i < existingRows.length; i++) {
    const row = existingRows[i] || [];
    const hasContent = row.some((c: any) => c !== '' && c !== null && c !== undefined);
    if (hasContent) lastUsedRow = i + 1;

    const abVal = String(row[27] || '').trim();
    if (abVal) {
      for (const token of abVal.split(/[\s/|(),]+/).map(x => x.trim()).filter(Boolean)) {
        rowIndexByToken.set(token.toUpperCase(), i + 1);
      }
    }
  }

  // 3. Kelompokkan update in-place vs append baris baru secara kronologis (tiket lama -> baru).
  const sortedTickets = [...params.tickets].sort((a, b) => {
    const ta = toDateObj(a.createdAt || a.updatedAt)?.getTime() || 0;
    const tb = toDateObj(b.createdAt || b.updatedAt)?.getTime() || 0;
    return ta - tb;
  });

  const valueUpdates: { range: string; values: (string | number)[][] }[] = [];
  let nextAppendRow = Math.max(lastUsedRow + 1, dataStartRow);
  let updatedCount = 0;
  let insertedCount = 0;

  for (const t of sortedTickets) {
    const idToken = String(t.id || '').toUpperCase();
    const invToken = String(displayInvoiceNumber(t) || '').toUpperCase();
    const matchedRow = rowIndexByToken.get(idToken) || (invToken ? rowIndexByToken.get(invToken) : undefined);

    if (matchedRow) {
      const existing = (existingRows[matchedRow - 1] || []).map((v: any) => (v == null ? '' : String(v)));
      const rowData = formatRowValuesForTicket(t, matchedRow, dataStartRow, storeCodeMap, existing);
      valueUpdates.push({
        range: `${escapeSheetTitle(targetTitle)}!A${matchedRow}:${colLetter(37)}${matchedRow}`,
        values: [rowData],
      });
      updatedCount++;
    } else {
      const rowNum = nextAppendRow++;
      const rowData = formatRowValuesForTicket(t, rowNum, dataStartRow, storeCodeMap);
      valueUpdates.push({
        range: `${escapeSheetTitle(targetTitle)}!A${rowNum}:${colLetter(37)}${rowNum}`,
        values: [rowData],
      });
      if (idToken) rowIndexByToken.set(idToken, rowNum);
      insertedCount++;
    }
  }

  // Perbesar grid bila jumlah baris baru melebihi rowCount sheet saat ini.
  const requiredRows = nextAppendRow - 1;
  if (typeof targetSheetId === 'number' && requiredRows > targetRowCount) {
    await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [{
          appendDimension: {
            sheetId: targetSheetId,
            dimension: 'ROWS',
            length: requiredRows - targetRowCount + 500,
          },
        }],
      }),
    });
  }

  // Kirim per batch (max ~250 range per request biar payload aman dari limit Google API)
  const CHUNK_SIZE = 200;
  for (let i = 0; i < valueUpdates.length; i += CHUNK_SIZE) {
    await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: valueUpdates.slice(i, i + CHUNK_SIZE),
      }),
    });
  }

  return {
    spreadsheetId,
    sheetTitle: targetTitle,
    createdTab,
    updatedCount,
    insertedCount,
    totalSynced: updatedCount + insertedCount,
  };
}

export interface SummaryServiceRow {
  label: string;
  level: 'primary' | 'sub' | 'footer';
  months: (number | string | null)[]; // 12 items: Jan..Dec
  ytd: number | string | null;
}

export interface SummaryServiceSection {
  category: 'CE' | 'PRO' | 'BRV';
  monthLabels: string[];
  rows: SummaryServiceRow[];
}

export interface SummaryTechnicianRow {
  name: string;
  months: number[];
  total: number;
  isTotal?: boolean;
  isBalance?: boolean;
}

export interface SummaryTechnicianTable {
  title: string;
  monthLabels: string[];
  rows: SummaryTechnicianRow[];
}

export interface SummaryServiceSheetData {
  spreadsheetId: string;
  sheetTitle: string;
  fetchedAt: string;
  monthLabels: string[];
  sections: SummaryServiceSection[];
  overallStats: {
    totalInbound: number | null;
    avgPerMonth: number | null;
    avgPer20Days: number | null;
    targetPerTech: number | null;
    monthlyFinishPct: (string | null)[];
  };
  technicianTables: SummaryTechnicianTable[];
}

const cleanSheetCell = (val: unknown): string | number | null => {
  if (val === undefined || val === null) return null;
  const s = String(val).trim();
  if (!s || /^#(REF|DIV\/0|VALUE|NAME|N\/A)!?$/i.test(s)) return null;
  if (/^-?\d+(,\d{3})*(\.\d+)?$/.test(s)) {
    const num = Number(s.replace(/,/g, ''));
    return Number.isFinite(num) ? num : s;
  }
  return s;
};

const toSheetNumber = (val: unknown): number => {
  const c = cleanSheetCell(val);
  if (typeof c === 'number') return c;
  if (typeof c === 'string') {
    const n = Number(c.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
};

const SUMMARY_PRIMARY_LABELS = new Set([
  'total inbound',
  'service warranty',
  'service non warranty',
  'completed',
]);

const SUMMARY_FOOTER_LABELS = new Set([
  'avg service day (sparepart ready)',
  '% finish',
]);

const BREVILLE_2026_TABS: { monthIdx: number; tab: string }[] = [
  { monthIdx: 0, tab: 'Jan 26' },
  { monthIdx: 1, tab: 'Feb 26' },
  { monthIdx: 2, tab: 'Mar 26' },
  { monthIdx: 3, tab: 'Apr 26' },
  { monthIdx: 4, tab: 'Mei 26' },
  { monthIdx: 5, tab: 'June 26' },
  { monthIdx: 6, tab: 'July 26' },
  { monthIdx: 7, tab: 'August 26' },
  { monthIdx: 8, tab: 'SEPTEMBER 26' },
  { monthIdx: 9, tab: 'OKTOBER 26' },
];

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 0, january: 0, januari: 0,
  feb: 1, february: 1, februari: 1,
  mar: 2, march: 2, maret: 2,
  apr: 3, april: 3,
  may: 4, mei: 4,
  jun: 5, june: 5, juni: 5,
  jul: 6, july: 6, juli: 6,
  aug: 7, august: 7, ags: 7, agustus: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, okt: 9, oktober: 9,
  nov: 10, november: 10,
  dec: 11, december: 11, des: 11, desember: 11,
};

function parseFlexibleSheetDate(raw: unknown, slashOrder: 'MMDD' | 'DDMM' = 'MMDD'): Date | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  // YYYY-MM-DD
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return isNaN(d.getTime()) ? null : d;
  }
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const p1 = Number(slash[1]);
    const p2 = Number(slash[2]);
    const y = Number(slash[3]);
    let month: number;
    let day: number;
    if (slashOrder === 'DDMM') {
      // Bose GSheet memakai format DD/MM/YYYY kecuali bila p2 > 12 (fallback MM/DD)
      if (p2 > 12 && p1 <= 12) {
        month = p1 - 1;
        day = p2;
      } else {
        day = p1;
        month = p2 - 1;
      }
    } else {
      // Breville GSheet memakai format MM/DD/YYYY kecuali bila p1 > 12
      month = p1 > 12 ? p2 - 1 : p1 - 1;
      day = p1 > 12 ? p1 : p2;
    }
    const d = new Date(y, month, day);
    return isNaN(d.getTime()) ? null : d;
  }
  // "5 January 2026", "9-Jan-2026", "9 Jul 2026"
  const named = s.match(/^(\d{1,2})[\s-]+([A-Za-z]+)[\s-]+(\d{4})$/);
  if (named) {
    const mIdx = MONTH_NAME_MAP[named[2].toLowerCase()];
    if (mIdx !== undefined) {
      const d = new Date(Number(named[3]), mIdx, Number(named[1]));
      return isNaN(d.getTime()) ? null : d;
    }
  }
  const fallback = new Date(s);
  return isNaN(fallback.getTime()) ? null : fallback;
}

interface BrevilleMonthAgg {
  inbound: number;
  local: number;
  overseas: number;
  warranty: number;
  replace: number;
  serviceParts: number;
  nonWarranty: number;
  voidCnt: number;
  repairable: number;
  completed: number;
  pendingQueue: number;
  pendingSparepart: number;
  returnCnt: number;
  avgDay: string;
  pctFinish: string;
  techCounts: Record<string, number>;
}

async function fetchBreville2026Stats(accessToken: string): Promise<Map<number, BrevilleMonthAgg>> {
  const result = new Map<number, BrevilleMonthAgg>();
  const ranges = BREVILLE_2026_TABS.map(t => `ranges=${encodeURIComponent(`${escapeSheetTitle(t.tab)}!A10:AE500`)}`).join('&');
  const res = await sheetsFetch(
    `/${encodeURIComponent(DEFAULT_BREVILLE_SPREADSHEET_ID)}/values:batchGet?${ranges}&valueRenderOption=FORMATTED_VALUE`,
    accessToken
  );
  const valueRanges: Array<{ values?: unknown[][] }> = res.valueRanges || [];

  BREVILLE_2026_TABS.forEach((meta, idx) => {
    const rows = valueRanges[idx]?.values || [];
    if (rows.length <= 1) return;
    const header = (rows[0] || []).map(c => String(c || '').trim().toLowerCase());
    const findCol = (needle: string, after = 0) =>
      header.findIndex((h, i) => i >= after && h.includes(needle));

    const colMasuk = findCol('tanggal masuk');
    const colNama = findCol('nama pelanggan');
    const colRepeat = findCol('2x masuk');
    const colRegion = findCol('d/ln');
    const colWarranty = findCol('w/nw');
    const colTeknisi = findCol('teknisi');
    const colTechStatus = findCol('status', Math.max(0, colTeknisi));
    const colSelesai = findCol('tanggal selesai');
    const colAdminNote = findCol('catatan', Math.max(0, colSelesai));
    const colAdminStatus = findCol('status', Math.max(0, colSelesai));
    const colPartPending = findCol('part kosong');

    let inbound = 0;
    let local = 0;
    let overseas = 0;
    let warranty = 0;
    let replace = 0;
    let nonWarranty = 0;
    let voidCnt = 0;
    let completed = 0;
    let pendingQueue = 0;
    let pendingSparepart = 0;
    let returnCnt = 0;
    const daysList: number[] = [];
    const techCounts: Record<string, number> = {};

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const tglMasukRaw = colMasuk >= 0 ? row[colMasuk] : row[1];
      const namaRaw = colNama >= 0 ? row[colNama] : row[2];
      if (!String(tglMasukRaw || '').trim() && !String(namaRaw || '').trim()) continue;
      if (!String(tglMasukRaw || '').trim()) continue;

      inbound++;
      const reg = String(colRegion >= 0 ? row[colRegion] : '').trim().toUpperCase();
      if (reg === 'LN') overseas++;
      else local++;

      const wnw = String(colWarranty >= 0 ? row[colWarranty] : '').trim().toUpperCase();
      const noteUpper = String(colAdminNote >= 0 ? row[colAdminNote] : '').trim().toUpperCase();
      const techStatusUpper = String(colTechStatus >= 0 ? row[colTechStatus] : '').trim().toUpperCase();
      const adminStatusUpper = String(colAdminStatus >= 0 ? row[colAdminStatus] : '').trim().toUpperCase();
      const isVoidRow = noteUpper === 'VOID' || techStatusUpper === 'VOID' || adminStatusUpper === 'VOID';
      const isReplaceRow = noteUpper === 'REPLACE' || techStatusUpper.includes('REPLACE') || adminStatusUpper === 'REPLACE';

      if (wnw === 'W') {
        warranty++;
        if (isReplaceRow) replace++;
      } else {
        nonWarranty++;
        if (isVoidRow) voidCnt++;
      }

      const tglSelesaiRaw = colSelesai >= 0 ? row[colSelesai] : '';
      const hasFinishDate = String(tglSelesaiRaw || '').trim() !== '';
      const isDoneRow = hasFinishDate || adminStatusUpper === 'DONE' || techStatusUpper.startsWith('DONE');
      if (isDoneRow) completed++;

      const partPendingRaw = String(colPartPending >= 0 ? row[colPartPending] : '').trim().toUpperCase();
      if (partPendingRaw.includes('PART KOSONG') || partPendingRaw.includes('PENDING')) {
        pendingSparepart++;
      }

      const repeatRaw = String(colRepeat >= 0 ? row[colRepeat] : '').trim().toUpperCase();
      if (repeatRaw === 'YES') returnCnt++;

      const dIn = parseFlexibleSheetDate(tglMasukRaw);
      const dOut = parseFlexibleSheetDate(tglSelesaiRaw);
      if (dIn && dOut) {
        const diff = Math.round((dOut.getTime() - dIn.getTime()) / 86_400_000) + 1;
        if (diff > 0 && diff < 365) daysList.push(diff);
      }

      const techName = String(colTeknisi >= 0 ? row[colTeknisi] : '').trim().toUpperCase();
      if (techName) {
        const firstWord = techName.split(/\s+/)[0];
        const key = firstWord === 'DUL' ? 'DUL' : firstWord;
        techCounts[key] = (techCounts[key] || 0) + 1;
      }

      if (
        !isDoneRow &&
        !isVoidRow &&
        adminStatusUpper !== 'CANCEL' &&
        adminStatusUpper !== 'CANCELLED' &&
        (!techName || techStatusUpper === 'IN QUEUE' || techStatusUpper.includes('ANTRE'))
      ) {
        pendingQueue++;
      }
    }

    const avgDay = daysList.length > 0
      ? (daysList.reduce((a, b) => a + b, 0) / daysList.length).toFixed(1)
      : '0.0';
    const pctFinish = inbound > 0 ? `${((completed / inbound) * 100).toFixed(1)}%` : '0.0%';

    result.set(meta.monthIdx, {
      inbound,
      local,
      overseas,
      warranty,
      replace,
      serviceParts: Math.max(0, warranty - replace),
      nonWarranty,
      voidCnt,
      repairable: Math.max(0, nonWarranty - voidCnt),
      completed,
      pendingQueue,
      pendingSparepart,
      returnCnt,
      avgDay,
      pctFinish,
      techCounts,
    });
  });

  return result;
}

function classifySummaryRowLevel(rawLabel: string): 'primary' | 'sub' | 'footer' {
  const trimmed = rawLabel.trim().toLowerCase();
  if (SUMMARY_PRIMARY_LABELS.has(trimmed)) return 'primary';
  if (SUMMARY_FOOTER_LABELS.has(trimmed)) return 'footer';
  return 'sub';
}

export async function readSummaryServiceSheet(
  spreadsheetIdInput?: string
): Promise<SummaryServiceSheetData> {
  const spreadsheetId = (spreadsheetIdInput || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
  const accessToken = await getGoogleAccessToken();
  const sheetTitle = 'Summary Service';

  const res = await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(sheetTitle)}!A1:Q90`)}?valueRenderOption=FORMATTED_VALUE`,
    accessToken
  );
  const rows: unknown[][] = (res.values as unknown[][]) || [];

  const sections: SummaryServiceSection[] = [];
  let defaultMonthLabels = [
    'Jan 2026', 'Feb 2026', 'Mar 2026', 'Apr 2026', 'May 2026', 'Jun 2026',
    'Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct 2026', 'Nov 2026', 'Dec 2026',
  ];

  // Parse CE, PRO, BRV sections (each starts with A = 'CE' | 'PRO' | 'BRV' and C..N = months, NOT technician tables)
  for (let i = 0; i < rows.length; i++) {
    const firstCell = String(rows[i]?.[0] || '').trim().toUpperCase();
    const thirdCell = String(rows[i]?.[2] || '').trim().toUpperCase();
    const isTechTableHeader = thirdCell === 'JANUARI';
    if (!isTechTableHeader && (firstCell === 'CE' || firstCell === 'PRO' || firstCell === 'BRV')) {
      const headerRow = rows[i] || [];
      const monthLabels = Array.from({ length: 12 }, (_, m) => String(headerRow[2 + m] || defaultMonthLabels[m]).trim());
      if (firstCell === 'CE') defaultMonthLabels = monthLabels;

      const sectionRows: SummaryServiceRow[] = [];
      for (let r = i + 1; r < rows.length; r++) {
        const rawLabel = String(rows[r]?.[0] || '');
        const trimmed = rawLabel.trim();
        if (!trimmed) break;
        const upper = trimmed.toUpperCase();
        if (upper === 'CE' || upper === 'PRO' || upper === 'BRV') break;

        const months = Array.from({ length: 12 }, (_, m) => cleanSheetCell(rows[r]?.[2 + m]));
        const ytd = cleanSheetCell(rows[r]?.[14]); // Col O
        sectionRows.push({
          label: rawLabel.replace(/^\s+/, (ws) => (ws.length >= 2 ? '  ' : '')).trimEnd(),
          level: classifySummaryRowLevel(trimmed),
          months,
          ytd,
        });
        if (trimmed.toLowerCase() === '% finish') break;
      }

      sections.push({
        category: firstCell as 'CE' | 'PRO' | 'BRV',
        monthLabels,
        rows: sectionRows,
      });
    }
  }

  // Parse overall combined stats rows right below BRV (typically rows 52-55)
  let totalInbound: number | null = null;
  let avgPerMonth: number | null = null;
  let avgPer20Days: number | null = null;
  let targetPerTech: number | null = null;
  let monthlyFinishPct: (string | null)[] = Array(12).fill(null);

  for (let i = 0; i < rows.length; i++) {
    const colP = String(rows[i]?.[15] || '').trim().toLowerCase();
    if (colP === 'total') {
      const v = cleanSheetCell(rows[i]?.[14]);
      totalInbound = typeof v === 'number' ? v : toSheetNumber(v);
    } else if (colP.includes('rata-rata perbulan')) {
      const v = cleanSheetCell(rows[i]?.[14]);
      avgPerMonth = typeof v === 'number' ? v : toSheetNumber(v);
      monthlyFinishPct = Array.from({ length: 12 }, (_, m) => {
        const cell = cleanSheetCell(rows[i]?.[2 + m]);
        return cell != null ? String(cell) : null;
      });
    } else if (colP.includes('dibagi 20 hari')) {
      const v = cleanSheetCell(rows[i]?.[14]);
      avgPer20Days = typeof v === 'number' ? v : toSheetNumber(v);
    } else if (colP.includes('teknisi')) {
      const v = cleanSheetCell(rows[i]?.[14]);
      targetPerTech = typeof v === 'number' ? v : toSheetNumber(v);
    }
  }

  // Parse Technician tables ("TEKNISI" for CE & PRO, and "BRV" header for BRV technicians)
  const technicianTables: SummaryTechnicianTable[] = [];
  for (let i = 0; i < rows.length; i++) {
    const colA = String(rows[i]?.[0] || '').trim().toUpperCase();
    const colC = String(rows[i]?.[2] || '').trim().toUpperCase();
    const isTechHeader = (colA === 'TEKNISI' || colA === 'BRV') && colC === 'JANUARI';
    if (!isTechHeader) continue;

    const prevTitle = i > 0 ? String(rows[i - 1]?.[0] || '').trim() : '';
    const title = colA === 'TEKNISI'
      ? (prevTitle || 'Total yang diservice oleh teknisi CE & PRO')
      : 'Teknisi BRV';
    const monthLabels = Array.from({ length: 12 }, (_, m) => String(rows[i]?.[2 + m] || '').trim());
    const tRows: SummaryTechnicianRow[] = [];

    for (let r = i + 1; r < rows.length; r++) {
      const name = String(rows[r]?.[0] || '').trim();
      if (!name) break;
      const lower = name.toLowerCase();
      const months = Array.from({ length: 12 }, (_, m) => toSheetNumber(rows[r]?.[2 + m]));
      const totalCell = cleanSheetCell(rows[r]?.[14]);
      const total = totalCell !== null ? toSheetNumber(totalCell) : months.reduce((s, n) => s + n, 0);
      tRows.push({
        name,
        months,
        total,
        isTotal: lower === 'total inbound',
        isBalance: lower === 'balance',
      });
    }

    technicianTables.push({ title, monthLabels, rows: tRows });
  }

  // Merge Jan–Oct 2026 Breville Master Data when Bose Summary Service still shows 0 for BRV
  const brvSection = sections.find(s => s.category === 'BRV');
  if (brvSection) {
    const brvInboundRow = brvSection.rows.find(r => r.label.trim().toLowerCase() === 'total inbound');
    const needsBrvBackfill = brvInboundRow && brvInboundRow.months.slice(0, 10).every(v => !v || Number(v) === 0);
    if (needsBrvBackfill) {
      try {
        const brvAgg = await fetchBreville2026Stats(accessToken);
        if (brvAgg.size > 0) {
          const sumRow = (labelLower: string, getter: (a: BrevilleMonthAgg) => number | string) => {
            const row = brvSection.rows.find(r => r.label.trim().toLowerCase() === labelLower);
            if (!row) return;
            for (const [mIdx, agg] of brvAgg.entries()) {
              row.months[mIdx] = getter(agg);
            }
            if (labelLower === 'avg service day (sparepart ready)') {
              const vals = row.months.map(v => Number(v)).filter(n => Number.isFinite(n) && n > 0);
              row.ytd = vals.length > 0 ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1) : '0.0';
            } else if (labelLower === '% finish') {
              const totRow = brvSection.rows.find(r => r.label.trim().toLowerCase() === 'total inbound');
              const compRow = brvSection.rows.find(r => r.label.trim().toLowerCase() === 'completed');
              const tot = Number(totRow?.ytd || 0);
              const comp = Number(compRow?.ytd || 0);
              row.ytd = tot > 0 ? `${((comp / tot) * 100).toFixed(1)}%` : '0.0%';
            } else {
              row.ytd = row.months.reduce<number>((s, v) => s + (typeof v === 'number' ? v : toSheetNumber(v)), 0);
            }
          };

          sumRow('total inbound', a => a.inbound);
          sumRow('- inbound local', a => a.local);
          sumRow('- inbound overseas', a => a.overseas);
          sumRow('service warranty', a => a.warranty);
          sumRow('- replace', a => a.replace);
          sumRow('- service parts', a => a.serviceParts);
          sumRow('service non warranty', a => a.nonWarranty);
          sumRow('- void', a => a.voidCnt);
          sumRow('- repairable', a => a.repairable);
          sumRow('completed', a => a.completed);
          sumRow('pending queue', a => a.pendingQueue);
          sumRow('pending sparepart', a => a.pendingSparepart);
          sumRow('return', a => a.returnCnt);
          sumRow('avg service day (sparepart ready)', a => a.avgDay);
          sumRow('% finish', a => a.pctFinish);

          // Recompute combined overallStats & monthly % finish across CE + PRO + BRV
          const ceIn = sections.find(s => s.category === 'CE')?.rows.find(r => r.label.trim().toLowerCase() === 'total inbound');
          const proIn = sections.find(s => s.category === 'PRO')?.rows.find(r => r.label.trim().toLowerCase() === 'total inbound');
          const brvIn = sections.find(s => s.category === 'BRV')?.rows.find(r => r.label.trim().toLowerCase() === 'total inbound');
          const ceComp = sections.find(s => s.category === 'CE')?.rows.find(r => r.label.trim().toLowerCase() === 'completed');
          const proComp = sections.find(s => s.category === 'PRO')?.rows.find(r => r.label.trim().toLowerCase() === 'completed');
          const brvComp = sections.find(s => s.category === 'BRV')?.rows.find(r => r.label.trim().toLowerCase() === 'completed');

          const monthlyIn = Array.from({ length: 12 }, (_, m) =>
            toSheetNumber(ceIn?.months[m]) + toSheetNumber(proIn?.months[m]) + toSheetNumber(brvIn?.months[m])
          );
          const monthlyCo = Array.from({ length: 12 }, (_, m) =>
            toSheetNumber(ceComp?.months[m]) + toSheetNumber(proComp?.months[m]) + toSheetNumber(brvComp?.months[m])
          );
          monthlyFinishPct = monthlyIn.map((tot, m) => (tot > 0 ? `${((monthlyCo[m] / tot) * 100).toFixed(1)}%` : '0.0%'));
          totalInbound = monthlyIn.reduce((a, b) => a + b, 0);
          const activeMonths = Math.max(1, monthlyIn.filter(n => n > 0).length);
          avgPerMonth = Number((totalInbound / activeMonths).toFixed(2));
          avgPer20Days = Number((avgPerMonth / 20).toFixed(2));
          targetPerTech = Number((avgPer20Days / 5).toFixed(2));

          // Also enrich Teknisi BRV table with Jan–Oct 2026 tech counts
          const brvTechTable = technicianTables.find(t => t.title.toLowerCase().includes('brv'));
          if (brvTechTable) {
            const techNames = new Set(brvTechTable.rows.filter(r => !r.isTotal && !r.isBalance).map(r => r.name.toUpperCase()));
            for (const agg of brvAgg.values()) {
              Object.keys(agg.techCounts).forEach(k => techNames.add(k));
            }
            const existingMap = new Map(brvTechTable.rows.map(r => [r.name.toUpperCase(), r]));
            const mergedTechRows: SummaryTechnicianRow[] = Array.from(techNames).map(name => {
              const existing = existingMap.get(name);
              const months = existing ? [...existing.months] : Array(12).fill(0);
              for (const [mIdx, agg] of brvAgg.entries()) {
                if (months[mIdx] === 0 && agg.techCounts[name]) {
                  months[mIdx] = agg.techCounts[name];
                }
              }
              return { name, months, total: months.reduce((a, b) => a + b, 0) };
            }).sort((a, b) => b.total - a.total);

            const totalMonths = Array.from({ length: 12 }, (_, m) => toSheetNumber(brvIn?.months[m]));
            const assignedMonths = Array.from({ length: 12 }, (_, m) => mergedTechRows.reduce((s, r) => s + r.months[m], 0));
            brvTechTable.rows = [
              ...mergedTechRows,
              { name: 'Total Inbound', months: totalMonths, total: totalMonths.reduce((a, b) => a + b, 0), isTotal: true },
              {
                name: 'Balance',
                months: totalMonths.map((tot, m) => tot - assignedMonths[m]),
                total: totalMonths.reduce((a, b) => a + b, 0) - mergedTechRows.reduce((s, r) => s + r.total, 0),
                isBalance: true,
              },
            ];
          }
        }
      } catch (brvErr) {
        console.warn('Breville 2026 backfill skipped:', brvErr instanceof Error ? brvErr.message : brvErr);
      }
    }
  }

  return {
    spreadsheetId,
    sheetTitle,
    fetchedAt: new Date().toISOString(),
    monthLabels: defaultMonthLabels,
    sections,
    overallStats: {
      totalInbound,
      avgPerMonth,
      avgPer20Days,
      targetPerTech,
      monthlyFinishPct,
    },
    technicianTables,
  };
}

interface BoseTabSpec {
  monthIdx: number;
  monthLabel: string;
  boseTab: string;
  brevilleTab?: string;
  dataStartRow: number;
  catCol: string;
  techCol: string;
  doneCol: string;
  regCol: string;
  srvCol: string;
  itmCol: string;
  secCol: string;
  pendCol: string;
  dayCol: string;
}

const BOSE_2026_TAB_SPECS: BoseTabSpec[] = [
  { monthIdx: 0, monthLabel: 'Jan 2026', boseTab: "Jan'26", brevilleTab: 'Jan 26', dataStartRow: 11, catCol: 'F', techCol: 'S', doneCol: 'X', regCol: 'AE', srvCol: 'AF', itmCol: 'AG', secCol: 'AH', pendCol: 'AI', dayCol: 'AJ' },
  { monthIdx: 1, monthLabel: 'Feb 2026', boseTab: "Feb'26", brevilleTab: 'Feb 26', dataStartRow: 11, catCol: 'G', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 2, monthLabel: 'Mar 2026', boseTab: "Mar'26", brevilleTab: 'Mar 26', dataStartRow: 11, catCol: 'G', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 3, monthLabel: 'Apr 2026', boseTab: "April'26", brevilleTab: 'Apr 26', dataStartRow: 11, catCol: 'G', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 4, monthLabel: 'May 2026', boseTab: "May'26", brevilleTab: 'Mei 26', dataStartRow: 11, catCol: 'G', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 5, monthLabel: 'Jun 2026', boseTab: "Jun'26", brevilleTab: 'June 26', dataStartRow: 7, catCol: 'G', techCol: 'S', doneCol: 'X', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 6, monthLabel: 'Jul 2026', boseTab: "Jul'26", brevilleTab: 'July 26', dataStartRow: 7, catCol: 'G', techCol: 'S', doneCol: 'X', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 7, monthLabel: 'Aug 2026', boseTab: "Ags'26", brevilleTab: 'August 26', dataStartRow: 11, catCol: 'F', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 8, monthLabel: 'Sep 2026', boseTab: "Sept'26", brevilleTab: 'SEPTEMBER 26', dataStartRow: 11, catCol: 'F', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 9, monthLabel: 'Oct 2026', boseTab: "Okt'26", brevilleTab: 'OKTOBER 26', dataStartRow: 11, catCol: 'F', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 10, monthLabel: 'Nov 2026', boseTab: "Nov'26", dataStartRow: 11, catCol: 'F', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
  { monthIdx: 11, monthLabel: 'Dec 2026', boseTab: "Des'26", dataStartRow: 11, catCol: 'F', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ', dayCol: 'AK' },
];

function colLettersToZeroIdx(col: string): number {
  let n = 0;
  for (let i = 0; i < col.length; i++) {
    n = n * 26 + (col.charCodeAt(i) - 64);
  }
  return n - 1;
}

export interface SheetPendingTicket {
  monthLabel: string;
  tabName: string;
  rowNumber?: number;
  partColIndex?: number;
  reasonColIndex?: number;
  catColLetter?: string;
  pendColLetter?: string;
  category: string;
  dateIn: string;
  ticketOrInvoice: string;
  customerName: string;
  productName: string;
  store: string;
  technician: string;
  techStatus: string;
  adminStatus: string;
  pendingPart: string;
  reason: string;
  ageDays: number | null;
}

function parsePendingRowsFromTab(
  rows: unknown[][],
  spec: BoseTabSpec,
  categoryFilter?: 'CE' | 'PRO' | 'BRV'
): SheetPendingTicket[] {
  if (rows.length === 0) return [];
  const headerIdx = rows.findIndex(r =>
    r.some(c => String(c || '').trim().toLowerCase().includes('nama pelanggan'))
  );
  if (headerIdx < 0) return [];
  const header = (rows[headerIdx] || []).map(c => String(c || '').trim().toLowerCase());
  const findCol = (needle: string, after = 0) => header.findIndex((h, i) => i >= after && h.includes(needle));

  const colB = findCol('tanggal masuk');
  const colC = findCol('nama pelanggan');
  const colStore = header.findIndex(h => h === 'toko' || h.includes('drop place'));
  const colCat = colLettersToZeroIdx(spec.catCol);
  const colProd = findCol('nama produk');
  const colTech = colLettersToZeroIdx(spec.techCol);
  const colTechStatus = findCol('status', colTech);
  const colDone = colLettersToZeroIdx(spec.doneCol);
  const colInv = findCol('no invoice');
  const colAdminStatus = findCol('status', Math.max(0, colInv));
  const colPart = findCol('part kosong');
  const colReason = findCol('reasons');
  const colNoteTech = findCol('catatan', Math.max(0, colTech));
  const colComplaint = header.findIndex(h => h.includes('keluhan') || h.includes('keluahan'));
  const colDiag = header.findIndex((h, i) => i > colTech && (h.includes('kerusakan') || h.includes('analisa')));

  const nowMs = Date.now();
  const out: SheetPendingTicket[] = [];

  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const noUrut = String(row[0] || '').trim();
    const dateInRaw = String((colB >= 0 ? row[colB] : row[1]) || '').trim();
    const custRaw = String((colC >= 0 ? row[colC] : row[2]) || '').trim();
    if (!dateInRaw && !custRaw) continue;

    const cat = String(row[colCat] || '').trim().toUpperCase();
    if (categoryFilter && cat !== categoryFilter) continue;
    if (!cat && !dateInRaw) continue;

    const doneVal = String(row[colDone] || '').trim();
    if (doneVal) continue; // Sudah ada tanggal selesai

    const invVal = String((colInv >= 0 ? row[colInv] : '') || '').trim();
    const rawTechStatus = String((colTechStatus >= 0 ? row[colTechStatus] : '') || '').trim();
    const rawAdminStatus = String((colAdminStatus >= 0 ? row[colAdminStatus] : '') || '').trim();
    // Abaikan tiket pre-service (Consultation / Awaiting Device) yang belum dikirim/masuk ke service center
    const preCheck = new Set(['consultation', 'awaiting device']);
    if (preCheck.has(rawTechStatus.toLowerCase()) || preCheck.has(rawAdminStatus.toLowerCase())) {
      continue;
    }

    const dIn = parseFlexibleSheetDate(dateInRaw, 'DDMM');
    const ageDays = dIn ? Math.max(0, Math.floor((nowMs - dIn.getTime()) / 86_400_000)) : null;
    const rawReason = String((colReason >= 0 ? row[colReason] : '') || (colNoteTech >= 0 ? row[colNoteTech] : '') || '').trim();
    const rawDiag = String((colDiag >= 0 ? row[colDiag] : '') || '').trim();
    const rawComplaint = String((colComplaint >= 0 ? row[colComplaint] : '') || '').trim();
    const combinedNote = [rawReason, rawDiag && rawDiag !== '-' ? rawDiag : '', rawComplaint ? `Keluhan: ${rawComplaint}` : '']
      .filter(Boolean)
      .join(' · ');

    out.push({
      monthLabel: spec.monthLabel,
      tabName: spec.boseTab,
      rowNumber: r + 1,
      partColIndex: colPart >= 0 ? colPart : undefined,
      reasonColIndex: colReason >= 0 ? colReason : undefined,
      catColLetter: spec.catCol,
      pendColLetter: spec.pendCol,
      category: cat || '-',
      dateIn: dateInRaw || '-',
      ticketOrInvoice: invVal || (noUrut ? `Sheet #${noUrut} (Baris ${r + 1})` : `Baris ${r + 1}`),
      customerName: custRaw || '-',
      productName: String((colProd >= 0 ? row[colProd] : '') || '').trim() || '-',
      store: String((colStore >= 0 ? row[colStore] : '') || '').trim() || '-',
      technician: String(row[colTech] || '').trim() || 'Belum ditugaskan',
      techStatus: rawTechStatus || 'Belum Selesai (Log Sheet)',
      adminStatus: rawAdminStatus || '-',
      pendingPart: String((colPart >= 0 ? row[colPart] : '') || '').trim(),
      reason: combinedNote,
      ageDays,
    });
  }

  return out;
}

/**
 * Memperbarui sel kolom `Part Kosong` (dan `Reasons` bila ada) secara in-place pada tab historis (< Nov'26)
 * tanpa menyentuh kolom rumus atau baris lain.
 */
export async function syncPendingPartCellsInHistoricalTab(params: {
  spreadsheetId?: string;
  monthKey: string;
  tickets: Array<{
    id: string;
    invoiceNumber?: string;
    userName?: string;
    guestName?: string;
    productName?: string;
    isPending: boolean;
    note?: string;
  }>;
}): Promise<{ sheetTitle: string; updatedCount: number; unmatchedIds: string[] }> {
  const parts = params.monthKey.split('-');
  const mIdx = parts.length === 2 ? Number(parts[1]) - 1 : -1;
  const spec = BOSE_2026_TAB_SPECS.find(s => s.monthIdx === mIdx);
  if (!spec) {
    return { sheetTitle: '', updatedCount: 0, unmatchedIds: params.tickets.map(t => t.id) };
  }

  const spreadsheetId = (params.spreadsheetId || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
  const accessToken = await getGoogleAccessToken();
  const meta = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`, accessToken);
  const titles: string[] = (meta.sheets || []).map((s: { properties?: { title?: string } }) => s.properties?.title || '');
  const matchedTitle =
    titles.find(t => t === spec.boseTab) ||
    titles.find(t => normalizeTabTitle(t) === normalizeTabTitle(spec.boseTab));
  if (!matchedTitle) {
    return { sheetTitle: spec.boseTab, updatedCount: 0, unmatchedIds: params.tickets.map(t => t.id) };
  }

  const readRes = await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(matchedTitle)}!A1:AL2000`)}?valueRenderOption=FORMATTED_VALUE`,
    accessToken
  );
  const rows: unknown[][] = (readRes.values as unknown[][]) || [];
  const headerIdx = rows.findIndex(r => r.some(c => String(c || '').trim().toLowerCase().includes('nama pelanggan')));
  if (headerIdx < 0) {
    return { sheetTitle: matchedTitle, updatedCount: 0, unmatchedIds: params.tickets.map(t => t.id) };
  }

  const header = (rows[headerIdx] || []).map(c => String(c || '').trim().toLowerCase());
  const findCol = (needle: string, after = 0) => header.findIndex((h, i) => i >= after && h.includes(needle));
  const colC = findCol('nama pelanggan');
  const colProd = findCol('nama produk');
  const colInv = findCol('no invoice');
  const colPart = findCol('part kosong');
  const colReason = findCol('reasons');

  if (colPart < 0) {
    return { sheetTitle: matchedTitle, updatedCount: 0, unmatchedIds: params.tickets.map(t => t.id) };
  }

  const norm = (v: unknown) => String(v || '').trim().toLowerCase();
  const normToken = (v: unknown) => String(v || '').replace(/[#\s-]/g, '').toUpperCase();

  const updates: Array<{ range: string; values: string[][] }> = [];
  const unmatchedIds: string[] = [];
  let updatedCount = 0;

  for (const t of params.tickets) {
    const idTok = normToken(t.id);
    const invTok = normToken(t.invoiceNumber);
    const custNorm = norm(t.userName || t.guestName);
    const prodNorm = norm(t.productName);

    let foundRow = -1;
    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const rowInvTok = normToken(colInv >= 0 ? row[colInv] : '');
      if (rowInvTok && ((idTok && rowInvTok.includes(idTok)) || (invTok && rowInvTok.includes(invTok)))) {
        foundRow = r + 1;
        break;
      }
    }

    if (foundRow < 0 && custNorm) {
      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r] || [];
        const rowCust = norm(colC >= 0 ? row[colC] : row[2]);
        const rowProd = norm(colProd >= 0 ? row[colProd] : '');
        if (!rowCust || rowCust !== custNorm) continue;
        if (!prodNorm || !rowProd || rowProd === prodNorm || rowProd.includes(prodNorm) || prodNorm.includes(rowProd)) {
          foundRow = r + 1;
          break;
        }
      }
    }

    if (foundRow < 0) {
      unmatchedIds.push(t.id);
      continue;
    }

    updates.push({
      range: `${escapeSheetTitle(matchedTitle)}!${colLetter(colPart)}${foundRow}`,
      values: [[t.isPending ? 'Part Kosong' : '']],
    });
    if (colReason >= 0 && t.note) {
      updates.push({
        range: `${escapeSheetTitle(matchedTitle)}!${colLetter(colReason)}${foundRow}`,
        values: [[t.note]],
      });
    }
    updatedCount++;
  }

  if (updates.length > 0) {
    await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: updates }),
    });
  }

  return { sheetTitle: matchedTitle, updatedCount, unmatchedIds };
}

export interface DirectSheetPendingTarget {
  tabName: string;
  rowNumber: number;
  partColIndex?: number;
  reasonColIndex?: number;
  catColLetter?: string;
  pendColLetter?: string;
}

/**
 * Menandai / melepas "Part Kosong" langsung berdasarkan nomor baris & tab Google Sheet bulan terkait,
 * termasuk memastikan rumus Pending Status (`pendCol`) terisi bila baris tsb belum memiliki rumus.
 */
export async function updateSheetPendingCellsDirect(params: {
  spreadsheetId?: string;
  targets: DirectSheetPendingTarget[];
  isPending: boolean;
  note?: string;
}): Promise<{ tabs: Array<{ sheetTitle: string; updatedCount: number }> }> {
  if (params.targets.length === 0) return { tabs: [] };
  const spreadsheetId = (params.spreadsheetId || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
  const accessToken = await getGoogleAccessToken();

  const byTab = new Map<string, DirectSheetPendingTarget[]>();
  for (const tgt of params.targets) {
    if (!tgt.tabName || !tgt.rowNumber || tgt.rowNumber < 2) continue;
    const list = byTab.get(tgt.tabName) || [];
    list.push(tgt);
    byTab.set(tgt.tabName, list);
  }

  const updates: Array<{ range: string; values: string[][] }> = [];
  const tabCounts = new Map<string, number>();

  for (const [tabName, list] of byTab.entries()) {
    // Cek header & nilai kolom pendCol saat ini agar tidak menimpa rumus yang sudah ada
    const spec = BOSE_2026_TAB_SPECS.find(s => normalizeTabTitle(s.boseTab) === normalizeTabTitle(tabName));
    const pendCol = list[0]?.pendColLetter || spec?.pendCol || 'AJ';
    const catCol = list[0]?.catColLetter || spec?.catCol || 'F';

    let existingRows: unknown[][] = [];
    try {
      const readRes = await sheetsFetch(
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(tabName)}!A1:AL2000`)}?valueRenderOption=FORMULA`,
        accessToken
      );
      existingRows = (readRes.values as unknown[][]) || [];
    } catch {
      existingRows = [];
    }

    const headerIdx = existingRows.findIndex(r => r.some(c => String(c || '').trim().toLowerCase().includes('nama pelanggan')));
    const header = headerIdx >= 0 ? (existingRows[headerIdx] || []).map(c => String(c || '').trim().toLowerCase()) : [];
    const detectedPartCol = header.findIndex(h => h.includes('part kosong'));
    const detectedReasonCol = header.findIndex(h => h.includes('reasons'));
    const pendColIdx = colLettersToZeroIdx(pendCol);

    for (const tgt of list) {
      const partIdx = typeof tgt.partColIndex === 'number' ? tgt.partColIndex : (detectedPartCol >= 0 ? detectedPartCol : 29);
      const partLetter = colLetter(partIdx);
      updates.push({
        range: `${escapeSheetTitle(tabName)}!${partLetter}${tgt.rowNumber}`,
        values: [[params.isPending ? 'Part Kosong' : '']],
      });

      const reasonIdx = typeof tgt.reasonColIndex === 'number' ? tgt.reasonColIndex : detectedReasonCol;
      if (params.note && reasonIdx >= 0) {
        updates.push({
          range: `${escapeSheetTitle(tabName)}!${colLetter(reasonIdx)}${tgt.rowNumber}`,
          values: [[params.note]],
        });
      }

      // Bila kolom Pending Status (AJ/AI) masih kosong (belum ada rumus di baris tsb), pasangkan rumusnya
      const currentPendCell = String(existingRows[tgt.rowNumber - 1]?.[pendColIdx] || '').trim();
      if (!currentPendCell) {
        updates.push({
          range: `${escapeSheetTitle(tabName)}!${pendCol}${tgt.rowNumber}`,
          values: [[`=IF(UPPER(${partLetter}${tgt.rowNumber})="PART KOSONG",IF(${catCol}${tgt.rowNumber}="PRO","Pending Part PRO",IF(${catCol}${tgt.rowNumber}="CE","Pending Part CE",IF(${catCol}${tgt.rowNumber}="BRV","Pending Part BRV",""))),"")`]],
        });
      }

      tabCounts.set(tabName, (tabCounts.get(tabName) || 0) + 1);
    }
  }

  if (updates.length > 0) {
    await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: updates }),
    });
  }

  return {
    tabs: Array.from(tabCounts.entries()).map(([sheetTitle, updatedCount]) => ({ sheetTitle, updatedCount })),
  };
}

function sanitizeSheetText(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s || s === '#ERROR!') return '';
  if (/^[=+\-@]/.test(s)) return `'${s}`;
  return s;
}

const BRV_HISTORY_TAB = 'BRV History 2026';

function parsePendingRowsFromBrvHistory(
  rows: unknown[][],
  monthLabelFilter?: string
): SheetPendingTicket[] {
  if (rows.length <= 2) return [];
  const nowMs = Date.now();
  const out: SheetPendingTicket[] = [];
  for (let r = 2; r < rows.length; r++) {
    const row = rows[r] || [];
    const mLabel = String(row[38] || '').trim();
    if (monthLabelFilter && mLabel !== monthLabelFilter) continue;
    const dInStr = String(row[1] || '').trim();
    const nama = String(row[2] || '').trim();
    if (!dInStr && !nama) continue;
    const done = String(row[24] || '').trim();
    const aStat = String(row[28] || '').trim().toUpperCase();
    if (done || aStat === 'DONE') continue;
    const dIn = parseFlexibleSheetDate(dInStr);
    out.push({
      monthLabel: mLabel || '-',
      tabName: BRV_HISTORY_TAB,
      rowNumber: r + 1,
      partColIndex: 29,
      reasonColIndex: undefined,
      catColLetter: 'F',
      pendColLetter: 'AJ',
      category: 'BRV',
      dateIn: dInStr || '-',
      ticketOrInvoice: String(row[27] || '').trim() || '-',
      customerName: nama || '-',
      productName: String(row[7] || '').trim() || '-',
      store: String(row[3] || '').trim() || '-',
      technician: String(row[19] || '').trim() || 'Belum ditugaskan',
      techStatus: String(row[22] || '').trim() || '-',
      adminStatus: String(row[28] || '').trim() || '-',
      pendingPart: String(row[29] || '').trim(),
      reason: String(row[23] || row[26] || '').trim(),
      ageDays: dIn ? Math.max(0, Math.floor((nowMs - dIn.getTime()) / 86_400_000)) : null,
    });
  }
  return out;
}

export async function readMonthlyPendingFromSheet(params: {
  monthIdx: number;
  category: 'CE' | 'PRO' | 'BRV';
  spreadsheetId?: string;
}): Promise<SheetPendingTicket[]> {
  const spreadsheetId = (params.spreadsheetId || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
  const spec = BOSE_2026_TAB_SPECS.find(s => s.monthIdx === params.monthIdx);
  if (!spec) return [];

  const accessToken = await getGoogleAccessToken();
  const meta = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`, accessToken);
  const existingTitles = new Set<string>((meta.sheets || []).map((s: { properties?: { title?: string } }) => s.properties?.title || ''));

  if (params.category === 'BRV' && spec.brevilleTab && existingTitles.has(BRV_HISTORY_TAB)) {
    const histRes = await sheetsFetch(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(BRV_HISTORY_TAB)}!A1:AM2000`)}?valueRenderOption=FORMATTED_VALUE`,
      accessToken
    );
    return parsePendingRowsFromBrvHistory((histRes.values as unknown[][]) || [], spec.monthLabel);
  }

  if (existingTitles.has(spec.boseTab)) {
    const res = await sheetsFetch(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(spec.boseTab)}!A1:AL2000`)}?valueRenderOption=FORMATTED_VALUE`,
      accessToken
    );
    const items = parsePendingRowsFromTab((res.values as unknown[][]) || [], spec, params.category);
    if (items.length > 0 || params.category !== 'BRV' || !spec.brevilleTab) {
      return items;
    }
  }

  // Fallback ke spreadsheet Breville bila BRV Jan-Okt belum ada di tab Bose
  if (params.category === 'BRV' && spec.brevilleTab) {
    const brvRes = await sheetsFetch(
      `/${encodeURIComponent(DEFAULT_BREVILLE_SPREADSHEET_ID)}/values/${encodeURIComponent(`${escapeSheetTitle(spec.brevilleTab)}!A10:AE500`)}?valueRenderOption=FORMATTED_VALUE`,
      accessToken
    );
    const rows = (brvRes.values as unknown[][]) || [];
    if (rows.length <= 1) return [];
    const header = (rows[0] || []).map(c => String(c || '').trim().toLowerCase());
    const findCol = (needle: string, after = 0) => header.findIndex((h, i) => i >= after && h.includes(needle));
    const colMasuk = findCol('tanggal masuk');
    const colNama = findCol('nama pelanggan');
    const colToko = findCol('toko');
    const colProd = findCol('nama produk');
    const colTek = findCol('teknisi');
    const colTStatus = findCol('status', Math.max(0, colTek));
    const colSelesai = findCol('tanggal selesai');
    const colInv = findCol('no invoice');
    const colAStatus = findCol('status', Math.max(0, colInv));
    const colPart = findCol('part kosong');
    const nowMs = Date.now();
    const out: SheetPendingTicket[] = [];
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const dInStr = String(row[colMasuk >= 0 ? colMasuk : 1] || '').trim();
      const nama = String(row[colNama >= 0 ? colNama : 2] || '').trim();
      if (!dInStr && !nama) continue;
      const done = String(row[colSelesai] || '').trim();
      const aStat = String(row[colAStatus] || '').trim().toUpperCase();
      if (done || aStat === 'DONE') continue;
      const dIn = parseFlexibleSheetDate(dInStr);
      out.push({
        monthLabel: spec.monthLabel,
        tabName: spec.brevilleTab,
        category: 'BRV',
        dateIn: dInStr || '-',
        ticketOrInvoice: String(row[colInv] || '').trim() || '-',
        customerName: nama || '-',
        productName: String(row[colProd] || '').trim() || '-',
        store: String(row[colToko] || '').trim() || '-',
        technician: String(row[colTek] || '').trim() || 'Belum ditugaskan',
        techStatus: String(row[colTStatus] || '').trim() || '-',
        adminStatus: String(row[colAStatus] || '').trim() || '-',
        pendingPart: String(row[colPart] || '').trim(),
        reason: '',
        ageDays: dIn ? Math.max(0, Math.floor((nowMs - dIn.getTime()) / 86_400_000)) : null,
      });
    }
    return out;
  }

  return [];
}

/**
 * Memperbarui tab `Pending Detail` dan aturan warna merah `% Finish < 100%` pada `Summary Service`.
 */
export async function refreshSummaryPendingAndFormatting(
  spreadsheetIdInput?: string
): Promise<{ pendingCount: number; pendingSheetGid: number | null }> {
  const spreadsheetId = (spreadsheetIdInput || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
  const accessToken = await getGoogleAccessToken();

  const meta = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties,sheets.conditionalFormats`, accessToken);
  const sheetsList: Array<{ properties: { sheetId: number; title: string }; conditionalFormats?: unknown[] }> = meta.sheets || [];
  const titleSet = new Set(sheetsList.map(s => s.properties.title));

  const activeSpecs = BOSE_2026_TAB_SPECS.filter(s => titleSet.has(s.boseTab));
  const hasBrvHistory = titleSet.has(BRV_HISTORY_TAB);
  let allPending: SheetPendingTicket[] = [];
  if (activeSpecs.length > 0 || hasBrvHistory) {
    const rangeList = activeSpecs.map(s => `ranges=${encodeURIComponent(`${escapeSheetTitle(s.boseTab)}!A1:AL2000`)}`);
    if (hasBrvHistory) {
      rangeList.push(`ranges=${encodeURIComponent(`${escapeSheetTitle(BRV_HISTORY_TAB)}!A1:AM2000`)}`);
    }
    const batch = await sheetsFetch(
      `/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangeList.join('&')}&valueRenderOption=FORMATTED_VALUE`,
      accessToken
    );
    const vRanges: Array<{ values?: unknown[][] }> = batch.valueRanges || [];
    activeSpecs.forEach((spec, idx) => {
      allPending = allPending.concat(parsePendingRowsFromTab(vRanges[idx]?.values || [], spec));
    });
    if (hasBrvHistory) {
      allPending = allPending.concat(parsePendingRowsFromBrvHistory(vRanges[activeSpecs.length]?.values || []));
    }
  }

  // Pastikan tab Pending Detail tersedia
  const pendingTitle = 'Pending Detail';
  let pendingSheetId = sheetsList.find(s => s.properties.title === pendingTitle)?.properties.sheetId ?? null;
  if (pendingSheetId === null) {
    const addRes = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [{ addSheet: { properties: { title: pendingTitle, gridProperties: { rowCount: Math.max(500, allPending.length + 50), columnCount: 14, frozenRowCount: 2 } } } }],
      }),
    });
    pendingSheetId = addRes?.replies?.[0]?.addSheet?.properties?.sheetId ?? null;
  }

  // Tulis ulang isi tab Pending Detail
  await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(pendingTitle)}!A1:M1000`)}:clear`,
    accessToken,
    { method: 'POST', body: '{}' }
  );

  const headerRows: (string | number)[][] = [
    [`DAFTAR TIKET BELUM SELESAI (% FINISH < 100%) — Total: ${allPending.length} Tiket`, '', '', '', '', '', '', '', '', '', '', '', ''],
    ['Bulan', 'Kategori', 'Tanggal Masuk', 'Ticket / No Invoice', 'Nama Pelanggan', 'Nama Produk', 'Cabang / Toko', 'Teknisi', 'Status Teknisi', 'Status Admin', 'Pending Part', 'Alasan / Catatan', 'Umur (Hari)'],
  ];
  const dataRows = allPending.map(p => [
    p.monthLabel,
    p.category,
    p.dateIn,
    p.ticketOrInvoice,
    p.customerName,
    p.productName,
    p.store,
    p.technician,
    p.techStatus,
    p.adminStatus,
    p.pendingPart,
    p.reason,
    p.ageDays ?? '',
  ]);

  await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(pendingTitle)}!A1:M${2 + dataRows.length}`)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [...headerRows, ...dataRows] }),
    }
  );

  // Format header Pending Detail + Conditional Formatting merah di Summary Service + Hyperlink
  const summarySheet = sheetsList.find(s => s.properties.title.trim().toLowerCase() === 'summary service');
  const requests: unknown[] = [];

  if (pendingSheetId !== null) {
    requests.push(
      {
        repeatCell: {
          range: { sheetId: pendingSheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 13 },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.78, green: 0.12, blue: 0.18 },
              textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 11 },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      },
      {
        repeatCell: {
          range: { sheetId: pendingSheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 13 },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.08, green: 0.08, blue: 0.1 },
              textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 10 },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      }
    );
  }

  if (summarySheet) {
    const ssId = summarySheet.properties.sheetId;
    const existingCount = Array.isArray(summarySheet.conditionalFormats) ? summarySheet.conditionalFormats.length : 0;
    for (let idx = existingCount - 1; idx >= 0; idx--) {
      requests.push({ deleteConditionalFormatRule: { sheetId: ssId, index: idx } });
    }

    // Highlight merah % Finish < 100% jika Total Inbound bulan tsb > 0
    const finishFormulaRules = [
      { rowIdx: 16, inboundRow: 3, finishRow: 17 },   // CE % Finish (row 17)
      { rowIdx: 33, inboundRow: 20, finishRow: 34 },  // PRO % Finish (row 34)
      { rowIdx: 50, inboundRow: 37, finishRow: 51 },  // BRV % Finish (row 51)
      { rowIdx: 52, inboundRow: 3, finishRow: 53 },   // Gabungan % Finish (row 53)
    ];

    finishFormulaRules.forEach((rule, idx) => {
      const inboundExpr =
        rule.rowIdx === 52
          ? '(C$3+C$20+C$37)>0'
          : `C$${rule.inboundRow}>0`;
      requests.push({
        addConditionalFormatRule: {
          rule: {
            ranges: [{ sheetId: ssId, startRowIndex: rule.rowIdx, endRowIndex: rule.rowIdx + 1, startColumnIndex: 2, endColumnIndex: 14 }],
            booleanRule: {
              condition: {
                type: 'CUSTOM_FORMULA',
                values: [{ userEnteredValue: `=AND(${inboundExpr},C$${rule.finishRow}<0.9999)` }],
              },
              format: {
                backgroundColor: { red: 0.86, green: 0.15, blue: 0.15 },
                textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true },
              },
            },
          },
          index: idx,
        },
      });
    });

    if (pendingSheetId !== null) {
      await sheetsFetch(
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("'Summary Service'!A56")}?valueInputOption=USER_ENTERED`,
        accessToken,
        {
          method: 'PUT',
          body: JSON.stringify({
            values: [[`=HYPERLINK("#gid=${pendingSheetId}","🔍 Klik untuk lihat ${allPending.length} Tiket Belum 100% (Tab Pending Detail) →")`]],
          }),
        }
      );
    }
  }

  if (requests.length > 0) {
    await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });
  }

  return { pendingCount: allPending.length, pendingSheetGid: pendingSheetId };
}

/**
 * Menyinkronkan data historis Breville (`Jan 26`..`OKTOBER 26`) dari sheet Breville ke tab
 * terpadu `'BRV History 2026'` di sheet Bose, memperbarui rumus BRV & Teknisi pada `Summary Service`,
 * menyalakan highlight merah `% Finish < 100%`, serta memperbarui tab `Pending Detail`.
 */
export async function syncBrevilleHistoryToBoseSheet(params?: {
  spreadsheetId?: string;
  brevilleSpreadsheetId?: string;
}): Promise<{
  insertedByTab: Record<string, number>;
  totalInserted: number;
  pendingCount: number;
}> {
  const spreadsheetId = (params?.spreadsheetId || DEFAULT_SERVICE_SPREADSHEET_ID).trim();
  const brevilleId = (params?.brevilleSpreadsheetId || DEFAULT_BREVILLE_SPREADSHEET_ID).trim();
  const accessToken = await getGoogleAccessToken();

  const meta = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties`, accessToken);
  const sheetMap = new Map<string, { sheetId: number; rowCount: number }>();
  for (const s of (meta.sheets || []) as Array<{ properties?: { sheetId?: number; title?: string; gridProperties?: { rowCount?: number } } }>) {
    if (s.properties?.title) {
      sheetMap.set(s.properties.title, {
        sheetId: Number(s.properties.sheetId),
        rowCount: Number(s.properties.gridProperties?.rowCount || 2000),
      });
    }
  }

  // Pastikan sisa baris BRV uji coba awal di Jan'26 (jika ada) dibersihkan agar tidak ganda
  if (sheetMap.has("Jan'26")) {
    const janTail = await sheetsFetch(
      `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("'Jan''26'!F309:F360")}?valueRenderOption=FORMATTED_VALUE`,
      accessToken
    );
    const tailVals: unknown[][] = (janTail.values as unknown[][]) || [];
    const hasBrvInTail = tailVals.some(r => String(r[0] || '').trim().toUpperCase() === 'BRV');
    if (hasBrvInTail) {
      await sheetsFetch(
        `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent("'Jan''26'!A309:AL360")}:clear`,
        accessToken,
        { method: 'POST', body: '{}' }
      );
    }
  }

  // Pastikan tab 'BRV History 2026' tersedia di sheet Bose
  let brvSheetId = sheetMap.get(BRV_HISTORY_TAB)?.sheetId ?? null;
  if (brvSheetId === null) {
    const addRes = await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [{
          addSheet: {
            properties: {
              title: BRV_HISTORY_TAB,
              gridProperties: { rowCount: 1500, columnCount: 40, frozenRowCount: 2 },
            },
          },
        }],
      }),
    });
    brvSheetId = addRes?.replies?.[0]?.addSheet?.properties?.sheetId ?? null;
  }

  const insertedByTab: Record<string, number> = {};
  const brvTabs = BOSE_2026_TAB_SPECS.filter(s => !!s.brevilleTab);

  // Baca seluruh tab Breville Jan..Okt sekaligus
  const brvRanges = brvTabs.map(s => `ranges=${encodeURIComponent(`${escapeSheetTitle(s.brevilleTab!)}!A10:AE500`)}`).join('&');
  const brvBatch = await sheetsFetch(
    `/${encodeURIComponent(brevilleId)}/values:batchGet?${brvRanges}&valueRenderOption=FORMATTED_VALUE`,
    accessToken
  );
  const brvValueRanges: Array<{ values?: unknown[][] }> = brvBatch.valueRanges || [];

  const allRows: (string | number)[][] = [];
  let rowNum = 3;

  for (let i = 0; i < brvTabs.length; i++) {
    const spec = brvTabs[i];
    const brvRows = brvValueRanges[i]?.values || [];
    if (brvRows.length <= 1) {
      insertedByTab[spec.monthLabel] = 0;
      continue;
    }

    const brvHeader = (brvRows[0] || []).map(c => String(c || '').trim().toLowerCase());
    const brvCol = (needle: string, after = 0) => brvHeader.findIndex((h, idx) => idx >= after && h.includes(needle));
    const sB = brvCol('tanggal masuk');
    const sC = brvCol('nama pelanggan');
    const sToko = brvCol('toko');
    const sTelp = brvCol('telepon');
    const sProd = brvCol('nama produk');
    const sKel = brvCol('kelengkapan');
    const sKond = brvCol('kondisi');
    const sQty = brvCol('qty');
    const sSn = brvCol('nomor seri');
    const sKeluh = brvCol('keluhan');
    const s2x = brvCol('2x masuk');
    const sDoa = brvCol('doa');
    const sDln = brvCol('d/ln');
    const sWnw = brvCol('w/nw');
    const sCatAdm = brvCol('catatan', Math.max(0, sWnw));
    const sTek = brvCol('teknisi');
    const sDiag = brvCol('kerusakan', Math.max(0, sTek));
    const sPart = brvCol('nomor part', Math.max(0, sTek));
    const sTStat = brvCol('status', Math.max(0, sTek));
    const sCatTek = brvCol('catatan', Math.max(0, sTek));
    const sDone = brvCol('tanggal selesai');
    const sHarga = brvCol('harga material');
    const sCatDone = brvCol('catatan', Math.max(0, sDone));
    const sInv = brvCol('no invoice');
    const sAStat = brvCol('status', Math.max(0, sInv));
    const sPartPend = brvCol('part kosong');

    let monthCount = 0;
    for (let r = 1; r < brvRows.length; r++) {
      const src = brvRows[r] || [];
      const dInRaw = String(src[sB >= 0 ? sB : 1] || '').trim();
      const namaRaw = sanitizeSheetText(src[sC >= 0 ? sC : 2]);
      if (!dInRaw || !namaRaw) continue;

      const curRow = rowNum++;
      monthCount++;
      const out = new Array(39).fill('');
      const dInParsed = parseFlexibleSheetDate(dInRaw);
      const dDoneParsed = parseFlexibleSheetDate(sDone >= 0 ? src[sDone] : '');
      const fmtIso = (d: Date | null, raw: unknown) =>
        d
          ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
          : sanitizeSheetText(raw);

      out[0] = `=IF(B${curRow}<>"",COUNTA($B$3:B${curRow}),"")`;
      out[1] = fmtIso(dInParsed, dInRaw);
      out[2] = namaRaw;
      out[3] = sanitizeSheetText(src[sToko]);
      out[4] = sanitizeSheetText(src[sTelp]);
      out[5] = 'BRV';
      out[6] = 'Espresso / Appliances';
      out[7] = sanitizeSheetText(src[sProd]);
      out[8] = sanitizeSheetText(src[sKel]);
      out[9] = sanitizeSheetText(src[sKond]);
      out[10] = Number(src[sQty]) || 1;
      out[11] = sanitizeSheetText(src[sSn]);
      out[12] = sanitizeSheetText(src[sKeluh]);
      out[13] = s2x >= 0 ? sanitizeSheetText(src[s2x]) : '';
      out[14] = sDoa >= 0 ? sanitizeSheetText(src[sDoa]) : '';
      out[15] = (sanitizeSheetText(src[sDln]) || 'D').toUpperCase();
      out[16] = (sanitizeSheetText(src[sWnw]) || 'NW').toUpperCase();
      out[17] = sCatAdm >= 0 ? sanitizeSheetText(src[sCatAdm]) : '';
      out[19] = sanitizeSheetText(src[sTek]);
      out[20] = sDiag >= 0 ? sanitizeSheetText(src[sDiag]) : '';
      out[21] = sPart >= 0 ? sanitizeSheetText(src[sPart]) : '';
      out[22] = sTStat >= 0 ? sanitizeSheetText(src[sTStat]) : '';
      out[23] = sCatTek >= 0 ? sanitizeSheetText(src[sCatTek]) : '';
      out[24] = fmtIso(dDoneParsed, sDone >= 0 ? src[sDone] : '');
      out[25] = sHarga >= 0 ? sanitizeSheetText(src[sHarga]) : '';
      out[26] = sCatDone >= 0 ? sanitizeSheetText(src[sCatDone]) : '';
      out[27] = sInv >= 0 ? sanitizeSheetText(src[sInv]) : '';
      out[28] = sAStat >= 0 ? sanitizeSheetText(src[sAStat]) : '';
      out[29] = sPartPend >= 0 ? sanitizeSheetText(src[sPartPend]) : '';

      // Rumus summary baris BRV History 2026
      out[31] = `=IF(F${curRow}="BRV",IF(P${curRow}="D","Local BRV",IF(P${curRow}="LN","Overseas BRV","")),"")`;
      out[32] = `=IF(F${curRow}="BRV",IF(Q${curRow}="W","Warranty BRV",IF(Q${curRow}="NW","Non Warranty BRV","")),"")`;
      out[33] = `=IF(F${curRow}="BRV",IF(OR(UPPER(Z${curRow})="VOID",UPPER(AA${curRow})="VOID"),"Void BRV",IF(OR(UPPER(Z${curRow})="REPLACE",UPPER(AA${curRow})="REPLACE"),"Replace BRV","")),"")`;
      out[34] = `=IF(UPPER(N${curRow})="YES","Second BRV","")`;
      out[35] = `=IF(UPPER(AD${curRow})="PART KOSONG","Pending Part BRV","")`;
      out[36] = `=IF(B${curRow}="","",IF(Y${curRow}="","",Y${curRow}-B${curRow}+1))`;
      out[37] = spec.brevilleTab || '';
      out[38] = spec.monthLabel;

      allRows.push(out);
    }
    insertedByTab[spec.monthLabel] = monthCount;
  }

  // Clear & tulis ulang tab 'BRV History 2026'
  await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(BRV_HISTORY_TAB)}!A1:AM2000`)}:clear`,
    accessToken,
    { method: 'POST', body: '{}' }
  );

  const brvHeaders: (string | number)[][] = [
    [`RIWAYAT SERVICE BREVILLE (BRV) JAN - OKT 2026 — Total ${allRows.length} Tiket (Sumber: Sheet Breville)`, ...new Array(38).fill('')],
    [
      'No', 'Tanggal Masuk', 'Nama Pelanggan', 'Toko', 'No. Telepon', 'Kategori Produk',
      'Jenis Produk', 'Nama Produk', 'Kelengkapan', 'Kondisi', 'Qty', 'Nomor Seri',
      'Keluhan', '2X Masuk', 'DOA', 'D / LN', 'W / NW', 'Catatan Admin', '',
      'Teknisi', 'Analisa Kerusakan', 'Nomor Part', 'Status Teknisi', 'Catatan Teknisi',
      'Tanggal Selesai', 'Harga Material', 'Catatan Invoice', 'No Invoice', 'Status Admin', 'Part Kosong',
      '', 'Reg Status', 'Srv Status', 'Item Status', 'Second Status', 'Pending Status', 'Progress Day',
      'Asal Tab', 'Periode',
    ],
  ];

  await sheetsFetch(
    `/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${escapeSheetTitle(BRV_HISTORY_TAB)}!A1:AM${2 + allRows.length}`)}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [...brvHeaders, ...allRows] }),
    }
  );

  if (brvSheetId !== null) {
    await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            repeatCell: {
              range: { sheetId: brvSheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 39 },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.72, green: 0.25, blue: 0.04 },
                  textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 11 },
                },
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat)',
            },
          },
          {
            repeatCell: {
              range: { sheetId: brvSheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 39 },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.08, green: 0.08, blue: 0.1 },
                  textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 10 },
                },
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat)',
            },
          },
        ],
      }),
    });
  }

  // Perbarui rumus BRV (Jan-Okt -> 'BRV History 2026'), rumus Nov-Des CE/PRO/BRV (exclude Consultation & Awaiting Device),
  // serta Teknisi BRV (TRI & DUL digabung menjadi TRI / DUL, Herlambang dihapus).
  const hTab = `'${BRV_HISTORY_TAB}'`;
  const brvMatrixUpdate: (string | number)[][] = Array.from({ length: 15 }, () => []);
  const brvTechUpdate: (string | number)[][] = Array.from({ length: 7 }, () => []);

  for (const spec of brvTabs) {
    const m = `"${spec.monthLabel}"`;
    const colL = colLetter(2 + spec.monthIdx);

    brvMatrixUpdate[0].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$F$3:$F$2000,"BRV"),0)`);
    brvMatrixUpdate[1].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$AF$3:$AF$2000,"Local BRV"),0)`);
    brvMatrixUpdate[2].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$AF$3:$AF$2000,"Overseas BRV"),0)`);
    brvMatrixUpdate[3].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$AG$3:$AG$2000,"Warranty BRV"),0)`);
    brvMatrixUpdate[4].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$AH$3:$AH$2000,"Replace BRV"),0)`);
    brvMatrixUpdate[5].push(`=${colL}40-${colL}41`);
    brvMatrixUpdate[6].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$AG$3:$AG$2000,"Non Warranty BRV"),0)`);
    brvMatrixUpdate[7].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$AH$3:$AH$2000,"Void BRV"),0)`);
    brvMatrixUpdate[8].push(`=${colL}43-${colL}44`);
    brvMatrixUpdate[9].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$Y$3:$Y$2000,"<>",${hTab}!$F$3:$F$2000,"BRV"),0)`);
    brvMatrixUpdate[10].push(`=${colL}37-${colL}46`);
    brvMatrixUpdate[11].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$AJ$3:$AJ$2000,"Pending Part BRV"),0)`);
    brvMatrixUpdate[12].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$AI$3:$AI$2000,"Second BRV"),0)`);
    brvMatrixUpdate[13].push(`=IFERROR(AVERAGEIFS(${hTab}!$AK$3:$AK$2000,${hTab}!$AM$3:$AM$2000,${m},${hTab}!$F$3:$F$2000,"BRV",${hTab}!$AK$3:$AK$2000,">0"),0)`);
    brvMatrixUpdate[14].push(`=IFERROR(${colL}46/${colL}37,0)`);

    // Row 74: TRI / DUL (hindari double-count "DUL FITRIANTO" yang mengandung kata "Tri")
    brvTechUpdate[0].push(
      `=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$T$3:$T$2000,"*Tri*",${hTab}!$F$3:$F$2000,"BRV")+COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$T$3:$T$2000,"*Dul*",${hTab}!$F$3:$F$2000,"BRV")-COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$T$3:$T$2000,"*Tri*",${hTab}!$T$3:$T$2000,"*Dul*",${hTab}!$F$3:$F$2000,"BRV"),0)`
    );
    brvTechUpdate[1].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$T$3:$T$2000,"*Leon*",${hTab}!$F$3:$F$2000,"BRV"),0)`);
    brvTechUpdate[2].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$T$3:$T$2000,"*Andika*",${hTab}!$F$3:$F$2000,"BRV"),0)`);
    brvTechUpdate[3].push(`=IFERROR(COUNTIFS(${hTab}!$AM$3:$AM$2000,${m},${hTab}!$F$3:$F$2000,"BRV"),0)`);
    brvTechUpdate[4].push(`=SUM(${colL}74:${colL}76)-${colL}77`);
    brvTechUpdate[5].push('');
    brvTechUpdate[6].push('');
  }

  const buildNovDesSectionRows = (
    catCode: 'CE' | 'PRO' | 'BRV',
    warrantyCase: string,
    itemCase: string,
    baseRow: number
  ): (string | number)[][] => {
    const tabCols: Array<{ tab: string; col: string }> = [
      { tab: "'Nov''26'", col: 'M' },
      { tab: "'Des''26'", col: 'N' },
    ];
    const rowsOut: (string | number)[][] = Array.from({ length: 15 }, () => []);
    for (const { tab, col } of tabCols) {
      const ex = `${tab}!W11:W2000,"<>Consultation",${tab}!W11:W2000,"<>Awaiting Device",${tab}!AC11:AC2000,"<>Consultation",${tab}!AC11:AC2000,"<>Awaiting Device"`;
      rowsOut[0].push(`=IFERROR(COUNTIFS(${tab}!F11:F2000,"${catCode}",${ex}),0)`);
      rowsOut[1].push(`=IFERROR(COUNTIFS(${tab}!AF11:AF2000,"Local ${catCode}",${ex}),0)`);
      rowsOut[2].push(`=IFERROR(COUNTIFS(${tab}!AF11:AF2000,"Overseas ${catCode}",${ex}),0)`);
      rowsOut[3].push(`=IFERROR(COUNTIFS(${tab}!AG11:AG2000,"Warranty ${warrantyCase}",${ex}),0)`);
      rowsOut[4].push(`=IFERROR(COUNTIFS(${tab}!AH11:AH2000,"Replace ${itemCase}",${ex}),0)`);
      rowsOut[5].push(`=${col}${baseRow + 3}-${col}${baseRow + 4}`);
      rowsOut[6].push(`=IFERROR(COUNTIFS(${tab}!AG11:AG2000,"Non Warranty ${warrantyCase}",${ex}),0)`);
      rowsOut[7].push(`=IFERROR(COUNTIFS(${tab}!AH11:AH2000,"Void ${itemCase}",${ex}),0)`);
      rowsOut[8].push(`=${col}${baseRow + 6}-${col}${baseRow + 7}`);
      rowsOut[9].push(`=IFERROR(COUNTIFS(${tab}!Y11:Y2000,"<>",${tab}!F11:F2000,"${catCode}",${ex}),0)`);
      rowsOut[10].push(`=${col}${baseRow}-${col}${baseRow + 9}`);
      rowsOut[11].push(`=IFERROR(COUNTIFS(${tab}!AJ11:AJ2000,"Pending Part ${catCode}",${ex}),0)`);
      rowsOut[12].push(`=IFERROR(COUNTIFS(${tab}!AI11:AI2000,"Second ${itemCase}",${ex}),0)`);
      rowsOut[13].push(`=IFERROR(AVERAGEIFS(${tab}!AK11:AK2000,${tab}!F11:F2000,"${catCode}",${tab}!AK11:AK2000,">0",${ex}),0)`);
      rowsOut[14].push(`=IFERROR(${col}${baseRow + 9}/${col}${baseRow},0)`);
    }
    return rowsOut;
  };

  const ceNovDes = buildNovDesSectionRows('CE', 'CE', 'CE', 3);
  const proNovDes = buildNovDesSectionRows('PRO', 'Pro', 'Pro', 20);
  const brvNovDes = buildNovDesSectionRows('BRV', 'BRV', 'BRV', 37);

  const brvTechLabels = [
    ['TRI / DUL'], ['LEON'], ['ANDIKA'], ['Total Inbound'], ['Balance'], [''], [''],
  ];
  const novEx = `'Nov''26'!W11:W2000,"<>Consultation",'Nov''26'!W11:W2000,"<>Awaiting Device",'Nov''26'!AC11:AC2000,"<>Consultation",'Nov''26'!AC11:AC2000,"<>Awaiting Device"`;
  const desEx = `'Des''26'!W11:W2000,"<>Consultation",'Des''26'!W11:W2000,"<>Awaiting Device",'Des''26'!AC11:AC2000,"<>Consultation",'Des''26'!AC11:AC2000,"<>Awaiting Device"`;
  const brvTechNovDes = [
    [
      `=IFERROR(COUNTIFS('Nov''26'!T11:T2000,"*Tri*",'Nov''26'!F11:F2000,"BRV",${novEx})+COUNTIFS('Nov''26'!T11:T2000,"*Dul*",'Nov''26'!F11:F2000,"BRV",${novEx})-COUNTIFS('Nov''26'!T11:T2000,"*Tri*",'Nov''26'!T11:T2000,"*Dul*",'Nov''26'!F11:F2000,"BRV",${novEx}),0)`,
      `=IFERROR(COUNTIFS('Des''26'!T11:T2000,"*Tri*",'Des''26'!F11:F2000,"BRV",${desEx})+COUNTIFS('Des''26'!T11:T2000,"*Dul*",'Des''26'!F11:F2000,"BRV",${desEx})-COUNTIFS('Des''26'!T11:T2000,"*Tri*",'Des''26'!T11:T2000,"*Dul*",'Des''26'!F11:F2000,"BRV",${desEx}),0)`,
      '=SUM(C74:N74)',
    ],
    [
      `=IFERROR(COUNTIFS('Nov''26'!T11:T2000,"*Leon*",'Nov''26'!F11:F2000,"BRV",${novEx}),0)`,
      `=IFERROR(COUNTIFS('Des''26'!T11:T2000,"*Leon*",'Des''26'!F11:F2000,"BRV",${desEx}),0)`,
      '=SUM(C75:N75)',
    ],
    [
      `=IFERROR(COUNTIFS('Nov''26'!T11:T2000,"*Andika*",'Nov''26'!F11:F2000,"BRV",${novEx}),0)`,
      `=IFERROR(COUNTIFS('Des''26'!T11:T2000,"*Andika*",'Des''26'!F11:F2000,"BRV",${desEx}),0)`,
      '=SUM(C76:N76)',
    ],
    [
      `=IFERROR(COUNTIFS('Nov''26'!F11:F2000,"BRV",${novEx}),0)`,
      `=IFERROR(COUNTIFS('Des''26'!F11:F2000,"BRV",${desEx}),0)`,
      '=SUM(C77:N77)',
    ],
    ['=SUM(M74:M76)-M77', '=SUM(N74:N76)-N77', '=SUM(O74:O76)-O77'],
    ['', '', ''],
    ['', '', ''],
  ];

  await sheetsFetch(`/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: [
        { range: "'Summary Service'!M3:N17", values: ceNovDes },
        { range: "'Summary Service'!M20:N34", values: proNovDes },
        { range: "'Summary Service'!M37:N51", values: brvNovDes },
        { range: "'Summary Service'!C37:L51", values: brvMatrixUpdate },
        { range: "'Summary Service'!A74:A80", values: brvTechLabels },
        { range: "'Summary Service'!C74:L80", values: brvTechUpdate },
        { range: "'Summary Service'!M74:O80", values: brvTechNovDes },
      ],
    }),
  });

  const pendingRes = await refreshSummaryPendingAndFormatting(spreadsheetId);
  return { insertedByTab, totalInserted: allRows.length, pendingCount: pendingRes.pendingCount };
}
