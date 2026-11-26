/**
 * Daftar resmi 29 Bose Principal Symptom Codes (dari template Excel `Services` Principal)
 * beserta terjemahan/panduan singkat Bahasa Indonesia dan auto-matcher kata kunci.
 */

export interface BoseSymptomCodeDef {
  code: string;
  labelId: string;
  /** Kata kunci tepat (menggunakan batas kata / word boundary agar tidak salah cocokkan substring seperti "unrepair" -> "pair" atau "discontinued" -> "disc"). */
  keywords: string[];
  /** Frasa kuat spesifik (regex / substring aman) yang memberi bobot tinggi. */
  strongPhrases?: string[];
  /** Regex opsional khusus typo / pola frasa kompleks Bahasa Indonesia & Inggris. */
  regexPatterns?: RegExp[];
}

export const BOSE_SYMPTOM_CODES: BoseSymptomCodeDef[] = [
  {
    code: 'Power - No Power or Intermittent Power',
    labelId: 'Mati total / tidak mau nyala / daya putus-nyambung',
    strongPhrases: [
      'mati total', 'matot', 'no power', 'tidak mau nyala', 'tidak nyala', 'ga nyala', 'gak nyala',
      'nggak nyala', 'tidak hidup', 'mati mendadak', 'dead unit', 'power mati', 'putus nyambung',
      'mati random', 'sering mati', 'tiba-tiba mati', 'pcb power', 'ic power', 'psu rusak',
    ],
    regexPatterns: [
      /\bma[tr]i\s*total\b/i,
      /\b(tidak|tdk|ga|gak|nggak|ndak)\s*(bisa|bs|mau)?\s*(nyala|hidup|on)\b/i,
      /\bpcb\s*(main|power)\s*(rusak|bermasalah|korosi|lemah|mati)\b/i,
    ],
    keywords: [
      'mati', 'nyala', 'hidup', 'power', 'dioda', 'adaptor', 'psu', 'short', 'konslet',
    ],
  },
  {
    code: 'Power - Rechargeable Battery Problem',
    labelId: 'Baterai rusak / tidak bisa ngecas / cepat habis / indikator merah',
    strongPhrases: [
      'tidak bisa charge', 'tidak bisa dicharge', 'tidak bisa di charge', 'unable to charge',
      'tidak bisa cas', 'tidak bisa dicas', 'tidak bisa di cas', 'tidak bisa ngecas', 'gagal charge',
      'tidak mengisi daya', 'tidak bisa mengisi daya', 'tidak ngisi daya', 'ga ngisi', 'gak ngisi',
      'baterai kembung', 'baterai drop', 'battery drop', 'batre drop', 'baterai bocor',
      'baterai lemah', 'battery lemah', 'battery rusak', 'baterai rusak', 'batre bermasalah',
      'cepat habis', 'cepet habis', 'boros baterai', 'indikator merah', 'kedip merah', 'blink merah',
      'charging case mati', 'case tidak mengisi',
    ],
    regexPatterns: [
      /\b(tidak|tdk|ga|gak|unable\s+to)\s*(bisa\s+)?(di\s*)?(charge|charging|cas|ngecas|mengisi\s+daya)\b/i,
      /\b(baterai|battery|batre|battrai|batrai)\s*(rusak|lemah|drop|ngedrop|bocor|kembung|mati|bermasalah|kendala)\b/i,
    ],
    keywords: [
      'baterai', 'battery', 'batre', 'battrai', 'batrai', 'charge', 'dicharge', 'charging',
      'cas', 'dicas', 'ngecas', 'ngisi', 'charger', 'merah', 'blink', 'drop', 'ngedrop',
      'kembung', 'bms', 'daya',
    ],
  },
  {
    code: 'Audio - No/Partial Audio',
    labelId: 'Tidak ada suara sama sekali / mati sebelah (kiri/kanan)',
    strongPhrases: [
      'sebelah kiri mati', 'sebelah kanan mati', 'kiri mati', 'kanan mati', 'mati sebelah',
      'tidak ada suara', 'tidak keluar suara', 'tak ada suara', 'no audio', 'no sound',
      'suara hilang', 'suara ilang', 'sebelah tidak ada suara', 'left dead', 'right dead',
      'left earbud not working', 'right earbud not working', 'tidak balance', 'tidak imbang',
      'bass tidak ada', 'one side', 'mute', 'bisu',
    ],
    regexPatterns: [
      /\b(bagian|sebelah|buds?|earbuds?|speaker)\s*(kiri|kanan|l|r)?\s*(tidak|tdk|ga|gak)\s*(keluar|ada|bunyi|berfungsi|working)\b/i,
      /\b(kiri|kanan|left|right)\s*(not\s+working|dead|mati|bermasalah|pelan|no\s+sound)\b/i,
      /\b(suara|audio|bunyi)\s*(tidak\s+ada|kosong|hilang|ilang|mati)\b/i,
    ],
    keywords: [
      'sebelah', 'balance', 'audio', 'suara', 'bunyi', 'tweeter', 'woofer', 'driver',
    ],
  },
  {
    code: 'Audio - Poor Quality',
    labelId: 'Suara pecah / kresek / sember / kecil / putus-putus / dengung',
    strongPhrases: [
      'suara pecah', 'suara kresek', 'suara sember', 'kresek-kresek', 'kresek kresek',
      'putus-putus', 'putus putus', 'suara kecil', 'volume kecil', 'tidak bisa kenceng',
      'suara pelan', 'berdengung', 'mendengung', 'audio cuts in and out', 'poor quality',
      'suara noise', 'suara mendem', 'suara grebek',
    ],
    regexPatterns: [
      /\b(suara|audio|bass)\s*(nya)?\s*(pecah|kresek|sember|kecil|pelan|dengung|putus|grebek|noise|serak|mendem)\b/i,
    ],
    keywords: [
      'kresek', 'sember', 'pecah', 'dengung', 'grebek', 'noise', 'serak', 'distorsi',
      'distortion', 'crackling', 'pelan', 'kenceng', 'cempreng', 'getar', 'bass',
    ],
  },
  {
    code: 'Bluetooth - Problem Pairing/Connecting',
    labelId: 'Bluetooth gagal pairing / tidak terdeteksi / sering putus koneksi',
    strongPhrases: [
      'tidak bisa connect bluetooth', 'gagal pairing', 'tidak bisa pairing', 'susah pairing',
      'tidak bisa connect', 'tidak bisa konek', 'ga bisa konek', 'gak bisa konek',
      'bluetooth putus', 'bluetooth mati', 'bt mati', 'bluetooth error', 'tidak terdeteksi',
    ],
    regexPatterns: [
      /\b(bluetooth|bt)\s*(tidak|tdk|ga|gak)?\s*(bisa\s+)?(connect|konek|pairing|pair|terdeteksi|error|mati|putus)\b/i,
    ],
    keywords: [
      'bluetooth', 'pairing', 'pair', 'paired', 'connect', 'konek', 'koneksi', 'bt', 'disconnect',
    ],
  },
  {
    code: 'Noise Cancellation - No/Poor ANR',
    labelId: 'ANC / Noise Cancelling / Aware Mode tidak berfungsi',
    strongPhrases: ['noise cancel', 'no anc', 'anc mati', 'anc tidak fungsi', 'aware mode', 'transparency mode'],
    keywords: ['anc', 'anr', 'cancelling', 'cancellation', 'aware', 'kedap'],
  },
  {
    code: 'Damage - Product, Accessory or Packaging',
    labelId: 'Kerusakan fisik (patah, retak, sobek, earpad/spons/hinge/kabel rusak)',
    strongPhrases: [
      'rusak fisik', 'engsel patah', 'headband patah', 'earpad sobek', 'cushion rusak',
      'bantalan sobek', 'spons lepas', 'spon lepas', 'ganti spon', 'ganti spons', 'ganti busa',
      'ganti cushion', 'cap lepas', 'copot / lepas', 'dudukan eartips lepas', 'dudukan earclip',
      'eartips patah', 'eartips lepas', 'earbuds nya copot', 'kabel putus', 'jatuh pecah',
      'retak di engsel', 'terkelupas', 'silicone ear',
    ],
    regexPatterns: [
      /\b(ganti|pergantian|copot|lepas|sobek|rusak|patah|retak|terkelupas|mengelupas)\s*(spon|spons|busa|cushion|earpad|earpads|eartip|eartips|earclip|engsel|hinge|headband|silicone|rubber|casing|body|cap|karet)\b/i,
      /\b(spon|spons|busa|cushion|earpad|earpads|eartip|eartips|earclip|engsel|hinge|headband|silicone|rubber|casing|cap)\s*(nya)?\s*(copot|lepas|terlepas|sobek|rusak|patah|retak|hilang|terkelupas)\b/i,
    ],
    keywords: [
      'patah', 'retak', 'sobek', 'copot', 'lepas', 'terlepas', 'earpad', 'earpads',
      'cushion', 'spon', 'spons', 'busa', 'bantalan', 'engsel', 'hinge', 'eartip', 'eartips',
      'earclip', 'fisik', 'penyok', 'lecet', 'housing', 'casing', 'karet', 'terkelupas',
    ],
  },
  {
    code: 'Microphone - No Mic/Poor Mic Response',
    labelId: 'Mikrofon mati / suara tidak terdengar saat telepon / call',
    strongPhrases: ['mic mati', 'microphone mati', 'suara tidak masuk', 'lawan bicara tidak dengar', 'telpon tidak dengar'],
    keywords: ['mic', 'mikrofon', 'microphone', 'panggilan'],
  },
  {
    code: 'Controls - On-Board Controls Problem',
    labelId: 'Tombol / sensor sentuh / dial / volume di unit macet atau error',
    strongPhrases: [
      'tombol mati', 'tombol macet', 'tombol rusak', 'touch tidak fungsi', 'tombol volume',
      'tombol power rusak', 'tombol bluetooth mati', 'control pod',
    ],
    keywords: ['tombol', 'button', 'buttons', 'touch', 'sentuh', 'switch', 'dial', 'slider', 'knop', 'knob'],
  },
  {
    code: 'Controls - Bose App Problem',
    labelId: 'Kendala kontrol unit via Bose App / Bose Music / Bose Connect',
    strongPhrases: ['bose app', 'bose music', 'bose connect', 'kontrol aplikasi'],
    keywords: ['aplikasi', 'app'],
  },
  {
    code: 'Controls - Remote Control Problem',
    labelId: 'Remote control tidak merespon / rusak',
    strongPhrases: ['remote rusak', 'remote tidak fungsi', 'remote mati'],
    keywords: ['remote', 'remot'],
  },
  {
    code: 'Controls - Voice Command Control Problem',
    labelId: 'Perintah suara (Alexa / Google Assistant) gagal',
    strongPhrases: ['voice command', 'google assistant'],
    keywords: ['alexa', 'assistant'],
  },
  {
    code: 'Display - No Display/Difficult to read',
    labelId: 'Layar / display mati, buram, atau angka terpotong',
    strongPhrases: ['display mati', 'layar mati', 'tidak ada tampilan', 'layar buram', 'layar redup'],
    keywords: ['display', 'layar', 'screen', 'lcd', 'oled', 'tampilan'],
  },
  {
    code: 'LED - No LED/Incorrect LED Behavior',
    labelId: 'Lampu LED indikator tidak menyala / kedip terus tidak wajar',
    strongPhrases: [
      'lampu indikator', 'led mati', 'led berkedip', 'kedap-kedip', 'kedip-kedip',
      'blinking', 'lampu kedip', 'lampu pada charging case',
    ],
    keywords: ['led', 'lampu', 'indikator', 'kedip', 'kedap'],
  },
  {
    code: 'Network - Wi-Fi/Wired Network Problem',
    labelId: 'Kendala koneksi Wi-Fi / LAN / AirPlay / Chromecast / SoundTouch',
    strongPhrases: ['tidak bisa wifi', 'gagal connect wifi', 'network error', 'lan mati'],
    keywords: ['wifi', 'network', 'jaringan', 'internet', 'lan', 'ethernet', 'airplay', 'chromecast'],
  },
  {
    code: 'Software - Bose App Problem',
    labelId: 'Bug / crash pada aplikasi Bose',
    strongPhrases: ['app crash', 'aplikasi error', 'aplikasi keluar'],
    keywords: ['crash'],
  },
  {
    code: 'Software - Product Update Problem',
    labelId: 'Gagal update firmware / stuck updating / software hang',
    strongPhrases: ['update firmware', 'gagal update', 'stuck update', 'firmware error', 'software problem'],
    keywords: ['update', 'firmware', 'software', 'upgrade', 'stuck', 'hang', 'freeze'],
  },
  {
    code: 'Video - No Video or Poor Video Quality',
    labelId: 'Tidak ada gambar / video HDMI ke TV bermasalah',
    strongPhrases: ['tidak ada gambar', 'hdmi mati', 'no video', 'video putus'],
    keywords: ['video', 'hdmi', 'gambar', 'arc', 'earc'],
  },
  {
    code: 'Source - AM/FM or DAB Radio Problem',
    labelId: 'Radio AM/FM / DAB tidak menangkap siaran / noise',
    keywords: ['radio', 'dab', 'tuner', 'antena'],
  },
  {
    code: 'Source - CD/DVD or Cassette Problem',
    labelId: 'Pemutar CD / DVD / kaset macet atau error baca disc',
    strongPhrases: ['cd error', 'dvd error', 'tidak bisa baca cd', 'tidak bisa baca dvd', 'disc error'],
    keywords: ['cd', 'dvd', 'disc', 'disk', 'optik', 'kaset', 'eject'],
  },
  {
    code: 'Source - Stored Music Library Problem',
    labelId: 'Gagal putar file musik lokal / NAS / USB storage',
    keywords: ['usb', 'nas', 'flashdisk', 'stored', 'library'],
  },
  {
    code: 'Source - Streaming Service Problem',
    labelId: 'Kendala layanan streaming / AUX input source',
    keywords: ['spotify', 'streaming', 'tidal', 'deezer', 'tunein', 'aux'],
  },
  {
    code: 'Voice Prompt - Problem with voice prompt',
    labelId: 'Suara panduan (voice prompt) hilang / bahasa salah / putus',
    strongPhrases: ['voice prompt', 'suara panduan'],
    keywords: ['prompt', 'panduan'],
  },
  {
    code: 'Setup - Product/Component/Feature',
    labelId: 'Kesulitan setup awal / sinkronisasi antar komponen (subwoofer/surround)',
    strongPhrases: ['tidak bisa setup', 'gagal pairing subwoofer', 'surround tidak konek'],
    keywords: ['setup', 'sinkron', 'adapiq'],
  },
  {
    code: 'Settings - User Settings Not Retained',
    labelId: 'Pengaturan EQ / preset / alarm hilang setelah dimatikan',
    keywords: ['setting', 'preset', 'alarm', 'eq'],
  },
  {
    code: 'Miscellaneous - Part/Accessory Request',
    labelId: 'Permintaan beli sparepart / aksesoris (kabel, adaptor, case, tip)',
    strongPhrases: ['mau beli sparepart', 'mau beli sperpat', 'beli part', 'request part', 'replacement part'],
    regexPatterns: [
      /\b(beli|pesan|butuh|order)\s*(part|sparepart|sperpat|aksesoris|charger|kabel|eartip|eartips)\b/i,
    ],
    keywords: ['aksesoris', 'accessory', 'eartip', 'wingtip', 'sperpat'],
  },
  {
    code: 'Miscellaneous - Style, Comfort or Fit',
    labelId: 'Kendala kenyamanan pemakaian / ukuran tidak pas',
    keywords: ['nyaman', 'kebesaran', 'kekecilan'],
  },
  {
    code: 'Safety - Potential Safety Concern',
    labelId: 'Overheat berlebih / bau gosong / berasap / potensi bahaya listrik',
    strongPhrases: ['bau gosong', 'berasap', 'meledak', 'terbakar', 'nyetrum', 'panas sekali', 'overheat'],
    keywords: ['gosong', 'asap', 'bakar', 'overheat', 'meledak', 'nyetrum'],
  },
  {
    code: 'Feedback - Feature Request',
    labelId: 'Masukan / permintaan fitur produk dari pelanggan',
    keywords: ['fitur', 'feedback'],
  },
];

export interface SymptomMatchResult {
  code: string;
  labelId: string;
  confidence: 'high' | 'medium' | 'low';
  source: 'saved' | 'auto' | 'fallback';
  matchedTerms: string[];
}

export interface SymptomSourceFields {
  principalSymptomCode?: unknown;
  techNotes?: unknown;
  voidReason?: unknown;
  diagnosis?: unknown;
  technicianNote?: unknown;
  issueSummary?: unknown;
  issue?: unknown;
  productName?: unknown;
  costDetails?: unknown;
  partApprovedItems?: unknown;
  neededSpareparts?: unknown;
}

function collectPartsText(t: SymptomSourceFields): string {
  const tokens: string[] = [];
  for (const list of [t.costDetails, t.partApprovedItems, t.neededSpareparts]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string') tokens.push(item);
      else if (item && typeof item === 'object' && 'name' in item) {
        tokens.push(String((item as { name?: string }).name || ''));
      }
    }
  }
  return tokens.join(' ');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchWordKeyword(haystack: string, kw: string): boolean {
  if (!haystack) return false;
  // Gunakan batas kata penuh pada kata kunci alfabet agar "pair" tidak cocok "unrepair",
  // "disc" tidak cocok "discontinued", dan "connect" tidak cocok "connector".
  return new RegExp(`(^|[^a-z0-9])${escapeRegex(kw)}([^a-z0-9]|$)`, 'i').test(haystack);
}

/**
 * Mencocokkan catatan teknisi + keluhan pelanggan + daftar part ke salah satu
 * dari 29 Bose Principal Symptom Codes resmi secara otomatis.
 */
export function matchBoseSymptomCode(fields: SymptomSourceFields): SymptomMatchResult {
  const saved = String(fields.principalSymptomCode || '').trim();
  if (saved) {
    const found = BOSE_SYMPTOM_CODES.find(c => c.code.toLowerCase() === saved.toLowerCase());
    if (found) {
      return {
        code: found.code,
        labelId: found.labelId,
        confidence: 'high',
        source: 'saved',
        matchedTerms: ['Tersimpan di tiket'],
      };
    }
  }

  // Gabungkan catatan teknisi (bobot tertinggi karena berisi hasil analisa teknis) + keluhan + part
  const techText = [fields.techNotes, fields.diagnosis, fields.technicianNote, fields.voidReason]
    .map(v => String(v || '').trim())
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const issueText = [fields.issueSummary, fields.issue]
    .map(v => String(v || '').trim())
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const partsText = collectPartsText(fields).toLowerCase();
  const combined = `${techText} ${issueText} ${partsText}`.trim();

  if (!combined) {
    return {
      code: 'Audio - No/Partial Audio',
      labelId: 'Tidak ada suara sama sekali / mati sebelah (kiri/kanan)',
      confidence: 'low',
      source: 'fallback',
      matchedTerms: [],
    };
  }

  let bestDef = BOSE_SYMPTOM_CODES[0];
  let bestScore = 0;
  let bestTerms: string[] = [];

  for (const def of BOSE_SYMPTOM_CODES) {
    let score = 0;
    const matched: string[] = [];

    for (const phrase of def.strongPhrases || []) {
      if (techText.includes(phrase)) {
        score += 12;
        matched.push(phrase);
      } else if (issueText.includes(phrase)) {
        score += 9;
        matched.push(phrase);
      } else if (partsText.includes(phrase)) {
        score += 6;
        matched.push(phrase);
      }
    }

    for (const re of def.regexPatterns || []) {
      if (re.test(techText)) {
        score += 11;
        matched.push('pola teknis');
      } else if (re.test(issueText)) {
        score += 9;
        matched.push('pola keluhan');
      }
    }

    for (const kw of def.keywords) {
      if (matchWordKeyword(techText, kw)) {
        score += 5;
        if (!matched.includes(kw)) matched.push(kw);
      } else if (matchWordKeyword(issueText, kw)) {
        score += 3;
        if (!matched.includes(kw)) matched.push(kw);
      } else if (matchWordKeyword(partsText, kw)) {
        score += 3;
        if (!matched.includes(kw)) matched.push(kw);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestDef = def;
      bestTerms = matched;
    }
  }

  if (bestScore >= 10) {
    return {
      code: bestDef.code,
      labelId: bestDef.labelId,
      confidence: 'high',
      source: 'auto',
      matchedTerms: bestTerms.slice(0, 4),
    };
  }

  if (bestScore >= 3) {
    return {
      code: bestDef.code,
      labelId: bestDef.labelId,
      confidence: 'medium',
      source: 'auto',
      matchedTerms: bestTerms.slice(0, 4),
    };
  }

  return {
    code: 'Audio - No/Partial Audio',
    labelId: 'Tidak ada suara sama sekali / mati sebelah (kiri/kanan)',
    confidence: 'low',
    source: 'fallback',
    matchedTerms: [],
  };
}
