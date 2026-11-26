import { NextResponse } from 'next/server';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';
import { buildServiceInvoice } from '@/lib/serviceBilling';
import { ensureInvoiceNumbers } from '@/lib/serviceInvoiceNumber';

// Server-side only — ambil data biaya langsung dari Firestore lewat Admin SDK,
// bukan percaya payload dari client, biar angka invoice nggak bisa dipalsu dari browser.
export async function POST(request: Request) {
  try {
    // Cuma staff — tanpa ini siapa pun bisa nembak endpoint ini buat spam email ke pelanggan.
    const staff = await verifyAdminRequest(request);
    if (!staff) {
      return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
    }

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
    const items: any[] = ticket.costDetails || [];
    // Isi invoice dari lib/serviceBilling — sama persis dengan halaman /service-invoice & XERO.
    const inv = buildServiceInvoice(ticket);
    const isCancelled = inv.kind === 'cancelFee' || inv.kind === 'cancelFree';
    const isCancelInvoice = inv.kind === 'cancelFee';
    const hasCost = inv.kind === 'repair';
    const { total, cancelFee, discount: costDiscount, title: invoiceTitle } = inv;
    const invoiceNumber = (await ensureInvoiceNumbers([ticketId]))[ticketId];

    // Tiket Breville — logo & teks brand di email ini harus ngikutin merk
    // tiketnya, bukan hardcode Bose terus (bisnis ini servis dua merk sekaligus).
    const isBreville = ticket.brand === 'Breville';
    const brandName = isBreville ? 'Breville' : 'Bose';

    let emailSent = false;

    if (mailConfigured() && ticket.userEmail) {
      const transporter = createMailTransport();

      // Logo di-embed sebagai base64 sebelumnya — banyak email client (mis. Outlook desktop)
      // nggak render data-URI di <img>, jatuh ke alt text doang ("BOSE" polos, kayak font
      // bukan logo). Pakai URL asli yang di-hosting, lebih kompatibel lintas email client.
      const logoSrc = `${siteUrl}${isBreville ? '/breville-logo.png' : '/bose-logo.png'}`;

      const itemsHtml = inv.lines.map((line, i) => {
            const coa = items[i]?.coaCode ? `COA: ${items[i].coaCode} — ${items[i].coaName || ''}` : '';
            const meta = [
              line.qty > 1 ? `Qty: ${line.qty}${!line.isFree && line.unitPrice > 0 ? ` (@ Rp ${line.unitPrice.toLocaleString('id-ID')})` : ''}` : '',
              line.productId ? `No. Part: ${line.productId}` : '',
              coa,
            ].filter(Boolean).join(' · ');
            const priceCell = line.isFree
              ? '<strong style="color:#16a34a;">GRATIS (Garansi)</strong>'
              : `Rp ${line.lineTotal.toLocaleString('id-ID')}`;
            return `
          <tr style="border-bottom: 1px solid #eeeeee;">
            <td style="padding: 12px 0; font-size: 14px; color: #131317;">${line.name}${meta ? `<br/><span style="font-size:11px;color:#9a9a9a;font-weight:normal;">${meta}</span>` : ''}</td>
            <td style="padding: 12px 0; text-align: right; font-weight: bold; color: #131317;">${priceCell}</td>
          </tr>`;
          }).join('');

      const cancelItemsHtml = `<tr style="border-bottom: 1px solid #eeeeee;"><td style="padding: 12px 0; font-size: 14px; color: #131317;">Biaya Pembatalan / Pengecekan Unit</td><td style="padding: 12px 0; text-align: right; font-weight: bold; color: #131317;">Rp ${cancelFee.toLocaleString('id-ID')}</td></tr>`;

      const mailOptions = {
        from: mailFrom(`${brandName} Indonesia Service Center`),
        replyTo: mailReplyTo(),
        to: ticket.userEmail,
        subject: `${invoiceTitle} — Tiket #${ticketId}${invoiceNumber && invoiceNumber !== ticketId ? ` (${invoiceNumber})` : ''}`,
        html: `
          <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;color:#131317;border:1px solid #eaeaea;">
            <div style="background:#131317;padding:36px 30px;text-align:center;">
              <div style="display:inline-block;background-color:#ffffff;padding:10px 24px;border-radius:4px;margin-bottom:14px;">
                <img src="${logoSrc}" alt="${brandName.toUpperCase()}" width="110" height="28" style="display:block;height:28px;width:auto;" />
              </div>
              <p style="color:#888888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin:0;">${invoiceTitle}</p>
            </div>
            <div style="padding:40px 30px;">
              <h2 style="font-size:20px;margin-top:0;font-weight:900;text-transform:uppercase;letter-spacing:1px;">${isCancelled ? 'Tiket Dibatalkan' : 'Perbaikan Selesai'}</h2>
              <p style="font-size:14px;color:#555555;line-height:1.6;">Hi <strong>${ticket.userName || 'Pelanggan'}</strong>, ${isCancelled ? `tiket perbaikan untuk perangkat <strong>${ticket.productName || ''}</strong> Anda telah dibatalkan.${ticket.cancelReason ? ` Alasan: ${ticket.cancelReason}` : ''} Berikut rinciannya.` : `perangkat <strong>${ticket.productName || ''}</strong> Anda sudah selesai diperiksa/diperbaiki. Berikut rincian invoice-nya.`}</p>

              <div style="background-color:#f8f8f8;padding:20px;border-radius:8px;margin:30px 0;border-left:4px solid #131317;">
                <p style="margin:0 0 10px;font-size:11px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
                <p style="margin:0;font-size:18px;font-weight:bold;letter-spacing:1px;color:#131317;">#${ticketId}</p>
                ${invoiceNumber && invoiceNumber !== ticketId ? `<p style="margin:12px 0 0;font-size:11px;color:#888;text-transform:uppercase;letter-spacing:1px;">No. Invoice: <strong style="color:#131317;">${invoiceNumber}</strong></p>` : ''}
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
              <p style="font-size:12px;color:${inv.cancelFeePaid ? '#16a34a' : '#d97706'};font-weight:bold;">${inv.cancelFeePaid ? '✅ Sudah Lunas' : '⏳ Menunggu Pembayaran'}</p>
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
              ${costDiscount > 0 ? `<p style="text-align:right;font-size:13px;color:#555;margin:0;">Diskon: - Rp ${costDiscount.toLocaleString('id-ID')}</p>` : ''}
              <p style="text-align:right;font-size:16px;border-top:1px dashed #ccc;padding-top:15px;">Total: ${total === 0 ? '<strong style="color:#16a34a;">GRATIS</strong>' : `<strong style="color:#131317;">Rp ${total.toLocaleString('id-ID')}</strong>`}</p>
              ${inv.isFreeTotal ? `<p style="font-size:12px;color:#16a34a;font-weight:bold;background:#f0fdf4;padding:12px 16px;border-radius:8px;">✅ Rincian biaya di atas ditanggung penuh oleh garansi ${brandName} — Anda tidak dikenakan biaya apa pun.</p>` : inv.hasPartialWarranty ? `<p style="font-size:12px;color:#16a34a;font-weight:bold;background:#f0fdf4;padding:12px 16px;border-radius:8px;">✅ Sebagian item di atas ditanggung garansi ${brandName} — total di atas hanya mencakup item yang tidak ditanggung.</p>` : ''}
              ` : isCancelled ? `
              <p style="font-size:14px;color:#dc2626;font-weight:bold;background:#fef2f2;padding:16px;border-radius:8px;">❌ Tiket dibatalkan tanpa biaya.${ticket.cancelReason ? ` Alasan: ${ticket.cancelReason}` : ''}</p>
              ` : `
              <p style="font-size:14px;color:${inv.noCostReason === 'partDiscontinued' ? '#c2410c' : '#16a34a'};font-weight:bold;background:${inv.noCostReason === 'partDiscontinued' ? '#fff7ed' : '#f0fdf4'};padding:16px;border-radius:8px;">${inv.noCostReason === 'partDiscontinued' ? `⚠️ Sparepart yang dibutuhkan sudah tidak diproduksi/tidak tersedia — perbaikan tidak dapat dilakukan, tidak ada biaya.${ticket.partDiscontinuedNote ? ` (Part: ${ticket.partDiscontinuedNote})` : ''}` : inv.noCostReason === 'void' ? `📋 Hasil Pemeriksaan (Void): ${ticket.techNotes ? ticket.techNotes : 'Servis dibatalkan'} — Bebas biaya perbaikan.` : inv.noCostReason === 'noFault' ? `✅ Hasil Pengecekan: Unit aman / normal${ticket.techNotes ? ` (${ticket.techNotes})` : ''} — Bebas biaya.` : inv.noCostReason === 'warranty' ? `✅ Tidak ada biaya — servis gratis, ditanggung garansi ${brandName}.` : '✅ Tidak ada biaya — servis gratis.'}</p>
              `}

              <div style="margin-top:32px;text-align:center;">
                <a href="${invoiceUrl}" style="background-color:#131317;color:#ffffff;padding:14px 28px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Lihat & Cetak Invoice</a>
              </div>
            </div>
            <div style="background-color:#fafafa;padding:24px;text-align:center;border-top:1px solid #eaeaea;">
              <p style="margin:0;font-size:11px;color:#888888;">${brandName} Service Center Indonesia</p>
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
