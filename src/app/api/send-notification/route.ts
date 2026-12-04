import { NextResponse } from 'next/server';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, fine, strong, details, button, actions, esc, type EmailOptions } from '@/lib/email/layout';
import { verifyAdminRequest, verifyFirebaseToken } from '@/lib/firebaseAdmin';

// Types a customer is allowed to trigger for their own order (e.g. self-confirming
// receipt on the Account page). Everything else stays admin-only.
const SELF_SERVICE_TYPES = ['COMPLETED', 'REVIEW_REQUEST'];

export async function POST(request: Request) {
  try {
    const { type, orderData } = await request.json();

    if (!orderData?.customerEmail || !type) {
      return NextResponse.json({ error: 'Data tidak lengkap' }, { status: 400 });
    }

    const admin = await verifyAdminRequest(request);
    if (!admin) {
      const customer = await verifyFirebaseToken(request);
      const isSelfService = customer
        && customer.email === orderData.customerEmail
        && SELF_SERVICE_TYPES.includes(type);
      if (!isSelfService) {
        return NextResponse.json({ error: 'Akses ditolak' }, { status: 401 });
      }
    }

    const transporter = createMailTransport();

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
    const customerName = orderData.customerName || 'Customer';

    const name = strong(esc(customerName));
    const orderId = esc(orderData.orderId);
    const render = (o: Pick<EmailOptions, 'preheader' | 'title' | 'body'>) =>
      emailLayout({ ...o, siteUrl, footer: ['PT Prima Audio Indonesia', 'Distributor resmi Bose Indonesia'] });

    let subject = '';
    let bodyHtml = '';

    if (type === 'SHIPPED') {
      subject = `Pesanan Anda sedang dikirim - Order #${orderData.orderId}`;
      bodyHtml = render({
        preheader: orderData.trackingNumber ? `Nomor resi: ${orderData.trackingNumber}` : 'Pesanan Anda sedang dalam perjalanan.',
        title: 'Paket Anda dalam perjalanan',
        body: [
          p(`Halo ${name}, pesanan Anda sudah diserahkan kepada kurir dan sedang menuju alamat Anda.`),
          details([
            { label: 'Nomor pesanan', value: orderId },
            orderData.trackingNumber && { label: 'Nomor resi', value: esc(orderData.trackingNumber) },
            orderData.trackingNumber && { label: 'Kurir', value: esc(orderData.courier || '-') },
          ]),
          actions(button('Lacak paket', `${siteUrl}/track`)),
          fine(`Estimasi tiba ${strong('3–5 hari kerja')} sejak tanggal pengiriman. Jika ada pertanyaan, balas email ini atau hubungi customer service kami.`),
        ].join(''),
      });
    } else if (type === 'COMPLETED') {
      subject = `Pesanan diterima. Terima kasih, ${customerName}`;
      bodyHtml = render({
        preheader: 'Garansi resmi Bose Indonesia sudah aktif.',
        title: 'Pesanan sudah Anda terima',
        body: [
          p(`Halo ${name}, pesanan Anda sudah diterima. Garansi resmi Bose Indonesia aktif mulai hari ini.`),
          details([{ label: 'Nomor pesanan', value: orderId }, { label: 'Masa garansi', value: '1 tahun' }]),
          actions(button('Lihat invoice', `${siteUrl}/invoice/${orderData.orderId}`)),
          fine('Jika ada kendala dengan produk, tim servis kami siap membantu lewat halaman Service di website.'),
        ].join(''),
      });
    } else if (type === 'PROCESSING') {
      subject = `Pesanan dikonfirmasi dan sedang diproses - Order #${orderData.orderId}`;
      bodyHtml = render({
        preheader: 'Pesanan Anda sedang kami siapkan.',
        title: 'Pesanan Anda sedang dikemas',
        body: [
          p(`Halo ${name}, tim kami sedang menyiapkan dan mengemas pesanan Anda dengan teliti.`),
          details([{ label: 'Nomor pesanan', value: orderId }]),
          fine('Kami akan mengirim email lagi berisi nomor resi begitu paket diserahkan ke kurir.'),
        ].join(''),
      });
    } else if (type === 'WARRANTY_APPROVED') {
      subject = `Garansi produk Anda sudah aktif - ${orderData.productName || 'Bose Product'}`;
      bodyHtml = render({
        preheader: 'Registrasi garansi Anda sudah disetujui.',
        title: 'Garansi Anda sudah aktif',
        body: [
          p(`Halo ${name}, registrasi garansi Anda sudah diverifikasi dan disetujui. Garansi resmi 1 tahun kini aktif untuk produk berikut.`),
          details([
            { label: 'Produk', value: esc(orderData.productName || '-') },
            { label: 'Serial number', value: esc(orderData.orderId || '-') },
            { label: 'Masa garansi', value: '1 tahun' },
          ]),
          actions(button('Cek status garansi', `${siteUrl}/warranty`)),
          fine('Jika produk perlu diservis selama masa garansi, ajukan klaim di halaman Service dengan serial number di atas.'),
        ].join(''),
      });
    } else if (type === 'REVIEW_REQUEST') {
      subject = `Bagikan pengalaman Anda - ${orderData.productName || 'Produk Bose Anda'}`;
      const reviewUrl = `${siteUrl}/review?orderId=${encodeURIComponent(orderData.orderId || '')}&slug=${encodeURIComponent(orderData.productSlug || '')}&name=${encodeURIComponent(orderData.productName || 'Produk Bose')}`;
      bodyHtml = render({
        preheader: 'Ulasan singkat Anda sangat membantu.',
        title: 'Bagaimana pengalaman Anda?',
        body: [
          p(`Halo ${name}, semoga Anda menikmati ${strong(esc(orderData.productName || 'produk Bose'))}. Ulasan singkat Anda sangat membantu pembeli lain dan membantu kami terus meningkatkan kualitas.`),
          actions(button('Tulis ulasan', reviewUrl)),
          fine('Terima kasih atas kepercayaan Anda kepada Bose Indonesia.'),
        ].join(''),
      });
    } else {
      return NextResponse.json({ error: 'Tipe notifikasi tidak dikenal' }, { status: 400 });
    }

    await transporter.sendMail({
      from: mailFrom(`Bose Indonesia Official`),
      replyTo: mailReplyTo(),
      to: orderData.customerEmail,
      subject,
      html: bodyHtml
    });

    console.log(`✅ [NOTIF EMAIL] ${type} → ${orderData.customerEmail}`);
    return NextResponse.json({ message: 'Notifikasi berhasil dikirim' }, { status: 200 });

  } catch (error: any) {
    console.error('❌ [NOTIF EMAIL ERROR]:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
