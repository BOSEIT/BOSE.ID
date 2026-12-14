/**
 * Samarkan data pribadi pelanggan (PII) untuk akun mode Viewer (mis. verifikasi Midtrans).
 * Dipakai bersama kelas CSS `blur-[4px] select-none` agar tidak terbaca maupun tersalin.
 */
export function maskName(value?: string | null): string {
  const s = String(value || '').trim();
  if (!s) return 'Pelanggan';
  return s
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? '*' : `${part[0]}${'*'.repeat(Math.min(4, part.length - 1))}`))
    .join(' ');
}

export function maskPhone(value?: string | null): string {
  const s = String(value || '').trim();
  if (!s) return '-';
  if (s.length <= 4) return '****';
  return `${s.slice(0, 3)}${'*'.repeat(Math.max(4, s.length - 5))}${s.slice(-2)}`;
}

export function maskEmail(value?: string | null): string {
  const s = String(value || '').trim();
  if (!s || !s.includes('@')) return s ? '***@***' : '-';
  const [local, domain] = s.split('@');
  const maskedLocal = local.length <= 1 ? '*' : `${local[0]}***`;
  return `${maskedLocal}@${domain}`;
}

export function maskAddress(value?: string | null): string {
  const s = String(value || '').trim();
  if (!s) return '-';
  return '••••••••••••••••••••';
}

export const PII_BLUR_CLASS = 'blur-[4px] select-none pointer-events-none';
