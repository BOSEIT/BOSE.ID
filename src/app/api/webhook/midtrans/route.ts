import { NextResponse } from 'next/server';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { db } from '@/lib/firebase'; 
import { collection, query, where, getDocs, updateDoc, doc } from 'firebase/firestore';

export async function POST(request: Request) {
  try {
    const payload = await request.json();

    // 1. Verifikasi Keamanan 
    const serverKey = process.env.MIDTRANS_SERVER_KEY || '';
    const hash = crypto.createHash('sha512').update(payload.order_id + payload.status_code + payload.gross_amount + serverKey).digest('hex');
    
    if (hash !== payload.signature_key) {
      return NextResponse.json({ error: 'Signature Key tidak valid!' }, { status: 403 });
    }

    // 2. Cek Status Transaksi Midtrans
    const transactionStatus = payload.transaction_status;
    const fraudStatus = payload.fraud_status;

    if (transactionStatus == 'capture' || transactionStatus == 'settlement') {
      if (fraudStatus == 'challenge') {
        return NextResponse.json({ message: 'Status Challenge' }, { status: 200 });
      }

      // --- 3. TRANSAKSI LUNAS: UPDATE FIREBASE ---
      let orderData = null;
      let docId = '';

      const q = query(collection(db, "orders"), where("orderId", "==", payload.order_id));
      const querySnapshot = await getDocs(q);
      
      if (!querySnapshot.empty) {
        const orderDoc = querySnapshot.docs[0];
        docId = orderDoc.id;
        orderData = orderDoc.data();
        
        // Update status jadi PAID
        await updateDoc(doc(db, "orders", docId), {
          status: 'PAID',
          paymentType: payload.payment_type,
          paidAt: payload.settlement_time || new Date().toISOString()
        });
      }

      // --- 4. KIRIM EMAIL NOTIFIKASI VIA GOOGLE WORKSPACE ---
      if (orderData && orderData.customerEmail) {
        const transporter = nodemailer.createTransport({
          host: 'smtp.gmail.com',
          port: 465,
          secure: true,
          auth: {
            user: process.env.SMTP_EMAIL,
            pass: process.env.SMTP_PASSWORD
          }
        });

        const mailOptions = {
          from: `"Bose Indonesia Official" <${process.env.SMTP_EMAIL}>`,
          to: orderData.customerEmail,
          subject: `Payment Received - Order #${payload.order_id}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #eaeaea; padding: 20px;">
              <h2 style="color: #131317; text-transform: uppercase;">Payment Successful! 🎉</h2>
              <p>Hi ${orderData.customerName},</p>
              <p>We have successfully received your payment of <strong>Rp ${parseInt(payload.gross_amount).toLocaleString('id-ID')}</strong>.</p>
              <p>Your order is now being processed. You can track your shipment status on the "My Order" page in your account.</p>
              
              <div style="background-color: #fcfcfc; padding: 15px; margin-top: 20px; border-left: 4px solid #000;">
                <p style="margin: 0;"><strong>Order ID:</strong> ${payload.order_id}</p>
                <p style="margin: 5px 0 0 0;"><strong>Payment Method:</strong> ${payload.payment_type.toUpperCase()}</p>
              </div>
              
              <h3 style="margin-top: 25px; font-size: 14px; text-transform: uppercase;">Order Details:</h3>
              <table style="width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px;">
                <tr style="background-color: #f8f8f8; border-bottom: 1px solid #ddd; text-align: left;">
                  <th style="padding: 10px;">Item</th>
                  <th style="padding: 10px;">Color</th>
                  <th style="padding: 10px;">Qty</th>
                </tr>
                ${orderData.items.map((item: any) => `
                  <tr style="border-bottom: 1px solid #eee;">
                    <td style="padding: 10px;">${item.name}</td>
                    <td style="padding: 10px; color: #555;">${item.color || 'Standard'}</td>
                    <td style="padding: 10px;"><strong>${item.quantity}x</strong></td>
                  </tr>
                `).join('')}
              </table>

              <p style="margin-top: 30px; font-size: 12px; color: #888;">Thank you for shopping with Bose Indonesia.</p>
            </div>
          `
        };

        await transporter.sendMail(mailOptions);
        console.log(`Email lunas terkirim ke ${orderData.customerEmail}`);
      }

      return NextResponse.json({ message: 'Order berhasil diupdate & Email terkirim' }, { status: 200 });
    }

    return NextResponse.json({ message: 'Webhook diterima' }, { status: 200 });

  } catch (error) {
    console.error("Webhook Error:", error);
    return NextResponse.json({ error: 'Gagal memproses webhook' }, { status: 500 });
  }
}

// ... fungsi POST lama dibiarkan utuh di atas ...

export async function PUT(request: Request) {
  try {
    const { orderId, reason } = await request.json();

    // Cari data order di Firebase berdasarkan orderId untuk dapet email kustomer
    const q = query(collection(db, "orders"), where("orderId", "==", orderId));
    const querySnapshot = await getDocs(q);
    
    if (!querySnapshot.empty) {
      const orderData = querySnapshot.docs[0].data();

      if (orderData.customerEmail) {
        const transporter = nodemailer.createTransport({
          host: 'smtp.gmail.com',
          port: 465,
          secure: true,
          auth: {
            user: process.env.SMTP_EMAIL,
            pass: process.env.SMTP_PASSWORD
          }
        });

        const mailOptions = {
          from: `"Bose Indonesia Official" <${process.env.SMTP_EMAIL}>`,
          to: orderData.customerEmail,
          subject: `Order Cancelled - #${orderId}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #eaeaea; padding: 20px;">
              <h2 style="color: #dc2626; text-transform: uppercase;">Order Cancelled ❌</h2>
              <p>Hi ${orderData.customerName},</p>
              <p>We regret to inform you that your order <strong>#${orderId}</strong> has been cancelled and rejected by our team.</p>
              
              <div style="background-color: #fef2f2; padding: 15px; margin-top: 20px; border-left: 4px solid #dc2626; color: #991b1b;">
                <p style="margin: 0;"><strong>Reason for Cancellation:</strong></p>
                <p style="margin: 5px 0 0 0; font-style: italic;">"${reason}"</p>
              </div>

              <p style="margin-top: 20px; font-size: 13px; color: #555;">If you have already been charged, a refund process will be initiated through Midtrans automatically.</p>
              <p style="margin-top: 30px; font-size: 12px; color: #888;">Bose Indonesia Customer Operations.</p>
            </div>
          `
        };

        await transporter.sendMail(mailOptions);
        return NextResponse.json({ message: 'Email penolakan berhasil dikirim' }, { status: 200 });
      }
    }

    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  } catch (error: any) {
    console.error("Gagal kirim email cancel:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}