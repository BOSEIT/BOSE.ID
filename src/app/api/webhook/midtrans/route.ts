import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { dbAdmin, verifyAdminRequest, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';
import { sendPushToAdmins } from '@/lib/pushNotify';
import { baseProductId } from '@/lib/productKey';

export async function POST(request: Request) {
  try {
    const payload = await request.json();
    
    const serverKey = process.env.MIDTRANS_SERVER_KEY || '';
    const hash = crypto.createHash('sha512').update(payload.order_id + payload.status_code + payload.gross_amount + serverKey).digest('hex');
    
    if (hash !== payload.signature_key) {
      return NextResponse.json({ error: 'Signature Key tidak valid!' }, { status: 403 });
    }

    const transactionStatus = payload.transaction_status;
    const fraudStatus = payload.fraud_status;

    if (transactionStatus == 'capture' || transactionStatus == 'settlement') {
      if (fraudStatus == 'challenge') {
        return NextResponse.json({ message: 'Status Challenge' }, { status: 200 });
      }

      const ordersRef = dbAdmin.collection('orders');
      const snapshot = await ordersRef.where('orderId', '==', payload.order_id).get();
      
      if (!snapshot.empty) {
        const orderDoc = snapshot.docs[0];
        const orderData = orderDoc.data();

        // FIX: dulu gate-nya cuma `webhookProcessed === true`, satu flag boolean global.
        // Skenario nyata yang kebobol: kartu kredit ditolak duluan (notifikasi 'deny'
        // masuk, set webhookProcessed=true + status CANCELLED), customer retry bayar
        // pakai QRIS di sesi yang sama dan SUKSES — tapi notifikasi settlement yang
        // menyusul ditolak mentah-mentah karena webhookProcessed udah keburu true,
        // padahal uangnya beneran masuk. Sekarang gate-nya pakai `status` order saat
        // ini: settlement/capture cuma di-skip kalau order udah pernah kepotong PAID
        // (atau lebih jauh) sebelumnya — order yang masih PENDING/CANCELLED/EXPIRED
        // tetap boleh "naik" jadi PAID kalau notifikasi settlement/capture asli datang.
        const alreadySettled = ['PAID', 'COMPLETED', 'SHIPPED', 'RETURNED', 'REFUNDED'].includes(orderData.status);
        if (alreadySettled) {
          return NextResponse.json({ message: 'already processed' }, { status: 200 });
        }

        const configDoc = await dbAdmin.collection('settings').doc('global_config').get();
        const isLive = configDoc.exists ? configDoc.data()?.isLive : false;

        console.log(`🎛️ [LIVE MODE CONTROL] Status sistem Live Mode saat ini: ${isLive ? 'LIVE' : 'SIMULASI (UNLIMITED)'}`);

        // POS order → barang sudah diserahkan langsung di toko, langsung COMPLETED
        const isPOSOrder = orderData.type === 'OFFLINE_POS';
        const oneYearFromNow = new Date();
        oneYearFromNow.setFullYear(oneYearFromNow.getFullYear() + 1);

        await orderDoc.ref.update({
          status: isPOSOrder ? 'COMPLETED' : 'PAID',
          paymentType: payload.payment_type,
          paidAt: payload.settlement_time || new Date().toISOString(),
          stockProcessedMode: isLive ? 'REAL_DEDUCTION' : 'SIMULATED',
          webhookProcessed: true,
          ...(isPOSOrder && { warrantyExpiry: oneYearFromNow.toISOString() })
        });

        console.log(`✅ [STATUS ORDER BERHASIL ${isPOSOrder ? 'COMPLETED (POS Auto)' : 'PAID'}]`);

        // [+] TAMBAH POIN KE AKUN KUSTOMER SAAT STATUS LUNAS (PAID)
        if (orderData.pointsEarned && orderData.pointsEarned > 0 && orderData.customerEmail) {
          const userSnap = await dbAdmin.collection('users').where('email', '==', orderData.customerEmail).get();
          if (!userSnap.empty) {
            await userSnap.docs[0].ref.update({
              bosePoints: FieldValue.increment(orderData.pointsEarned)
            });
            console.log(`🎁 Poin Loyalti sejumlah ${orderData.pointsEarned} berhasil ditambahkan ke akun ${orderData.customerEmail}`);
          }
        }

        // AUTO-REGISTER CUSTOMER_UNITS (MY DEVICES) — POS member + web buyer yang login
        // Guest dengan email "offline@store.local" dilewati
        const hasRealEmail = orderData.customerEmail && orderData.customerEmail !== 'offline@store.local';
        if (hasRealEmail) {
          try {
            const memberSnap = await dbAdmin.collection('users').where('email', '==', orderData.customerEmail).get();
            if (!memberSnap.empty) {
              const userId = memberSnap.docs[0].id;
              let prodIdx = 1;
              for (const item of orderData.items || []) {
                const sns: string[] = item.serialNumbers || [];
                const qty: number = item.quantity || 1;
                for (let i = 0; i < qty; i++) {
                  const snValue = sns[i] || `NO-SN-${orderData.orderId.slice(-6)}-P${prodIdx}-U${i + 1}`;
                  const dupCheck = await dbAdmin.collection('customer_units')
                    .where('userId', '==', userId)
                    .where('sn', '==', snValue)
                    .where('orderId', '==', orderData.orderId)
                    .get();
                  if (dupCheck.empty) {
                    await dbAdmin.collection('customer_units').add({
                      userId,
                      productName: item.name,
                      sn: snValue,
                      orderId: orderData.orderId,
                      createdAt: new Date()
                    });
                  }
                }
                prodIdx++;
              }
              console.log(`📱 My Devices berhasil didaftarkan untuk member POS: ${orderData.customerEmail}`);
            }
          } catch (e) {
            console.error('Gagal auto-register customer_units POS:', e);
          }
        }

        // [+] POIN 10: POTONG KUOTA VOUCHER KETAT (HANYA SAAT LUNAS)
        if (orderData.promoCode) {
          try {
            const promoRef = dbAdmin.collection('promos').doc(orderData.promoCode);
            const promoSnap = await promoRef.get();
            if (promoSnap.exists) {
              const updatePayload: Record<string, any> = { usedCount: FieldValue.increment(1) };
              if (orderData.userId) {
                updatePayload[`usageByUser.${orderData.userId}`] = FieldValue.increment(1);
              }
              await promoRef.update(updatePayload);
              console.log(`🎟️ Kuota Voucher ${orderData.promoCode} berhasil dipotong karena transaksi lunas.`);
            }
          } catch (promoErr) {
            console.error("Gagal memotong kuota voucher:", promoErr);
          }
        }

        if (isLive && orderData.items) {
          console.log("📦 [PROSES STOK GUDANG] Mengurangi stok asli secara atomik...");

          const assignedStoreId = orderData.storeId || 'gudang-utama';

          for (const item of orderData.items) {
            const productDocId = baseProductId(item);
            const productRef = dbAdmin.collection('products').doc(productDocId);
            const variantKey = item.color || 'Standard';

            // Transaksi, bukan get()-lalu-update() terpisah — dua webhook yang
            // hampir bersamaan (order berbeda, unit terakhir yang sama) sebelumnya
            // bisa dua-duanya baca stok yang sama, dua-duanya lolos pengecekan, dan
            // dua-duanya ngurangin — stok bisa minus. Baca+cek+tulis sekarang atomik.
            try {
              await dbAdmin.runTransaction(async (tx) => {
                const productDoc = await tx.get(productRef);
                if (!productDoc.exists) return;
                const productData = productDoc.data();
                // Stok "unlimited" (belum diisi manual per toko) — jangan dikurangin,
                // tetep dicatat sebagai stock_mutations di luar transaksi ini.
                if (productData?.unlimitedStock) return;
                const currentStock = productData?.stocks?.[assignedStoreId]?.[variantKey] ?? 0;
                if (currentStock >= item.quantity) {
                  tx.update(productRef, {
                    [`stocks.${assignedStoreId}.${variantKey}`]: FieldValue.increment(-item.quantity),
                  });
                } else {
                  console.warn(`[STOCK GUARD] Stok ${item.name} (${variantKey}) di ${assignedStoreId} sudah 0, dekremen dilewati.`);
                }
              });
            } catch (stockErr) {
              console.error(`Gagal mengurangi stok ${item.name} (${variantKey}):`, stockErr);
            }

            await dbAdmin.collection('stock_mutations').add({
              productId: productDocId,
              productName: item.name,
              variant: variantKey,
              fromStore: assignedStoreId,
              toStore: 'CUSTOMER_ORDER',
              qty: item.quantity,
              type: 'SALE',
              orderId: orderData.orderId,
              customerName: orderData.customerName || null,
              orderType: orderData.type || 'ONLINE',
              adminName: 'SYSTEM (Midtrans Webhook)',
              timestamp: new Date().toISOString(),
            });
          }
          console.log("✅ [PROSES SINKRONISASI STOK LUNAS SELESAI]");
        }

        // Notify Accurate stub — SN data will be sent here when Accurate integration is live
        try {
          const siteBase = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
          await fetch(`${siteBase}/api/accurate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.CRON_SECRET || ''}` },
            body: JSON.stringify({
              event: 'ORDER_PAID',
              orderId: orderData.orderId,
              storeId: orderData.storeId || 'gudang-utama',
              customerName: orderData.customerName,
              customerEmail: orderData.customerEmail,
              soldAt: new Date().toISOString(),
              items: (orderData.items || []).map((item: any) => ({
                productId: baseProductId(item),
                productName: item.name,
                color: item.color || 'Standard',
                quantity: item.quantity,
                price: item.price,
                serialNumbers: item.serialNumbers || [],
              })),
            }),
          });
        } catch (accErr) {
          console.warn('[Accurate Stub] Failed to notify (non-blocking):', accErr);
        }

        try {
        if (orderData.customerEmail && mailConfigured()) {
          const transporter = createMailTransport();

          const cName = orderData.customerName || orderData.address?.firstName || 'Customer';
          const isPOS = payload.order_id.startsWith('POS-') || orderData.type === 'OFFLINE_POS';

          const emailSubject = isPOS
            ? `In-Store Payment Success - Order #${payload.order_id}`
            : `Payment Received - Order #${payload.order_id}`;

          const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose-indonesia.vercel.app';
          // Logo di-embed sebagai base64 sebelumnya — banyak email client (mis. Outlook
          // desktop) nggak render data-URI di <img>, jatuh ke alt text doang ("BOSE"
          // polos, kayak font bukan logo). Pakai URL asli yang di-hosting, lebih kompatibel.
          const logoSrc = `${siteUrl}/bose-logo.png`;
          const isGuest = !orderData.userId;
          const emailParam = isGuest ? `&email=${encodeURIComponent(orderData.customerEmail)}` : '';
          const trackUrl = `${siteUrl}/track?id=${payload.order_id}${emailParam}`;
          const invoiceUrl = `${siteUrl}/invoice/${payload.order_id}${isGuest ? `?email=${encodeURIComponent(orderData.customerEmail)}` : ''}`;

          const itemsHtml = (orderData.items || []).map((item: any) => `
            <tr>
              <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;font-size:13px;font-weight:bold;color:#131317;">${item.name} <span style="font-weight:normal;color:#888;">(${item.color || 'Standard'})</span></td>
              <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;text-align:center;font-size:13px;">${item.quantity}</td>
              <td style="padding:10px 0;border-bottom:1px solid #f0f0f0;text-align:right;font-size:13px;font-weight:bold;">Rp ${(item.price * item.quantity).toLocaleString('id-ID')}</td>
            </tr>
          `).join('');

          const mailOptions = {
            from: mailFrom(`Bose Indonesia Official`),
            replyTo: mailReplyTo(),
            to: orderData.customerEmail,
            // ORDER_NOTIFY_BCC diisi manual di .env (dipisah koma) — trim tiap alamat
            // biar toleran kalau ada spasi nyelip setelah koma pas nambah email baru.
            bcc: (process.env.ORDER_NOTIFY_BCC || process.env.SMTP_EMAIL || '')
              .split(',').map(e => e.trim()).filter(Boolean).join(', '),
            subject: emailSubject,
            html: isPOS ? `
              <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #eaeaea;">
                <div style="background:#131317;padding:30px;text-align:center;">
                  <div style="display:inline-block;background:#ffffff;padding:10px 24px;border-radius:4px;margin-bottom:14px;">
                    <img src="${logoSrc}" alt="BOSE" width="110" height="28" style="display:block;height:28px;width:auto;" />
                  </div>
                </div>
                <div style="padding:30px;">
                  <h2 style="color:#131317;text-transform:uppercase;margin-top:0;">Payment Successful!</h2>
                  <p>Hi ${cName}, thank you for shopping at our store. Your payment of <strong>Rp ${parseInt(payload.gross_amount).toLocaleString('id-ID')}</strong> has been received.</p>
                  <div style="background:#f8f8f8;padding:15px;border-left:4px solid #000;margin:20px 0;">
                    <p style="margin:0;"><strong>Order ID:</strong> ${payload.order_id}</p>
                    <p style="margin:5px 0 0;color:#16a34a;font-weight:bold;">STATUS: PAID & COMPLETED</p>
                  </div>
                  <div style="margin-top:20px;text-align:center;">
                    <a href="${invoiceUrl}" style="background:#131317;color:#fff;padding:12px 24px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Download Invoice</a>
                  </div>
                </div>
              </div>
            ` : `
              <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #eaeaea;">
                <div style="background:#131317;padding:30px;text-align:center;">
                  <div style="display:inline-block;background:#ffffff;padding:10px 24px;border-radius:4px;margin-bottom:14px;">
                    <img src="${logoSrc}" alt="BOSE" width="110" height="28" style="display:block;height:28px;width:auto;" />
                  </div>
                  <p style="color:#888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin:0;">Official Digital Receipt</p>
                </div>
                <div style="padding:30px;">
                  <h2 style="color:#131317;text-transform:uppercase;margin-top:0;">Payment Successful!</h2>
                  <p>Hi ${cName}, your payment of <strong>Rp ${parseInt(payload.gross_amount).toLocaleString('id-ID')}</strong> has been confirmed. Your order is being processed.</p>

                  <div style="background:#f8f8f8;padding:15px;border-left:4px solid #000;margin:20px 0;">
                    <p style="margin:0;font-size:11px;color:#888;text-transform:uppercase;letter-spacing:1px;">Order ID</p>
                    <p style="margin:5px 0;font-size:18px;font-weight:bold;">${payload.order_id}</p>
                    <p style="margin:0;color:#16a34a;font-weight:bold;font-size:11px;">STATUS: PAID & VERIFIED</p>
                  </div>

                  <h3 style="font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#888;margin-top:25px;">Order Details</h3>
                  <table style="width:100%;border-collapse:collapse;">
                    <thead>
                      <tr style="border-bottom:2px solid #131317;font-size:10px;text-transform:uppercase;color:#888;">
                        <th style="padding-bottom:8px;text-align:left;">Item</th>
                        <th style="padding-bottom:8px;text-align:center;">Qty</th>
                        <th style="padding-bottom:8px;text-align:right;">Total</th>
                      </tr>
                    </thead>
                    <tbody>${itemsHtml}</tbody>
                  </table>
                  <div style="text-align:right;margin-top:15px;padding-top:15px;border-top:1px dashed #ccc;">
                    <p style="margin:4px 0;color:#555;font-size:13px;">Shipping: <strong>Rp ${(orderData.shippingCost || 0).toLocaleString('id-ID')}</strong></p>
                    ${orderData.discount > 0 ? `<p style="margin:4px 0;color:#16a34a;font-size:13px;">Voucher: <strong>- Rp ${orderData.discount.toLocaleString('id-ID')}</strong></p>` : ''}
                    <p style="margin:10px 0 0;font-size:17px;font-weight:bold;">Total: <strong>Rp ${orderData.totalAmount?.toLocaleString('id-ID')}</strong></p>
                  </div>

                  <div style="margin-top:30px;display:flex;gap:12px;flex-wrap:wrap;">
                    <a href="${trackUrl}" style="background:#131317;color:#fff;padding:12px 24px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Track Your Order</a>
                    <a href="${invoiceUrl}" style="background:#fff;color:#131317;padding:12px 24px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;border:1px solid #131317;display:inline-block;">Download Invoice</a>
                  </div>
                </div>
                <div style="background:#fafafa;padding:20px 30px;text-align:center;border-top:1px solid #eaeaea;font-size:11px;color:#888;">
                  <p style="margin:0;">Bose Indonesia Official Store — PT Inti Berkat Jaya</p>
                  <p style="margin:5px 0 0;">Simpan email ini sebagai bukti pembelian resmi Anda.</p>
                </div>
              </div>
            `
          };

          await transporter.sendMail(mailOptions);
          console.log(`✅ EMAIL STRUK KE KUSTOMER & NOTIF ADMIN BERHASIL!`);
        }
        } catch (emailErr) {
          // Kegagalan kirim email (mis. SMTP timeout) tidak boleh menggagalkan
          // response webhook — order sudah PAID & stok sudah terpotong di atas.
          console.error('[Webhook] Gagal mengirim email struk (non-blocking):', emailErr);
        }

        try {
        if (!isPOSOrder) {
          const customerName = orderData.customerName || orderData.address?.firstName || 'Pelanggan';
          const totalFmt = `Rp ${Number(orderData.totalAmount || 0).toLocaleString('id-ID')}`;
          sendPushToAdmins({
            title: '🛒 Order Baru Masuk!',
            body: `${customerName} — ${totalFmt} · ${payload.order_id}`,
            url: '/admin9726/orders',
            tag: payload.order_id,
          });
        }
        } catch (pushErr) {
          console.error('[Webhook] Gagal kirim push notification admin (non-blocking):', pushErr);
        }
      } else {
        return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
      }

      return NextResponse.json({ message: 'Order berhasil diupdate & diproses' }, { status: 200 });
    }

    if (transactionStatus === 'expire' || transactionStatus === 'cancel' || transactionStatus === 'deny') {
      const ordersRef = dbAdmin.collection('orders');
      const snapshot = await ordersRef.where('orderId', '==', payload.order_id).get();

      if (!snapshot.empty) {
        const orderDoc = snapshot.docs[0];
        const orderData = orderDoc.data();

        // FIX: sama seperti di cabang capture/settlement — jangan pakai flag boolean
        // global. Order yang statusnya udah lanjut (PAID ke atas) TIDAK BOLEH
        // di-downgrade cuma gara-gara notifikasi 'deny'/'cancel'/'expire' yang telat
        // datang (mis. dari percobaan bayar kartu kredit yang gagal duluan, padahal
        // retry berikutnya via QRIS udah settlement). Order yang udah CANCELLED/EXPIRED
        // juga di-skip biar nggak diproses dobel (restore stok dobel dll).
        const alreadyFinal = orderData.status !== 'PENDING';
        if (alreadyFinal) {
          return NextResponse.json({ message: 'already processed' }, { status: 200 });
        }

        const newStatus = transactionStatus === 'expire' ? 'EXPIRED' : 'CANCELLED';

        await orderDoc.ref.update({ status: newStatus, webhookProcessed: true });

        const configDoc = await dbAdmin.collection('settings').doc('global_config').get();
        const isLive = configDoc.exists ? configDoc.data()?.isLive : false;

        if (isLive && orderData.items) {
          const assignedStoreId = orderData.storeId || 'gudang-utama';

          for (const item of orderData.items) {
            const sns: string[] = (item.serialNumbers?.filter(Boolean) || []).length > 0
              ? item.serialNumbers.filter(Boolean)
              : (item.serialNumber ? [item.serialNumber] : []);
            if (sns.length === 0) continue;

            const productDocId = baseProductId(item);
            const variantKey = item.color || 'Standard';
            const productRef = dbAdmin.collection('products').doc(productDocId);
            const productDoc = await productRef.get();

            if (productDoc.exists) {
              const snSet = new Set(sns.map((s: string) => s.trim()));
              const registry: any[] = productDoc.data()?.serialNumbersRegistry?.[assignedStoreId]?.[variantKey] || [];
              const updatedRegistry = registry.map((snObj: any) => {
                if (snSet.has(snObj.sn?.trim()) && snObj.status === 'RESERVED') {
                  const { reservedAt, pendingOrderId, ...rest } = snObj;
                  return { ...rest, status: 'READY_FOR_SALE' };
                }
                return snObj;
              });
              await productRef.update({ [`serialNumbersRegistry.${assignedStoreId}.${variantKey}`]: updatedRegistry });

              await dbAdmin.collection('stock_mutations').add({
                productId: productDocId,
                productName: item.name,
                variant: variantKey,
                fromStore: assignedStoreId,
                toStore: assignedStoreId,
                qty: item.quantity,
                type: 'RESERVATION_RELEASED',
                orderId: orderData.orderId,
                sns,
                adminName: 'SYSTEM (Midtrans Webhook)',
                timestamp: new Date().toISOString(),
              });
            }
          }
        }
      }

      return NextResponse.json({ message: 'Webhook diterima' }, { status: 200 });
    }

    return NextResponse.json({ message: 'Webhook diterima' }, { status: 200 });

  } catch (error: any) {
    console.error('[Webhook] Gagal memproses webhook:', error);
    return NextResponse.json({ error: 'Gagal memproses webhook' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const adminUser = await verifyAdminRequest(request);
    let customerEmail: string | null = null;

    if (!adminUser) {
      // Allow customers to cancel their own PENDING order
      const tokenUser = await verifyFirebaseToken(request);
      if (!tokenUser) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      customerEmail = tokenUser.email;
    }

    const { orderId, action, reason } = await request.json();

    // Non-admin callers can only cancel, not ship or return
    if (!adminUser && action !== 'CANCELLED') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const ordersRef = dbAdmin.collection('orders');
    const snapshot = await ordersRef.where('orderId', '==', orderId).get();
    
    if (!snapshot.empty) {
      const orderData = snapshot.docs[0].data();

      // Customer self-cancellation: verify they own the order and it's still PENDING
      if (customerEmail) {
        if (orderData.customerEmail !== customerEmail) {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }
        if (orderData.status !== 'PENDING') {
          return NextResponse.json({ error: 'Order sudah tidak bisa dibatalkan' }, { status: 409 });
        }
      }

      // REFUND POIN & RESTORE STOK — sengaja TIDAK digantung di dalam pengecekan
      // SMTP di bawah. Sebelumnya dua-duanya nempel di dalam blok "kalau mau kirim
      // email", jadi kalau env SMTP_EMAIL/SMTP_PASSWORD belum di-set di server,
      // refund poin & restore stok diam-diam nggak pernah jalan sama sekali —
      // padahal itu bagian paling penting dari pembatalan, bukan cuma notifikasinya.
      if (action === 'CANCELLED' || action === 'RETURNED' || action === 'EXPIRED') {
        // REFUND POIN JIKA TRANSAKSI DIBATALKAN / KEDALUWARSA (CANCELLED/RETURNED/EXPIRED)
        if (orderData.pointsUsed && orderData.pointsUsed > 0 && orderData.customerEmail) {
          try {
            const userSnap = await dbAdmin.collection('users').where('email', '==', orderData.customerEmail).get();
            if (!userSnap.empty) {
              await userSnap.docs[0].ref.update({
                bosePoints: FieldValue.increment(orderData.pointsUsed)
              });
              console.log(`♻️ Poin Loyalti sejumlah ${orderData.pointsUsed} berhasil dikembalikan ke akun ${orderData.customerEmail} (Status: ${action})`);
            }
          } catch (refundErr) {
            console.error('Gagal refund poin pada pembatalan order:', refundErr);
          }
        }

        // RESTORE STOK jika order yang sudah PAID dibatalkan/diretur (live mode only)
        try {
          const configDoc = await dbAdmin.collection('settings').doc('global_config').get();
          const isLive = configDoc.exists ? configDoc.data()?.isLive : false;

          // Hanya restore jika order pernah dipotong stoknya (status sebelumnya PAID/COMPLETED)
          const prevStatus = orderData.status;
          const wasDeducted = isLive && (prevStatus === 'PAID' || prevStatus === 'COMPLETED' || prevStatus === 'SHIPPED' || prevStatus === 'PROCESSING');

          if (wasDeducted && orderData.items) {
            const assignedStoreId = orderData.storeId || 'gudang-utama';
            for (const item of orderData.items) {
              const productDocId = baseProductId(item);
              const productRef = dbAdmin.collection('products').doc(productDocId);

              const productSnap = await productRef.get();
              // Stok "unlimited" (belum diisi manual per toko) — jangan direstock,
              // nanti nambahin angka yang emang belum dipakai buat gating apapun.
              if (productSnap.exists && productSnap.data()?.unlimitedStock) continue;

              const restoreUpdates: any = {
                [`stocks.${assignedStoreId}.${item.color || 'Standard'}`]: FieldValue.increment(item.quantity)
              };

              // Jika ada SN, kembalikan statusnya ke READY_FOR_SALE
              if (item.serialNumbers?.length > 0 && productSnap.exists) {
                const currentReg = productSnap.data()?.serialNumbersRegistry?.[assignedStoreId]?.[item.color || 'Standard'] || [];
                const snSet = new Set(item.serialNumbers.filter(Boolean));
                const updatedReg = currentReg.map((snObj: any) =>
                  snSet.has(snObj.sn)
                    ? { ...snObj, status: 'READY_FOR_SALE', notes: `Restocked dari ${action}: ${orderId}` }
                    : snObj
                );
                restoreUpdates[`serialNumbersRegistry.${assignedStoreId}.${item.color || 'Standard'}`] = updatedReg;
              }

              await productRef.update(restoreUpdates);

              await dbAdmin.collection('stock_mutations').add({
                productId: productDocId,
                productName: item.name,
                variant: item.color || 'Standard',
                fromStore: 'CUSTOMER_RETURN',
                toStore: assignedStoreId,
                qty: item.quantity,
                type: action === 'RETURNED' ? 'RETURN' : 'CANCELLATION_RESTORE',
                orderId,
                adminName: 'SYSTEM (Order Cancellation)',
                timestamp: new Date().toISOString(),
              });
            }
            console.log(`📦 Stok berhasil di-restore untuk order ${orderId} (${action})`);
          }
        } catch (restoreErr) {
          console.error('Gagal restore stok pada pembatalan order:', restoreErr);
        }
      }

      // Email notifikasi — best-effort, boleh gagal/di-skip (mis. SMTP belum
      // diset) tanpa ngerusak refund poin/restore stok di atas yang udah jalan.
      if (orderData.customerEmail && mailConfigured()) {
        const transporter = createMailTransport();

        const cName = orderData.customerName || orderData.address?.firstName || 'Customer';
        let mailOptions: any = {};

        if (action === 'CANCELLED') {
          mailOptions = {
            from: mailFrom(`Bose Indonesia Official`),
            replyTo: mailReplyTo(),
            to: orderData.customerEmail,
            subject: `Order Cancelled - #${orderId}`,
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #eaeaea; padding: 20px;">
                <h2 style="color: #dc2626; text-transform: uppercase;">Order Cancelled ❌</h2>
                <p>Hi ${cName},</p>
                <p>Your order <strong>#${orderId}</strong> has been cancelled.</p>
                <div style="background-color: #fef2f2; padding: 15px; margin-top: 20px; border-left: 4px solid #dc2626; color: #991b1b;">
                  <p style="margin: 0;"><strong>Reason:</strong> ${reason}</p>
                </div>
              </div>
            `
          };
        }

        if (mailOptions.to) {
          try {
            await transporter.sendMail(mailOptions);
          } catch (mailErr) {
            console.error('Gagal mengirim email pembatalan (non-blocking):', mailErr);
          }
        }
      }

      return NextResponse.json({ message: 'Order berhasil diproses' }, { status: 200 });
    }
    return NextResponse.json({ error: 'Order tidak ditemukan' }, { status: 404 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}