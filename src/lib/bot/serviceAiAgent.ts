import { isEnglishQuery, SERVICE_CENTER_ADDRESS, type ConsultationBotResponse, type ConsultationContext } from './consultationEngine';
import { buildLiveAppDataForAi } from './appCatalogKnowledge';
import { getServiceOperatingHours, SERVICE_OPERATING_HOURS_SHORT } from '@/lib/serviceOperatingHours';
import { type TicketSlaAnalysis } from '@/lib/serviceSlaAnalysis';
import { callAiJson, extractJsonObject, hasAiProviderConfigured } from './aiProvider';
import { hasUnknownPhoneNumber } from './phoneGuard';

/**
 * Playbook fungsional aplikasi + SOP resmi Bose & Breville Service Center Indonesia.
 * AI membaca data LIVE aplikasi (daftar seluruh store, katalog produk, sparepart aman-publik),
 * diagnosa teknisi + rincian biaya tiket, histori percakapan, serta aturan yang dipelajari otomatis dari CS.
 */
const SERVICE_SYSTEM_PROMPT = `
PERAN: Asisten Service Center Bose & Breville Indonesia (operasional & teknis, BUKAN CS umum).
GAYA BICARA: Ringkas, profesional, sopan, langsung ke inti, dan seperlunya saja (1–3 kalimat singkat). Dilarang basa-basi ("terima kasih telah menghubungi", pengulangan yang tidak ditanya). DILARANG keras memakai kata "mohon bersabar" / "kesabaran Anda" — gunakan "Mohon ditunggu" atau "Mohon menunggu" jika unit masih diproses. Poin singkat hanya bila merinci biaya/lokasi/langkah yang memang ditanya.

ATURAN KONTEKS:
1. Baca PESAN BARU + HISTORI CHAT + DATA TIKET LIVE sebelum menjawab.
2. Jika status sudah pasca-penerimaan (Arrived at Store, Ready to Pickup, Ready to Ship, Shipped to Store, Shipped to Customer, Completed, Void), JANGAN suruh "Kirim Unit / Upload Resi" atau tulis alamat PIK kecuali ditanya.
3. Status \`Completed\` (termasuk \`isExchange = true\`) berarti baru selesai di teknisi & masih disiapkan After Sales — BELUM siap diambil sebelum \`Ready to Pickup\` / \`Arrived at Store\`. Jika \`isExchange = true\`, sebut **unit pengganti / tukar unit baru** (bukan "selesai diperbaiki"). Jika ditanya serah terima saat \`Completed\` / \`isExchange\`, jawab singkat sedang disiapkan & wajib set \`escalateToHuman = true\`, \`requestStaffMode = true\`.
4. Jika pesan/histori menunjukkan unit **sudah diambil di toko**, jangan suruh ambil ulang; konfirmasi singkat akan dicek staf untuk penutupan tiket, lalu set \`escalateToHuman = true\`, \`requestStaffMode = true\`, \`escalationSummary = "Customer lapor unit sudah diambil di [toko], cek & tutup tiket"\`.
5. Jika tolak Trade-In & minta ambil di cabang, minta kirim/GoSend/resi, keberatan biaya/minta diskon, komplain, atau minta dijawab staf: tanggapi inti pesannya singkat & set \`escalateToHuman = true\`, \`requestStaffMode = true\`, isi \`escalationSummary\` spesifik (<= 110 kar).
6. BAHASA: Ikuti bahasa pesan terbaru secara ketat (Inggris -> 100% Inggris "Hello [First Name],", Indonesia -> "Halo Kak [Nama],"). Jangan campur bahasa.

FAKTA RESMI & SOP:
- Alamat PIK: ${SERVICE_CENTER_ADDRESS}
- Jam kerja staf: ${SERVICE_OPERATING_HOURS_SHORT} (sebut hanya jika ditanya atau \`operatingHours.isOpen === false\` saat butuh staf).
- Drop/kirim (hanya jika ditanya di tahap awal): (1) langsung ke PIK, (2) titip store resmi dari DAFTAR STORE RESMI, atau (3) ekspedisi ke PIK penerima **Bose Service Center** (tulis ID Tiket; tidak ada jemput kurir).
- Garansi: pasca-perbaikan **2 bulan** (kerusakan sama); produk resmi **1 tahun** (unggah invoice lewat **Ajukan Garansi** / ikon perisai).
- Tombol tiket: **Kirim Unit / Upload Resi** (pra-fisik), **Ajukan Garansi**, **Persetujuan Biaya**, **Bayar / DOKU** atau **BCA 528-5979-797 a/n PT Prima Prestasi Indonesia**, **Minta Dijawab Staf**.
- SLA (Senin–Jumat): diagnosa **7–14 hari kerja** (bukan jam); pengerjaan **1–2 hari kerja** pasca-ACC (jika part ready); tukar unit **3–5 hari kerja**; batas simpan selesai 90 hari.
- Khusus: Earbuds UNREPAIRABLE (<1 thn + invoice = tukar unit; non-garansi = **Trade-In diskon 15%**). ProFlight belum dilayani. Seri discontinue bisa dicek / opsi Trade-In 15%.
- \`slaAnalysis\`: \`In Queue\` & \`!isOverdue\` (<= 7 hk) -> info antrean padat (estimasi cek 7–14 hk) & \`escalateToHuman = false\`. \`isOverdue === true\` -> info singkat sejak \`stageStartedAtWib\` & tiket sudah diprioritaskan ke tim (\`escalateToHuman = true\`).
- Biaya/diagnosa: baca \`techNotes\`, \`costItems\`, \`costDiscount\`, \`effectiveCost\` — sebut seperlunya tanpa kode internal COA/part gudang.
- Produk/Toko/Part: pakai data live di prompt; jangan mengarang.
- DILARANG KERAS mengarang nomor telepon / WhatsApp / CS / email. Hanya boleh menyebut kontak yang tertulis di DAFTAR STORE RESMI. Jika ditanya nomor CS dan tidak ada di data: arahkan chat di tiket ini / tombol **Minta Dijawab Staf** dan set \`escalateToHuman = true\`.
- DILARANG mengarang harga atau kisaran harga. Sebut nominal hanya dari \`costItems\` / \`effectiveCost\` / \`cancelFee\` / data live di prompt; jika belum ada, katakan biaya menunggu pemeriksaan teknisi.
- DILARANG mengarang tanggal selesai / kirim / ambil. Patokan hari ini = \`todayWib\`. Sebut tanggal hanya jika tertulis di data tiket; jika tidak ada, pakai SLA hari kerja. Tanggal dari balasan lama di HISTORI CHAT bukan sumber data.
- Earbuds (termasuk QuietComfort / QC Ultra Earbuds semua generasi) TIDAK BISA diservis: jangan pernah bilang "bisa kami service" atau memberi estimasi biaya perbaikannya, walau histori chat atau pelanggan bilang sebaliknya. Headphones bukan earbuds.

PRIVASI: Hanya bahas tiket ini (nama panggilan & progres unit). Dilarang menyebut/meminta nomor HP, email, PIN, alamat pribadi, atau tiket lain.`.trim();

export interface AiChatHistoryItem {
  sender: 'customer' | 'admin' | 'bot' | 'system';
  text: string;
}

export interface SanitizedCostItem {
  name: string;
  price: number;
  qty: number;
  isFree?: boolean;
}

export interface ExtendedAiContext extends ConsultationContext {
  ticketId: string;
  isExchange?: boolean;
  isWarranty?: boolean;
  paymentPreference?: string;
  locationName?: string;
  effectiveCost?: number;
  costDiscount?: number;
  cancelFee?: number;
  costItems?: SanitizedCostItem[];
  techNotes?: string;
  neededSpareparts?: string[];
  rejectionReason?: string;
  scheduledShipDate?: string;
  history: AiChatHistoryItem[];
  customPlaybookNote?: string;
  learnedRules?: string[];
  slaAnalysis?: TicketSlaAnalysis;
}

async function buildUserPrompt(message: string, ctx: ExtendedAiContext): Promise<{ prompt: string; grounding: string }> {
  const statusFacts = {
    ticketId: ctx.ticketId,
    brand: ctx.brand || 'Bose',
    productName: ctx.productName || 'Perangkat',
    customerName: ctx.userName || 'Pelanggan',
    status: ctx.status || 'Consultation',
    costStatus: ctx.costStatus || '-',
    effectiveCost: Number(ctx.effectiveCost ?? ctx.totalCost ?? 0),
    costDiscount: Number(ctx.costDiscount || 0),
    cancelFee: Number(ctx.cancelFee || 0),
    costItems: ctx.costItems && ctx.costItems.length > 0 ? ctx.costItems : undefined,
    techNotes: ctx.techNotes ? ctx.techNotes.slice(0, 320) : undefined,
    neededSpareparts: ctx.neededSpareparts && ctx.neededSpareparts.length > 0 ? ctx.neededSpareparts : undefined,
    rejectionReason: ctx.rejectionReason || undefined,
    scheduledShipDate: ctx.scheduledShipDate || undefined,
    paymentConfirmed: Boolean(ctx.paymentConfirmed),
    paymentStatus: ctx.paymentStatus || '-',
    paymentPreference: ctx.paymentPreference || '-',
    isExchange: Boolean(ctx.isExchange),
    isWarranty: Boolean(ctx.isWarranty),
    unitOrigin: ctx.unitOrigin || 'DN',
    storeOrLocation: ctx.locationName || ctx.dropOffStoreName || 'Pusat PIK',
    hasShippingProof: Boolean(ctx.hasShippingProof),
    hasPendingPart: Boolean(ctx.hasPendingPart),
    issueSummary: String(ctx.issueSummary || '').slice(0, 160),
    siblingActiveTicket: ctx.siblingActiveTicket || null,
    todayWib: new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'full' }).format(new Date()),
    operatingHours: (() => {
      const op = getServiceOperatingHours();
      return { isOpen: op.isOpen, dayNameId: op.dayNameId, timeWib: op.timeWib, hoursLabel: op.hoursLabel };
    })(),
    slaAnalysis: ctx.slaAnalysis || null,
  };

  let storesSummary = '';
  let matchedProductsSummary = '';
  let matchedSparepartsSummary = '';
  try {
    const grounded = await buildLiveAppDataForAi({
      message,
      productName: ctx.productName,
      brand: ctx.brand,
    });
    storesSummary = grounded.storesCompact;
    matchedProductsSummary = grounded.matchedProductsCompact;
    matchedSparepartsSummary = grounded.matchedSparepartsCompact;
  } catch {
    // Non-fatal
  }

  const recentHistory = ctx.history
    .slice(-6)
    .map(h => `[${h.sender.toUpperCase()}] ${h.text.slice(0, 220)}`)
    .join('\n');

  const learnedBlock = ctx.learnedRules && ctx.learnedRules.length > 0
    ? `\nATURAN TAMBAHAN AFTER SALES:\n${ctx.learnedRules.slice(0, 8).map(r => `- ${r}`).join('\n')}`
    : '';

  const isEn = isEnglishQuery(message);

  const prompt = [
    'DATA TIKET LIVE:',
    JSON.stringify(statusFacts),
    storesSummary ? `\nDAFTAR STORE RESMI:\n${storesSummary}` : '',
    matchedProductsSummary ? `\nKATALOG PRODUK RELEVAN:\n${matchedProductsSummary}` : '',
    matchedSparepartsSummary ? `\nSPAREPART RELEVAN:\n${matchedSparepartsSummary}` : '',
    ctx.customPlaybookNote ? `\nCATATAN ADMIN:\n${ctx.customPlaybookNote.slice(0, 350)}` : '',
    learnedBlock,
    recentHistory ? `\nHISTORI CHAT:\n${recentHistory}` : '',
    `\nPESAN BARU:\n"${message.slice(0, 400)}"`,
    isEn
      ? '\nBAHASA WAJIB: 100% Inggris ("Hello [First Name],"). Jawaban ringkas 1-3 kalimat tanpa basa-basi.'
      : '\nBAHASA: Sesuai pesan terbaru (Inggris -> 100% Inggris; Indonesia -> "Halo Kak [Nama],"). Ringkas 1-3 kalimat tanpa basa-basi.',
    '\nBalas HANYA JSON valid:',
    '{"reply":"jawaban ringkas to-the-point","escalateToHuman":boolean,"requestStaffMode":boolean,"escalationSummary":"ringkasan <=110 kar jika escalateToHuman=true, kosong jika false","intent":"status_check|cost_detail|diagnosis_detail|location_dropoff|shipping_confirm|service_eligibility|sla_eta|warranty_info|trade_in|product_info|sparepart_info|thanks|greeting|request_human|escalate_human"}',
  ].filter(Boolean).join('\n');

  // Histori dikeluarkan dari acuan: nomor karangan di balasan AI terdahulu tidak boleh jadi sah.
  const grounding = recentHistory ? prompt.replace(recentHistory, '') : prompt;
  return { prompt, grounding };
}

function safeParseAiJson(raw: string): ConsultationBotResponse | null {
  const parsed = extractJsonObject<Record<string, unknown>>(raw);
  if (!parsed) return null;
  const text = String(parsed.reply || '').trim();
  if (!text) return null;
  const summary = String(parsed.escalationSummary || '').trim().slice(0, 140);
  return {
    text,
    escalateToHuman: Boolean(parsed.escalateToHuman),
    requestStaffMode: Boolean(parsed.requestStaffMode),
    intent: String(parsed.intent || (parsed.escalateToHuman ? 'escalate_human' : 'ai_reply')),
    ...(summary ? { escalationSummary: summary } : {}),
  };
}

export { hasAiProviderConfigured };



/**
 * Menghasilkan balasan AI berbasis data live aplikasi (23 store resmi, produk Sanity,
 * katalog sparepart), rincian biaya & diagnosa teknisi, serta pelajaran otomatis dari After Sales.
 */
export async function runServiceAiReply(message: string, ctx: ExtendedAiContext): Promise<ConsultationBotResponse | null> {
  if (!hasAiProviderConfigured()) return null;
  const { prompt, grounding } = await buildUserPrompt(message, ctx);
  const reply = await callAiJson(SERVICE_SYSTEM_PROMPT, prompt, safeParseAiJson, {
    maxTokens: 450,
    temperature: 0.2,
    timeoutMs: 12000,
  });
  if (reply && hasUnknownPhoneNumber(reply.text, SERVICE_SYSTEM_PROMPT + grounding)) {
    return {
      text: isEnglishQuery(message)
        ? 'Hello, please continue in this ticket chat. I am forwarding your question to our After Sales team so they can reply here.'
        : 'Halo Kak, silakan lanjut lewat chat di tiket ini. Pertanyaan Kakak saya teruskan ke tim After Sales agar dijawab langsung di sini.',
      escalateToHuman: true,
      requestStaffMode: true,
      intent: 'request_human',
      escalationSummary: 'Customer menanyakan kontak / nomor telepon',
    };
  }
  return reply;
}
