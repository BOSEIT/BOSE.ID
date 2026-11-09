// Nomor HP Indonesia suka ditulis beda-beda (08123..., +628123..., 8123..., ada
// spasi/strip) — disamain dulu ke satu bentuk (62xxxxxxxxxx) biar tiket-tiket
// dari orang yang sama bisa kesambung meskipun format ketikannya beda tiap kali.
export function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0')) digits = '62' + digits.slice(1);
  else if (!digits.startsWith('62')) digits = '62' + digits;
  return digits;
}
