import { NextResponse } from 'next/server';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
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
    // File "bose-logo-white.png" nggak pernah ada di public/ — logo gagal muncul (404
    // diam-diam). Pakai logo hitam yang sama kayak email lain (URL asli yang di-hosting,
    // bukan base64 — base64 nggak konsisten dirender di beberapa email client),
    // dibungkus kotak putih biar tetap kebaca di header hitam.
    const logoSrc = `${siteUrl}/bose-logo.png`;

    const htmlBody = `
      <div style="background-color:#f4f4f5;padding:40px 20px;font-family:'Helvetica Neue',Arial,sans-serif;">
        <div style="max-width:560px;margin:0 auto;background-color:#ffffff;border:1px solid #e5e5e5;">
          <div style="background-color:#131317;padding:28px 32px;">
            <div style="display:inline-block;background-color:#ffffff;padding:8px 18px;border-radius:4px;">
              <img src="${logoSrc}" alt="Bose Indonesia" style="height:24px;display:block;" />
            </div>
          </div>

          <div style="padding:36px 32px;">
            <h2 style="font-size:22px;font-weight:900;text-transform:uppercase;letter-spacing:-0.5px;margin:0 0 8px;">
              Stok Kembali Tersedia!
            </h2>
            <p style="font-size:14px;color:#555;margin:0 0 24px;">
              Kabar baik — produk yang kamu pantau sudah tersedia kembali.
            </p>

            <div style="background:#f9f9f9;border:1px solid #eee;padding:16px 20px;margin-bottom:28px;">
              <p style="margin:0;font-size:12px;color:#888;font-weight:700;text-transform:uppercase;letter-spacing:1px;">Produk</p>
              <p style="margin:4px 0 0;font-size:16px;font-weight:900;color:#131317;">${productName}${colorLabel}</p>
            </div>

            <a href="${productUrl}" style="display:inline-block;background-color:#131317;color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:2px;">
              Beli Sekarang
            </a>

            <p style="margin:28px 0 0;font-size:11px;color:#aaa;">
              Stok terbatas. Segera sebelum habis lagi.
            </p>
          </div>

          <div style="background:#f4f4f5;padding:20px 32px;border-top:1px solid #e5e5e5;">
            <p style="margin:0;font-size:10px;color:#999;text-align:center;">
              Kamu menerima email ini karena mendaftar notifikasi stok di Bose Indonesia Official Store.<br/>
              &copy; 2025 PT Prima Audio Indonesia. All rights reserved.
            </p>
          </div>
        </div>
      </div>
    `;

    const results = await Promise.allSettled(
      emails.map((email: string) =>
        transporter.sendMail({
          from: mailFrom(`Bose Indonesia Official`),
          replyTo: mailReplyTo(),
          to: email,
          subject: `✅ Stok Tersedia: ${productName}${colorLabel}`,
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
