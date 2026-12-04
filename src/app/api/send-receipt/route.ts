import { itemsSubtotal } from '@/lib/orderAmounts';
import { NextResponse } from 'next/server';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, strong, details, heading, itemList, totals, button, actions, esc, rupiah } from '@/lib/email/layout';
import { verifyAdminRequest } from '@/lib/firebaseAdmin';

export async function POST(request: Request) {
  try {
    const admin = await verifyAdminRequest(request);
    if (!admin) {
      return NextResponse.json({ error: 'Akses API Ditolak (Unauthorized)' }, { status: 401 });
    }

    const { orderData } = await request.json();

    if (!orderData || !orderData.customerEmail) {
      return NextResponse.json({ error: 'Data order atau email tidak lengkap' }, { status: 400 });
    }

    const transporter = createMailTransport();

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';

    const customerName = orderData.customerName || orderData.address?.firstName || 'Customer';
    const isPOS = orderData.orderId?.startsWith('POS-') || orderData.type === 'OFFLINE_POS';

    const items = (orderData.items || []).map((item: any) => {
      const sn = item.serialNumbers?.filter(Boolean).join(' / ') || item.serialNumber;
      return {
        name: esc(item.name),
        qty: item.quantity,
        meta: [`Warna: ${esc(item.color || 'Standard')}`, sn && `S/N: ${strong(esc(sn))}`],
        amount: rupiah(item.price * item.quantity),
      };
    });

    const emailSubject = isPOS
      ? `Struk pembelian toko - Order #${orderData.orderId}`
      : `Struk pembayaran - Order #${orderData.orderId}`;

    const taxRate = orderData.taxRate || 11;
    const taxBase = orderData.totalAmount - (orderData.shippingCost || 0) + (orderData.discount || 0);
    const taxAmount = Math.round(taxBase - taxBase / (1 + taxRate / 100));

    const mailOptions = {
      from: mailFrom(`Bose Indonesia Official`),
      replyTo: mailReplyTo(),
      to: orderData.customerEmail,
      subject: emailSubject,
      html: emailLayout({
        siteUrl,
        eyebrow: 'Struk digital resmi',
        preheader: `Order ${orderData.orderId}, ${rupiah(orderData.totalAmount)}`,
        title: isPOS ? 'Terima kasih sudah berbelanja' : 'Pembayaran Anda berhasil',
        body: [
          p(isPOS
            ? `Halo ${strong(esc(customerName))}, terima kasih sudah berkunjung dan berbelanja di toko Bose. Selamat menikmati perangkat audio baru Anda.`
            : `Halo ${strong(esc(customerName))}, pembayaran Anda sudah kami terima. Pesanan Anda sedang kami proses untuk pengiriman.`),
          details([{ label: 'Nomor pesanan', value: esc(orderData.orderId) }, { label: 'Status pembayaran', value: 'Lunas' }]),
          heading('Rincian pesanan'),
          itemList(items),
          totals([
            { label: 'Subtotal', value: rupiah(itemsSubtotal(orderData.items)) },
            { label: 'Ongkos kirim', value: rupiah(orderData.shippingCost || 0) },
            orderData.discount > 0 && { label: 'Diskon voucher', value: `- ${rupiah(orderData.discount)}` },
            { label: `Termasuk PPN ${taxRate}%`, value: rupiah(taxAmount) },
            { label: 'Total dibayar', value: rupiah(orderData.totalAmount), grand: true },
          ]),
          actions(
            button('Unduh invoice (PDF)', `${siteUrl}/invoice/${orderData.orderId}`),
            button('Lacak pesanan', `${siteUrl}/track?id=${orderData.orderId}&email=${encodeURIComponent(orderData.customerEmail || '')}&auto=1`, 'secondary'),
          ),
        ].join(''),
        footer: ['Diterbitkan oleh PT Prima Audio Indonesia (distributor resmi Bose)', 'Simpan email ini sebagai bukti garansi digital resmi Anda.'],
      })
    };

    await transporter.sendMail(mailOptions);
    console.log(`✅ [API EMAIL] Struk Lunas berhasil dikirim ke: ${orderData.customerEmail}`);
    
    return NextResponse.json({ message: 'Email struk berhasil dikirim' }, { status: 200 });

  } catch (error: any) {
    console.error("❌ [API EMAIL ERROR]:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}