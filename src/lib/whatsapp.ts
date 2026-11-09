import { normalizePhone } from '@/lib/phone';

// Server-only. Kirim WhatsApp otomatis (bukan wa.me yang dibuka staf — lihat
// waMessage.ts buat yang itu). Provider dipilih lewat env, jadi bisa mulai dari
// Fonnte lalu pindah ke API resmi Meta tanpa ubah pemanggil:
//
//   WA_PROVIDER=fonnte  + FONNTE_TOKEN
//   WA_PROVIDER=meta    + WA_META_TOKEN + WA_META_PHONE_NUMBER_ID
//                         (+ WA_META_TEMPLATE_LANG, default "id")
//
// Meta cuma boleh kirim pesan duluan pakai TEMPLATE yang sudah di-approve — jadi
// tiap pemanggil wajib kasih `template` (nama + parameter body berurutan) di
// samping `text` bebas yang dipakai Fonnte. Tanpa provider: dilewati diam-diam
// (return sent:false), pemanggil tetap jalan pakai email / catatan di tiket.

export type WhatsAppMessage = {
  to: string;
  text: string;
  template?: { name: string; params: string[] };
};

export type WhatsAppResult = { sent: boolean; provider: string; error?: string };

export const whatsappConfigured = () => {
  const p = process.env.WA_PROVIDER;
  if (p === 'fonnte') return !!process.env.FONNTE_TOKEN;
  if (p === 'meta') return !!(process.env.WA_META_TOKEN && process.env.WA_META_PHONE_NUMBER_ID);
  return false;
};

export async function sendWhatsApp({ to, text, template }: WhatsAppMessage): Promise<WhatsAppResult> {
  const provider = process.env.WA_PROVIDER || 'none';
  const digits = to ? normalizePhone(to) : '';
  if (digits.length < 10) return { sent: false, provider, error: 'nomor tidak valid' };
  if (!whatsappConfigured()) return { sent: false, provider, error: 'provider WA belum diset' };

  try {
    if (provider === 'fonnte') {
      const body = new URLSearchParams({ target: digits, message: text, countryCode: '62' });
      const res = await fetch('https://api.fonnte.com/send', {
        method: 'POST',
        headers: { Authorization: process.env.FONNTE_TOKEN! },
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.status === false) return { sent: false, provider, error: data?.reason || `HTTP ${res.status}` };
      return { sent: true, provider };
    }

    if (provider === 'meta') {
      if (!template) return { sent: false, provider, error: 'template Meta tidak diset untuk pesan ini' };
      const res = await fetch(`https://graph.facebook.com/v21.0/${process.env.WA_META_PHONE_NUMBER_ID}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.WA_META_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: digits,
          type: 'template',
          template: {
            name: template.name,
            language: { code: process.env.WA_META_TEMPLATE_LANG || 'id' },
            components: [{ type: 'body', parameters: template.params.map(p => ({ type: 'text', text: p })) }],
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { sent: false, provider, error: data?.error?.message || `HTTP ${res.status}` };
      return { sent: true, provider };
    }

    return { sent: false, provider, error: 'provider tidak dikenal' };
  } catch (err: any) {
    return { sent: false, provider, error: err?.message || 'gagal kirim' };
  }
}
