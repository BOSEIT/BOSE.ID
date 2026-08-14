import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import fs from 'fs';
import path from 'path';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';

// Server-side only — ambil data biaya langsung dari Firestore lewat Admin SDK,
// bukan percaya payload dari client, biar angka invoice nggak bisa dipalsu dari browser.
export async function POST(request: Request) {
  try {
    const { ticketId } = await request.json();
    if (!ticketId) {
      return NextResponse.json({ error: 'ticketId wajib diisi.' }, { status: 400 });
    }

    const ticketSnap = await dbAdmin.collection('tickets').doc(ticketId).get();
    if (!ticketSnap.exists) {
      return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
    }
    const ticket = ticketSnap.data()!;

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
    // PIN tracking-nya udah dikasih ke pemilik tiket dari awal — nempelin di link ini
    // (dikirim ke email pemilik & di ruang chat yang udah ter-gate) jadi invoice-nya
    // nggak bisa dibuka orang lain cuma modal nebak ID tiket.
    const invoiceUrl = `${siteUrl}/service-invoice/${ticketId}${ticket.trackingPin ? `?pin=${ticket.trackingPin}` : ''}`;
    const items: { name: string; price: string | number; productId?: string; coaCode?: string; coaName?: string }[] = ticket.costDetails || [];
    const total = Number(ticket.totalCost || ticket.repairCost || 0);
    const hasCost = items.length > 0 || total > 0;

    // Tiket batal (Cancel Fee) & void-check (dicek doang, gratis) sebelumnya nggak
    // dibaca sama sekali di sini — dulu selalu jatuh ke pesan "servis gratis" generik.
    const isCancelled = ['Cancelled', 'Cancelled - Pending Payment'].includes(ticket.status);
    const cancelFee = Number(ticket.cancelFee || 0);
    const isCancelInvoice = isCancelled && cancelFee > 0;
    const isVoidInvoice = !!ticket.voidCheck && !hasCost && !isCancelInvoice;
    const isPartDiscontinuedInvoice = !!ticket.partDiscontinued && !hasCost && !isCancelInvoice;
    const invoiceTitle = isCancelInvoice ? 'Invoice Pembatalan' : 'Invoice Perbaikan';

    let emailSent = false;

    if (process.env.SMTP_EMAIL && process.env.SMTP_PASSWORD && ticket.userEmail) {
      const transporter = nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: process.env.SMTP_EMAIL, pass: process.env.SMTP_PASSWORD },
      });

      const logoPath = path.join(process.cwd(), 'public', 'bose-logo.png');
      const logoBase64 = fs.readFileSync(logoPath).toString('base64');
      const logoSrc = `data:image/png;base64,${logoBase64}`;

      const itemsHtml = items.length > 0
        ? items.map(item => {
            const meta = [item.productId ? `Product ID: ${item.productId}` : '', item.coaCode ? `COA: ${item.coaCode} — ${item.coaName || ''}` : '']
              .filter(Boolean).join(' · ');
            return `
          <tr style="border-bottom: 1px solid #eeeeee;">
            <td style="padding: 12px 0; font-size: 14px; color: #131317;">${item.name}${meta ? `<br/><span style="font-size:11px;color:#9a9a9a;font-weight:normal;">${meta}</span>` : ''}</td>
            <td style="padding: 12px 0; text-align: right; font-weight: bold; color: #131317;">Rp ${Number(item.price).toLocaleString('id-ID')}</td>
          </tr>`;
          }).join('')
        : `<tr><td style="padding: 12px 0; font-size: 14px; color: #131317;">Biaya Perbaikan</td><td style="padding: 12px 0; text-align: right; font-weight: bold; color: #131317;">Rp ${total.toLocaleString('id-ID')}</td></tr>`;

      const cancelItemsHtml = `<tr style="border-bottom: 1px solid #eeeeee;"><td style="padding: 12px 0; font-size: 14px; color: #131317;">Biaya Pembatalan / Pengecekan Unit</td><td style="padding: 12px 0; text-align: right; font-weight: bold; color: #131317;">Rp ${cancelFee.toLocaleString('id-ID')}</td></tr>`;

      const mailOptions = {
        from: `"Bose Indonesia Service Center" <${process.env.SMTP_EMAIL}>`,
        to: ticket.userEmail,
        subject: `${invoiceTitle} — Tiket #${ticketId}`,
        html: `
          <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;color:#131317;border:1px solid #eaeaea;">
            <div style="background:#131317;padding:36px 30px;text-align:center;">
              <div style="display:inline-block;background-color:#ffffff;padding:10px 24px;border-radius:4px;margin-bottom:14px;">
                <img src="${logoSrc}" alt="BOSE" width="110" height="28" style="display:block;height:28px;width:auto;" />
              </div>
              <p style="color:#888888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin:0;">${invoiceTitle}</p>
            </div>
            <div style="padding:40px 30px;">
              <h2 style="font-size:20px;margin-top:0;font-weight:900;text-transform:uppercase;letter-spacing:1px;">${isCancelInvoice ? 'Tiket Dibatalkan' : 'Perbaikan Selesai'}</h2>
              <p style="font-size:14px;color:#555555;line-height:1.6;">Hi <strong>${ticket.userName || 'Pelanggan'}</strong>, ${isCancelInvoice ? `tiket perbaikan untuk perangkat <strong>${ticket.productName || ''}</strong> Anda telah dibatalkan. Berikut rincian tagihannya.` : `perangkat <strong>${ticket.productName || ''}</strong> Anda sudah selesai diperiksa/diperbaiki. Berikut rincian invoice-nya.`}</p>

              <div style="background-color:#f8f8f8;padding:20px;border-radius:8px;margin:30px 0;border-left:4px solid #131317;">
                <p style="margin:0 0 10px;font-size:11px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
                <p style="margin:0;font-size:18px;font-weight:bold;letter-spacing:1px;color:#131317;">#${ticketId}</p>
              </div>

              ${isCancelInvoice ? `
              <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
                <thead>
                  <tr style="border-bottom:2px solid #131317;text-align:left;font-size:10px;text-transform:uppercase;color:#888;letter-spacing:1px;">
                    <th style="padding-bottom:10px;">Deskripsi</th>
                    <th style="padding-bottom:10px;text-align:right;">Biaya</th>
                  </tr>
                </thead>
                <tbody>${cancelItemsHtml}</tbody>
              </table>
              <p style="text-align:right;font-size:16px;border-top:1px dashed #ccc;padding-top:15px;">Total: <strong style="color:#131317;">Rp ${cancelFee.toLocaleString('id-ID')}</strong></p>
              <p style="font-size:12px;color:${ticket.cancelFeePaid ? '#16a34a' : '#d97706'};font-weight:bold;">${ticket.cancelFeePaid ? '✅ Sudah Lunas' : '⏳ Menunggu Pembayaran'}</p>
              ` : hasCost ? `
              <table style="width:100%;border-collapse:collapse;margin-bottom:20px;">
                <thead>
                  <tr style="border-bottom:2px solid #131317;text-align:left;font-size:10px;text-transform:uppercase;color:#888;letter-spacing:1px;">
                    <th style="padding-bottom:10px;">Deskripsi</th>
                    <th style="padding-bottom:10px;text-align:right;">Biaya</th>
                  </tr>
                </thead>
                <tbody>${itemsHtml}</tbody>
              </table>
              <p style="text-align:right;font-size:16px;border-top:1px dashed #ccc;padding-top:15px;">Total: <strong style="color:#131317;">Rp ${total.toLocaleString('id-ID')}</strong></p>
              ` : `
              <p style="font-size:14px;color:${isPartDiscontinuedInvoice ? '#c2410c' : '#16a34a'};font-weight:bold;background:${isPartDiscontinuedInvoice ? '#fff7ed' : '#f0fdf4'};padding:16px;border-radius:8px;">${isPartDiscontinuedInvoice ? `⚠️ Sparepart yang dibutuhkan sudah tidak diproduksi/tidak tersedia — perbaikan tidak dapat dilakukan, tidak ada biaya.${ticket.partDiscontinuedNote ? ` (Part: ${ticket.partDiscontinuedNote})` : ''}` : isVoidInvoice ? '✅ Unit sudah dicek, tidak ditemukan kerusakan — servis gratis.' : '✅ Tidak ada biaya — servis gratis / ditanggung garansi.'}</p>
              `}

              <div style="margin-top:32px;text-align:center;">
                <a href="${invoiceUrl}" style="background-color:#131317;color:#ffffff;padding:14px 28px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Lihat & Cetak Invoice</a>
              </div>
            </div>
            <div style="background-color:#fafafa;padding:24px;text-align:center;border-top:1px solid #eaeaea;">
              <p style="margin:0;font-size:11px;color:#888888;">Bose Service Center Indonesia</p>
            </div>
          </div>
        `
      };

      await transporter.sendMail(mailOptions);
      emailSent = true;
    }

    await dbAdmin.collection('tickets').doc(ticketId).collection('messages').add({
      text: emailSent ? 'Invoice perbaikan sudah dikirim ke email Anda.' : 'Invoice perbaikan sudah tersedia.',
      senderId: 'system',
      senderName: 'System',
      isSystem: true,
      actionUrl: `/service-invoice/${ticketId}${ticket.trackingPin ? `?pin=${ticket.trackingPin}` : ''}`,
      actionLabel: 'Lihat & Print Invoice',
      createdAt: FieldValue.serverTimestamp(),
    });
    await dbAdmin.collection('tickets').doc(ticketId).collection('logs').add({
      text: emailSent ? `Invoice perbaikan dikirim ke ${ticket.userEmail}.` : 'Invoice perbaikan dibuat (email tidak terkirim — tidak ada alamat email pelanggan atau SMTP belum dikonfigurasi).',
      createdAt: FieldValue.serverTimestamp(),
    });

    return NextResponse.json({ message: 'Invoice diproses.', emailSent }, { status: 200 });
  } catch (error: any) {
    console.error('❌ [SEND REPAIR INVOICE ERROR]:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
