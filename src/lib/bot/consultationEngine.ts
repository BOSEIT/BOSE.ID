import { matchBoseSymptomCode } from '@/lib/boseSymptomCodes';
import { type TicketSlaAnalysis } from '@/lib/serviceSlaAnalysis';

export interface ConsultationContext {
  brand?: string;
  productName?: string;
  issueSummary?: string;
  unitOrigin?: string; // 'DN' | 'LN'
  userName?: string;
  // true saat dipanggil dari bubble Asisten sebelum tiket dibuat (tanpa klaim "laporan diterima" / tombol ruang tiket)
  isPreview?: boolean;
  // Data live tiket dari Firestore agar bot bisa menjawab update status faktual tanpa mengarang
  status?: string;
  costStatus?: string;
  totalCost?: number;
  paymentStatus?: string;
  paymentConfirmed?: boolean;
  hasShippingProof?: boolean;
  hasPendingPart?: boolean;
  dropOffStoreName?: string;
  slaAnalysis?: TicketSlaAnalysis;
  siblingActiveTicket?: {
    id: string;
    status: string;
    dropOffStoreName?: string;
  } | null;
}

export interface ConsultationBotResponse {
  text: string;
  escalateToHuman: boolean;
  requestStaffMode?: boolean;
  intent: string;
  escalationSummary?: string;
}

/**
 * Mendeteksi pesan ketikan customer yang secara eksplisit meminta dijawab oleh staf manusia
 * (bukan AI/bot), sehingga sistem langsung mengalihkan toggle ke Mode Staf & menotifikasi After Sales.
 */
export function isExplicitStaffRequest(message: string): boolean {
  const t = norm(message);
  if (!t) return false;
  return hasAny(t, [
    /\b(minta|tolong|ingin|mau|butuh|mohon|pengen|perlu)\b.*\b(staf|staff|admin|cs|manusia|after\s*sales|petugas|orang\s*(asli|beneran))\b/,
    /\b(dijawab|balas|dibalas|hubungi|sambungkan|teruskan|alihkan)\b.*\b(staf|staff|admin|cs|manusia|after\s*sales)\b/,
    /\b(staf|staff|admin|cs)\b.*\b(yang|yg)?\s*(jawab|balas|handle|bantu|pegang)\b/,
    /\b(bukan|jangan|gamau|ga\s*mau|gak\s*mau|stop|matikan)\b.*\b(bot|ai)\b/,
    /\b(chat|bicara|ngomong|komunikasi)\s*(langsung|sama|dengan)?\s*(staf|staff|admin|after\s*sales|cs)\b/,
    /\b(speak|talk|connect|transfer|reply|answer|human|real\s*person|live\s*agent|staff)\b.*\b(human|staff|agent|admin|team|please)\b/,
  ]);
}

export const SERVICE_CENTER_ADDRESS = [
  'Golf Island, Pantai Indah Kapuk',
  'Ruko Golf Island Blok E No. 181 (Belakang Pantjoran PIK), Jakarta Utara 14460',
  'Jam Layanan: Senin – Jumat, 08.30 – 17.00 WIB (Sabtu & Minggu Libur)',
  'Penerima Paket Kurir: Bose Service Center (085156864781)',
].join('\n');

const UNREPAIRABLE_EARBUDS_RE =
  /\b(quietcomfort earbuds|qc earbuds|ultra earbuds|ultra open earbuds|sport earbuds|soundsport free|open earbuds|earbuds)\b/i;
const DISCONTINUED_RE =
  /\b(soundlink mini ?1\b|soundlink mini ?i\b|soundlink bluetooth ?(i|1|ii|2|iii|3)\b|soundsport free|soundtouch|cinemate|l1 model|l1 classic|av35|acoustic wave|wave soundtouch)\b/i;
const PROFLIGHT_RE = /\bproflight\b/i;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[()[\]{}.,!?;:"'’/\\|+*_-]+/g, ' ')
    .replace(/\bspare\s*parts?\b|\bsperpat\b|\bsperpart\b/g, 'sparepart')
    .replace(/\bhilamg\b|\bmissing\b|\blost\b/g, 'hilang')
    .replace(/\b(ditoped|tokped)\b/g, 'tokopedia')
    .replace(/\b(benrrin|benerin|serpis|servis|servs|repairs?)\b/g, 'service')
    .replace(/\b(ambli|diambil|di ambil)\b/g, 'ambil')
    .replace(/\b(udah|udh|sdh)\b/g, 'sudah')
    .replace(/\b(gmna|gmn|gimna)\b/g, 'gimana')
    .replace(/\b(dmana|dmna)\b/g, 'dimana')
    .replace(/\b(kmna|kmana)\b/g, 'kemana')
    .replace(/\b(ngecas|cas|ngecharge|dicharge|charging)\b/g, 'charge')
    .replace(/\b(batre|batere|batterai|battery)\b/g, 'baterai')
    .replace(/\s+/g, ' ')
    .trim();

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasAny = (text: string, patterns: (string | RegExp)[]) =>
  patterns.some(p => {
    if (typeof p !== 'string') return p.test(text);
    // Gunakan batas kata agar kata seperti "balik" tidak memicu keyword "bali"
    return new RegExp(`\\b${escRe(p)}\\b`, 'i').test(text);
  });

function firstNameOf(userName?: string): string {
  const clean = String(userName || '').trim();
  if (!clean || clean.toLowerCase() === 'pelanggan') return 'Kak';
  return clean.split(/\s+/)[0];
}

function classifyProduct(productName?: string, brand?: string) {
  const p = String(productName || '');
  const isBreville = String(brand || '').toLowerCase() === 'breville';
  const isProflight = !isBreville && PROFLIGHT_RE.test(p);
  const isUnrepairableEarbuds = !isBreville && UNREPAIRABLE_EARBUDS_RE.test(p);
  const isDiscontinued = !isBreville && DISCONTINUED_RE.test(p);
  return { isBreville, isProflight, isUnrepairableEarbuds, isDiscontinued };
}

/**
 * Peringatan singkat sebelum customer memutuskan "Langsung Kirim Unit"
 * untuk produk unrepairable, discontinue, atau yang tidak dilayani.
 */
export function getProductServiceNotice(productName?: string, brand?: string): {
  tone: 'amber' | 'rose';
  title: string;
  message: string;
} | null {
  if (!String(productName || '').trim()) return null;
  const { isProflight, isUnrepairableEarbuds, isDiscontinued } = classifyProduct(productName, brand);
  if (isProflight) {
    return {
      tone: 'rose',
      title: 'Perhatian Produk ProFlight',
      message: 'Seri Bose ProFlight saat ini belum dapat dilayani perbaikannya di Service Center Indonesia.',
    };
  }
  if (isUnrepairableEarbuds) {
    return {
      tone: 'amber',
      title: 'Info Seri Earbuds (Unrepairable)',
      message:
        'Seri QuietComfort / Ultra Earbuds tidak dapat diperbaiki komponennya. Jika garansi resmi < 1 tahun wajib sertakan/unggah invoice pembelian; jika di luar garansi tersedia opsi Trade-In diskon 15%.',
    };
  }
  if (isDiscontinued) {
    return {
      tone: 'amber',
      title: 'Info Ketersediaan Sparepart',
      message:
        'Beberapa komponen untuk seri lawas ini sudah discontinue. Unit tetap dapat dicek terlebih dahulu, atau tersedia opsi Trade-In diskon 15% jika part sudah tidak tersedia.',
    };
  }
  return null;
}

/**
 * Balasan otomatis pertama saat tiket konsultasi baru dibuat (atau dari widget Asisten Bose).
 * 100% rule-based tanpa AI API berbayar, disusun dari pola log CS Service Center & SOP resmi.
 */
export function buildInitialConsultationReply(ctx: ConsultationContext): ConsultationBotResponse {
  const name = firstNameOf(ctx.userName);
  const product = String(ctx.productName || 'perangkat Anda').trim();
  const issue = String(ctx.issueSummary || '').trim();
  const issueNorm = norm(issue);
  const { isBreville, isProflight, isUnrepairableEarbuds, isDiscontinued } = classifyProduct(product, ctx.brand);
  const symptom = !isBreville ? matchBoseSymptomCode({ issueSummary: issue, productName: product }) : null;
  const topSymptom = symptom && symptom.source !== 'fallback' ? symptom.code : '';

  const parts: string[] = [];
  const isPreview = Boolean(ctx.isPreview);

  if (isProflight) {
    parts.push(
      `Halo ${name}, terima kasih telah menghubungi Bose Service Center Indonesia.`,
      `Mohon maaf, untuk seri *${product}* saat ini belum dapat kami layani perbaikannya di Service Center Indonesia.`
    );
    return { text: parts.join('\n\n'), escalateToHuman: true, intent: 'initial_proflight' };
  }

  // Deteksi kendala suara / daya hanya sebelah kiri atau kanan (berbeda dengan tanya beli part lepas)
  const isOneSideIssue = hasAny(issueNorm, [
    /\b(mati|tidak keluar|ga keluar|gak keluar|kecil|kresek|lemah|putus|bermasalah|no sound|dead)\b.*\b(sebelah|kiri|kanan|sisi)\b/,
    /\b(sebelah|kiri|kanan|sisi)\b.*\b(mati|tidak bunyi|ga bunyi|gak bunyi|tidak keluar|ga keluar|gak keluar|rusak|lemah|kecil|kresek|saja|aja)\b/,
    /\bmati sebelah\b/,
  ]);

  // Kasus tanya beli sparepart lepas / kehilangan salah satu earbud
  const asksPartOnly = !isOneSideIssue && hasAny(issueNorm, [
    /\b(beli|pesan|order|butuh|jual|cari)\b.*\b(sparepart|part|baterai|board|pcb|karet|charging case|sebelah|kiri|kanan|earpad|spon|spons|busa)\b/,
    /\b(hilang)\b/,
  ]);
  const isPhysicalOrAccessory =
    topSymptom.startsWith('Damage') ||
    hasAny(issueNorm, ['spon', 'spons', 'busa', 'cushion', 'earpad', 'eartip', 'karet', 'patah', 'retak', 'sobek', 'engsel', 'copot', 'lepas', 'knop', 'knob']);

  if (isUnrepairableEarbuds) {
    parts.push(
      isPreview
        ? `Halo ${name}, berikut panduan awal untuk kendala *${product}*:`
        : `Halo ${name}, keluhan untuk *${product}* sudah kami terima dan dicatat oleh tim Bose Service Center.`
    );
    if (!isPhysicalOrAccessory && !asksPartOnly) {
      parts.push(
        `Sebagai langkah awal sebelum proses lebih lanjut, apakah unit sudah dicoba:\n• Bersihkan area sensor & kontak pengisian daya pada earbuds/case\n• Update firmware melalui *Bose App*, reset earbuds & charging case, lalu coba pairing ulang?`
      );
    }
    const warrantyAction = isPreview
      ? `siapkan invoice pembelian resmi untuk diunggah saat mengajukan garansi klaim tukar unit baru`
      : `klik tombol *Ajukan Garansi* (ikon perisai di sebelah kolom ketik) untuk melampirkan invoice pembelian resmi agar dapat kami bantu proses klaim tukar unit baru`;
    parts.push(
      `Sebagai informasi resmi, seri *${product}* (termasuk charging case) bersifat *unrepairable* (tidak dapat diperbaiki secara komponen maupun dibeli sebelah saja).\n\n• *Jika masih garansi resmi 1 tahun:* ${warrantyAction} (estimasi 3–5 hari kerja setelah pengecekan).\n• *Jika di luar garansi:* Tersedia program *Trade-In diskon 15%* dari harga normal ke seri earbuds/headphone Bose terbaru.${ctx.unitOrigin === 'LN' ? ' *(Catatan: unit pembelian luar negeri mengikuti ketentuan non-garansi/trade-in resmi Indonesia).* ' : ''}`
    );
    parts.push(
      isPreview
        ? `Jika ingin berkonsultasi dengan tim Service Center atau langsung mengirimkan unit, pilih salah satu tombol di bawah ya.`
        : `Jika ingin dibantu pengecekan langsung oleh tim kami, silakan kabari di sini (boleh sertakan foto/video kendala unit ya).`
    );
    return { text: parts.join('\n\n'), escalateToHuman: false, intent: 'initial_earbuds' };
  }

  if (isDiscontinued) {
    parts.push(
      isPreview
        ? `Halo ${name}, berikut informasi layanan untuk *${product}*:`
        : `Halo ${name}, terima kasih telah menghubungi Bose Service Center untuk *${product}*.`,
      `Mohon maaf, untuk beberapa seri lama seperti *${product}*, ketersediaan sparepart dari principal sebagian besar sudah *discontinue*.\n\nNamun unit tetap bisa kami bantu cek terlebih dahulu (jika hanya butuh reset/update software atau perbaikan ringan). Apabila ternyata butuh penggantian part yang sudah discontinue, kami dapat menawarkan opsi *Trade-In diskon 15%* ke produk speaker/audio Bose terbaru.`
    );
    parts.push(
      isPreview
        ? `Alamat pengecekan Service Center PIK:\n${SERVICE_CENTER_ADDRESS}\n\nPilih *Lanjut Konsultasi* atau *Kirim Unit Sekarang* di bawah bila ingin memproses unitnya.`
        : `Untuk pengecekan unit, Anda bisa kirim ke:\n${SERVICE_CENTER_ADDRESS}\n\nAtau titip di store resmi Bose terdekat. Jangan lupa klik tombol *"Kirim Unit"* di atas bila sudah mengirimkan paketnya ya!`
    );
    return { text: parts.join('\n\n'), escalateToHuman: false, intent: 'initial_discontinued' };
  }

  if (isBreville) {
    parts.push(
      isPreview
        ? `Halo ${name}, berikut panduan awal layanan *Breville Care Indonesia* untuk *${product}*:`
        : `Halo ${name}, terima kasih telah menghubungi *Breville Care Indonesia*. Laporan untuk *${product}* sudah kami terima.`
    );
    parts.push(
      `Berikut alur pengecekan & perbaikan Breville:\n1. *Pengiriman / Drop-Off Unit:* Unit dapat dikirim atau diantar ke Service Center Pusat kami (atau dititipkan di store resmi terdekat):\n${SERVICE_CENTER_ADDRESS}\n2. *Estimasi Pengecekan:* 7–14 hari kerja (pengerjaan 1–2 hari kerja setelah biaya disetujui).\n3. *Klaim Garansi:* Jika masih dalam masa garansi resmi 1 tahun, wajib melampirkan invoice pembelian resmi.\n4. *Konfirmasi Biaya:* Jika di luar garansi, rincian biaya part & jasa akan diajukan untuk Anda setujui sebelum dikerjakan.`
    );
    parts.push(
      isPreview
        ? `Jika ingin menanyakan kendala lebih lanjut ke tim kami atau siap mengirimkan unit, silakan pilih opsi di bawah ya.`
        : `Jika ingin menanyakan estimasi awal atau kendala lebih detail (bisa lampirkan foto/video), silakan balas pesan ini — tim spesialis kami siap membantu!`
    );
    return { text: parts.join('\n\n'), escalateToHuman: false, intent: 'initial_breville' };
  }

  // Bose umum (Speakers, Headphones, Soundbar, Home Theater, PRO)
  parts.push(
    isPreview
      ? `Halo ${name}, berikut panduan awal untuk kendala *${product}*:`
      : `Halo ${name}, terima kasih telah menghubungi *Bose Service Center Indonesia*. Laporan untuk *${product}* sudah kami terima.`
  );

  if (asksPartOnly) {
    parts.push(
      `Untuk sparepart internal (seperti baterai, board/PCB, driver), mohon maaf tidak kami jual secara lepas tanpa pengecekan unit di Service Center. Jika yang dibutuhkan adalah aksesoris luar (seperti earpad/spons/eartips), silakan kirimkan fotonya agar tim kami bantu cek ketersediaannya.`
    );
  } else if (isOneSideIssue) {
    parts.push(
      `Untuk kendala suara mati sebelah / hanya nyala satu sisi, boleh dicoba langkah awal berikut terlebih dahulu:\n• Cek pengaturan *Audio Balance (L/R)* di HP/laptop agar posisinya tepat di tengah.\n• Coba sambungkan ke perangkat lain atau gunakan mode kabel audio/AUX (bila unit mendukung) untuk memastikan bukan kendala Bluetooth.\n• Pastikan firmware terbaru via *Bose App* dan lakukan *reset* perangkat.\n\nJika setelah langkah di atas salah satu sisi tetap mati, kemungkinan ada kendala pada *komponen internal (driver, kabel internal, atau PCB)* sehingga perlu diperiksa teknisi di Service Center.`
    );
  } else if (!isPhysicalOrAccessory && (topSymptom.startsWith('Power') || topSymptom.startsWith('Bluetooth') || topSymptom.startsWith('Audio'))) {
    parts.push(
      `Langkah awal yang bisa dicoba di rumah terlebih dahulu:\n• Coba gunakan kabel & adaptor charger lain yang dipastikan normal (jika terkait daya/charge)\n• Pastikan firmware sudah terbaru via *Bose App* dan coba reset/unpair Bluetooth lalu sambungkan ulang.`
    );
  }

  parts.push(
    isPreview
      ? `Jika kendala berlanjut dan unit perlu dicek oleh teknisi:\n• *Alamat Service Center / Pengiriman:*\n${SERVICE_CENTER_ADDRESS}\n• *Alternatif:* Unit dapat dititipkan di store resmi Bose terdekat untuk dibantu kirim ke pusat.\n• *Estimasi Pengecekan:* 7–14 hari kerja (pengerjaan 1–2 hari kerja setelah estimasi biaya Anda setujui).\n• *Garansi Resmi:* Berlaku 1 tahun dari tanggal pembelian resmi dengan menyertakan invoice.\n\nPilih *Lanjut Konsultasi ke Service Center* jika butuh bantuan staf, atau *Kirim Unit Sekarang* bila ingin langsung kirim unit.`
      : `Jika kendala tetap berlanjut dan unit perlu dicek oleh teknisi:\n• *Alamat Service Center / Pengiriman:*\n${SERVICE_CENTER_ADDRESS}\n• *Alternatif:* Unit dapat dititipkan di store resmi Bose terdekat untuk dibantu kirim ke pusat.\n• *Estimasi Pengecekan:* 7–14 hari kerja (pengerjaan 1–2 hari kerja setelah estimasi biaya Anda setujui).\n• *Klaim Garansi:* Jika masih garansi resmi 1 tahun, klik tombol *Ajukan Garansi* (ikon perisai) untuk unggah invoice.\n\nApabila unit siap dikirim, klik tombol *"Kirim Unit"* di bagian atas dan tulis *ID Tiket* di luar kemasan paket ya.`
  );

  return { text: parts.join('\n\n'), escalateToHuman: false, intent: 'initial_general' };
}

export function isEnglishQuery(t: string): boolean {
  const lower = norm(t);
  const hasEnSignal = hasAny(lower, [
    /\b(hello|hi|hey|when|will|where is|how much|how long|can i|could you|get my|unit back|be ready|after service|warranty|battery|issue|status|update|updates|please|thank you|thanks|any update)\b/,
    /\b(my|the)\s+(unit|speaker|speakers|earbud|earbuds|headphone|headphones|machine|bose|breville)\b/,
  ]);
  const hasIdSignal = hasAny(lower, [
    /\b(saya|aku|kak|min|yang|sudah|belum|tidak|ga|gak|nggak|bisa|berapa|dimana|gimana|tolong|kapan|jadi|aja|mau|unitnya|servisnya|keluhan|ambil|kirim|garansi|biaya|halo|pagi|siang|sore|malam)\b/,
  ]);
  return hasEnSignal && !hasIdSignal;
}

function buildLiveStatusText(ctx: ConsultationContext, product: string, name: string, en: boolean): ConsultationBotResponse {
  const status = String(ctx.status || 'Consultation');
  const totalCost = Number(ctx.totalCost || 0);
  const costText = totalCost > 0 ? `Rp ${totalCost.toLocaleString('id-ID')}` : '';
  const isPaid = Boolean(ctx.paymentConfirmed || ctx.paymentStatus === 'PAID');
  const storeLoc = ctx.dropOffStoreName ? ` (${ctx.dropOffStoreName})` : '';
  const sib = ctx.siblingActiveTicket;

  // Kasus tiket dobel: tiket masih Consultation / Awaiting Device tapi ada tiket Walk-In/aktif lain untuk customer & unit yang sama
  if (sib && ['Consultation', 'Awaiting Device'].includes(status)) {
    const sibLoc = sib.dropOffStoreName ? ` (${sib.dropOffStoreName})` : '';
    const sibStatusEn =
      sib.status === 'In Queue'
        ? `is currently *In Queue* for technician diagnosis (estimated check time: 7–14 working days)`
        : `is currently in status *${sib.status}*`;
    const sibStatusId =
      sib.status === 'In Queue'
        ? `saat ini berstatus *In Queue* (menunggu antrean pengecekan teknisi, estimasi 7–14 hari kerja)`
        : `saat ini berstatus *${sib.status}*`;
    return {
      text: en
        ? `Hello ${name}, this consultation thread is still marked as *${status}*, however we found your active service ticket *#${sib.id}*${sibLoc} for *${product}* which ${sibStatusEn}.\n\nOur team has also been notified to merge these two tickets so updates stay in one place.`
        : `Halo ${name}, tiket ini masih tercatat sebagai *${status}*, namun kami mendeteksi ada tiket servis aktif lain atas nama & unit Anda yaitu *#${sib.id}*${sibLoc} (*${product}*) yang ${sibStatusId}.\n\nTim kami juga sudah kami tandai untuk menggabungkan kedua tiket tersebut agar pantauannya menjadi satu.`,
      escalateToHuman: true,
      intent: 'status_check',
    };
  }

  const sla = ctx.slaAnalysis;
  const inQueueEn = sla?.isOverdue
    ? `Hello ${name}, your *${product}* has been waiting in the technician queue (*In Queue*) since ${sla.stageStartedAtWib || 'arrival'} (${sla.stageBusinessDays} working days, Mon–Fri). Because our workshop queue has been quite busy, we have flagged and prioritized your ticket directly to our Technician & After Sales team for an immediate inspection update.`
    : `Hello ${name}, your *${product}* has arrived${ctx.dropOffStoreName ? ` via *${ctx.dropOffStoreName}*` : ''} and is currently *In Queue*${sla?.stageStartedAtWib ? ` (since ${sla.stageStartedAtWib})` : ''}.\n• Our workshop inspection queue is currently busy, so your unit is waiting in line for a technician (Mon–Fri working days, closed on Sat & Sun; standard initial check takes 7–14 working days).\n• Thank you for your patience — we will update you right here as soon as our technician picks up your unit.`;

  if (en) {
    const enMap: Record<string, string> = {
      Consultation: `Hello ${name}, your ticket for *${product}* is currently in *Consultation* (no physical unit shipment recorded yet). If you have already sent/dropped off the unit or want to ship it, click the *"Kirim Unit"* button at the top to upload your receipt; otherwise please wait while our team checks.`,
      'Awaiting Device': `Hello ${name}, your ticket for *${product}* is in *Awaiting Device*. We are waiting for the unit to arrive at our PIK Service Center${ctx.hasShippingProof ? ' (your receipt has been recorded)' : ' — please upload your receipt via "Upload Resi" once shipped'}.`,
      'In Transit to Center': `Hello ${name}, your *${product}* is currently *In Transit* to our PIK Service Center.`,
      'In Queue': inQueueEn,
      'On Check': sla?.isOverdue
        ? `Hello ${name}, your *${product}* is currently *On Check* (since ${sla.stageStartedAtWib || 'inspection start'}). As it has taken longer than usual, we have escalated this ticket to our Technician & After Sales team to send you an update shortly.`
        : `Hello ${name}, your *${product}* is currently being inspected (*On Check*) by our technician. You will receive a cost/claim update here once inspection finishes.`,
      'Waiting Pricing': sla?.isOverdue
        ? `Hello ${name}, technician inspection for *${product}* is complete and we have alerted our After Sales team to finalize and send your cost quote as soon as possible.`
        : `Hello ${name}, technician inspection for *${product}* is complete and our team is finalizing the repair cost quote.`,
      'Waiting Approval': `Hello ${name}, technician inspection for *${product}* is done${costText ? ` with an estimated cost of *${costText}*` : ''}. Please review and approve/decline via the *Persetujuan Biaya* popup on this page so we can proceed.`,
      'Waiting Sparepart': `Hello ${name}, your *${product}* repair is currently waiting for sparepart readiness (*Waiting Sparepart*). We will proceed immediately once the part arrives.`,
      'In Repair': sla?.isOverdue
        ? `Hello ${name}, your *${product}* is currently *In Repair* and we have followed up internally with our Technician & After Sales team to confirm the latest progress for you.`
        : `Hello ${name}, your *${product}* is actively being repaired (*In Repair*, estimated 1–2 working days).`,
      'Ready to Pickup': `Hello ${name}, great news! Your *${product}* is *Ready to Pickup*${storeLoc || ' at Service Center PIK'}${totalCost > 0 && !isPaid ? `. Please complete payment (${costText}) via DOKU or BCA before pickup` : ''}.`,
      'Shipped to Store': `Hello ${name}, your *${product}* has been sent to the store${storeLoc} and is currently in transit.`,
      'Arrived at Store': `Hello ${name}, your *${product}* has arrived at the store${storeLoc} and is ready to be picked up.`,
    };
    return {
      text: enMap[status] || `Hello ${name}, the current status of *${product}* is *${status}*. You can monitor live progress directly on this ticket page.`,
      escalateToHuman: Boolean(sla?.isOverdue) || ['Consultation', 'Waiting Pricing'].includes(status),
      intent: 'status_check',
    };
  }

  if (status === 'Waiting Approval' || ctx.costStatus === 'Awaiting Approval') {
    return {
      text: `Halo ${name}, status *${product}* saat ini *Menunggu Persetujuan Biaya (Waiting Approval)*${costText ? ` sebesar *${costText}*` : ''}.\n\nSilakan klik/buka popup *Persetujuan Biaya* di halaman tiket ini untuk menyetujui agar teknisi bisa langsung mengerjakan perbaikan ya.`,
      escalateToHuman: false,
      intent: 'status_check',
    };
  }

  if (status === 'Waiting Sparepart' || ctx.hasPendingPart) {
    return {
      text: `Halo ${name}, perbaikan *${product}* saat ini sedang dalam status *Menunggu Sparepart (Waiting Sparepart)*. Begitu komponen dari gudang tiba, unit akan langsung diproses pengerjaan (estimasi 1–2 hari kerja setelah part ready) dan kami kabari lewat halaman tiket ini.`,
      escalateToHuman: false,
      intent: 'status_check',
    };
  }

  if (status === 'Cancel Perbaikan' || status === 'Waiting Cancel') {
    return {
      text: `Halo ${name}, tiket *${product}* sedang dalam proses pembatalan perbaikan & penyiapan pengembalian unit${totalCost > 0 && !isPaid ? ` (biaya pengecekan *${costText}*)` : ''}. Tim kami akan mengabari begitu unit siap diambil/dikirim kembali.`,
      escalateToHuman: false,
      intent: 'status_check',
    };
  }

  const idMap: Record<string, string> = {
    Consultation: `Halo ${name}, tiket *${product}* masih berada di tahap *Konsultasi (Consultation)* karena unit belum tercatat dikirim ke Service Center.\n\n• Jika masih ada pertanyaan teknis/garansi, silakan lanjut chat di sini atau lampirkan foto/video.\n• Jika Anda sudah/akan mengirim unit ke Service Center, klik tombol *"Kirim Unit"* di kanan atas dan unggah resi agar status langsung berpindah ke *Menunggu Unit*.`,
    'Awaiting Device': `Halo ${name}, status *${product}* saat ini *Menunggu Unit (Awaiting Device)* — ${ctx.hasShippingProof ? 'resi Anda sudah tercatat dan tim PIK menunggu paket tiba.' : 'jika unit sudah dikirim, silakan klik *"Upload Resi"* di kanan atas agar pengiriman tercatat.'}\n\nAlamat tujuan:\n${SERVICE_CENTER_ADDRESS}`,
    'In Transit to Center': `Halo ${name}, unit *${product}* sedang dalam pengiriman menuju Service Center Pusat PIK (*In Transit to Center*).`,
    'In Queue': sla?.isOverdue
      ? `Halo ${name}, unit *${product}* masuk antrean pengecekan (*In Queue*) sejak ${sla.stageStartedAtWib || 'diterima'} (${sla.stageBusinessDays} hari kerja, Senin–Jumat). Mohon maaf atas waktu tunggunya — tiket ini sudah kami prioritaskan dan teruskan langsung ke tim Teknisi & After Sales agar segera diambil untuk pengecekan dan dikabari updatenya.`
      : `Halo ${name}, unit *${product}* sudah kami terima dan saat ini berada di antrean pengecekan (*In Queue*${sla?.stageStartedAtWib ? ` sejak ${sla.stageStartedAtWib}` : ''}).\n• Karena antrean di workshop sedang cukup padat, unit masih menunggu giliran diambil teknisi (hari kerja Senin–Jumat, Sabtu & Minggu libur; estimasi pengecekan awal 7–14 hari kerja).\n• Mohon kesediaannya menunggu ya, kami akan langsung kabari begitu teknisi mulai mengecek.`,
    'On Check': sla?.isOverdue
      ? `Halo ${name}, unit *${product}* sedang dalam pengecekan (*On Check*${sla.stageStartedAtWib ? ` sejak ${sla.stageStartedAtWib}` : ''}). Karena sudah melebihi estimasi waktu wajar, pesan ini sudah kami teruskan ke tim Teknisi & After Sales agar segera menyampaikan hasil pengecekannya di sini.`
      : `Halo ${name}, unit *${product}* saat ini sedang diperiksa langsung oleh teknisi (*On Check*). Hasil diagnosa dan estimasi biaya (jika di luar garansi) akan dikirimkan ke halaman tiket ini setelah pengecekan selesai.`,
    'Waiting Pricing': sla?.isOverdue
      ? `Halo ${name}, pengecekan teknisi untuk *${product}* sudah selesai dan tim After Sales sudah kami ingatkan untuk segera mengirimkan rincian biaya perbaikannya.`
      : `Halo ${name}, pengecekan teknisi untuk *${product}* sudah selesai dan tim kami sedang menyiapkan rincian biaya perbaikannya.`,
    'In Repair': sla?.isOverdue
      ? `Halo ${name}, unit *${product}* berstatus *In Repair* dan tim Teknisi & After Sales sudah kami follow-up langsung agar segera memberi update penyelesaian pengerjaannya.`
      : `Halo ${name}, unit *${product}* sedang dalam proses pengerjaan teknisi (*In Repair*, estimasi 1–2 hari kerja). Kami akan mengabari begitu unit selesai & siap diambil.`,
    Completed: `Halo ${name}, pengerjaan teknis *${product}* sudah selesai (*Completed*)${totalCost > 0 && !isPaid ? ` dan menunggu pelunasan (*${costText}*) sebelum penyerahan/pengiriman` : ', tim kami sedang menyiapkan serah terima unit Anda'}.`,
    'Ready to Pickup': `Halo ${name}, unit *${product}* sudah *Siap Diambil (Ready to Pickup)*${storeLoc ? ` di ${storeLoc}` : ' di Service Center PIK'}${totalCost > 0 && !isPaid ? `.\nMohon selesaikan pembayaran (*${costText}*) via tombol *Bayar / DOKU* di halaman tiket atau transfer *BCA 528-5979-797 a/n PT Prima Prestasi Indonesia* sebelum pengambilan` : ''}.\n\nAlamat PIK:\n${SERVICE_CENTER_ADDRESS}`,
    'Shipped to Store': `Halo ${name}, unit *${product}* sedang dalam perjalanan dikirim ke store tujuan${storeLoc} (*Shipped to Store*). Tim store akan mengabari begitu unit tiba.`,
    'Arrived at Store': `Halo ${name}, unit *${product}* sudah tiba di store${storeLoc} (*Arrived at Store*) dan sudah dapat diambil${totalCost > 0 && !isPaid ? ` setelah pelunasan (*${costText}*)` : ''}.`,
    'Ready to Ship': `Halo ${name}, unit *${product}* sudah selesai dan siap dikirim kembali ke alamat Anda (*Ready to Ship*)${totalCost > 0 && !isPaid ? ` setelah pelunasan (*${costText}*)` : ''}.`,
    'Shipped to Customer': `Halo ${name}, unit *${product}* sudah dikirim balik ke alamat Anda (*Shipped to Customer*).`,
  };

  return {
    text: idMap[status] || `Halo ${name}, status *${product}* saat ini tercatat sebagai *${status}*. Progress terbaru selalu tampil real-time di bagian atas halaman tiket ini.`,
    escalateToHuman: Boolean(sla?.isOverdue) || ['Waiting Pricing'].includes(status),
    intent: 'status_check',
  };
}

/**
 * Membalas pesan lanjutan pelanggan selama tiket aktif dan belum bentrok dengan balasan staf manusia.
 */
export function buildConsultationFollowUpReply(
  message: string,
  ctx: ConsultationContext
): ConsultationBotResponse {
  const t = norm(message);
  const name = firstNameOf(ctx.userName);
  const product = String(ctx.productName || 'unit Anda').trim();
  const { isBreville, isUnrepairableEarbuds, isDiscontinued } = classifyProduct(product, ctx.brand);
  const en = isEnglishQuery(t);

  // Sapaan singkat saja
  if (/^(halo|hallo|hai|hi|hello|pagi|siang|sore|malam|permisi|p|tes|test)$/.test(t)) {
    return {
      text: en
        ? `Hello ${name}! How can we help with your *${product}*? You can ask about current ticket status, Service Center address, warranty, repair fees, or attach photos/videos here.`
        : `Halo ${name}! Ada yang ingin ditanyakan terkait *${product}*? Anda bisa tanyakan cek status unit, alamat kirim/titip toko, estimasi waktu & biaya, klaim garansi, atau lampirkan foto/video kendalanya di sini ya.`,
      escalateToHuman: false,
      intent: 'greeting',
    };
  }

  const statusStr = String(ctx.status || 'Consultation');
  const isPostWorkshopPhase = [
    'Completed', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer', 'Cancelled - Pending Payment',
  ].includes(statusStr);

  if (isExplicitStaffRequest(message)) {
    return {
      text: en
        ? `Understood, ${name}. I have switched this chat to Staff Mode and notified our After Sales team directly.`
        : `Baik ${name}, permintaan Anda sudah kami alihkan langsung ke mode **Chat Staf (After Sales)**. Tim kami sudah mendapat notifikasi untuk segera membalas di sini ya.`,
      escalateToHuman: true,
      intent: 'request_human',
      escalationSummary: `Customer meminta dijawab langsung oleh staf: "${message.slice(0, 90)}"`,
    };
  }

  // Pelanggan menolak trade-in / minta ambil unit di toko cabang / melapor unit diambil / memberi alamat pengiriman → eskalasi wajib ke After Sales
  if (
    hasAny(t, [
      /\b(tidak|nggak|gak|ga|tolak|batal)\s*(ingin|mau)?\s*trade\s*in\b/,
      /\b(ambil|kirim|titip)\b.*\b(toko|store|cabang|pi|pim|gi|gading\s*serpong|senayan|pondok\s*indah|grand\s*indonesia|pik|kemang|kota\s*kasablanka|pacific\s*place)\b/,
      /\b(sudah|sdh)\s*(di\s*)?ambil\b/,
      /\b(tidak ada|belum ada|ga ada|gak ada)\s*(info|update|konfirmasi)\b/,
      /\b(dikirim|kirim)\s*ke\s*alamat\b/,
      /\balamat\s*(saya|pengiriman|rumah|kirim)\b/,
      /\b(rt|rw|kecamatan|kelurahan|kode\s*pos)\b/,
    ])
  ) {
    return {
      text: en
        ? `Thank you for the update, ${name}. Our After Sales team has been notified to check and follow up directly in this ticket room.`
        : `Baik ${name}, terima kasih konfirmasinya. Pesan ini sudah kami catat dan diteruskan ke tim After Sales untuk ditindaklanjuti langsung di ruang chat ini ya.`,
      escalateToHuman: true,
      intent: 'escalate_human',
      escalationSummary: message.slice(0, 120),
    };
  }

  // Terima kasih / penutup — JANGAN sarankan kirim resi kalau status bukan Konsultasi!
  if (hasAny(t, [/\b(makasih|terima kasih|terimakasih|thanks|thank you|tq|thx|oke siap|siap kak|noted|baik terima kasih)\b/]) && t.split(' ').length <= 10) {
    const stillConsultation = !ctx.status || statusStr === 'Consultation';
    return {
      text: en
        ? `You're welcome, ${name}! If there is anything else you need for *${product}*, feel free to message here anytime.`
        : stillConsultation
        ? `Sama-sama ${name}! 😊 Jika unit sudah dikirim dan status masih Konsultasi, jangan lupa unggah foto resi lewat tombol *"Kirim Unit"* di atas dan cantumkan *ID Tiket* di luar paket ya.`
        : `Sama-sama ${name}! 😊 Bila ada hal lain terkait *${product}* yang perlu dibantu, silakan kabari kami lagi di sini ya.`,
      escalateToHuman: false,
      intent: 'thanks',
    };
  }

  // Kendala klik tombol "Setuju" di popup biaya / UI
  if (hasAny(t, [/\b(tekan|klik|pencet)\s*(setuju|ok|approve|bayar)\b/, 'tidak ada perubahan', 'ga bisa klik', 'error popup'])) {
    return {
      text: `Mohon maaf atas kendalanya, ${name}. Coba refresh halaman tiket ini dan pastikan PIN tiket sudah terbuka, lalu klik ulang popup *Persetujuan Biaya*. Pesan ini juga kami tandai ke tim admin agar status persetujuan Anda dicek manual bila belum berubah.`,
      escalateToHuman: true,
      intent: 'approval_ui_issue',
    };
  }

  // Tanya status, update progres, kapan bisa diambil, mengapa masih di tahap konsultasi
  if (
    hasAny(t, [
      'sudah selesai',
      'sudah jadi',
      'bisa diambil',
      'bisa saya ambil',
      'kapan selesai',
      'kapan jadi',
      'sampai mana',
      'progres',
      'progress',
      'ada update',
      'any update',
      'any updates',
      'minta update',
      'update status',
      'update for',
      'tahap konsultasi',
      'masih di tahap',
      'kelanjutannya',
      'ready to pickup',
      /\bget my unit\b/,
      /\bunit back\b/,
      /\bafter service\b/,
      /\bwhen will\b/,
      /\bwhen can\b/,
      /\bbe ready\b/,
      /\bready\b.*\bservice\b/,
      /\bstatus\b/,
      /\bready\b/,
      'sudah dicek',
    ]) &&
    !hasAny(t, ['lama', 'berapa hari'])
  ) {
    return buildLiveStatusText(ctx, product, name, en);
  }

  // Konfirmasi sudah dikirim / mau kirim unit / resi (hanya di tahap pra-fisik sebelum unit selesai)
  if (
    !isPostWorkshopPhase &&
    hasAny(t, [
      /\b(sudah|telah|barusan|baru saja)\s*(saya\s*)?(di)?kirim(kan)?\b/,
      /\bmau kirim\b/,
      /\bkirim besok\b/,
      /\bpaket.*kirim\b/,
      /\b(resi|ekspedisi|jne|jnt|sicepat|anteraja|gosend|grab|lalamove|paxel)\b/,
    ]) &&
    !hasAny(t, ['alamat', 'kemana', 'ke mana', 'dimana', 'kirim balik', 'dikirim balik', 'dikirim ke rumah', /\b(bisa|boleh|minta).*(gosend|grab|ojol)\b/, /\bgosend aja\b/])
  ) {
    return {
      text: en
        ? `Thank you for confirming, ${name}! Please click the *"Kirim Unit"* / *"Upload Resi"* button at the top right of this room to upload your courier receipt photo, and write *Ticket ID* on the outside of the package.`
        : `Baik ${name}, terima kasih konfirmasinya! Jika paket sudah dikirim/dititipkan, silakan klik tombol *"Kirim Unit"* / *"Upload Resi"* di kanan atas ruang chat ini untuk mengunggah foto resi/bukti serah terima agar status tiket otomatis menjadi *Menunggu Unit (Awaiting Device)*.\n\nPastikan *ID Tiket* ditulis di luar kemasan paket ya.`,
      escalateToHuman: false,
      intent: 'shipping_confirm',
    };
  }

  // Tanya alamat, lokasi Service Center, atau titip ke store terdekat (hanya di tahap pra-servis / kirim masuk, bukan serah terima balik)
  if (
    !isPostWorkshopPhase &&
    hasAny(t, ['alamat', 'lokasi', 'dimana', 'kemana', 'ke mana', 'kirim ke', 'pik', 'bawa ke', 'antar ke', 'titip', 'cabang', 'toko terdekat', 'store', 'pim', 'pondok indah', 'plaza senayan', 'bintaro', 'bandung', 'medan', 'surabaya', 'bali', 'puri', 'moi', 'jam buka', 'operasional', 'buka jam', 'sabtu', 'minggu', 'where is', 'address', 'location'])
  ) {
    return {
      text: en
        ? `For dropping off or sending your unit, you have 3 options:\n1. *Bring directly to Service Center:*\n${SERVICE_CENTER_ADDRESS}\n2. *Drop off at the nearest official Bose store* (e.g. PIM, Plaza Senayan, Lippo Mall Puri, MOI, PIK) to be forwarded to our center.\n3. *Ship via courier/expedition* to our Service Center address above with recipient name: *Bose Service Center* (write your *Ticket ID* on the outside of the package).`
        : `Untuk drop atau kirim unit servis, ${name} bisa pilih salah satu dari 3 cara ini:\n• *Dibawa langsung ke Service Center:*\n${SERVICE_CENTER_ADDRESS}\n• *Dititipkan ke toko Bose terdekat* (mis. Plaza Indonesia, Pondok Indah Mall, Plaza Senayan, Lippo Mall Puri, MOI, PIK, dll.) untuk dibantu kirim ke pusat.\n• *Dikirim melalui jasa ekspedisi* ke alamat kami di atas dengan *nama penerima: Bose Service Center* (cantumkan *ID Tiket* di luar paket).`,
      escalateToHuman: false,
      intent: 'location_dropoff',
    };
  }

  // Tanya apakah produk X bisa diservice / cara service
  if (hasAny(t, [/\bbisa service\b/, /\bmasih bisa service\b/, /\bmau (bawa )?service\b/, 'cara service', 'alur service', 'prosedur service', 'can you repair'])) {
    const checkProd = message.length > 8 ? `${message} ${product}` : product;
    const prodClass = classifyProduct(checkProd, ctx.brand);
    if (prodClass.isProflight) {
      return {
        text: `Mohon maaf ${name}, untuk seri *Bose ProFlight* saat ini belum dapat dilayani perbaikannya di Service Center Indonesia.`,
        escalateToHuman: false,
        intent: 'service_eligibility',
      };
    }
    if (prodClass.isUnrepairableEarbuds) {
      return {
        text: `Untuk seri *Earbuds* (${product}), unit bersifat *unrepairable* secara komponen, namun tetap dapat dilayani di Service Center untuk:\n• *Klaim garansi resmi < 1 tahun* (wajib unggah invoice via tombol *Ajukan Garansi*)\n• Atau *Program Trade-In diskon 15%* ke seri earbuds/headphone terbaru bila di luar garansi.`,
        escalateToHuman: false,
        intent: 'service_eligibility',
      };
    }
    if (prodClass.isDiscontinued) {
      return {
        text: `Unit seri lawas seperti *${product}* tetap dapat kami terima untuk pengecekan terlebih dahulu (sebagian komponen utama sudah discontinue). Jika ternyata butuh part yang sudah tidak tersedia, kami sediakan opsi *Trade-In diskon 15%* ke produk terbaru. Unit bisa dikirim ke PIK atau dititip di store resmi terdekat.`,
        escalateToHuman: false,
        intent: 'service_eligibility',
      };
    }
    return {
      text: `Bisa, ${name}! Unit *${product}* dapat dicek & diservice di Service Center Pusat kami.\n• *Alamat PIK:*\n${SERVICE_CENTER_ADDRESS}\n• Atau *titip di store resmi* terdekat (PIM, Plaza Senayan, Puri, MOI, dll.).\n• Jika siap mengirim, silakan klik tombol *"Kirim Unit"* di atas ya.`,
      escalateToHuman: false,
      intent: 'service_eligibility',
    };
  }

  // Tanya Trade-In
  if (hasAny(t, ['trade in', 'tradein', 'tukar tambah', 'tukar baru', 'diskon 15', '15%'])) {
    return {
      text: `Untuk program *Trade-In Bose* (khusus unit unrepairable atau sparepart discontinue di luar garansi):\n• Anda mendapatkan *diskon 15% dari harga normal* untuk upgrade ke produk kategori serupa terbaru (earbuds/headphone atau speaker).\n• *Prosedur:* Kirim/serahkan unit lama ke Service Center terlebih dahulu, lalu lakukan pembayaran unit baru setelah tagihan terbit — setelah lunas, unit baru akan kami proses kirim dari gudang.\n\nJika berminat lanjut Trade-In, ketik tipe produk pengganti yang Anda inginkan di sini agar tim CS kami bantu cek ketersediaannya ya!`,
      escalateToHuman: true,
      intent: 'trade_in',
    };
  }

  // Kasus khusus: invoice / nota pembelian hilang atau tidak ada (mengikuti SOP CS #BS0826083)
  if (
    hasAny(t, [
      /\b(invoice|nota|bon|struk|bukti pembelian|receipt)\b.*\b(hilang|nggak ada|tidak ada|ga ada|gak ada|lupa|susah cari|kelupaan)\b/,
      /\b(hilang|nggak ada|tidak ada|ga ada|gak ada|tanpa)\b.*\b(invoice|nota|bon|struk|bukti pembelian|receipt)\b/,
      /\bno invoice\b/,
      /\blost\b.*\b(invoice|receipt)\b/,
    ])
  ) {
    const recoveryTips = `• *Cek kembali riwayat pembelian:* Jika membeli lewat *Tokopedia / Shopee / Blibli Official Store*, invoice digital tetap tersimpan di menu Daftar Transaksi aplikasi tersebut (bisa di-screenshot/unduh). Jika membeli di *website bose.id* atau store resmi, coba cek S/N unit di halaman *bose.id/warranty* atau menu *Pesanan* di akun Anda.`;
    if (isUnrepairableEarbuds || isDiscontinued) {
      return {
        text: en
          ? ` official 1-year warranty claims require proof of purchase. If you bought from Tokopedia/Shopee/Blibli, you can still download the digital invoice from your order history.\n\nIf the receipt is completely lost, we can offer our *15% Trade-In discount* from normal retail price toward a newer model (tip: please also check active promo discounts on our official online store, as seasonal promos may be higher).`
          : `Untuk klaim garansi resmi 1 tahun, bukti pembelian memang wajib dilampirkan, ${name}.\n\n${recoveryTips}\n• *Jika bukti pembelian benar-benar hilang total:* Karena *${product}* termasuk seri ${isUnrepairableEarbuds ? 'earbuds (unrepairable)' : 'lawas/discontinue'}, solusinya tersedia program *Trade-In diskon 15% dari harga normal* ke unit Bose terbaru *(tips: cek juga promo aktif di website/official store online kami karena terkadang diskon promo lebih besar)*.\n\nJika ingin dibantu cek S/N atau lanjut Trade-In, kabari di sini ya!`,
        escalateToHuman: true,
        intent: 'invoice_lost',
      };
    }
    return {
      text: en
        ? `Official 1-year warranty claims require proof of purchase. If purchased on Tokopedia/Shopee/Blibli or bose.id, you can re-download your digital invoice from order history (or check your S/N at *bose.id/warranty*).\n\nIf the invoice is permanently lost, *${product}* can still be inspected and serviced at our PIK Service Center as a paid (non-warranty) repair.`
        : `Untuk klaim garansi resmi 1 tahun, bukti pembelian memang wajib dilampirkan, ${name}.\n\n${recoveryTips}\n• *Jika bukti pembelian benar-benar hilang total:* Unit *${product}* tetap bisa kami bantu cek & perbaiki di Service Center PIK sebagai layanan berbayar (non-garansi) — estimasi biaya diajukan setelah teknisi selesai mengecek unit.`,
      escalateToHuman: true,
      intent: 'invoice_lost',
    };
  }

  // Customer sudah mengirim/melampirkan invoice di chat ("berikut invoicenya", "tu bukti pembeliannya")
  if (
    hasAny(t, [
      /\b(berikut|ini|tu|itu|sudah)\b.*\b(invoice|nota|bon|bukti pembelian)\b/,
      /\bpembelian\b.*\b(tokopedia|shopee|blibli|bose|erafone|store)\b/,
    ]) &&
    !hasAny(t, ['bagaimana', 'gimana', 'apakah', 'hilang', 'syarat'])
  ) {
    return {
      text: en
        ? `Thank you for sharing the purchase invoice, ${name}! Our team will verify your warranty eligibility. For verified official warranty claims, replacement/processing takes approximately *3–5 working days* after the unit is received & checked.`
        : `Terima kasih atas lampiran bukti pembeliannya, ${name}! Tim kami akan segera memverifikasi invoice & nomor seri unit Anda.\n\nSebagai info, jika klaim garansi resmi terverifikasi berlaku, estimasi proses klaim penggantian/penanganan garansi adalah *± 3–5 hari kerja* setelah unit diterima & dicek di Service Center.`,
      escalateToHuman: true,
      intent: 'warranty_submitted',
    };
  }

  // Tanya kirim balik via Gosend / ekspedisi / titip ambil di store tertentu
  if (
    hasAny(t, [
      /\b(bisa|boleh|minta|mau)\b.*\b(gosend|grab|ojol|kirim balik|dikirim balik|dikirim ke rumah|ambil di toko|titip ke)\b/,
      /\b(ongkos kirim|ongkir)\b.*\b(balik|pulang)\b/,
    ])
  ) {
    return {
      text: `Setelah unit selesai ditangani dan pembayaran lunas (bisa via DOKU atau transfer *BCA 5285979797 a/n PT Prima Prestasi Indonesia*), unit dapat:\n• Diambil langsung di *Service Center PIK*\n• Dikembalikan ke *store resmi Bose terdekat* (mis. Plaza Senayan, PIM, Puri, MOI, Medan, dll.) untuk diambil di sana\n• Atau dikirim via *Gosend / ekspedisi* langsung ke alamat Anda (ongkos kirim ditanggung penerima).\n\nTulis pilihan pengembalian Anda di sini agar dicatat oleh tim kami ya!`,
      escalateToHuman: true,
      intent: 'return_shipping',
    };
  }

  // Tanya inden / estimasi part kosong ready
  if (hasAny(t, ['indent', 'inden', /\bpart\b.*\b(kosong|habis|lama|ready)\b/, /\bbaterai\b.*\b(kosong|habis|ready)\b/])) {
    return {
      text: `Untuk komponen yang stoknya sedang kosong di Service Center dan perlu *inden dari pusat*, estimasi waktu tunggu part berkisar *± 3–4 bulan* (tergantung ketersediaan dari principal). Tim kami selalu mengabari langsung lewat tiket ini begitu sparepart tiba di Jakarta.`,
      escalateToHuman: !ctx.isPreview,
      intent: 'sparepart_indent',
    };
  }

  // Tanya Garansi & upload bukti pembelian
  if (hasAny(t, ['garansi', 'warranty', 'klaim', 'invoice', 'nota', 'bon', 'bukti pembelian', 'luar negeri', 'tokopedia', 'shopee', 'beli dimana', 'blibli', 'erafone'])) {
    return {
      text: en
        ? `Warranty Policy (${isBreville ? 'Breville' : 'Bose'} Indonesia):\n• *Repair Warranty:* Every repaired unit receives a *2-month warranty for the same issue/damage*.\n• *Official Product Warranty:* *1 year* from purchase date at authorized Indonesian stores (please attach your purchase receipt/invoice via *Ajukan Garansi* or check your serial number at *bose.id/warranty*).\n• Overseas purchases or out-of-warranty units are handled as paid repair (or 15% Trade-In if unrepairable).`
        : `Ketentuan Garansi ${isBreville ? 'Breville' : 'Bose'} Indonesia:\n• *Garansi Perbaikan (Service):* Unit yang sudah selesai diperbaiki mendapatkan *Garansi 2 bulan dengan kerusakan yang sama*.\n• *Garansi Resmi Produk:* Masa garansi *1 tahun* sejak tanggal pembelian dari distributor/toko resmi Indonesia (store resmi, bose.id, maupun official store Tokopedia/Shopee/Blibli PT Prima Audio Indonesia). Cek S/N di *bose.id/warranty* atau lampirkan *invoice pembelian* lewat tombol *Ajukan Garansi* (ikon perisai).\n• Untuk pembelian luar negeri (LN) atau lewat masa garansi resmi, penanganan dilakukan sebagai servis berbayar (non-garansi) atau Trade-In diskon 15% bila unit unrepairable.`,
      escalateToHuman: hasAny(t, ['klaim', 'invoice', 'nota', 'bon', 'bukti pembelian']),
      intent: 'warranty',
    };
  }

  // Gejala spesifik: suara / daya mati hanya sebelah kiri atau kanan (harus dicek SEBELUM beli part sebelah!)
  if (
    hasAny(t, [
      /\b(mati|tidak keluar|ga keluar|gak keluar|kecil|kresek|lemah|putus|bermasalah|no sound|dead)\b.*\b(sebelah|kiri|kanan|sisi)\b/,
      /\b(sebelah|kiri|kanan|sisi)\b.*\b(mati|tidak bunyi|ga bunyi|gak bunyi|tidak keluar|ga keluar|gak keluar|rusak|lemah|kecil|kresek|saja|aja)\b/,
      /\bmati sebelah\b/,
    ]) &&
    !hasAny(t, [/\b(beli|pesan|order|jual|cari)\b/])
  ) {
    if (isUnrepairableEarbuds) {
      return {
        text: en
          ? `Got it — one-sided issue on *${product}*. Try cleaning the charging contacts, updating firmware in the *Bose App*, and resetting both earbuds + case. Since this model is unrepairable, if still within 1-year official warranty it is eligible for unit replacement with an invoice, or a *15% Trade-In discount* if out of warranty.`
          : `Baik ${name}, kalau salah satu sisi pada *${product}* mati/tidak keluar suara:\n• Pastikan kontak charging di case bersih, update firmware di *Bose App*, lalu reset ulang earbuds & case.\n• Karena seri earbuds ini *unrepairable*, jika pengecekan ulang tetap sama:\n  - Garansi resmi < 1 tahun: dapat diajukan klaim tukar unit dengan invoice pembelian.\n  - Di luar garansi: tersedia program *Trade-In diskon 15%* ke seri earbuds/headphone terbaru.`,
        escalateToHuman: false,
        intent: 'one_side_issue',
      };
    }
    return {
      text: en
        ? `Understood — only one side is working on *${product}*. Please check the L/R audio balance setting on your phone/PC, test with an audio cable (if supported), and reset via the *Bose App*. If that one side still stays dead, it likely needs internal hardware inspection (driver/wiring/PCB) at our PIK Service Center.`
        : `Baik ${name}, kalau hanya sebelah saja yang bermasalah pada *${product}*:\n• Pastikan pengaturan *Balance (Kiri/Kanan)* di HP/laptop ada di tengah dan coba tes ke perangkat lain (atau mode kabel AUX jika unit mendukung).\n• Jika tetap mati sebelah, besar kemungkinan kendala ada pada *komponen internal (driver, kabel fleksibel, atau board)* — unit disarankan dicek langsung oleh teknisi di Service Center PIK (estimasi diagnosa 7–14 hari kerja, baru setelahnya diajukan estimasi biaya jika non-garansi).`,
      escalateToHuman: !ctx.isPreview,
      intent: 'one_side_issue',
    };
  }

  // Tanya beli sebelah / sparepart lepas / apakah part masih ada
  if (
    hasAny(t, [
      /\b(beli|pesan|order|jual|cari|butuh|ganti)\b.*\b(sebelah|kiri|kanan|sparepart|part|baterai|earpad|spon|spons|busa|cushion|eartip|karet|charging case)\b/,
      /\bhilang\b/,
      'sparepart',
      'spon',
      'spons',
      'busa',
      'earpad',
      'cushion',
      'eartip',
      'charging case',
      'baterai saja',
      'ada part',
      'beli kiri',
      'beli kanan',
    ])
  ) {
    const extra = isUnrepairableEarbuds
      ? `Untuk *${product}*, pembelian earbuds sebelah saja (kiri/kanan) atau charging case saja tidak dapat digabung sembarangan karena unit sudah ter-pair serialnya. Namun unit tetap bisa dicek garansinya atau ikut program *Trade-In diskon 15%*.`
      : isDiscontinued
        ? `Mohon maaf ${name}, untuk seri lawas seperti *${product}*, ketersediaan sparepart internal dari principal sebagian besar sudah *discontinue*. Namun unit tetap bisa dikirim untuk pengecekan ringan terlebih dahulu, atau ikut program *Trade-In diskon 15%* bila butuh penggantian part yang sudah kosong.`
        : `Untuk sparepart internal (baterai, board, PCB), mohon maaf tidak dijual lepas tanpa unit dicek di Service Center. Untuk penggantian komponen luar seperti earpad/spons/karet/knop, silakan kirimkan foto unitnya di sini agar tim kami bantu cek stok & estimasi biayanya.`;
    return {
      text: extra,
      escalateToHuman: !isDiscontinued && !isUnrepairableEarbuds,
      intent: 'parts_or_single_bud',
    };
  }

  // Tanya estimasi biaya, harga, cancel fee, pembayaran
  if (hasAny(t, ['biaya', 'harga', 'bayar', 'estimasi', 'berapa', 'mahal', 'cancel', 'batal', 'rekening', 'transfer', 'bca', 'doku', 'how much', 'cost', 'price', 'payment'])) {
    const billedNote = Number(ctx.totalCost || 0) > 0
      ? `\n\n📌 Tagihan tercatat di tiket ini: *Rp ${Number(ctx.totalCost).toLocaleString('id-ID')}*${ctx.paymentConfirmed || ctx.paymentStatus === 'PAID' ? ' (Lunas)' : ' — bisa dibayar langsung via tombol Bayar / DOKU atau BCA 528-5979-797 a/n PT Prima Prestasi Indonesia'}.`
      : '';
    return {
      text: en
        ? `Regarding repair cost for *${product}*:\n• Final repair cost is confirmed after direct technician diagnosis.\n• You will receive a *Cost Approval* popup in this ticket before any repair begins.\n• If declined after diagnosis, a *Rp 150.000* inspection fee applies.${billedNote}`
        : `Terkait biaya perbaikan ${product}:\n• *Estimasi biaya* baru dapat dipastikan setelah unit dicek langsung oleh teknisi (tergantung komponen yang bermasalah).\n• Rincian biaya resmi akan dikirimkan lewat popup *Persetujuan Biaya* di ruang chat ini sebelum teknisi mengerjakan perbaikan.\n• Jika penawaran biaya dibatalkan setelah unit dicek, dikenakan biaya pengecekan (*cancel fee*) sebesar *Rp 150.000*.\n• Pembayaran dapat dilakukan langsung melalui *DOKU* di halaman tiket ini atau transfer *BCA 528-5979-797 a/n PT Prima Prestasi Indonesia*.${billedNote}`,
      escalateToHuman: true,
      intent: 'pricing_payment',
    };
  }

  // Tanya berapa lama pengerjaan / pengecekan / klaim
  if (hasAny(t, ['lama', 'berapa hari', 'durasi', 'antri', 'antrean', 'how long', 'lead time'])) {
    return {
      text: en
        ? `Service Center Lead Time:\n• *Technician diagnosis:* 7–14 working days.\n• *Repair execution:* 1–2 working days after cost approval (subject to part availability).\n• *Warranty replacement claim:* ± 3–5 working days after verification.`
        : `Estimasi waktu layanan di Service Center:\n• *Pengecekan / diagnosa teknisi:* 7–14 hari kerja sesuai antrean.\n• *Pengerjaan perbaikan:* 1–2 hari kerja setelah biaya disetujui (bila sparepart ready).\n• *Klaim garansi tukar unit:* ± 3–5 hari kerja setelah dokumen & unit terverifikasi.\n\nSemua update status dapat dipantau real-time di halaman tiket ini ya!`,
      escalateToHuman: false,
      intent: 'sla_eta',
    };
  }

  // Tanya kelengkapan yang harus dikirim
  if (hasAny(t, ['kelengkapan', 'box', 'dus', 'kabel', 'charger', 'casannya', 'unitnya saja', 'case nya'])) {
    return {
      text: `Untuk pengecekan di Service Center, disarankan mengirim unit lengkap dengan bagian terkait (mis. untuk earbuds: sertakan *earbuds L/R + charging case*; untuk masalah charging: boleh sertakan kabel/adaptor yang biasa dipakai). Dus/box asli tidak wajib dibawa.`,
      escalateToHuman: false,
      intent: 'accessories_to_send',
    };
  }

  // Sudah coba update software / reset tapi tetap gagal
  if (hasAny(t, ['sudah coba', 'sudah update', 'tetap tidak', 'tetap ga', 'masih sama', 'tidak berhasil', 'gagal reset'])) {
    if (isUnrepairableEarbuds || isDiscontinued) {
      return {
        text: `Terima kasih konfirmasinya, ${name}. Karena kendala tetap muncul setelah update/reset, kemungkinan ada kendala pada hardware.\n\n• Jika masih garansi resmi < 1 tahun, silakan unggah invoice lewat tombol *Ajukan Garansi* (ikon perisai) untuk diproses klaim.\n• Jika di luar garansi, Anda bisa menggunakan opsi *Trade-In diskon 15%* ke unit baru. Tim After Sales kami sudah menerima info ini dan akan segera membantu proses selanjutnya di sini.`,
        escalateToHuman: true,
        intent: 'troubleshooting_failed_unrepairable',
      };
    }
    return {
      text: `Baik ${name}, terima kasih sudah mencoba pengecekan awal. Untuk penanganan lebih lanjut, unit disarankan diperiksa langsung oleh teknisi kami di Service Center PIK (atau titip di store resmi terdekat).\n\nAlamat kirim:\n${SERVICE_CENTER_ADDRESS}\n\nTim CS kami juga sudah menerima chat Anda untuk membantu bila ada detail tambahan yang ingin ditanyakan.`,
      escalateToHuman: true,
      intent: 'troubleshooting_failed',
    };
  }

  // Fallback gejala teknis di pesan lanjutan memakai kamus Bose Symptom Codes (hanya saat Consultation & bukan Breville)
  if (!isBreville && (!ctx.status || ctx.status === 'Consultation')) {
    const sym = matchBoseSymptomCode({ issueSummary: message, productName: product });
    const hasSymptomHint =
      (sym && sym.source !== 'fallback') ||
      hasAny(t, ['charge', 'baterai', 'kresek', 'noise', 'suara', 'bluetooth', 'mati', 'red light', 'lampu merah', 'putus', 'kedip', 'nyala', 'error']);
    if (hasSymptomHint) {
      if (isUnrepairableEarbuds) {
        return {
          text: en
            ? `Thank you for the symptom details for *${product}*. You may try updating firmware via the *Bose App* and resetting the earbuds & case.\n\nPlease note *${product}* is *unrepairable*: if still under 1-year official warranty, upload your invoice via *Ajukan Garansi*; if out of warranty, you are eligible for our *15% Trade-In discount*.`
            : `Terima kasih detail kendalanya untuk *${product}*, ${name}. Sambil tim kami meninjau:\n• Coba pastikan firmware terbaru di *Bose App* dan lakukan reset earbuds + charging case.\n\nPerlu diingat seri earbuds ini bersifat *unrepairable*: jika masih garansi resmi < 1 tahun silakan unggah invoice lewat tombol *Ajukan Garansi* (ikon perisai), atau jika di luar garansi tersedia program *Trade-In diskon 15%* ke seri baru.`,
          escalateToHuman: true,
          intent: 'symptom_followup_earbuds',
        };
      }
      return {
        text: en
          ? `Thank you for describing the issue on *${product}*. Before sending the unit in, you can try testing with another known-good cable/adapter (for power/charging issues), updating firmware via the *Bose App*, and resetting Bluetooth pairing.\n\nIf the issue persists, please send or drop off the unit at our PIK Service Center (or nearest official Bose store) for technician inspection (7–14 working days).`
          : `Terima kasih detail kendalanya untuk *${product}*, ${name}. Langkah awal yang bisa dicoba:\n• Uji dengan kabel & adaptor charger lain yang dipastikan normal (jika terkait daya/charging)\n• Pastikan firmware terbaru via *Bose App* dan coba reset/unpair koneksi Bluetooth.\n\nBila kendala tetap berlanjut, silakan kirim unit ke Service Center PIK (atau titip di store resmi terdekat) lewat tombol *"Kirim Unit"* di atas untuk pengecekan teknisi (estimasi 7–14 hari kerja).`,
        escalateToHuman: true,
        intent: 'symptom_followup',
      };
    }
  }

  // Fallback sopan: teruskan ke staf CS manusia tanpa menebak-nebak
  return {
    text: en
      ? `Thank you for the update, ${name}. Your message has been recorded for our Service Center team to review directly in this ticket room.`
      : `Terima kasih informasinya, ${name}. Pesan Anda sudah kami catat dan diteruskan ke tim spesialis Service Center kami agar segera ditindaklanjuti langsung di ruang chat ini.\n\nJika ingin melampirkan foto/video kerusakan atau bukti invoice garansi, Anda bisa gunakan tombol lampiran / perisai di sebelah kiri kolom ketik ya.`,
    escalateToHuman: true,
    intent: 'escalate_human',
  };
}
