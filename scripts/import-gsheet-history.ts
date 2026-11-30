/**
 * Script idempoten untuk mengimpor riwayat tiket servis 2026 dari Google Sheet
 * (`Jan'26`..`Sept'26` + `BRV History 2026`) ke koleksi `tickets` Firestore
 * agar Summary Service Live App memiliki track historis lengkap 2026.
 *
 * Cara pakai:
 *   npx tsx scripts/import-gsheet-history.ts            # dry-run (tidak menulis)
 *   npx tsx scripts/import-gsheet-history.ts --commit   # tulis ke Firestore
 */
import fs from 'fs';
import crypto from 'crypto';
import admin from 'firebase-admin';

// Muat .env.local sebelum akses env
const envText = fs.readFileSync('.env.local', 'utf8');
for (const line of envText.split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) {
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    process.env[m[1]] = val;
  }
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, '\n'),
    }),
  });
}

const db = admin.firestore();
const COMMIT = process.argv.includes('--commit');
const SPREADSHEET_ID =
  process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '10cKixBp9BbxO1CftQKwqzbMk_A0mTBR-TZhRKAlkQZA';

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, januari: 0,
  feb: 1, february: 1, februari: 1,
  mar: 2, march: 2, maret: 2,
  apr: 3, april: 3,
  may: 4, mei: 4,
  jun: 5, june: 5, juni: 5,
  jul: 6, july: 6, juli: 6,
  aug: 7, august: 7, agustus: 7, ags: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, okt: 9, oktober: 9,
  nov: 10, november: 10,
  dec: 11, december: 11, des: 11, desember: 11,
};

function parseSheetDate(raw: unknown, defaultYear = 2026): Date | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  // YYYY-MM-DD
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 2, 0, 0)); // 09:00 WIB
    return isNaN(d.getTime()) ? null : d;
  }
  // DD-Month-YYYY / DD Month YY
  m = s.match(/^(\d{1,2})[-\/\s]([A-Za-z]+)(?:[-\/\s](\d{2,4}))?$/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    const day = Number(m[1]);
    const mon = MONTHS[m[2].toLowerCase()];
    const yr = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : defaultYear;
    const d = new Date(Date.UTC(yr, mon, day, 2, 0, 0));
    return isNaN(d.getTime()) ? null : d;
  }
  // DD/MM/YYYY atau DD-MM-YYYY (format Indonesia)
  m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) {
    const p1 = Number(m[1]);
    const p2 = Number(m[2]);
    const yr = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const day = p2 > 12 ? p2 : p1;
    const mon = (p2 > 12 ? p1 : p2) - 1;
    const d = new Date(Date.UTC(yr, mon, day, 2, 0, 0));
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function toWibYmd(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getAccessToken(): Promise<string> {
  const email =
    process.env.GOOGLE_SHEETS_CLIENT_EMAIL ||
    process.env.FIREBASE_CLIENT_EMAIL ||
    process.env.GA4_CLIENT_EMAIL;
  const key = (
    process.env.GOOGLE_SHEETS_PRIVATE_KEY ||
    process.env.FIREBASE_PRIVATE_KEY ||
    process.env.GA4_PRIVATE_KEY ||
    ''
  ).replace(/\\n/g, '\n');
  if (!email || !key) throw new Error('Google Service Account env not configured');

  const now = Math.floor(Date.now() / 1000);
  const h = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const c = b64url(
    JSON.stringify({
      iss: email,
      scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  );
  const sg = crypto.createSign('RSA-SHA256');
  sg.update(`${h}.${c}`);
  sg.end();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${h}.${c}.${b64url(sg.sign(key))}`,
    }),
  });
  const j = await res.json();
  if (!j.access_token) throw new Error(JSON.stringify(j));
  return j.access_token;
}

function colIdx(col: string): number {
  let n = 0;
  for (let i = 0; i < col.length; i++) n = n * 26 + (col.charCodeAt(i) - 64);
  return n - 1;
}

function normalizePhoneSimple(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

function parseCostTerm(termRaw: string): number {
  let s = termRaw.toLowerCase().trim();
  if (/^\d{1,2}[-\/](\d{1,2}|[a-z]{3,})[-\/]\d{2,4}/.test(s)) return 0;
  if (s.includes('=')) s = s.split('=').pop()!.trim();

  let discPct = 0;
  const dm = s.match(/(?:disc(?:ount)?\s*)?(\d{1,2})\s*%/i);
  if (dm) {
    discPct = Number(dm[1]) || 0;
    s = s.replace(dm[0], ' ');
  }

  let mult = 1;
  const mm = s.match(/(?:\(\s*)?[x*×]\s*(\d+)\s*\)?/i);
  if (mm && Number(mm[1]) >= 2 && Number(mm[1]) <= 20) {
    mult = Number(mm[1]);
    s = s.replace(mm[0], ' ');
  }

  const numMatch = s.match(/(\d+(?:[.,]\d+)?)/g);
  if (!numMatch) return 0;

  let termSum = 0;
  for (const rawNum of numMatch) {
    const normalizedBig = rawNum.replace(/[.,]/g, '');
    let val = 0;
    const tail = s.slice(s.indexOf(rawNum));
    const hasJt = /\b\d+(?:[.,]\d+)?\s*j(?:t|uta)?\b/i.test(s) || /^\d+(?:[.,]\d+)?\s*j/i.test(tail);
    const hasRb = /\b\d+(?:[.,]\d+)?\s*(?:rb|ribu|k)\b/i.test(s) || /^\d+(?:[.,]\d+)?\s*(?:rb|k)/i.test(tail);

    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(rawNum)) {
      const digits = Number(normalizedBig);
      val = digits < 10000 ? digits * 1000 : digits;
    } else if (/^\d+[.,]\d{1,2}$/.test(rawNum)) {
      const f = Number(rawNum.replace(',', '.'));
      val = f * (hasRb ? 1000 : 1_000_000);
    } else {
      const n = Number(normalizedBig);
      if (n === 0) val = 0;
      else if (hasJt && n < 100) val = n * 1_000_000;
      else if (n < 10 && !hasRb) val = n * 1_000_000;
      else if (n < 10000) val = n * 1000;
      else val = n;
    }
    termSum += val;
  }

  let total = termSum * mult;
  if (discPct > 0 && discPct < 100) {
    total = Math.round(total * (1 - discPct / 100));
  }
  return total;
}

function parseCostNumber(raw: string): number {
  const s = String(raw || '').trim();
  if (!s) return 0;
  if (/^\d{1,2}[-\/](?:[a-z]{3,}|\d{1,2})[-\/]\d{2,4}/i.test(s)) return 0;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s) || /^\d+$/.test(s)) {
    const n = Number(s.replace(/[^\d]/g, '')) || 0;
    if (n > 0 && n < 10000) return n * 1000;
    return n;
  }
  const expr = s.replace(/\r?\n/g, ' + ');
  const parts = expr.split(/\s*\+\s*|\s*,\s+(?=[a-z0-9])/i);
  return parts.reduce((sum, p) => sum + parseCostTerm(p), 0);
}

interface TabSpec {
  monthIdx: number;
  tab: string;
  catCol: string;
  techCol: string;
  doneCol: string;
  regCol: string;
  srvCol: string;
  itmCol: string;
  secCol: string;
  pendCol: string;
}

const BOSE_TABS: TabSpec[] = [
  { monthIdx: 0, tab: "Jan'26", catCol: 'F', techCol: 'S', doneCol: 'X', regCol: 'AE', srvCol: 'AF', itmCol: 'AG', secCol: 'AH', pendCol: 'AI' },
  { monthIdx: 1, tab: "Feb'26", catCol: 'G', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ' },
  { monthIdx: 2, tab: "Mar'26", catCol: 'G', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ' },
  { monthIdx: 3, tab: "April'26", catCol: 'G', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ' },
  { monthIdx: 4, tab: "May'26", catCol: 'G', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ' },
  { monthIdx: 5, tab: "Jun'26", catCol: 'G', techCol: 'S', doneCol: 'X', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ' },
  { monthIdx: 6, tab: "Jul'26", catCol: 'G', techCol: 'S', doneCol: 'X', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ' },
  { monthIdx: 7, tab: "Ags'26", catCol: 'F', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ' },
  { monthIdx: 8, tab: "Sept'26", catCol: 'F', techCol: 'T', doneCol: 'Y', regCol: 'AF', srvCol: 'AG', itmCol: 'AH', secCol: 'AI', pendCol: 'AJ' },
];

async function main() {
  const token = await getAccessToken();

  // Muat tiket Firestore yang sudah ada untuk deduplikasi
  const existingSnap = await db.collection('tickets').get();
  const existingIds = new Set<string>();
  const existingInvoices = new Set<string>();
  const existingKeys = new Set<string>(); // month|name|brand
  const existingPhoneKeys = new Set<string>(); // month|phoneLast8|prodFirstWord

  for (const doc of existingSnap.docs) {
    const t = doc.data();
    existingIds.add(doc.id.toUpperCase());
    if (t.invoiceNumber) existingInvoices.add(String(t.invoiceNumber).trim().toUpperCase());
    const dt = t.createdAt?.toDate ? t.createdAt.toDate() : t.updatedAt?.toDate ? t.updatedAt.toDate() : null;
    if (dt) {
      const mo = toWibYmd(dt).slice(0, 7);
      const nm = String(t.userName || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      const br = t.brand === 'Breville' ? 'BRV' : 'BOSE';
      existingKeys.add(`${mo}|${nm}|${br}`);
      const ph = String(t.phone || '').replace(/\D/g, '').slice(-8);
      if (ph.length >= 7) existingPhoneKeys.add(`${mo}|${ph}`);
    }
  }
  console.log(`Existing Firestore tickets: ${existingSnap.size}`);

  const allTabNames = [...BOSE_TABS.map(s => s.tab), 'BRV History 2026'];
  const encRange = (t: string) => encodeURIComponent(`'${t.replace(/'/g, "''")}'!A1:AM1000`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values:batchGet?${allTabNames.map(t => `ranges=${encRange(t)}`).join('&')}&valueRenderOption=FORMATTED_VALUE`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const batchJson = await res.json();
  const valueRanges: Array<{ values?: unknown[][] }> = batchJson.valueRanges || [];

  const toImport: Array<{ docId: string; data: Record<string, unknown> }> = [];
  const stats: Record<string, { total: number; skippedDup: number; skippedInvalid: number; queued: number }> = {};

  // 1. Proses tab Bose Jan..Sept 2026
  for (let i = 0; i < BOSE_TABS.length; i++) {
    const spec = BOSE_TABS[i];
    const rows = valueRanges[i]?.values || [];
    const headerIdx = rows.findIndex(r => r.some(c => String(c || '').toLowerCase().includes('nama pelanggan')));
    if (headerIdx < 0) continue;

    const header = (rows[headerIdx] || []).map(c => String(c || '').trim().toLowerCase());
    const findCol = (needle: string, after = 0) => header.findIndex((h, idx) => idx >= after && h.includes(needle));

    const cDateIn = findCol('tanggal masuk');
    const cName = findCol('nama pelanggan');
    const cStore = header.findIndex(h => h === 'toko' || h.includes('drop place'));
    const cPhone = findCol('telepon');
    const cCat = colIdx(spec.catCol);
    const cProd = findCol('nama produk');
    const cKel = findCol('kelengkapan');
    const cSn = findCol('nomor seri');
    const cIssue = header.findIndex(h => h.includes('keluhan') || h.includes('keluahan'));
    const c2x = findCol('2x masuk');
    const cDoa = findCol('doa');
    const cDln = findCol('d/ln');
    const cWnw = findCol('w/nw');
    const cTech = colIdx(spec.techCol);
    const cDiag = header.findIndex((h, idx) => idx > cTech && (h.includes('kerusakan') || h.includes('analisa')));
    const cTechStatus = findCol('status', Math.max(0, cTech));
    const cDone = colIdx(spec.doneCol);
    const cHarga = findCol('harga material');
    const cCatOutcome = findCol('catatan', Math.max(0, cDone));
    const cInv = findCol('no invoice');
    const cAdminStatus = findCol('status', Math.max(0, cInv));
    const cPartKosong = findCol('part kosong');
    const cReason = findCol('reasons');
    const cReg = colIdx(spec.regCol);
    const cSrv = colIdx(spec.srvCol);
    const cItm = colIdx(spec.itmCol);
    const cSec = colIdx(spec.secCol);
    const cPend = colIdx(spec.pendCol);

    const st = { total: 0, skippedDup: 0, skippedInvalid: 0, queued: 0 };
    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const dateInStr = String(row[cDateIn >= 0 ? cDateIn : 1] || '').trim();
      const custName = String(row[cName >= 0 ? cName : 2] || '').trim();
      if (!dateInStr && !custName) continue;
      st.total++;

      const catRaw = String(row[cCat] || '').trim().toUpperCase();
      if (catRaw === 'BRV') {
        st.skippedInvalid++;
        continue; // BRV diambil dari BRV History 2026
      }

      const dIn = parseSheetDate(dateInStr, 2026);
      if (!dIn) {
        st.skippedInvalid++;
        continue;
      }

      const invRaw = String((cInv >= 0 ? row[cInv] : '') || '').trim();
      const invTokens = invRaw.toUpperCase().split(/[\s/|(),]+/).filter(tok => tok.length >= 4);
      const moKey = toWibYmd(dIn).slice(0, 7);
      const cleanCust = custName.toLowerCase().split('/')[0].replace(/[^a-z0-9]/g, '');
      const nameKey = `${moKey}|${cleanCust}|BOSE`;
      const phLast8 = cPhone >= 0 ? normalizePhoneSimple(String(row[cPhone] || '')).slice(-8) : '';
      const phoneKey = phLast8.length >= 7 ? `${moKey}|${phLast8}` : '';

      if (
        spec.monthIdx >= 7 &&
        (invTokens.some(tok => existingIds.has(tok) || existingInvoices.has(tok)) ||
          existingKeys.has(nameKey) ||
          (phoneKey && existingPhoneKeys.has(phoneKey)) ||
          dIn.getUTCDate() >= 7) // Sejak 7 Ags 2026 semua tiket sudah tercatat langsung di Live App
      ) {
        st.skippedDup++;
        continue;
      }

      const cat: 'CE' | 'PRO' = catRaw === 'PRO' ? 'PRO' : 'CE';
      const doneStr = String(row[cDone] || '').trim();
      const dDone = parseSheetDate(doneStr, 2026);
      const techStat = String((cTechStatus >= 0 ? row[cTechStatus] : '') || '').trim().toUpperCase();
      const adminStat = String((cAdminStatus >= 0 ? row[cAdminStatus] : '') || '').trim().toUpperCase();
      const outcomeTag = String((cCatOutcome >= 0 ? row[cCatOutcome] : '') || '').trim().toUpperCase();
      const regVal = String(row[cReg] || '').toUpperCase();
      const srvVal = String(row[cSrv] || '').toUpperCase();
      const itmVal = String(row[cItm] || '').toUpperCase();
      const secVal = String(row[cSec] || '').toUpperCase();
      const pendVal = String(row[cPend] || '').toUpperCase();
      const partKosongVal = String((cPartKosong >= 0 ? row[cPartKosong] : '') || '').trim();

      // Abaikan Consultation / Awaiting Device jika ada di sheet
      if (['CONSULTATION', 'AWAITING DEVICE'].includes(techStat) || ['CONSULTATION', 'AWAITING DEVICE'].includes(adminStat)) {
        st.skippedInvalid++;
        continue;
      }

      const isVoid =
        outcomeTag.includes('VOID') ||
        adminStat.includes('VOID') ||
        techStat.includes('VOID') ||
        itmVal.includes('VOID');
      const isReplace =
        outcomeTag.includes('REPLACE') ||
        itmVal.includes('REPLACE') ||
        String((cDoa >= 0 ? row[cDoa] : '') || '').trim().toUpperCase() === 'Y';
      const isCancelled =
        adminStat.includes('CANCEL') ||
        techStat.includes('CANCEL') ||
        outcomeTag.includes('CANCEL');
      const isDone =
        !isCancelled &&
        (spec.monthIdx < 7 || // Jan–Jul 2026 sudah 100% selesai di Summary Service
          !!dDone ||
          adminStat.startsWith('DONE') ||
          techStat.startsWith('DONE') ||
          isVoid ||
          isReplace);
      const isPendingPart =
        !isDone &&
        !isCancelled &&
        (partKosongVal.toUpperCase().includes('PART KOSONG') || pendVal.includes('PENDING PART'));

      const status = isCancelled
        ? 'Cancelled'
        : isDone
        ? 'Closed'
        : isPendingPart
        ? 'Waiting Sparepart'
        : 'In Queue';

      const dln = String((cDln >= 0 ? row[cDln] : '') || '').trim().toUpperCase();
      const unitOrigin = dln === 'LN' || regVal.includes('OVERSEAS') ? 'LN' : 'DN';
      const wnw = String((cWnw >= 0 ? row[cWnw] : '') || '').trim().toUpperCase();
      const isWarranty = wnw === 'W' || (srvVal.includes('WARRANTY') && !srvVal.includes('NON WARRANTY'));
      const isRepeatEntry =
        String((c2x >= 0 ? row[c2x] : '') || '').trim().toUpperCase() === 'YES' ||
        secVal.includes('SECOND');
      const isPartDiscontinued =
        outcomeTag.includes('DISCONTINUE') ||
        techStat.includes('DISCONTINUE') ||
        adminStat.includes('DISCONTINUE');

      const productName = String((cProd >= 0 ? row[cProd] : '') || '').trim() || 'Bose Product';
      const techName = String(row[cTech] || '').trim();
      const costNum = parseCostNumber(String((cHarga >= 0 ? row[cHarga] : '') || ''));
      const reasonStr = String((cReason >= 0 ? row[cReason] : '') || '').trim();

      const mm = String(spec.monthIdx + 1).padStart(2, '0');
      const docId = `GS-2026${mm}-${String(r + 1).padStart(4, '0')}`;
      if (existingIds.has(docId)) {
        st.skippedDup++;
        continue;
      }

      const createdTs = admin.firestore.Timestamp.fromDate(dIn);
      const doneTs = dDone ? admin.firestore.Timestamp.fromDate(dDone) : createdTs;

      toImport.push({
        docId,
        data: {
          brand: 'Bose',
          productCategory: cat,
          origin: 'gsheet_import',
          importedFromSheet: true,
          importTab: spec.tab,
          userId: 'GSHEET-IMPORT',
          userName: custName || 'Pelanggan',
          phone: cPhone >= 0 ? normalizePhoneSimple(String(row[cPhone] || '')) : '',
          location: String((cStore >= 0 ? row[cStore] : '') || 'PIK').trim() || 'PIK',
          productName,
          kelengkapan: String((cKel >= 0 ? row[cKel] : '') || '').trim(),
          serialNumber: String((cSn >= 0 ? row[cSn] : '') || '').trim() || '-',
          issueSummary: String((cIssue >= 0 ? row[cIssue] : '') || '').trim(),
          techNotes: String((cDiag >= 0 ? row[cDiag] : '') || '').trim(),
          agentName: techName,
          unitOrigin,
          isWarranty,
          isExchange: isReplace,
          isRepeatEntry,
          voidCheck: isVoid,
          partDiscontinued: isPartDiscontinued,
          isCancelled,
          status,
          ...(isDone ? { costStatus: 'Approved', completedAt: doneTs, closedAt: doneTs } : {}),
          ...(isPendingPart ? { manualPendingPart: true, manualPendingPartNote: reasonStr || 'Part Kosong (GSheet)' } : {}),
          ...(invRaw ? { invoiceNumber: invRaw } : {}),
          ...(costNum > 0 ? { totalCost: costNum, repairCost: costNum } : {}),
          createdAt: createdTs,
          updatedAt: isDone ? doneTs : createdTs,
        },
      });
      existingKeys.add(nameKey);
      st.queued++;
    }
    stats[spec.tab] = st;
  }

  // 2. Proses tab BRV History 2026
  const brvRows = valueRanges[BOSE_TABS.length]?.values || [];
  const brvSt = { total: 0, skippedDup: 0, skippedInvalid: 0, queued: 0 };
  for (let r = 2; r < brvRows.length; r++) {
    const row = brvRows[r] || [];
    const dateInStr = String(row[1] || '').trim();
    const custName = String(row[2] || '').trim();
    if (!dateInStr && !custName) continue;
    brvSt.total++;

    const dIn = parseSheetDate(dateInStr, 2026);
    if (!dIn) {
      brvSt.skippedInvalid++;
      continue;
    }

    const invRaw = String(row[27] || '').trim();
    const invTokens = invRaw.toUpperCase().split(/[\s/|(),]+/).filter(tok => tok.length >= 4);
    const moKey = toWibYmd(dIn).slice(0, 7);
    const cleanCust = custName.toLowerCase().split('/')[0].replace(/[^a-z0-9]/g, '');
    const nameKey = `${moKey}|${cleanCust}|BRV`;
    const phLast8 = normalizePhoneSimple(String(row[4] || '')).slice(-8);
    const phoneKey = phLast8.length >= 7 ? `${moKey}|${phLast8}` : '';

    if (
      dIn.getUTCMonth() >= 7 &&
      (invTokens.some(tok => existingIds.has(tok) || existingInvoices.has(tok)) ||
        existingKeys.has(nameKey) ||
        (phoneKey && existingPhoneKeys.has(phoneKey)) ||
        dIn.getUTCMonth() >= 8)
    ) {
      brvSt.skippedDup++;
      continue;
    }

    const doneStr = String(row[24] || '').trim();
    const dDone = parseSheetDate(doneStr, 2026);
    const techStat = String(row[22] || '').trim().toUpperCase();
    const adminStat = String(row[28] || '').trim().toUpperCase();
    const outcomeTag = String(row[26] || '').trim().toUpperCase();
    const partKosongVal = String(row[29] || '').trim();

    const isVoid = outcomeTag.includes('VOID') || adminStat.includes('VOID') || techStat.includes('VOID');
    const isReplace = outcomeTag.includes('REPLACE') || String(row[14] || '').trim().toUpperCase() === 'Y';
    const isCancelled = adminStat.includes('CANCEL') || techStat.includes('CANCEL') || outcomeTag.includes('CANCEL');
    const isDone = !isCancelled && (!!dDone || adminStat.startsWith('DONE') || techStat.startsWith('DONE') || isVoid || isReplace);
    const isPendingPart = !isDone && !isCancelled && partKosongVal.toUpperCase().includes('PART KOSONG');

    const status = isCancelled
      ? 'Cancelled'
      : isDone
      ? 'Closed'
      : isPendingPart
      ? 'Waiting Sparepart'
      : 'In Queue';

    const docId = `GS-BRV-2026-${String(r + 1).padStart(4, '0')}`;
    if (existingIds.has(docId)) {
      brvSt.skippedDup++;
      continue;
    }

    const createdTs = admin.firestore.Timestamp.fromDate(dIn);
    const doneTs = dDone ? admin.firestore.Timestamp.fromDate(dDone) : createdTs;
    const costNum = parseCostNumber(String(row[25] || ''));

    toImport.push({
      docId,
      data: {
        brand: 'Breville',
        productCategory: 'BRV',
        origin: 'gsheet_import',
        importedFromSheet: true,
        importTab: 'BRV History 2026',
        userId: 'GSHEET-IMPORT',
        userName: custName || 'Pelanggan',
        phone: normalizePhoneSimple(String(row[4] || '')),
        location: String(row[3] || 'PIK').trim() || 'PIK',
        productName: String(row[7] || '').trim() || 'Breville Product',
        kelengkapan: String(row[8] || '').trim(),
        serialNumber: String(row[11] || '').trim() || '-',
        issueSummary: String(row[12] || '').trim(),
        techNotes: String(row[20] || '').trim(),
        agentName: String(row[19] || '').trim(),
        unitOrigin: String(row[15] || '').trim().toUpperCase() === 'LN' ? 'LN' : 'DN',
        isWarranty: String(row[16] || '').trim().toUpperCase() === 'W',
        isExchange: isReplace,
        isRepeatEntry: String(row[13] || '').trim().toUpperCase() === 'YES',
        voidCheck: isVoid,
        isCancelled,
        status,
        ...(isDone ? { costStatus: 'Approved', completedAt: doneTs, closedAt: doneTs } : {}),
        ...(isPendingPart ? { manualPendingPart: true, manualPendingPartNote: 'Part Kosong (GSheet)' } : {}),
        ...(invRaw ? { invoiceNumber: invRaw } : {}),
        ...(costNum > 0 ? { totalCost: costNum, repairCost: costNum } : {}),
        createdAt: createdTs,
        updatedAt: isDone ? doneTs : createdTs,
      },
    });
    existingKeys.add(nameKey);
    brvSt.queued++;
  }
  stats['BRV History 2026'] = brvSt;

  const statusCounts: Record<string, number> = {};
  for (const item of toImport) {
    const k = `${item.data.importTab} | ${item.data.status}`;
    statusCounts[k] = (statusCounts[k] || 0) + 1;
  }
  console.log('Import stats per tab:', JSON.stringify(stats, null, 2));
  console.log('Status breakdown:', JSON.stringify(statusCounts, null, 2));
  if (process.argv.includes('--show-open')) {
    console.log('Open rows:', JSON.stringify(toImport.filter(x => x.data.status !== 'Closed' && x.data.status !== 'Cancelled').map(x => ({ docId: x.docId, tab: x.data.importTab, userName: x.data.userName, productName: x.data.productName, issue: x.data.issueSummary, techNotes: x.data.techNotes, inv: x.data.invoiceNumber })), null, 2));
  }
  console.log(`Total documents to import: ${toImport.length} (mode: ${COMMIT ? 'COMMIT' : 'DRY-RUN'})`);

  if (!COMMIT) return;

  // Tulis batch ke Firestore (maks 400 operasi per batch)
  for (let i = 0; i < toImport.length; i += 400) {
    const chunk = toImport.slice(i, i + 400);
    const batch = db.batch();
    for (const item of chunk) {
      batch.set(db.collection('tickets').doc(item.docId), item.data, { merge: false });
    }
    await batch.commit();
    console.log(`Committed ${Math.min(i + 400, toImport.length)} / ${toImport.length}`);
  }
  console.log('Done!');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
