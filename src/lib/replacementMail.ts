import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { STATUS_LABEL, type Replacement } from '@/lib/replacement';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Judul sama untuk satu pengajuan supaya semua kabar menyatu dalam satu utas email. */
export const mailSubject = (r: Replacement) => `[${r.id}] Ganti unit: ${r.product} - ${r.customerName}`.replace(/[\r\n]+/g, ' ');

export function mailHtml(r: Replacement, link: string) {
  const rows: [string, string][] = [
    ['Status', STATUS_LABEL[r.status]], ['Customer', `${r.customerName} ${r.customerPhone}`], ['Produk', r.product], ['SN unit lama', r.oldSerial],
    ['Keluhan', r.complaint], ['Kirim ke', r.deliverTo],
    ['Verifikasi teknisi', r.verification ? `${r.verification.verdict === 'RUSAK' ? 'Rusak' : 'Tidak rusak'} - ${r.verification.name}: ${r.verification.note}` : ''],
    ['Disetujui oleh', r.approval ? `${r.approval.name}${r.approval.note ? `: ${r.approval.note}` : ''}` : ''],
    ['No. DIP', r.dipNumber], ['No. DO', r.doNumber], ['SN pengganti', r.replacementSerial], ['Driver / kurir', r.driver], ['Alasan', r.closeReason],
  ];
  return `<div style="font-family:Arial,sans-serif;color:#111;font-size:14px"><h2 style="margin:0 0 12px">${esc(r.id)}</h2><table cellpadding="6" style="border-collapse:collapse">${rows
    .filter(([, v]) => v.trim())
    .map(([k, v]) => `<tr><td style="color:#666;vertical-align:top;border-bottom:1px solid #eee">${k}</td><td style="border-bottom:1px solid #eee"><b>${esc(v)}</b></td></tr>`)
    .join('')}</table><p><a href="${esc(link)}" style="background:#000;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none">Buka pengajuan</a></p></div>`;
}

export async function sendReplacementMail(r: Replacement, to: string[], link: string): Promise<{ messageId?: string; error?: string }> {
  const recipients = [...new Set(to.filter((e) => e && !e.endsWith('.local')))];
  if (!recipients.length) return { error: 'Belum ada alamat email tujuan.' };
  if (!mailConfigured()) return { error: 'Email server belum diatur.' };
  try {
    const first = r.mail?.messageId;
    const info = await createMailTransport().sendMail({
      from: mailFrom('Bose Service Center'), replyTo: mailReplyTo(), to: recipients,
      subject: (first ? 'Re: ' : '') + mailSubject(r), html: mailHtml(r, link),
      ...(first ? { inReplyTo: first, references: first } : {}),
    });
    return { messageId: first ?? info.messageId };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
