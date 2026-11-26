import { NextResponse } from 'next/server';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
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

    // Logo di-embed sebagai base64 sebelumnya — banyak email client (mis. Outlook desktop)
    // nggak render data-URI di <img>, jatuh ke alt text doang ("BOSE" polos, kayak font
    // bukan logo). Pakai URL asli yang di-hosting, lebih kompatibel lintas email client.
    const logoSrc = `${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/bose-logo.png`;

    const customerName = orderData.customerName || orderData.address?.firstName || 'Customer';
    const isPOS = orderData.orderId?.startsWith('POS-') || orderData.type === 'OFFLINE_POS';

    const itemsHtml = orderData.items?.map((item: any) => `
      <tr style="border-bottom: 1px solid #eeeeee;">
        <td style="padding: 15px 0;">
          <p style="margin: 0; font-weight: bold; font-size: 14px; color: #131317;">${item.name}</p>
          <p style="margin: 4px 0 0; font-size: 11px; color: #888888; text-transform: uppercase; letter-spacing: 1px;">Color: ${item.color || 'Standard'}</p>
          ${(item.serialNumbers?.filter(Boolean).length > 0 || item.serialNumber) ? `<p style="margin: 3px 0 0; font-size: 11px; color: #888888; text-transform: uppercase; letter-spacing: 1px;">S/N: <strong style="color: #131317;">${item.serialNumbers?.filter(Boolean).join(' / ') || item.serialNumber}</strong></p>` : ''}
        </td>
        <td style="padding: 15px 0; text-align: center; font-weight: bold; color: #131317;">${item.quantity}</td>
        <td style="padding: 15px 0; text-align: right; font-weight: bold; color: #131317;">Rp ${(item.price * item.quantity).toLocaleString('id-ID')}</td>
      </tr>
    `).join('') || '';

    const emailSubject = isPOS 
      ? `In-Store Purchase Receipt - Order #${orderData.orderId}`
      : `Official Digital Receipt - Order #${orderData.orderId}`;

    const greetingMessage = isPOS
      ? `Hi <strong>${customerName}</strong>,<br/>Thank you for visiting and shopping at our Bose Retail Store. We hope you enjoy your new premium audio equipment.`
      : `Hi <strong>${customerName}</strong>,<br/>We have successfully received your payment. Your premium audio equipment is now being processed for delivery.`;

    const statusBadge = isPOS ? 'PAID & COMPLETED' : 'PAID & VERIFIED';

    const mailOptions = {
      from: mailFrom(`Bose Indonesia Official`),
      replyTo: mailReplyTo(),
      to: orderData.customerEmail,
      subject: emailSubject,
      html: `
        <div style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff; color: #131317; border: 1px solid #eaeaea;">
          
          <div style="background-color: #131317; padding: 36px 30px; text-align: center;">
            <div style="display: inline-block; background-color: #ffffff; padding: 10px 24px; border-radius: 4px; margin-bottom: 14px;">
              <img src="${logoSrc}" alt="BOSE" width="110" height="28" style="display: block; height: 28px; width: auto;" />
            </div>
            <p style="color: #888888; font-size: 10px; text-transform: uppercase; letter-spacing: 2px; margin: 0;">Official Digital Receipt</p>
          </div>

          <div style="padding: 40px 30px;">
            <h2 style="font-size: 20px; margin-top: 0; font-weight: 900; text-transform: uppercase; tracking-tight;">Payment Successful</h2>
            <p style="font-size: 14px; color: #555555; line-height: 1.6;">${greetingMessage}</p>
            
            <div style="background-color: #f8f8f8; padding: 20px; border-radius: 8px; margin: 30px 0; border-left: 4px solid #131317;">
              <p style="margin: 0 0 10px; font-size: 11px; color: #888; text-transform: uppercase; letter-spacing: 1px;">Order ID</p>
              <p style="margin: 0 0 10px 0; font-size: 18px; font-weight: bold; letter-spacing: 1px; color: #131317;">${orderData.orderId}</p>
              <p style="margin: 0; font-size: 11px; font-weight: bold; letter-spacing: 1px; color: #16a34a;">STATUS: ${statusBadge}</p>
            </div>

            <h3 style="margin-top: 35px; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #888;">Order Details</h3>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 30px; margin-top: 10px;">
              <thead>
                <tr style="border-bottom: 2px solid #131317; text-align: left; font-size: 10px; text-transform: uppercase; color: #888; letter-spacing: 1px;">
                  <th style="padding-bottom: 10px;">Item</th>
                  <th style="padding-bottom: 10px; text-align: center;">Qty</th>
                  <th style="padding-bottom: 10px; text-align: right;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${itemsHtml}
              </tbody>
            </table>

            <div style="text-align: right; font-size: 14px; line-height: 1.8;">
              <p style="margin: 0; color: #555;">Subtotal: <strong>Rp ${(orderData.totalAmount - (orderData.taxAmount || 0) - (orderData.shippingCost || 0) + (orderData.discount || 0)).toLocaleString('id-ID')}</strong></p>
              <p style="margin: 0; color: #555;">Shipping: <strong>Rp ${(orderData.shippingCost || 0).toLocaleString('id-ID')}</strong></p>
              ${orderData.discount > 0 ? `<p style="margin: 0; color: #16a34a;">Voucher Discount: <strong>- Rp ${orderData.discount.toLocaleString('id-ID')}</strong></p>` : ''}
              ${(() => { const base = orderData.totalAmount - (orderData.shippingCost || 0) + (orderData.discount || 0); const rate = orderData.taxRate || 11; const taxAmt = Math.round(base - base / (1 + rate / 100)); return `<p style="margin: 0; color: #555;">Tax (PPN ${rate}% Included): <strong>Rp ${taxAmt.toLocaleString('id-ID')}</strong></p>`; })()}
              <p style="margin: 15px 0 0; font-size: 18px; border-top: 1px dashed #ccc; padding-top: 15px;">Total Paid: <strong style="color: #131317;">Rp ${orderData.totalAmount?.toLocaleString('id-ID')}</strong></p>
            </div>

            <div style="margin-top: 40px; text-align: center; display: flex; gap: 12px; justify-content: center; flex-wrap: wrap;">
              <a href="${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/invoice/${orderData.orderId}" style="background-color: #131317; color: #ffffff; padding: 14px 28px; text-decoration: none; font-weight: bold; font-size: 11px; text-transform: uppercase; letter-spacing: 2px; border-radius: 4px; display: inline-block;">Download PDF Invoice</a>
              <a href="${process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/track?id=${orderData.orderId}&email=${encodeURIComponent(orderData.customerEmail || '')}&auto=1" style="background-color: #ffffff; color: #131317; padding: 14px 28px; text-decoration: none; font-weight: bold; font-size: 11px; text-transform: uppercase; letter-spacing: 2px; border-radius: 4px; display: inline-block; border: 1px solid #131317;">Track Your Order</a>
            </div>
          </div>

          <div style="background-color: #fafafa; padding: 30px; text-align: center; border-top: 1px solid #eaeaea;">
            <p style="margin: 0; font-size: 11px; color: #888888;">Issued by PT Inti Berkat Jaya (Official Bose Distributor)</p>
            <p style="margin: 5px 0 0; font-size: 11px; color: #888888;">Please keep this email as your official digital warranty proof.</p>
          </div>
        </div>
      `
    };

    await transporter.sendMail(mailOptions);
    console.log(`✅ [API EMAIL] Struk Lunas berhasil dikirim ke: ${orderData.customerEmail}`);
    
    return NextResponse.json({ message: 'Email struk berhasil dikirim' }, { status: 200 });

  } catch (error: any) {
    console.error("❌ [API EMAIL ERROR]:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}