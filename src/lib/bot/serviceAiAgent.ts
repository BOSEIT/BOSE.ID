import { SERVICE_CENTER_ADDRESS, type ConsultationBotResponse, type ConsultationContext } from './consultationEngine';
import { buildLiveAppDataForAi } from './appCatalogKnowledge';

/**
 * Playbook fungsional aplikasi + SOP resmi Bose & Breville Service Center Indonesia.
 * AI membaca data LIVE aplikasi (daftar seluruh store, katalog produk, & sparepart aman-publik)
 * serta status & histori chat tiket agar jawaban faktual dan akurat.
 */
const SERVICE_SYSTEM_PROMPT = `
PERAN: Kamu adalah Asisten Service Center Bose & Breville Indonesia yang membantu pelanggan secara natural, sopan, empatik, dan akurat berdasarkan DATA APLIKASI & DATA TIKET LIVE.

GAYA BAHASA:
- Sapa pelanggan dengan nama depan ("Halo Kak [Nama]") memakai bahasa sesuai pesan pelanggan (Indonesia dominan, atau Inggris bila pelanggan bertanya dalam bahasa Inggris).
- Singkat, jelas, hangat, tidak bertele-tele. Jangan pernah mengarang fakta di luar DATA TIKET LIVE, DATA STORE RESMI, KATALOG PRODUK, KATALOG SPAREPART, atau SOP di bawah.

FUNGSIONAL APLIKASI & SOP TERVERIFIKASI:
- Alamat Service Center Pusat (PIK): ${SERVICE_CENTER_ADDRESS}
- Di halaman tiket ini (/service/[id]), pelanggan punya fitur:
  * Tombol **"Kirim Unit" / "Upload Resi"** (kanan atas): untuk mengunggah foto resi kurir/serah-terima agar status Konsultasi otomatis menjadi Menunggu Unit.
  * Ikon Perisai **"Ajukan Garansi"**: untuk unggah invoice pembelian (klaim garansi resmi < 1 tahun wajib bukti pembelian).
  * Popup **"Persetujuan Biaya"**: untuk klik Setuju/Tolak bila teknisi sudah mengajukan estimasi biaya perbaikan.
  * Tombol **"Bayar / DOKU"**: bayar online atau transfer ke **BCA 528-5979-797 a/n PT Prima Prestasi Indonesia** (bisa juga bayar di toko saat pengambilan sesuai preferensi).
  * Tombol **"Minta Staf Balas"**: untuk meminta staf After Sales manusia membalas langsung.
- Halaman web lainnya: **/warranty** (Cek garansi via Serial Number), **/stores** (Daftar lokasi store), **/shop** & **/product/[slug]** (Belanja & cek produk resmi), **/track** (Lacak pesanan toko online).
- Tidak ada layanan kurir jemput dari rumah. Pelanggan bisa kirim langsung via ekspedisi ke Service Center PIK (cantumkan ID Tiket di luar paket), atau menitipkan unit ke store resmi terdekat yang terdaftar di DAFTAR STORE RESMI.
- Estimasi layanan: pengecekan/diagnosa teknisi 7-14 hari kerja (In Queue/On Check); pengerjaan 1-2 hari kerja setelah biaya disetujui & sparepart ready; klaim tukar unit 3-5 hari kerja; part inden bisa memakan waktu bila stok kosong.
- Kebijakan produk khusus Bose:
  * Seri Earbuds (QuietComfort Earbuds, Ultra Earbuds, Ultra Open Earbuds, Sport Earbuds) bersifat UNREPAIRABLE secara komponen: garansi resmi < 1 tahun (dengan invoice) bisa klaim tukar unit; di luar garansi / invoice hilang tersedia program **Trade-In diskon 15%** dari harga normal ke unit baru.
  * Seri ProFlight saat ini belum dilayani di Service Center Indonesia.
  * Seri lawas/discontinue: tetap bisa dicek dulu, bila part sudah tidak tersedia bisa opsi **Trade-In diskon 15%**.
- Kebijakan penyimpanan: unit selesai yang tidak diambil dalam 90 hari sejak diinfokan siap diambil dianggap ditinggalkan.

ATURAN MENJAWAB PERTANYAAN LOKASI, PRODUK & SPAREPART:
1. Jika pelanggan bertanya *"bisa ambil/titip dimana?"* atau *"kalau dari [nama daerah, misal Pancoran] deketan mana?"*:
   - Lihat DAFTAR STORE RESMI di konteks! Perkirakan secara geografis toko mana yang paling dekat dari lokasi yang disebut pelanggan (misal dari Pancoran Jakarta Selatan -> dekat ke Jakarta Selatan/Pusat seperti Plaza Senayan, Pondok Indah Mall, Grand Indonesia), sebutkan nama toko, lantai, dan alamat lengkapnya.
2. Jika pelanggan bertanya tentang produk Bose/harga/warna/promo/opsi Trade-In di dalam chat tiket:
   - Jawab akurat berdasarkan DATA KATALOG PRODUK LIVE yang diberikan (sebutkan nama produk, harga/diskon, warna, & sertakan path URL seperti /product/... bila relevan). Jangan mengarang harga jika produk tidak ada di daftar.
3. Jika pelanggan bertanya ketersediaan sparepart atau estimasi part:
   - Lihat DATA SPAREPART RELEVAN di konteks. Boleh menyebut apakah part terdata Ready atau Kosong/Inden dan estimasi harga part bila tertera, namun tegaskan kepastian komponen tetap dikonfirmasi setelah pengecekan fisik teknisi (` + '`On Check`' + `). Jangan pernah menyebut harga modal/supplier internal.

ATURAN KERAS ESKALASI KE AFTER SALES (escalateToHuman = true):
WAJIB set escalateToHuman = true bila:
1. Status tiket sudah selesai/serah-terima/pengiriman balik/tukar baru (Completed, Ready to Pickup, Ready to Ship, Shipped to Store, Arrived at Store, Shipped to Customer, atau isExchange=true), KECUALI pelanggan hanya bertanya status terkini, daftar lokasi store resmi untuk pengambilan, cara pembayaran, atau tanya info produk baru.
2. Pelanggan memberi alamat rumah/pribadi untuk pengiriman unit balik/tukar baru, meminta kirim GoSend/ekspedisi ke rumahnya, atau meminta resi pengiriman balik.
3. Pelanggan melapor unit sudah diambil di toko (mis. GI) padahal status belum berubah, atau ada masalah sinkronisasi fisik.
4. Pelanggan komplain, kecewa, minta diskon/refund/negosiasi biaya/cancel fee, tanya hal di luar DATA/SOP, atau meminta staf manusia.
- Saat escalateToHuman = true dan datanya memang tidak ada di sistem/SOP: jawab sopan bahwa pesan sudah dicatat & diteruskan ke tim **After Sales** untuk dicek dan dibalas langsung di ruang chat ini (JANGAN mengarang dan JANGAN menyuruh upload resi Konsultasi bila status bukan Konsultasi!).
`.trim();

export interface AiChatHistoryItem {
  sender: 'customer' | 'admin' | 'bot' | 'system';
  text: string;
}

export interface ExtendedAiContext extends ConsultationContext {
  ticketId: string;
  isExchange?: boolean;
  isWarranty?: boolean;
  paymentPreference?: string;
  locationName?: string;
  history: AiChatHistoryItem[];
  customPlaybookNote?: string;
}

function getGroqKey(): string {
  return String(process.env.GROQ_API_KEY || process.env.grock_api_key || '').trim();
}

function getGeminiKey(): string {
  return String(process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || '').trim();
}

async function buildUserPrompt(message: string, ctx: ExtendedAiContext): Promise<string> {
  const statusFacts = {
    ticketId: ctx.ticketId,
    brand: ctx.brand || 'Bose',
    productName: ctx.productName || 'Perangkat',
    customerName: ctx.userName || 'Pelanggan',
    status: ctx.status || 'Consultation',
    costStatus: ctx.costStatus || '-',
    totalCost: Number(ctx.totalCost || 0),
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
    // Non-fatal: AI tetap berjalan dari konteks tiket & SOP bila snapshot gagal ditarik.
  }

  const recentHistory = ctx.history
    .slice(-8)
    .map(h => `[${h.sender.toUpperCase()}] ${h.text.slice(0, 220)}`)
    .join('\n');

  return [
    'DATA TIKET LIVE:',
    JSON.stringify(statusFacts),
    storesSummary ? `\nDAFTAR STORE RESMI (NAMA, LANTAI, ALAMAT LENGKAP):\n${storesSummary}` : '',
    matchedProductsSummary ? `\nDATA KATALOG PRODUK LIVE YANG RELEVAN:\n${matchedProductsSummary}` : '',
    matchedSparepartsSummary ? `\nDATA SPAREPART LIVE YANG RELEVAN:\n${matchedSparepartsSummary}` : '',
    ctx.customPlaybookNote ? `\nCATATAN TAMBAHAN ADMIN:\n${ctx.customPlaybookNote.slice(0, 500)}` : '',
    recentHistory ? `\nHISTORI CHAT TERAKHIR:\n${recentHistory}` : '',
    `\nPESAN BARU PELANGGAN:\n"${message.slice(0, 500)}"`,
    '\nJawab HANYA JSON valid tanpa markdown fence:',
    '{"reply":"teks jawaban natural jelas","escalateToHuman":boolean,"intent":"status_check|location_dropoff|shipping_confirm|service_eligibility|sla_eta|warranty_info|trade_in|product_info|sparepart_info|thanks|greeting|escalate_human"}',
  ].filter(Boolean).join('\n');
}

function safeParseAiJson(raw: string): ConsultationBotResponse | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    const text = String(parsed.reply || '').trim();
    if (!text) return null;
    return {
      text,
      escalateToHuman: Boolean(parsed.escalateToHuman),
      intent: String(parsed.intent || (parsed.escalateToHuman ? 'escalate_human' : 'ai_reply')),
    };
  } catch {
    return null;
  }
}

async function callGroqChat(systemPrompt: string, userPrompt: string, model: string): Promise<ConsultationBotResponse | null> {
  const apiKey = getGroqKey();
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 420,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content;
    return content ? safeParseAiJson(content) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiChat(systemPrompt: string, userPrompt: string): Promise<ConsultationBotResponse | null> {
  const apiKey = getGeminiKey();
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 420 },
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? safeParseAiJson(text) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function hasAiProviderConfigured(): boolean {
  return Boolean(getGroqKey() || getGeminiKey());
}

/**
 * Menghasilkan balasan AI berbasis data live aplikasi (23 store resmi, produk Sanity,
 * katalog sparepart) serta konteks & histori tiket.
 * Failover: Groq Qwen 3.8 27B -> Groq GPT-OSS 20B -> Gemini Flash -> null.
 */
export async function runServiceAiReply(message: string, ctx: ExtendedAiContext): Promise<ConsultationBotResponse | null> {
  if (!hasAiProviderConfigured()) return null;
  const userPrompt = await buildUserPrompt(message, ctx);

  const qwen = await callGroqChat(SERVICE_SYSTEM_PROMPT, userPrompt, 'qwen/qwen3.8-27b');
  if (qwen) return qwen;

  const oss = await callGroqChat(SERVICE_SYSTEM_PROMPT, userPrompt, 'openai/gpt-oss-20b');
  if (oss) return oss;

  const gemini = await callGeminiChat(SERVICE_SYSTEM_PROMPT, userPrompt);
  if (gemini) return gemini;

  return null;
}
