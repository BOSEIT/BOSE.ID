// Termasuk tanda hubung unicode (U+2010–U+2015) yang sering dipakai model.
const PHONE_RE = /(?:\+?62|\b0)(?:[\s().\u2010-\u2015-]*\d){8,13}/g;
const phoneKey = (raw: string) => raw.replace(/\D/g, '').replace(/^62/, '0');

/** true kalau balasan memuat nomor telepon yang tidak ada di data acuan (indikasi karangan). */
export function hasUnknownPhoneNumber(reply: string, grounding: string): boolean {
  const known = new Set((grounding.match(PHONE_RE) || []).map(phoneKey));
  return (reply.match(PHONE_RE) || []).some(p => !known.has(phoneKey(p)));
}
