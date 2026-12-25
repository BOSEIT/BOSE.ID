import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, fine, strong, details, heading, itemList, totals, button, actions, esc, rupiah } from '@/lib/email/layout';
import { dbAdmin, verifyAdminRequest, verifyFirebaseToken } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';
import { paidAmountMatches, refundOrderPoints } from '@/lib/orderPayment';
import { flagSuspiciousActivity } from '@/lib/suspiciousActivity';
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

        // Nominal tidak cocok: jangan dilunaskan, tandai supaya dicek staf.
        if (!paidAmountMatches(orderData, payload.gross_amount)) {
          console.error(`[SECURITY] Nominal tidak cocok untuk ${payload.order_id}: dibayar ${payload.gross_amount}`);
          await orderDoc.ref.update({ amountMismatch: true, midtransGrossAmount: Number(payload.gross_amount) || 0 });
          flagSuspiciousActivity(dbAdmin, {
            source: 'webhook/midtrans',
            reason: 'payment_amount_mismatch',
            detail: { orderId: payload.order_id, expected: orderData?.grossAmount ?? orderData?.totalAmount, paid: payload.gross_amount },
          });
          return NextResponse.json({ message: 'amount mismatch' }, { status: 200 });
        }

        // Klaim transisi lunas secara atomik supaya stok, poin, dan email tidak diproses dua kali.
        const claimed = await dbAdmin.runTransaction(async (tx) => {
          const fresh = (await tx.get(orderDoc.ref)).data();
          if (['PAID', 'COMPLETED', 'SHIPPED', 'RETURNED', 'REFUNDED'].includes(fresh?.status)) return false;
          tx.update(orderDoc.ref, {
          status: isPOSOrder ? 'COMPLETED' : 'PAID',
          paymentType: payload.payment_type,
          paidAt: payload.settlement_time || new Date().toISOString(),
          stockProcessedMode: isLive ? 'REAL_DEDUCTION' : 'SIMULATED',
          webhookProcessed: true,
          ...(isPOSOrder && { warrantyExpiry: oneYearFromNow.toISOString() })
          });
          return true;
        });
        if (!claimed) return NextResponse.json({ message: 'already processed' }, { status: 200 });

        // Total shift kasir: dihitung sekali per order, di server.
        if (isPOSOrder && orderData.shiftId) {
          try {
            const shiftRef = dbAdmin.collection('pos_shifts').doc(orderData.shiftId);
            const amount = Math.round(Number(payload.gross_amount) || 0);
            await dbAdmin.runTransaction(async (tx) => {
              const [order, shift] = await Promise.all([tx.get(orderDoc.ref), tx.get(shiftRef)]);
              if (order.data()?.shiftCounted || !shift.exists) return;
              tx.update(shiftRef, { midtransSales: FieldValue.increment(amount), totalSales: FieldValue.increment(amount) });
              tx.update(orderDoc.ref, { shiftCounted: true });
            });
          } catch (shiftErr) {
            console.error('[Webhook] Gagal menambah total shift:', shiftErr);
          }
        }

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
            ? `Pembayaran di toko berhasil - Order #${payload.order_id}`
            : `Pembayaran diterima - Order #${payload.order_id}`;

          const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose-indonesia.vercel.app';
          const isGuest = !orderData.userId;
          const emailParam = isGuest ? `&email=${encodeURIComponent(orderData.customerEmail)}` : '';
          const trackUrl = `${siteUrl}/track?id=${payload.order_id}${emailParam}`;
          const invoiceUrl = `${siteUrl}/invoice/${payload.order_id}${isGuest ? `?email=${encodeURIComponent(orderData.customerEmail)}` : ''}`;

          const lines = (orderData.items || []).map((item: any) => ({
            name: esc(item.name),
            qty: item.quantity,
            meta: [`Warna: ${esc(item.color || 'Standard')}`],
            amount: rupiah(item.price * item.quantity),
          }));
          const paid = rupiah(parseInt(payload.gross_amount));
          const footer = ['Bose Indonesia Official Store', 'PT Prima Audio Indonesia', 'Simpan email ini sebagai bukti pembelian resmi Anda.'];

          const mailOptions = {
            from: mailFrom(`Bose Indonesia Official`),
            replyTo: mailReplyTo(),
            to: orderData.customerEmail,
            // ORDER_NOTIFY_BCC diisi manual di .env (dipisah koma) — trim tiap alamat
            // biar toleran kalau ada spasi nyelip setelah koma pas nambah email baru.
            bcc: (process.env.ORDER_NOTIFY_BCC || process.env.SMTP_EMAIL || '')
              .split(',').map(e => e.trim()).filter(Boolean).join(', '),
            subject: emailSubject,
            html: emailLayout({
              siteUrl,
              eyebrow: isPOS ? 'Struk pembelian toko' : 'Struk digital resmi',
              preheader: `Pembayaran ${paid} untuk order ${payload.order_id} sudah diterima.`,
              title: 'Pembayaran Anda berhasil',
              body: [
                p(isPOS
                  ? `Halo ${strong(esc(cName))}, terima kasih sudah berbelanja di toko kami. Pembayaran sebesar ${strong(paid)} sudah kami terima.`
                  : `Halo ${strong(esc(cName))}, pembayaran sebesar ${strong(paid)} sudah kami konfirmasi. Pesanan Anda sedang kami proses.`),
                details([{ label: 'Nomor pesanan', value: esc(payload.order_id) }, { label: 'Status pembayaran', value: 'Lunas' }]),
                isPOS ? '' : heading('Rincian pesanan') + itemList(lines) + totals([
                  { label: 'Ongkos kirim', value: rupiah(orderData.shippingCost || 0) },
                  orderData.discount > 0 && { label: 'Voucher', value: `- ${rupiah(orderData.discount)}` },
                  { label: 'Total', value: rupiah(orderData.totalAmount), grand: true },
                ]),
                actions(
                  !isPOS && button('Lacak pesanan', trackUrl),
                  button('Unduh invoice', invoiceUrl, isPOS ? 'primary' : 'secondary'),
                ),
              ].join(''),
              footer,
            })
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
        await refundOrderPoints(orderDoc.ref);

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
        const cancelled = await dbAdmin.runTransaction(async (tx) => {
          if ((await tx.get(snapshot.docs[0].ref)).data()?.status !== 'PENDING') return false;
          tx.update(snapshot.docs[0].ref, { status: 'CANCELLED', cancelReason: String(reason || '').slice(0, 300) });
          return true;
        });
        if (!cancelled) {
          return NextResponse.json({ error: 'Order sudah tidak bisa dibatalkan' }, { status: 409 });
        }
      }

      // REFUND POIN & RESTORE STOK — sengaja TIDAK digantung di dalam pengecekan
      // SMTP di bawah. Sebelumnya dua-duanya nempel di dalam blok "kalau mau kirim
      // email", jadi kalau env SMTP_EMAIL/SMTP_PASSWORD belum di-set di server,
      // refund poin & restore stok diam-diam nggak pernah jalan sama sekali —
      // padahal itu bagian paling penting dari pembatalan, bukan cuma notifikasinya.
      if (action === 'CANCELLED' || action === 'RETURNED' || action === 'EXPIRED') {
        try {
          await refundOrderPoints(snapshot.docs[0].ref);
        } catch (refundErr) {
          console.error('Gagal refund poin pada pembatalan order:', refundErr);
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
            subject: `Pesanan dibatalkan - #${orderId}`,
            html: emailLayout({
              siteUrl: process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id',
              preheader: `Pesanan ${orderId} telah dibatalkan.`,
              title: 'Pesanan Anda dibatalkan',
              body: [
                p(`Halo ${strong(esc(cName))}, pesanan ${strong(`#${esc(orderId)}`)} telah dibatalkan.`),
                p(`${strong('Alasan:')} ${esc(reason)}`),
                fine('Ada pertanyaan? Balas email ini untuk menghubungi tim kami.'),
              ].join(''),
              footer: ['Bose Indonesia Official Store', 'PT Prima Audio Indonesia'],
            })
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