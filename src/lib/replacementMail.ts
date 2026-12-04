import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { STATUS_LABEL, type Replacement } from '@/lib/replacement';
import { emailLayout, dataTable, button, actions } from '@/lib/email/layout';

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
  return emailLayout({
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id',
    eyebrow: 'Service Center, internal',
    preheader: `${r.product} - ${r.customerName}`,
    title: `Pengajuan ganti unit ${esc(r.id)}`,
    body: dataTable(['Rincian', ''], rows.filter(([, v]) => v.trim()).map(([k, v]) => [`<span style="color:#737373;">${k}</span>`, `<strong>${esc(v)}</strong>`]))
      + actions(button('Buka pengajuan', link)),
    footer: ['Email otomatis internal Bose Service Center'],
  });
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
