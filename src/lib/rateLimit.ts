/**
 * Batas percobaan per IP. Disimpan di memori per instance, jadi hanya memperlambat tebak-tebakan,
 * bukan menghentikan penyerang dengan banyak IP.
 */
const hits = new Map<string, number[]>();

export function tooManyRequests(request: Request, name: string, max: number, windowMs = 10 * 60_000): boolean {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  const key = `${name}:${ip}`;
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > max;
}
