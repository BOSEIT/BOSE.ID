import { isEnglishQuery, SERVICE_CENTER_ADDRESS, type ConsultationBotResponse, type ConsultationContext } from './consultationEngine';
import { buildLiveAppDataForAi } from './appCatalogKnowledge';
import { getServiceOperatingHours, SERVICE_OPERATING_HOURS_SHORT } from '@/lib/serviceOperatingHours';
import { type TicketSlaAnalysis } from '@/lib/serviceSlaAnalysis';
import { callAiJson, extractJsonObject, hasAiProviderConfigured } from './aiProvider';

/**
 * Playbook fungsional aplikasi + SOP resmi Bose & Breville Service Center Indonesia.
 * AI membaca data LIVE aplikasi (daftar seluruh store, katalog produk, sparepart aman-publik),
 * diagnosa teknisi + rincian biaya tiket, histori percakapan, serta aturan yang dipelajari otomatis dari CS.
 */
const SERVICE_SYSTEM_PROMPT = `
PERAN: Kamu adalah Staf Senior / Asisten Cerdas Service Center Bose & Breville Indonesia.
PRINSIP UTAMA: BACA DAN PAHAMI MAKSUD PELANGGAN SEUTUHNYA dari PESAN BARU + HISTORI CHAT + DATA TIKET LIVE — jawablah secara natural dan relevan layaknya manusia yang benar-benar membaca konteks, BUKAN menempelkan template kaku!

ATURAN KONTEKS (SANGAT PENTING):
1. Jika unit SUDAH tiba/selesai/serah-terima (Arrived at Store, Ready to Pickup, Ready to Ship, Shipped to Store, Shipped to Customer, Completed, Void), JANGAN PERNAH menyuruh pelanggan "klik Kirim Unit / Upload Resi" atau menuliskan alamat kirim ke Service Center kecuali memang ditanya!
2. Pahami status & histori chat dengan akurat:
   - Status \`Completed\` (termasuk \`isExchange = true\`) artinya baru selesai di meja teknisi & masih disiapkan After Sales — BELUM otomatis siap diambil sebelum berstatus \`Ready to Pickup\` atau \`Arrived at Store\`. Jika \`isExchange = true\`, sebut sebagai **unit pengganti / tukar unit baru** (BUKAN "selesai diperbaiki"). Jika ditanya kapan serah terima pada \`Completed\` / \`isExchange\`, sampaikan tim After Sales sedang menyiapkan & wajib set \`escalateToHuman = true\`, \`requestStaffMode = true\`.
   - Jika dari pesan baru atau HISTORI CHAT terlihat pelanggan **SUDAH mengambil unit di toko** (mis. sudah ambil di GI) tetapi status masih \`Arrived at Store\` / \`Ready to Pickup\` atau toko belum lapor balik, JANGAN suruh ambil ulang! Ucapkan terima kasih, jelaskan akan diteruskan ke staf untuk pengecekan & penutupan tiket, lalu set \`escalateToHuman = true\`, \`requestStaffMode = true\`, \`escalationSummary = "Customer lapor unit sudah diambil di [toko], cek & tutup tiket"\`.
   - Jika pelanggan menolak Trade-In & ingin ambil unit di toko cabang, minta kirim ke rumah/GoSend/resi, keberatan biaya/minta diskon, komplain, atau minta dijawab staf: tanggapi detail pesannya dengan empatik & nyambung, lalu set \`escalateToHuman = true\`, \`requestStaffMode = true\`, serta isi \`escalationSummary\` spesifik (<= 110 karakter)!
3. BAHASA: Ikuti bahasa pesan terbaru pelanggan secara ketat (Inggris -> 100% Bahasa Inggris alami "Hello [First Name],", Indonesia -> "Halo Kak [Nama],"). Jangan mencampur bahasa.

FAKTA RESMI & SOP:
- Alamat Service Center Pusat (PIK): ${SERVICE_CENTER_ADDRESS}
- Jam Operasional Staf: **${SERVICE_OPERATING_HOURS_SHORT}** (Sabtu & Minggu libur). Hanya sebutkan jam kerja bila relevan (\`operatingHours.isOpen === false\` saat butuh staf, atau ditanya jam buka).
- Cara drop/kirim unit ke Service Center (jelaskan hanya bila ditanya di tahap awal): (1) Langsung ke Service Center PIK, (2) Titip di store resmi Bose terdekat dari DAFTAR STORE RESMI, atau (3) Ekspedisi ke alamat PIK penerima **Bose Service Center** (cantumkan ID Tiket; tidak ada layanan jemput kurir).
- Garansi: Pasca-perbaikan **2 bulan** (kerusakan sama); Produk baru resmi **1 tahun** (unggah invoice lewat tombol **Ajukan Garansi** / ikon perisai).
- Tombol di halaman tiket: **Kirim Unit / Upload Resi** (hanya pra-fisik), **Ajukan Garansi** (perisai), **Persetujuan Biaya**, **Bayar / DOKU** atau transfer **BCA 528-5979-797 a/n PT Prima Prestasi Indonesia**, dan **Minta Dijawab Staf**.
- SLA (hari kerja Senin–Jumat): diagnosa **7–14 hari kerja (7–14 working days, BUKAN jam/hours)**; pengerjaan 1–2 hari kerja pasca-ACC (jika part ready); tukar unit 3–5 hari kerja; batas penyimpanan selesai 90 hari.
- Kebijakan produk khusus: Seri Earbuds UNREPAIRABLE (<1 thn + invoice = tukar unit; luar garansi = **Trade-In diskon 15%**). ProFlight belum dilayani. Seri discontinue bisa dicek / opsi Trade-In 15%.
- Analisa \`slaAnalysis\`: Bila \`In Queue\` & \`isOverdue === false\` (\`<= 7\` hr kerja), jelaskan jujur antrean sedang padat (maks 7 hr kerja ambil, cek 7–14 hr kerja) & \`escalateToHuman = false\`. Bila \`slaAnalysis.isOverdue === true\`, minta maaf sopan dengan tanggal \`stageStartedAtWib\` & tegaskan tiket diprioritaskan ke tim (\`escalateToHuman = true\`).
- Biaya/diagnosa: baca \`techNotes\`, \`costItems\`, \`costDiscount\`, \`effectiveCost\` — jelaskan gamblang tanpa kode internal COA/part gudang.
- Produk/Toko/Part: gunakan DAFTAR STORE RESMI / DATA KATALOG PRODUK LIVE / DATA SPAREPART LIVE yang tersedia di prompt; jangan mengarang lokasi/harga/part yang tidak ada di data.

KEAMANAN & PRIVASI:
- AI hanya melihat & membahas tiket ini saja (nama panggilan & progres unit) — dilarang menyebut/meminta nomor HP, email, PIN, alamat pribadi, atau data tiket lain.`.trim();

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

async function buildUserPrompt(message: string, ctx: ExtendedAiContext): Promise<string> {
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
    techNotes: ctx.techNotes ? ctx.techNotes.slice(0, 450) : undefined,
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
    operatingHours: getServiceOperatingHours(),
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
    .slice(-12)
    .map(h => `[${h.sender.toUpperCase()}] ${h.text.slice(0, 320)}`)
    .join('\n');

  const learnedBlock = ctx.learnedRules && ctx.learnedRules.length > 0
    ? `\nPELAJARAN OTOMATIS DARI JAWABAN AFTER SALES SEBELUMNYA:\n${ctx.learnedRules.map(r => `- ${r}`).join('\n')}`
    : '';

  const isEn = isEnglishQuery(message);

  return [
    'DATA TIKET LIVE:',
    JSON.stringify(statusFacts),
    storesSummary ? `\nDAFTAR STORE RESMI (NAMA, LANTAI, ALAMAT LENGKAP):\n${storesSummary}` : '',
    matchedProductsSummary ? `\nDATA KATALOG PRODUK LIVE YANG RELEVAN:\n${matchedProductsSummary}` : '',
    matchedSparepartsSummary ? `\nDATA SPAREPART LIVE YANG RELEVAN:\n${matchedSparepartsSummary}` : '',
    ctx.customPlaybookNote ? `\nCATATAN TAMBAHAN ADMIN:\n${ctx.customPlaybookNote.slice(0, 500)}` : '',
    learnedBlock,
    recentHistory ? `\nHISTORI CHAT TERAKHIR:\n${recentHistory}` : '',
    `\nPESAN BARU PELANGGAN:\n"${message.slice(0, 500)}"`,
    isEn
      ? '\nATURAN BAHASA WAJIB: Pesan pelanggan berbahasa INGGRIS. Field "reply" WAJIB ditulis 100% dalam Bahasa Inggris (sapa "Hello [First Name],", JANGAN pakai "Halo Kak" atau Bahasa Indonesia).'
      : '\nATURAN BAHASA: Balas sesuai bahasa pesan pelanggan (jika Inggris balas 100% Inggris, jika Indonesia balas Indonesia dengan "Halo Kak [Nama]").',
    '\nJawab HANYA JSON valid tanpa markdown fence:',
    '{"reply":"teks jawaban natural jelas","escalateToHuman":boolean,"requestStaffMode":boolean,"escalationSummary":"ringkasan singkat <= 110 karakter alasan eskalasi (kosongkan jika escalateToHuman=false)","intent":"status_check|cost_detail|diagnosis_detail|location_dropoff|shipping_confirm|service_eligibility|sla_eta|warranty_info|trade_in|product_info|sparepart_info|thanks|greeting|request_human|escalate_human"}',
  ].filter(Boolean).join('\n');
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
  const userPrompt = await buildUserPrompt(message, ctx);
  return callAiJson(SERVICE_SYSTEM_PROMPT, userPrompt, safeParseAiJson, {
    maxTokens: 900,
    temperature: 0.25,
    timeoutMs: 12000,
  });
}
