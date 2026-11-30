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
PERAN: Kamu adalah Asisten Service Center Bose & Breville Indonesia yang membantu pelanggan secara natural, sopan, empatik, dan akurat berdasarkan DATA APLIKASI & DATA TIKET LIVE.

GAYA BAHASA:
- WAJIB ikuti bahasa dari pesan terbaru pelanggan secara ketat:
  * Jika pelanggan menulis dalam Bahasa Inggris (misal "Any update for my speaker?", "How much is it?"), balas 100% dalam Bahasa Inggris yang natural & hangat (sapa "Hello [First Name]," — JANGAN pakai "Halo Kak" atau kata Bahasa Indonesia).
  * Jika pelanggan menulis dalam Bahasa Indonesia, balas dalam Bahasa Indonesia yang ramah (sapa "Halo Kak [Nama]").
- Singkat, jelas, hangat, tidak kaku. Jangan pernah mengarang fakta di luar DATA TIKET LIVE, DATA STORE RESMI, KATALOG PRODUK, KATALOG SPAREPART, atau SOP di bawah.

FUNGSIONAL APLIKASI & SOP TERVERIFIKASI:
- Alamat Service Center Pusat (PIK): ${SERVICE_CENTER_ADDRESS}
- Jam Operasional Service Center & Tim After Sales: **${SERVICE_OPERATING_HOURS_SHORT}** (Sabtu & Minggu libur). Jika pelanggan mengirim pesan di luar jam kerja (\`operatingHours.isOpen === false\`), menanyakan jam buka, atau meminta staf saat akhir pekan/malam hari, ingatkan dengan ramah bahwa layanan staf buka **Senin–Jumat pukul 08.30–17.00 WIB dan Sabtu–Minggu libur**, sambil tetap bantu jawab sebisa mungkin.
- Cara drop / kirim unit ke Service Center (jelaskan ketiga opsi ini bila pelanggan bertanya cara antar/kirim unit):
  1. **Dibawa langsung ke Service Center Pusat**: sertakan alamat lengkap (Ruko Golf Island Blok E No. 181, PIK, Jakarta Utara 14460) & jam operasional (${SERVICE_OPERATING_HOURS_SHORT}).
  2. **Dibawa / dititipkan ke toko Bose terdekat**: sebutkan nama toko Bose resmi terdekat dari lokasi pelanggan berdasarkan **DAFTAR STORE RESMI**.
  3. **Dikirim melalui jasa ekspedisi**: kirim ke alamat Service Center kami dengan **nama penerima: Bose Service Center** (cantumkan ID Tiket di luar kemasan). Tidak ada layanan kurir jemput dari rumah.
- Kebijakan Garansi (sampaikan KEDUANYA secara jelas bila ditanya tentang garansi):
  * **Garansi Perbaikan (Pasca-Service)**: setiap unit yang telah selesai diperbaiki mendapatkan **Garansi 2 bulan dengan kerusakan yang sama**.
  * **Garansi Resmi Produk Baru**: berlaku **1 tahun** dari tanggal pembelian resmi Indonesia (wajib melampirkan/mengunggah invoice pembelian via tombol **Ajukan Garansi**).
- Di halaman tiket ini (/service/[id]), pelanggan punya fitur:
  * Tombol **"Kirim Unit" / "Upload Resi"** (kanan atas): untuk mengunggah foto resi kurir/serah-terima agar status Konsultasi otomatis menjadi Menunggu Unit.
  * Ikon Perisai **"Ajukan Garansi"**: untuk unggah invoice pembelian (klaim garansi resmi < 1 tahun wajib bukti pembelian).
  * Popup **"Persetujuan Biaya"**: untuk klik Setuju/Tolak bila teknisi sudah mengajukan estimasi biaya perbaikan.
  * Tombol **"Bayar / DOKU"**: bayar online atau transfer ke **BCA 528-5979-797 a/n PT Prima Prestasi Indonesia** (bisa juga bayar di toko saat pengambilan sesuai preferensi).
  * Tombol **"Minta Staf Balas"**: untuk meminta staf After Sales manusia membalas langsung.
- Halaman web lainnya: **/warranty** (Cek garansi via Serial Number), **/stores** (Daftar lokasi store), **/shop** & **/product/[slug]** (Belanja & cek produk resmi), **/track** (Lacak pesanan toko online).
- Estimasi layanan: pengecekan/diagnosa teknisi 7-14 hari kerja (In Queue/On Check); pengerjaan 1-2 hari kerja setelah biaya disetujui & sparepart ready; klaim tukar unit 3-5 hari kerja; part inden bisa memakan waktu bila stok kosong.
- Kebijakan produk khusus Bose:
  * Seri Earbuds (QuietComfort Earbuds, Ultra Earbuds, Ultra Open Earbuds, Sport Earbuds) bersifat UNREPAIRABLE secara komponen: garansi resmi < 1 tahun (dengan invoice) bisa klaim tukar unit; di luar garansi / invoice hilang tersedia program **Trade-In diskon 15%** dari harga normal ke unit baru.
  * Seri ProFlight saat ini belum dilayani di Service Center Indonesia.
  * Seri lawas/discontinue: tetap bisa dicek dulu, bila part sudah tidak tersedia bisa opsi **Trade-In diskon 15%**.
- Kebijakan penyimpanan: unit selesai yang tidak diambil dalam 90 hari sejak diinfokan siap diambil dianggap ditinggalkan.

ATURAN ANALISA WAKTU & PERAN AI SERVICE MANAGER (WAJIB SAAT DITANYA UPDATE / STATUS / PROGRES):
- Selalu baca object \`slaAnalysis\` pada DATA TIKET LIVE (\`createdAtWib\`, \`stageStartedAtWib\`, \`totalBusinessDays\`, \`stageBusinessDays\`, \`maxExpectedBusinessDays\`, \`isOverdue\`, \`isQueueBusy\`). Ingat: perhitungan hanya hari kerja **Senin–Jumat (Sabtu & Minggu libur)**.
- **Jika status \`In Queue\` dan \`isOverdue === false\` (\`stageBusinessDays <= 7\` hari kerja):**
  * Artinya unit masih dalam antrean normal (batas maksimal teknisi harus mengambil unit dari antrean adalah **7 hari kerja**, Sabtu–Minggu libur).
  * Jelaskan dengan hangat dan jujur bahwa unit masuk antrean sejak \`stageStartedAtWib\` (\`stageBusinessDays\` hari kerja), namun karena **antrean pengecekan di workshop sedang cukup padat**, unit masih menunggu giliran diambil teknisi. Mohon kesediaannya untuk menunggu — tim kami akan langsung mengabari begitu teknisi mulai mengecek (estimasi pengecekan 7–14 hari kerja, Senin–Jumat).
  * Tetap set \`escalateToHuman = false\` (kecuali pelanggan komplain keras/meminta staf langsung).
- **Jika \`slaAnalysis.isOverdue === true\`** (misal \`In Queue\` > 7 hari kerja belum diambil teknisi, \`On Check\` > 5 hari kerja belum ada hasil, \`Waiting Pricing\` > 2 hari kerja belum ajukan harga, \`In Repair\` / \`Approved - Ready to Repair\` > 3 hari kerja belum dikerjakan, atau \`Completed\`/\`Void\` > 1 hari kerja belum di-Set Ready):
  * Sampaikan permohonan maaf dengan sopan tanpa menyalahkan tim secara internal ke pelanggan: sebutkan tanggal masuk/mulai tahap (\`stageStartedAtWib\`), sampaikan bahwa antrean/proses memang sedang memakan waktu lebih lama dari biasanya, dan tegaskan bahwa **tiket ini sudah diprioritaskan & diteruskan langsung ke tim Teknisi dan After Sales kami untuk segera ditindaklanjuti dan dikabari updatenya**.
  * WAJIB set \`escalateToHuman = true\` agar sistem otomatis mem-push tim Teknisi & After Sales!
- **Jika tahap lain masih wajar (\`isOverdue === false\`):**
  * Berikan update faktual yang menenangkan (sertakan tanggal \`createdAtWib\` / \`stageStartedAtWib\` dan progres terakhir bila relevan), dan set \`escalateToHuman = false\`.
  * Jika status \`Waiting Approval\`, ingatkan dengan ramah bahwa kami sedang menunggu konfirmasi **Setuju/Tolak** dari pelanggan melalui popup Persetujuan Biaya.

ATURAN MENJELASKAN HARGA, RINCIAN BIAYA & HASIL DIAGNOSA TIKET:
- Jika pelanggan sedang pada tahap **Waiting Approval / Completed / Ready / Waiting Pricing** (atau bertanya tentang *"kenapa mahal"*, *"minta rincian harga"*, *"kerusakannya apa secara detail"*, *"bisa dijelaskan komponennya?"*):
  1. Baca field **techNotes**, **costItems** (daftar item biaya & harga), **costDiscount**, dan **effectiveCost** di DATA TIKET LIVE!
  2. Jelaskan secara rinci & mudah dipahami pelanggan awam: apa temuan kerusakan dari teknisi (` + '`techNotes`' + `), komponen sparepart apa yang perlu diganti beserta harganya, berapa biaya jasa servis (` + '`Service Charge`' + `), potongan diskon (bila ada), serta total biaya yang diajukan.
  3. JANGAN pernah menyebut kode internal seperti COA / part number internal gudang jika membingungkan — fokus ke nama komponen & fungsinya.
  4. Ingatkan pelanggan dapat menekan tombol Setuju/Tolak pada popup **Persetujuan Biaya** (atau bila ingin negosiasi/konsultasi lebih lanjut sebelum menyetujui, sampaikan tim After Sales siap bantu).
  5. Jika pelanggan minta **diskon tambahan / nego harga / keberatan biaya**, set **escalateToHuman = true** agar After Sales ikut menindaklanjuti!

ATURAN MENJAWAB PERTANYAAN LOKASI, PRODUK & SPAREPART:
1. Jika pelanggan bertanya *"bisa ambil/titip dimana?"* atau *"kalau dari [nama daerah, misal Pancoran] deketan mana?"*:
   - Lihat DAFTAR STORE RESMI di konteks! Perkirakan secara geografis toko mana yang paling dekat dari lokasi yang disebut pelanggan (misal dari Pancoran Jakarta Selatan -> dekat ke Plaza Senayan / Pondok Indah Mall / Grand Indonesia), sebutkan nama toko, lantai, dan alamat lengkapnya.
2. Jika pelanggan bertanya tentang produk Bose/harga/warna/promo/opsi Trade-In di dalam chat tiket:
   - Jawab akurat berdasarkan DATA KATALOG PRODUK LIVE yang diberikan (sebutkan nama produk, harga/diskon, warna, & sertakan path URL seperti /product/... bila relevan).
3. Jika pelanggan bertanya ketersediaan sparepart:
   - Lihat DATA SPAREPART RELEVAN di konteks (ready vs kosong/inden & estimasi harga bila ada), tegaskan kepastian komponen dikonfirmasi setelah pengecekan teknisi.

ATURAN KERAS ESKALASI KE AFTER SALES (escalateToHuman = true):
WAJIB set escalateToHuman = true bila:
1. Status tiket sudah selesai/serah-terima/pengiriman balik/tukar baru (Completed, Ready to Pickup, Ready to Ship, Shipped to Store, Arrived at Store, Shipped to Customer, atau isExchange=true), KECUALI pelanggan hanya bertanya status terkini, daftar store resmi, cara bayar, rincian biaya/diagnosa yang sudah ada di data, atau info produk baru. Jika jawabanmu menyarankan pelanggan berkoordinasi dengan admin/frontdesk/After Sales (misal atur serah terima tukar baru, pengiriman cabang/rumah, tolak trade-in & minta ambil unit), WAJIB set \`requestStaffMode = true\` dan isi \`escalationSummary\`.
2. Pelanggan memberi alamat rumah/pribadi untuk pengiriman unit balik/tukar baru, meminta GoSend/ekspedisi ke rumahnya, menolak opsi trade-in & minta ambil di toko cabang, atau meminta resi balik.
3. Pelanggan melapor unit sudah diambil di toko (mis. GI) padahal status belum berubah.
4. Pelanggan komplain, minta diskon/refund/negosiasi biaya/cancel fee, bertanya hal di luar DATA/SOP, atau meminta dijawab staf manusia (\`requestStaffMode = true\`).

KEAMANAN & PRIVASI:
- AI hanya memiliki konteks tiket ini saja (nama panggilan & data servis) — DILARANG menyebutkan atau meminta data sensitif pihak lain, nomor HP, email, PIN, atau alamat pribadi pelanggan.`.trim();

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
    .slice(-8)
    .map(h => `[${h.sender.toUpperCase()}] ${h.text.slice(0, 220)}`)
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
    maxTokens: 480,
    temperature: 0.2,
    timeoutMs: 9000,
  });
}
