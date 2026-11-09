import { NextResponse } from 'next/server';
import { createMailTransport, mailFrom, mailReplyTo } from '@/lib/mailer';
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

    let subject = '';
    let bodyHtml = '';

    if (type === 'SHIPPED') {
      subject = `Pesanan Anda Sedang Dalam Pengiriman — Order #${orderData.orderId}`;
      bodyHtml = `
        <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;color:#131317;border:1px solid #eaeaea;">
          <div style="background:#131317;padding:40px 30px;text-align:center;">
            <h1 style="color:#fff;margin:0;font-size:28px;letter-spacing:4px;text-transform:uppercase;">BOSE</h1>
            <p style="color:#888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin-top:10px;">Official Store Indonesia</p>
          </div>
          <div style="padding:40px 30px;">
            <h2 style="font-size:22px;font-weight:900;text-transform:uppercase;margin-top:0;">Paket Dalam Perjalanan 🚚</h2>
            <p style="font-size:14px;color:#555;line-height:1.7;">Hai <strong>${customerName}</strong>,<br/>Kabar baik! Pesanan Anda sudah diserahkan kepada kurir dan sedang dalam perjalanan menuju alamat Anda.</p>

            <div style="background:#f8f8f8;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid #131317;">
              <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Order ID</p>
              <p style="margin:0 0 16px;font-size:16px;font-weight:bold;">${orderData.orderId}</p>
              ${orderData.trackingNumber ? `
              <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Resi</p>
              <p style="margin:0 0 6px;font-size:22px;font-weight:900;letter-spacing:2px;color:#131317;">${orderData.trackingNumber}</p>
              <p style="margin:0;font-size:12px;color:#555;">Kurir: <strong>${orderData.courier || '-'}</strong></p>
              ` : ''}
            </div>

            <div style="margin:30px 0;text-align:center;">
              <a href="${siteUrl}/track" style="background:#131317;color:#fff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Lacak Paket Saya</a>
            </div>

            <p style="font-size:13px;color:#888;margin-top:30px;">Estimasi tiba: <strong>3–5 hari kerja</strong> sejak tanggal pengiriman. Jika ada pertanyaan, balas email ini atau hubungi customer service kami.</p>
          </div>
          <div style="background:#fafafa;padding:30px;text-align:center;border-top:1px solid #eaeaea;">
            <p style="margin:0;font-size:11px;color:#888;">PT Prima Audio Indonesia — Distributor Resmi Bose Indonesia</p>
          </div>
        </div>
      `;
    } else if (type === 'COMPLETED') {
      subject = `Pesanan Diterima — Terima Kasih, ${customerName}!`;
      bodyHtml = `
        <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;color:#131317;border:1px solid #eaeaea;">
          <div style="background:#131317;padding:40px 30px;text-align:center;">
            <h1 style="color:#fff;margin:0;font-size:28px;letter-spacing:4px;text-transform:uppercase;">BOSE</h1>
            <p style="color:#888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin-top:10px;">Official Store Indonesia</p>
          </div>
          <div style="padding:40px 30px;">
            <h2 style="font-size:22px;font-weight:900;text-transform:uppercase;margin-top:0;">Pesanan Telah Diterima ✓</h2>
            <p style="font-size:14px;color:#555;line-height:1.7;">Hai <strong>${customerName}</strong>,<br/>Pesanan Anda telah berhasil diterima. Garansi resmi Bose Indonesia sudah aktif mulai hari ini.</p>

            <div style="background:#f8f8f8;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid #16a34a;">
              <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Order ID</p>
              <p style="margin:0 0 10px;font-size:16px;font-weight:bold;">${orderData.orderId}</p>
              <p style="margin:0;font-size:11px;font-weight:bold;letter-spacing:1px;color:#16a34a;">STATUS: DELIVERED & GARANSI AKTIF (1 TAHUN)</p>
            </div>

            <div style="margin:30px 0;text-align:center;">
              <a href="${siteUrl}/invoice/${orderData.orderId}" style="background:#131317;color:#fff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Lihat Invoice</a>
            </div>

            <p style="font-size:13px;color:#888;">Nikmati pengalaman audio terbaik dari Bose. Jika ada kendala dengan produk, tim servis kami siap membantu melalui halaman Service di website kami.</p>
          </div>
          <div style="background:#fafafa;padding:30px;text-align:center;border-top:1px solid #eaeaea;">
            <p style="margin:0;font-size:11px;color:#888;">PT Prima Audio Indonesia — Distributor Resmi Bose Indonesia</p>
          </div>
        </div>
      `;
    } else if (type === 'PROCESSING') {
      subject = `Pesanan Dikonfirmasi & Sedang Diproses — Order #${orderData.orderId}`;
      bodyHtml = `
        <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;color:#131317;border:1px solid #eaeaea;">
          <div style="background:#131317;padding:40px 30px;text-align:center;">
            <h1 style="color:#fff;margin:0;font-size:28px;letter-spacing:4px;text-transform:uppercase;">BOSE</h1>
            <p style="color:#888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin-top:10px;">Official Store Indonesia</p>
          </div>
          <div style="padding:40px 30px;">
            <h2 style="font-size:22px;font-weight:900;text-transform:uppercase;margin-top:0;">Pesanan Sedang Dikemas 📦</h2>
            <p style="font-size:14px;color:#555;line-height:1.7;">Hai <strong>${customerName}</strong>,<br/>Tim kami sedang mempersiapkan dan mengemas pesanan Anda dengan teliti. Kami akan segera mengirimkannya!</p>

            <div style="background:#f8f8f8;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid #2563eb;">
              <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Order ID</p>
              <p style="margin:0 0 10px;font-size:16px;font-weight:bold;">${orderData.orderId}</p>
              <p style="margin:0;font-size:11px;font-weight:bold;letter-spacing:1px;color:#2563eb;">STATUS: DIKONFIRMASI & SEDANG DIPROSES</p>
            </div>

            <p style="font-size:13px;color:#888;">Kami akan mengirimkan email lagi dengan nomor resi begitu paket sudah diserahkan ke kurir.</p>
          </div>
          <div style="background:#fafafa;padding:30px;text-align:center;border-top:1px solid #eaeaea;">
            <p style="margin:0;font-size:11px;color:#888;">PT Prima Audio Indonesia — Distributor Resmi Bose Indonesia</p>
          </div>
        </div>
      `;
    } else if (type === 'WARRANTY_APPROVED') {
      subject = `Garansi Produk Anda Telah Diaktifkan — ${orderData.productName || 'Bose Product'}`;
      bodyHtml = `
        <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;color:#131317;border:1px solid #eaeaea;">
          <div style="background:#131317;padding:40px 30px;text-align:center;">
            <h1 style="color:#fff;margin:0;font-size:28px;letter-spacing:4px;text-transform:uppercase;">BOSE</h1>
            <p style="color:#888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin-top:10px;">Official Store Indonesia</p>
          </div>
          <div style="padding:40px 30px;">
            <h2 style="font-size:22px;font-weight:900;text-transform:uppercase;margin-top:0;">Garansi Resmi Aktif ✓</h2>
            <p style="font-size:14px;color:#555;line-height:1.7;">Hai <strong>${customerName}</strong>,<br/>Registrasi garansi produk Anda telah diverifikasi dan disetujui oleh tim kami. Garansi resmi 1 tahun kini aktif untuk produk berikut:</p>

            <div style="background:#f8f8f8;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid #16a34a;">
              <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Produk</p>
              <p style="margin:0 0 16px;font-size:18px;font-weight:bold;">${orderData.productName || '-'}</p>
              <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Serial Number</p>
              <p style="margin:0 0 16px;font-size:16px;font-weight:900;font-family:monospace;letter-spacing:2px;">${orderData.orderId || '-'}</p>
              <p style="margin:0;font-size:11px;font-weight:bold;letter-spacing:1px;color:#16a34a;">GARANSI RESMI 1 TAHUN — AKTIF</p>
            </div>

            <div style="margin:30px 0;text-align:center;">
              <a href="${siteUrl}/warranty" style="background:#131317;color:#fff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Cek Status Garansi</a>
            </div>

            <p style="font-size:13px;color:#888;">Jika produk Anda membutuhkan servis dalam masa garansi, kunjungi halaman Service kami dan ajukan klaim garansi dengan S/N yang tercantum di atas.</p>
          </div>
          <div style="background:#fafafa;padding:30px;text-align:center;border-top:1px solid #eaeaea;">
            <p style="margin:0;font-size:11px;color:#888;">PT Prima Audio Indonesia — Distributor Resmi Bose Indonesia</p>
          </div>
        </div>
      `;
    } else if (type === 'REVIEW_REQUEST') {
      subject = `Bagikan Pengalaman Anda — ${orderData.productName || 'Produk Bose Anda'}`;
      const reviewUrl = `${siteUrl}/review?orderId=${encodeURIComponent(orderData.orderId || '')}&slug=${encodeURIComponent(orderData.productSlug || '')}&name=${encodeURIComponent(orderData.productName || 'Produk Bose')}`;
      bodyHtml = `
        <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;color:#131317;border:1px solid #eaeaea;">
          <div style="background:#131317;padding:40px 30px;text-align:center;">
            <h1 style="color:#fff;margin:0;font-size:28px;letter-spacing:4px;text-transform:uppercase;">BOSE</h1>
            <p style="color:#888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin-top:10px;">Official Store Indonesia</p>
          </div>
          <div style="padding:40px 30px;">
            <h2 style="font-size:22px;font-weight:900;text-transform:uppercase;margin-top:0;">Bagaimana Pengalaman Anda? ⭐</h2>
            <p style="font-size:14px;color:#555;line-height:1.7;">Hai <strong>${customerName}</strong>,<br/>Kami harap Anda sudah menikmati <strong>${orderData.productName || 'produk Bose'}</strong> Anda. Ulasan singkat dari Anda sangat berarti bagi pembeli lain dan membantu kami terus meningkatkan kualitas produk.</p>

            <div style="background:#f8f8f8;padding:24px;border-radius:8px;margin:30px 0;text-align:center;">
              <p style="margin:0 0 8px;font-size:28px;">★★★★★</p>
              <p style="margin:0 0 6px;font-size:13px;color:#555;">Ceritakan pengalaman Anda dengan:</p>
              <p style="margin:0;font-size:18px;font-weight:900;color:#131317;">${orderData.productName || 'Produk Bose Anda'}</p>
            </div>

            <div style="margin:30px 0;text-align:center;">
              <a href="${reviewUrl}" style="background:#131317;color:#fff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Tulis Ulasan Sekarang</a>
            </div>

            <p style="font-size:12px;color:#aaa;text-align:center;margin-top:20px;">Ulasan Anda akan membantu calon pembeli membuat keputusan yang tepat. Terima kasih atas kepercayaan Anda kepada Bose Indonesia.</p>
          </div>
          <div style="background:#fafafa;padding:30px;text-align:center;border-top:1px solid #eaeaea;">
            <p style="margin:0;font-size:11px;color:#888;">PT Prima Audio Indonesia — Distributor Resmi Bose Indonesia</p>
          </div>
        </div>
      `;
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
