import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { actions, button, dataTable, emailLayout, esc, p } from '@/lib/email/layout';
import type { SuggestedItem } from '@/lib/accurateMatch';

type Variant = { productName: string; color: string; candidates: SuggestedItem[]; guess?: boolean };

/**
 * Email ke admin: varian di web yang belum terhubung ke kode barang Accurate. Selama
 * belum dipasangkan, stoknya tampil habis di web.
 */
export async function mailUnmatchedVariants(variants: Variant[]) {
  const to = process.env.ADMIN_ALERT_EMAIL || process.env.SMTP_EMAIL;
  if (!to || !mailConfigured()) return;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id';
  const hint = (v: Variant) => {
    const top = v.candidates[0];
    if (!top) return 'Tidak ada yang mirip di Accurate';
    if (v.guess && top.sameColor === false) return 'Warna ini sepertinya belum ada di Accurate';
    return `${esc(top.no)}<br/><span style="color:#737373;font-size:12.5px;">${esc(top.name)}</span>`;
  };
  const html = emailLayout({
    siteUrl,
    eyebrow: 'Laporan internal',
    preheader: `${variants.length} warna produk belum terhubung ke Accurate.`,
    title: `${variants.length} warna belum terhubung ke Accurate`,
    body: [
      p('Nama produk di web tidak cocok dengan nama barang di Accurate SIM, jadi stoknya tampil <strong>habis</strong> di web sampai kodenya dipasangkan. Cukup sekali per warna.'),
      dataTable(
        ['Produk', 'Tebakan kode'],
        variants.map((v) => [`${esc(v.productName)}<br/><span style="color:#737373;font-size:12.5px;">${esc(v.color)}</span>`, hint(v)])
      ),
      p('Buka Inventory, pilih filter <strong>Belum terhubung</strong>, lalu pasangkan kodenya. Warna yang memang tidak dijual lewat Accurate cukup dilewati.'),
      actions(button('Buka Inventory', `${siteUrl}/admin9726/inventory`)),
    ].join(''),
    footer: ['Email otomatis internal Bose Indonesia'],
  });
  await createMailTransport().sendMail({
    from: mailFrom('Bose Indonesia System'),
    replyTo: mailReplyTo(),
    to,
    subject: `${variants.length} warna produk belum terhubung ke Accurate - Bose Indonesia`,
    html,
  });
}
