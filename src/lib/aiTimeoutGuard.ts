// AI hanya boleh mengambil alih kalau pelanggan memang mengirim pertanyaan yang belum pernah dijawab
// (baik oleh staf maupun oleh AI sendiri). Tanpa ini, klik toggle "Minta Staf" tanpa chat, balasan
// eskalasi AI sebelumnya, atau ucapan penutup "Baik/Terima kasih" bikin AI menyapa/dobel sendiri.

export const AI_TAKEOVER_MAX_IDLE_MS = 24 * 60 * 60 * 1000;
export const STAFF_MODE_ARM_TTL_MS = 30 * 60 * 1000;

export interface GuardMessage {
  atMs: number;
  text?: string;
  fileUrl?: string;
  imageUrl?: string;
  isAdmin?: boolean;
  isBot?: boolean;
  isSystem?: boolean;
  senderId?: string;
  intent?: string;
}

export function isStaffModeArmed(armedAtMs: number, nowMs = Date.now()): boolean {
  return armedAtMs > 0 && nowMs - armedAtMs < STAFF_MODE_ARM_TTL_MS;
}

export function staffRequestBanner(topic: string, isOpen: boolean): string {
  return isOpen
    ? `🙋 Permintaan chat langsung ke tim After Sales diteruskan (Topik: ${topic}).\nTim kami siap membalas di jam kerja Senin–Jumat 08.30–17.00 WIB (Sabtu–Minggu libur). Jika dalam 10 menit belum ada respons, Asisten AI akan otomatis melanjutkan membantu Anda.`
    : `🙋 Permintaan chat langsung ke tim After Sales diteruskan (Topik: ${topic}).\nSaat ini berada di luar jam operasional Service Center (buka Senin–Jumat pukul 08.30–17.00 WIB, Sabtu & Minggu libur). Tim After Sales akan merespons pada hari kerja, dan Asisten AI siap membantu kembali dalam 10 menit atau lewat tombol toggle Asisten AI.`;
}

const QUESTION_OR_ACTION_RE =
  /\?|\b(kapan|berapa|apakah|gimana|bagaimana|bisa|tolong|mohon|dimana|di\s*mana|kemana|ke\s*mana|kenapa|mengapa|belum|jadwal|resi|biaya|harga|diskon|garansi|status|ambil|kirim|gosend|gojek|kurir|staf|staff|admin|cs|batal|cancel|invoice|nota|tukar|ganti|when|where|how|can|could|please|status|ship|pickup|price|cost|warranty)\b/i;

const CLOSING_ACK_RE =
  /^(baik|ok|oke|okey|okay|siap|noted|terima\s*kasih|terimakasih|makasih|trims|thanks|thank\s*you|sama[\s-]*sama|ya|iya|sip|mantap|paham|mengerti|oh\s*begitu|oh\s*gitu|kak|pak|bu|min|gan|bos|saya\s*tunggu|ditunggu)([\s,.!]+(baik|ok|oke|okey|okay|siap|noted|terima\s*kasih|terimakasih|makasih|trims|thanks|thank\s*you|kak|pak|bu|min|ya|iya|saya\s*tunggu|ditunggu))*[\s.!]*$/i;

export const isFromCustomer = (m: GuardMessage): boolean =>
  !m.isAdmin && !m.isBot && !m.isSystem && m.senderId !== 'bot' && m.senderId !== 'system';

export const isFromHumanStaff = (m: GuardMessage): boolean =>
  Boolean(m.isAdmin) && !m.isBot && !m.isSystem && m.senderId !== 'bot' && m.senderId !== 'system';

/**
 * Mendeteksi balasan penutup singkat pelanggan ("Baik", "Oke terima kasih", "Siap kak")
 * yang tidak mengandung pertanyaan baru sehingga tidak perlu disusul balasan AI timeout
 * maupun menyalakan ulang antrean "Minta Staf".
 */
export function isClosingAckMessage(rawText: string): boolean {
  const clean = String(rawText || '').trim();
  if (!clean) return false;
  if (clean.length > 48) return false;
  if (QUESTION_OR_ACTION_RE.test(clean)) return false;
  return CLOSING_ACK_RE.test(clean);
}

/**
 * Mengecek apakah sudah ada pesan pertanyaan asli dari pelanggan (< 24 jam, bukan sekadar "Baik/Terima kasih")
 * yang belum dibalas oleh STAF MANUSIA (meskipun bot sudah sempat menjawab).
 * Dipakai saat pelanggan menekan tombol "Minta Dijawab Staf":
 * - Jika true: langsung teruskan ke antrean After Sales dengan konteks pesan pelanggan tersebut.
 * - Jika false (belum ada chat customer / sudah dijawab staf): cukup siagakan (arm) Mode Staf sampai pelanggan mengetik pesan.
 */
export function findUnansweredCustomerForHuman(
  messages: GuardMessage[],
  nowMs = Date.now()
): { hasQuestion: boolean; lastCustomerText: string } {
  const nonSystem = messages.filter((m) => !m.isSystem && m.senderId !== 'system');
  let lastCustIdx = -1;
  for (let i = nonSystem.length - 1; i >= 0; i--) {
    if (isFromCustomer(nonSystem[i])) {
      lastCustIdx = i;
      break;
    }
  }
  if (lastCustIdx === -1) return { hasQuestion: false, lastCustomerText: '' };

  const lastCust = nonSystem[lastCustIdx];
  const text = String(lastCust.text || '').trim();
  const hasMedia = Boolean(lastCust.fileUrl || lastCust.imageUrl);
  if (!text && !hasMedia) return { hasQuestion: false, lastCustomerText: '' };
  if (lastCust.atMs > 0 && nowMs - lastCust.atMs > AI_TAKEOVER_MAX_IDLE_MS) {
    return { hasQuestion: false, lastCustomerText: '' };
  }
  if (!hasMedia && isClosingAckMessage(text)) {
    return { hasQuestion: false, lastCustomerText: '' };
  }

  const humanRepliedAfter = nonSystem.some(
    (m, idx) =>
      isFromHumanStaff(m) &&
      (idx > lastCustIdx || (lastCust.atMs > 0 && m.atMs > lastCust.atMs))
  );
  if (humanRepliedAfter) return { hasQuestion: false, lastCustomerText: '' };

  return {
    hasQuestion: true,
    lastCustomerText: text || 'Mengirim lampiran media',
  };
}

/**
 * Mengecek apakah AI boleh mengambil alih otomatis setelah timeout 10 menit Mode Staf:
 * - WAJIB ada pesan teks asli dari pelanggan (< 24 jam, bukan sekadar "Baik/Terima kasih").
 * - Pesan terakhir pelanggan tersebut BELUM mendapat balasan apa pun di ruang chat
 *   (baik dari staf manusia MAUPUN dari bot termasuk `escalate_human`), supaya AI tidak pernah
 *   mengirim chat tiba-tiba tanpa pesan pelanggan atau mengulang jawaban eskalasinya sendiri.
 */
export function isCustomerAwaitingReply(
  messages: GuardMessage[],
  _requestedStaffAtMs = 0,
  nowMs = Date.now()
): boolean {
  const nonSystem = messages.filter((m) => !m.isSystem && m.senderId !== 'system');
  if (nonSystem.length === 0) return false;

  let lastCustIdx = -1;
  for (let i = nonSystem.length - 1; i >= 0; i--) {
    if (isFromCustomer(nonSystem[i])) {
      lastCustIdx = i;
      break;
    }
  }
  if (lastCustIdx === -1) return false;

  const lastCust = nonSystem[lastCustIdx];
  const text = String(lastCust.text || '').trim();
  if (!text) return false;
  if (!lastCust.atMs || nowMs - lastCust.atMs > AI_TAKEOVER_MAX_IDLE_MS) return false;
  if (isClosingAckMessage(text)) return false;

  const anyoneRepliedAfter = nonSystem.some(
    (m, idx) =>
      !isFromCustomer(m) &&
      (idx > lastCustIdx || m.atMs > lastCust.atMs)
  );
  return !anyoneRepliedAfter;
}

/**
 * Ada pesan pelanggan (bukan sekadar "Baik/Terima kasih") yang belum disusul balasan staf manusia,
 * berapa pun umurnya. `messages` urut dari yang terlama. Dipakai Autopilot supaya tiket yang cuma
 * telat SLA tidak masuk antrean chat "Minta Staf" / "Wajib Dijawab".
 */
export function hasOpenCustomerChat(messages: Omit<GuardMessage, 'atMs'>[]): boolean {
  let open = false;
  for (const raw of messages) {
    const m = { ...raw, atMs: 0 };
    if (m.isSystem || m.senderId === 'system') continue;
    if (isFromHumanStaff(m)) { open = false; continue; }
    if (!isFromCustomer(m)) continue;
    const text = String(m.text || '').trim();
    if (m.fileUrl || m.imageUrl || (text && !isClosingAckMessage(text))) open = true;
  }
  return open;
}
