import { NextResponse } from 'next/server';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, fine, details, button, actions, esc } from '@/lib/email/layout';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';

export async function POST(request: Request) {
  try {
    const admin = await verifyAdminRequest(request);
    if (!admin) {
      return NextResponse.json({ error: 'Akses ditolak' }, { status: 401 });
    }

    const { emails, productName, productSlug, color } = await request.json();

    if (!emails?.length || !productName) {
      return NextResponse.json({ error: 'Data tidak lengkap' }, { status: 400 });
    }

    const transporter = createMailTransport();

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
    const productUrl = productSlug ? `${siteUrl}/product/${productSlug}` : `${siteUrl}/shop`;
    const colorLabel = color && color !== 'Standard' ? ` (${color})` : '';
    const htmlBody = emailLayout({
      siteUrl,
      preheader: `${productName}${colorLabel} sudah tersedia lagi.`,
      title: 'Produk yang Anda tunggu sudah ada',
      body: [
        p('Kabar baik, produk yang Anda pantau sudah tersedia kembali.'),
        details([{ label: 'Produk', value: esc(`${productName}${colorLabel}`) }]),
        actions(button('Beli sekarang', productUrl)),
        fine('Stok terbatas.'),
      ].join(''),
      footer: ['Anda menerima email ini karena mendaftar notifikasi stok di Bose Indonesia Official Store.', `© ${new Date().getFullYear()} PT Prima Audio Indonesia`],
    });

    const results = await Promise.allSettled(
      emails.map((email: string) =>
        transporter.sendMail({
          from: mailFrom(`Bose Indonesia Official`),
          replyTo: mailReplyTo(),
          to: email,
          subject: `Stok tersedia: ${productName}${colorLabel}`,
          html: htmlBody,
        })
      )
    );

    const sent = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.filter(r => r.status === 'rejected').length;

    return NextResponse.json({ success: true, sent, failed });
  } catch (error) {
    console.error('Stock alert blast error:', error);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }
}
