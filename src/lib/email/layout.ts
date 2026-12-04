// Satu desain untuk semua email bose.id. Ubah tampilan email cukup di file ini.
//
// Aturan email (jangan diganti pola web biasa):
//  • tata letak pakai <table> + style inline. Gmail & Outlook tidak konsisten mendukung
//    flex/gap, jadi tombol bisa dempet dan baris total berantakan;
//  • logo pakai URL yang di-hosting (data-URI tidak tampil di Outlook desktop).
//
// PENTING: parameter bertipe "html" TIDAK di-escape di sini. Teks dari pelanggan/staf
// wajib lewat esc() dulu di pemanggil. Label, judul tombol, dan URL di-escape otomatis
// hanya kalau disebut "text" pada komentar fungsinya.

const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";
const INK = '#111111';
const BODY = '#3d3d3d';
const MUTED = '#737373';
const LINE = '#e2e2e2';

// Gaya: surat/struk resmi. Putih polos, satu warna tinta, pemisah garis tipis.
// Jangan tambahkan kartu, kotak berlatar, label berwarna, atau emoji.

export const esc = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Nama perusahaan di footer, mengikuti merek email. */
export const companyOf = (brand: string) => (brand === 'Breville' ? 'PT Inti Berkat Jaya' : 'PT Prima Audio Indonesia');

export const rupiah = (n: unknown) => `Rp ${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;

const table = (inner: string, style = '') =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;${style}">${inner}</table>`;

/** Paragraf isi. `html`. */
export const p = (html: string) =>
  `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${BODY};">${html}</p>`;

/** Catatan kecil abu-abu. `html`. */
export const fine = (html: string) =>
  `<p style="margin:18px 0 0;font-size:12.5px;line-height:1.65;color:${MUTED};">${html}</p>`;

export const strong = (html: string) => `<strong style="color:${INK};font-weight:700;">${html}</strong>`;

/** Judul bagian kecil. Teks tetap (bukan input). */
export const heading = (text: string) =>
  `<p style="margin:30px 0 0;padding:0 0 8px;border-bottom:1px solid ${INK};font-size:14px;font-weight:700;color:${INK};">${text}</p>`;

export type DetailRow = {
  label: string;
  /** html */
  value: string;
};

/** Rincian (nomor order, tiket, status, dst): label kiri, isi kanan. Baris kosong dilewati. */
export function details(rows: (DetailRow | false | null | undefined | '')[]) {
  const list = rows.filter((r): r is DetailRow => !!r && r.value !== '');
  if (!list.length) return '';
  const cell = `padding:10px 0;border-bottom:1px solid ${LINE};font-size:14px;line-height:1.55;`;
  return table(list.map((r) =>
    `<tr><td width="40%" valign="top" style="${cell}padding-right:14px;color:${MUTED};">${r.label}</td><td valign="top" align="right" style="${cell}color:${INK};font-weight:700;word-break:break-word;">${r.value}</td></tr>`,
  ).join(''), `margin:22px 0 24px;border-top:1px solid ${INK};`);
}

export type Item = {
  /** html */
  name: string;
  /** html, baris kecil di bawah nama (boleh beberapa) */
  meta?: (string | false | null | undefined)[];
  qty?: number | string;
  /** html */
  amount: string;
  image?: string;
};

/** Daftar barang: nama + keterangan di kiri, harga di kanan. Aman di layar sempit. */
export function itemList(items: Item[]) {
  return table(items.map((it) => {
    const meta = [it.qty !== undefined && it.qty !== '' ? `Jumlah: ${it.qty}` : '', ...(it.meta ?? [])].filter(Boolean)
      .map((m) => `<div style="font-size:12.5px;color:${MUTED};line-height:1.6;">${m}</div>`).join('');
    const img = it.image
      ? `<td width="64" valign="top" style="padding:14px 12px 14px 0;border-bottom:1px solid ${LINE};"><img src="${esc(it.image)}" width="52" height="52" alt="" style="display:block;width:52px;height:52px;object-fit:contain;" /></td>`
      : '';
    return `<tr>${img}<td valign="top" style="padding:14px 12px 14px 0;border-bottom:1px solid ${LINE};"><div style="font-size:14px;font-weight:700;color:${INK};line-height:1.5;">${it.name}</div>${meta}</td><td valign="top" align="right" style="padding:14px 0;border-bottom:1px solid ${LINE};font-size:14px;color:${INK};white-space:nowrap;">${it.amount}</td></tr>`;
  }).join(''));
}

export type TotalRow = {
  label: string;
  /** html */
  value: string;
  grand?: boolean;
};

export function totals(rows: (TotalRow | false | null | undefined | '')[]) {
  const list = rows.filter((r): r is TotalRow => !!r);
  return table(list.map((r, i) => {
    const gap = r.grand && i ? '<tr><td colspan="2" style="height:8px;line-height:8px;font-size:0;">&nbsp;</td></tr>' : '';
    const pad = r.grand ? `padding:13px 0 0;border-top:1px solid ${INK};` : 'padding:4px 0;';
    const look = r.grand ? `font-size:16px;font-weight:700;color:${INK};` : `font-size:14px;color:${BODY};`;
    return `${gap}<tr><td style="${pad}${look}">${r.label}</td><td align="right" style="${pad}${look}white-space:nowrap;">${r.value}</td></tr>`;
  }).join(''), 'margin:10px 0 22px;');
}

/** Tombol utama berupa blok hitam; yang kedua cukup tautan teks. `label` teks tetap, `href` di-escape di sini. */
export function button(label: string, href: string, variant: 'primary' | 'secondary' = 'primary') {
  const link = `href="${esc(href)}" target="_blank"`;
  if (variant === 'secondary') {
    return `<p style="margin:16px 0 0;text-align:center;font-size:14px;"><a ${link} style="color:${INK};text-decoration:underline;">${label}</a></p>`;
  }
  return table(`<tr><td align="center" bgcolor="${INK}" style="background:${INK};"><a ${link} style="display:block;padding:15px 24px;font-family:${FONT};font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;">${label}</a></td></tr>`, 'margin:12px 0 0;');
}

/** Beberapa tombol ditumpuk dengan jarak. */
export const actions = (...buttons: (string | false | null | undefined)[]) =>
  `<div style="margin:24px 0 8px;">${buttons.filter(Boolean).join('')}</div>`;

/** Bagian berjudul untuk ketentuan/penjelasan. `html`. */
export const section = (title: string, html: string) =>
  `<div style="margin:28px 0 0;padding:16px 0 0;border-top:1px solid ${LINE};"><div style="font-size:13px;font-weight:700;color:${INK};margin:0 0 6px;">${title}</div><div style="font-size:12.5px;line-height:1.7;color:${BODY};">${html}</div></div>`;

/** PIN atau kode. `code` & `note` = html. */
export const codeBlock = (label: string, code: string, note = '') =>
  `<div style="margin:22px 0;"><div style="font-size:13px;color:${MUTED};margin:0 0 4px;">${label}</div><div style="font-size:30px;font-weight:700;letter-spacing:6px;color:${INK};line-height:1.35;">${code}</div>${note ? `<div style="font-size:12.5px;color:${MUTED};margin:4px 0 0;line-height:1.6;">${note}</div>` : ''}</div>`;

export const steps = (title: string, items: string[]) =>
  section(title, `<ol style="margin:0;padding:0 0 0 18px;">${items.map((s) => `<li style="margin:0 0 4px;">${s}</li>`).join('')}</ol>`);

/** Tabel data untuk email internal. Judul kolom teks tetap, isi sel `html`. */
export function dataTable(head: string[], rows: string[][]) {
  const th = head.map((h) => `<th align="left" style="padding:8px 10px 8px 0;border-bottom:1px solid ${INK};font-size:12px;color:${MUTED};font-weight:400;">${h}</th>`).join('');
  const body = rows.map((r) => `<tr>${r.map((c) => `<td valign="top" style="padding:10px 10px 10px 0;border-bottom:1px solid ${LINE};font-size:13.5px;color:${INK};line-height:1.5;">${c}</td>`).join('')}</tr>`).join('');
  return table(`<tr>${th}</tr>${body}`, 'margin:0 0 8px;');
}

export type EmailOptions = {
  siteUrl: string;
  brand?: 'Bose' | 'Breville';
  /** Teks pratinjau di daftar inbox (teks biasa, di-escape di sini). */
  preheader: string;
  /** Nama jenis dokumen di bawah logo, mis. "Struk digital resmi". */
  eyebrow?: string;
  /** html */
  title: string;
  /** html */
  body: string;
  /** Baris footer (html), mis. nama perusahaan. */
  footer: string[];
};

export function emailLayout(o: EmailOptions) {
  const breville = o.brand === 'Breville';
  const logo = `${o.siteUrl}${breville ? '/breville-logo.png' : '/bose-logo.png'}`;
  // Ukuran mengikuti rasio asli file logo (bose 798x96, breville 960x239).
  const [w, h] = breville ? [112, 28] : [125, 15];
  const eyebrow = o.eyebrow ? `<td align="right" valign="middle" style="font-size:12.5px;color:${MUTED};">${o.eyebrow}</td>` : '';
  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
</head>
<body style="margin:0;padding:0;background:#ffffff;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:#ffffff;">${esc(o.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background:#ffffff;font-family:${FONT};">
<tr><td align="center" style="padding:0 22px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:540px;text-align:left;">
<tr><td style="padding:34px 0 22px;border-bottom:1px solid ${LINE};">${table(`<tr><td valign="middle"><img src="${esc(logo)}" width="${w}" height="${h}" alt="${breville ? 'Breville' : 'Bose'}" style="display:block;width:${w}px;height:${h}px;border:0;color:${INK};font-size:18px;font-weight:700;" /></td>${eyebrow}</tr>`)}</td></tr>
<tr><td style="padding:30px 0 36px;">
<h1 style="margin:0 0 16px;font-size:21px;line-height:1.35;font-weight:700;color:${INK};">${o.title}</h1>
${o.body}
</td></tr>
<tr><td style="padding:18px 0 34px;border-top:1px solid ${LINE};font-size:12px;line-height:1.75;color:${MUTED};">${o.footer.map((f) => `<div>${f}</div>`).join('')}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}
