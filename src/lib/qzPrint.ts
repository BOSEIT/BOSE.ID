import { toPng } from 'html-to-image';
import { auth } from '@/lib/firebase';
import { authHeaders } from '@/lib/ticketAccess';

// Cetak langsung ke printer lewat QZ Tray (aplikasi kecil di komputer toko) — browser
// sendiri nggak bisa milih printer. Pilihan printer disimpan per komputer; komputer yang
// belum diatur nggak nyentuh QZ sama sekali dan tetap pakai dialog cetak biasa.

export type PrintKind = 'label' | 'a4';

const STORAGE_KEY: Record<PrintKind, string> = { label: 'qz_printer_label', a4: 'qz_printer_a4' };

// Halaman digambar jadi PNG dulu karena QZ nggak pakai mesin cetak Chrome. pixelRatio
// disamakan dengan DPI printer (CSS = 96 dpi) biar teks label thermal nggak pecah.
const PROFILE: Record<PrintKind, { pixelRatio: number; config: Record<string, unknown> }> = {
  label: {
    pixelRatio: 203 / 96,
    config: {
      units: 'in',
      size: { width: 40 / 25.4, height: 30 / 25.4 },
      margins: 0,
      density: 203,
      colorType: 'blackwhite',
      interpolation: 'nearest-neighbor',
      scaleContent: true,
    },
  },
  a4: {
    pixelRatio: 300 / 96,
    config: {
      units: 'in',
      size: { width: 210 / 25.4, height: 297 / 25.4 },
      // Printer inkjet nggak bisa nyetak sampai tepi kertas.
      margins: 0.16,
      density: 300,
      colorType: 'grayscale',
      scaleContent: true,
    },
  },
};

export function getSavedPrinter(kind: PrintKind): string {
  try {
    return localStorage.getItem(STORAGE_KEY[kind]) || '';
  } catch {
    return '';
  }
}

export function savePrinter(kind: PrintKind, name: string) {
  try {
    if (name) localStorage.setItem(STORAGE_KEY[kind], name);
    else localStorage.removeItem(STORAGE_KEY[kind]);
  } catch {
    // Tanpa penyimpanan, komputer ini tetap pakai dialog cetak.
  }
}

// Sebagian driver printer label menaruh gambar lebih ke kiri dari stikernya, dan selisihnya
// beda-beda tiap printer — jadi bisa dikalibrasi per komputer.
const LABEL_OFFSET_KEY = 'qz_label_offset_mm';
export const MAX_LABEL_OFFSET_MM = 15;

export function getLabelOffsetMm(): number {
  try {
    const value = Number(localStorage.getItem(LABEL_OFFSET_KEY));
    return Number.isFinite(value) ? Math.min(Math.max(value, 0), MAX_LABEL_OFFSET_MM) : 0;
  } catch {
    return 0;
  }
}

export function saveLabelOffsetMm(mm: number) {
  try {
    localStorage.setItem(LABEL_OFFSET_KEY, String(mm));
  } catch {
    // Tanpa penyimpanan, label dicetak tanpa geseran.
  }
}

function printConfig(kind: PrintKind) {
  const { config } = PROFILE[kind];
  if (kind !== 'label') return config;
  // Halaman ikut dilebarkan biar gambar tetap 1:1 dan sisi kanannya nggak terpotong.
  const offset = getLabelOffsetMm() / 25.4;
  return { ...config, size: { width: 40 / 25.4 + offset, height: 30 / 25.4 }, margins: { top: 0, right: 0, bottom: 0, left: offset } };
}

let securityReady = false;

async function connectQz() {
  const qz = (await import('qz-tray')).default;
  if (!securityReady) {
    qz.security.setCertificatePromise((resolve: (cert: string) => void, reject: (err: unknown) => void) => {
      fetch('/qz/override.crt').then(res => (res.ok ? res.text() : Promise.reject(new Error('Sertifikat QZ tidak ditemukan')))).then(resolve, reject);
    });
    qz.security.setSignatureAlgorithm('SHA512');
    qz.security.setSignaturePromise((toSign: string) => (resolve: (signature: string) => void, reject: (err: unknown) => void) => {
      signForQz(toSign).then(resolve, reject);
    });
    securityReady = true;
  }
  if (!qz.websocket.isActive()) await qz.websocket.connect({ retries: 0 });
  return qz;
}

async function signForQz(toSign: string): Promise<string> {
  // Tab cetak baru dibuka: sesi login bisa belum kebaca saat QZ minta tanda tangan.
  await auth.authStateReady();
  const res = await fetch('/api/service/print-sign', {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify({ request: toSign }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.signature) throw new Error(data.error || 'Gagal menandatangani perintah cetak.');
  return data.signature;
}

export async function listPrinters(): Promise<string[]> {
  const qz = await connectQz();
  const found = await qz.printers.find();
  return Array.isArray(found) ? found : [found];
}

export async function renderSheets(kind: PrintKind, sheets: HTMLElement[]): Promise<string[]> {
  const images: string[] = [];
  for (const sheet of sheets) {
    images.push(await toPng(sheet, {
      pixelRatio: PROFILE[kind].pixelRatio,
      backgroundColor: '#ffffff',
      style: { boxShadow: 'none', border: '0', margin: '0' },
    }));
  }
  return images;
}

export async function printSheets(kind: PrintKind, printer: string, sheets: HTMLElement[]) {
  const images = await renderSheets(kind, sheets);
  const qz = await connectQz();
  const config = qz.configs.create(printer, { ...printConfig(kind), jobName: kind === 'label' ? 'Label Unit Service' : 'Surat Serah Terima' });
  await qz.print(config, images.map(image => ({
    type: 'pixel',
    format: 'image',
    flavor: 'base64',
    data: image.split(',')[1],
  })));
}

export const PRINT_SHEET_ATTR = 'data-print-sheet';

export type PrintResult = { direct: true; printer: string } | { direct: false; error?: string };

// Dipakai halaman cetak: langsung ke printer kalau komputer ini sudah diatur, selain itu
// (atau kalau QZ mati) balik ke dialog cetak biar staf tetap bisa nyetak.
export async function printPage(kind: PrintKind): Promise<PrintResult> {
  const printer = getSavedPrinter(kind);
  if (!printer) {
    window.print();
    return { direct: false };
  }
  try {
    await printSheets(kind, printer, Array.from(document.querySelectorAll<HTMLElement>(`[${PRINT_SHEET_ATTR}]`)));
    return { direct: true, printer };
  } catch (error) {
    console.error('Cetak langsung gagal:', error);
    window.print();
    return { direct: false, error: `Cetak langsung ke ${printer} gagal. Pastikan QZ Tray jalan, lalu pilih printer di dialog.` };
  }
}
