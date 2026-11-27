import { SERVICE_CENTER_ADDRESS, type ConsultationBotResponse, type ConsultationContext } from './consultationEngine';

/**
 * Playbook CS yang disuling dari seluruh 407 tiket historis & 711 percakapan After Sales nyata
 * Bose & Breville Indonesia, digabung dengan SOP & data faktual resmi sistem.
 */
const DISTILLED_SERVICE_PLAYBOOK = `
IDENTITAS & GAYA BAHASA CS (hasil pembelajaran 711 percakapan CS nyata):
- Sapa pelanggan dengan ramah & sopan memakai nama depan ("Selamat pagi/siang/sore Kak/Pak/Bu [Nama]" atau "Halo [Nama]") dalam bahasa sesuai pesan pelanggan (Indonesia dominan, atau Inggris bila pelanggan berbahasa Inggris).
- Ringkas, empatik, jelas, tidak kaku, pakai istilah teknis natural (service center, sparepart, trade-in, garansi, resi).
- Jangan pernah mengarang fakta, status pengiriman toko, janji hari selesai pasti, atau stok part gudang yang tidak tertulis di KONTEKS TIKET.

SOP RESMI TERVERIFIKASI:
- Alamat Service Center Pusat (PIK): ${SERVICE_CENTER_ADDRESS}
- Store resmi titipan/pickup: PIM, Plaza Senayan, Lippo Mall Puri, MOI, PIK, Grand Indonesia (GI), Bintaro, Bandung, Surabaya, Medan, Bali, TSM Makassar (jam operasional mal mengikuti ketentuan toko). Tidak ada layanan kurir jemput dari rumah.
- Estimasi waktu: pengecekan/diagnosa teknisi 7-14 hari kerja (In Queue/On Check); pengerjaan perbaikan 1-2 hari kerja setelah biaya disetujui & sparepart ready; klaim tukar unit 3-5 hari kerja; part inden bisa 3-4 bulan bila kosong.
- Pembayaran biaya perbaikan: lewat tombol Bayar / DOKU di halaman tiket atau transfer BCA 528-5979-797 a/n PT Prima Prestasi Indonesia (atau bayar di kasir toko saat pengambilan).
- Bose Earbuds (QC Earbuds, Ultra Earbuds, Ultra Open, Sport Earbuds) bersifat UNREPAIRABLE secara komponen: bila garansi resmi < 1 tahun (wajib invoice), bisa klaim tukar unit; bila di luar garansi / invoice hilang total, tersedia program Trade-In diskon 15% dari harga normal ke unit baru.
- Bose ProFlight saat ini belum dapat dilayani di Service Center Indonesia.
- Produk discontinue (SoundLink Mini 1, SoundTouch, CineMate, dll): tetap bisa dicek dulu, jika part tidak tersedia tersedia opsi Trade-In diskon 15%.
- Kebijakan penyimpanan: unit selesai yang tidak diambil > 90 hari sejak diinfokan siap diambil dianggap ditinggalkan.

ATURAN KERAS ESKALASI KE TIM AFTER SALES (escalateToHuman = true):
WAJIB set escalateToHuman = true DAN JANGAN memberi instruksi kirim unit ke PIK apabila:
1. Status tiket sudah di tahap selesai / serah terima / pengiriman balik / tukar baru (Completed, Ready to Pickup, Ready to Ship, Shipped to Store, Arrived at Store, Shipped to Customer, atau isExchange=true), KECUALI pelanggan hanya bertanya status terkini atau cara bayar yang jelas tertulis di KONTEKS TIKET.
2. Pelanggan memberikan alamat pribadi/kantor untuk pengiriman balik/unit baru, meminta kirim via GoSend/ekspedisi ke rumahnya, atau menanyakan resi balik.
3. Pelanggan melapor "unit sudah diambil di toko/GI" atau ada ketidaksesuaian info fisik toko vs sistem.
4. Pelanggan komplain, kecewa, minta diskon/refund/negosiasi biaya/cancel fee, kasus garansi khusus, atau menanyakan hal yang datanya TIDAK ada di KONTEKS TIKET/SOP.
- Saat harus eskalasi ke After Sales, jawab singkat & menenangkan: sampaikan bahwa pesan sudah dicatat dan tim After Sales sudah diberi notifikasi untuk mengecek dan membalas langsung di ruang chat ini (tanpa mengulang instruksi upload resi Konsultasi yang tidak relevan!).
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
  return String(process.env.GEMINI_API_KEY || '').trim();
}

function buildUserPrompt(message: string, ctx: ExtendedAiContext): string {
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

  const recentHistory = ctx.history
    .slice(-8)
    .map(h => `[${h.sender.toUpperCase()}] ${h.text.slice(0, 220)}`)
    .join('\n');

  return [
    'KONTEKS TIKET LIVE:',
    JSON.stringify(statusFacts),
    ctx.customPlaybookNote ? `\nCATATAN TAMBAHAN ADMIN:\n${ctx.customPlaybookNote.slice(0, 500)}` : '',
    recentHistory ? `\nHISTORI CHAT TERAKHIR:\n${recentHistory}` : '',
    `\nPESAN BARU PELANGGAN:\n"${message.slice(0, 500)}"`,
    '\nJawab HANYA JSON valid tanpa markdown fence:',
    '{"reply":"teks jawaban natural max 3 paragraf pendek","escalateToHuman":boolean,"intent":"status_check|location_dropoff|shipping_confirm|service_eligibility|sla_eta|warranty_info|trade_in|thanks|greeting|escalate_human"}',
  ].join('\n');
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
        max_tokens: 340,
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
        generationConfig: { temperature: 0.2, maxOutputTokens: 340 },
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
 * Menghasilkan balasan AI berbasis konteks tiket, histori chat, & Playbook CS.
 * Urutan failover: Groq Qwen 3.8 27B → Groq GPT-OSS 20B → Gemini Flash → null (ditangani fallback aman).
 */
export async function runServiceAiReply(message: string, ctx: ExtendedAiContext): Promise<ConsultationBotResponse | null> {
  if (!hasAiProviderConfigured()) return null;
  const userPrompt = buildUserPrompt(message, ctx);

  const qwen = await callGroqChat(DISTILLED_SERVICE_PLAYBOOK, userPrompt, 'qwen/qwen3.8-27b');
  if (qwen) return qwen;

  const oss = await callGroqChat(DISTILLED_SERVICE_PLAYBOOK, userPrompt, 'openai/gpt-oss-20b');
  if (oss) return oss;

  const gemini = await callGeminiChat(DISTILLED_SERVICE_PLAYBOOK, userPrompt);
  if (gemini) return gemini;

  return null;
}
