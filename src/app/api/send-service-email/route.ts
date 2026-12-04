import { NextResponse } from 'next/server';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, companyOf, p, fine, strong, details, button, actions, section, codeBlock, steps } from '@/lib/email/layout';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { unclaimedPolicyHandover, unclaimedPolicyText, UNCLAIMED_DAYS } from '@/lib/unclaimedPolicy';

const escapeHtml = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const TICKET_CREATED_WINDOW_MS = 30 * 60 * 1000;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { ticketId, status, action, verdict } = body;
    let { brand, units, email, message, customerName, productName, mapsLink, pin, storeName, issue, serialNumber, receivedByName, storeStaffEmail } = body;

    if (!email || !ticketId) {
      return NextResponse.json({ error: 'Data tidak lengkap: email dan ticketId wajib diisi.' }, { status: 400 });
    }

    // Dulu endpoint ini terbuka total — siapa pun bisa kirim email berisi teks/link bebas
    // ke alamat mana pun atas nama Service Center (celah phishing). Sekarang: staff bebas
    // (walk-in dll), pelanggan cuma boleh kirim ke email tiketnya sendiri dengan PIN yang
    // bener, dan konten bebas (link Maps, daftar unit) diabaikan.
    const staff = await verifyAdminRequest(request);
    if (!staff) {
      const snap = await dbAdmin.collection('tickets').doc(String(ticketId)).get();
      const t = snap.exists ? snap.data()! : null;
      if (!t || !t.trackingPin || !t.userEmail || String(pin || '') !== t.trackingPin) {
        return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
      }
      email = t.userEmail;
      customerName = t.userName;
      productName = t.productName;
      pin = t.trackingPin;
      mapsLink = '';
      if (action && action !== 'RESEND_PIN' && action !== 'TICKET_CREATED') {
        return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
      }
      // Konfirmasi tiket online dipicu dari browser pelanggan: alamat, brand, dan daftar unit
      // selalu dari database, dan cuma berlaku buat tiket yang baru dibuat.
      if (action === 'TICKET_CREATED') {
        const createdMs = t.createdAt?.toMillis?.() || 0;
        if (Date.now() - createdMs > TICKET_CREATED_WINDOW_MS) {
          return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
        }
        brand = t.brand;
        const batchDocs = t.batchId
          ? (await dbAdmin.collection('tickets').where('batchId', '==', t.batchId).get()).docs
          : [snap];
        units = batchDocs
          .map(d => ({ id: d.id, data: d.data() || {} }))
          .filter(({ data }) => data.trackingPin === t.trackingPin && data.userEmail === t.userEmail)
          .slice(0, 10)
          .map(({ id, data }) => ({ ticketId: id, productName: data.productName, issue: String(data.issueSummary || '').slice(0, 300), kelengkapan: String(data.kelengkapan || '').slice(0, 300) }));
      }
    }

    // Nama/produk/pesan berasal dari input pelanggan atau staff — escape biar nggak bisa
    // nyisipin HTML/link palsu ke email resmi.
    message = message ? escapeHtml(message) : message;
    customerName = customerName ? escapeHtml(customerName) : customerName;
    productName = productName ? escapeHtml(productName) : productName;
    mapsLink = typeof mapsLink === 'string' && /^https:\/\//.test(mapsLink) ? escapeHtml(mapsLink) : '';
    pin = pin ? escapeHtml(pin) : pin;
    storeName = storeName ? escapeHtml(storeName) : storeName;
    issue = issue ? escapeHtml(issue) : issue;
    serialNumber = serialNumber ? escapeHtml(serialNumber) : serialNumber;
    receivedByName = receivedByName ? escapeHtml(receivedByName) : receivedByName;

    // Skip gracefully if SMTP credentials are not configured
    if (!mailConfigured()) {
      console.warn('[SERVICE EMAIL] SMTP env vars not set — email skipped for ticket:', ticketId);
      return NextResponse.json({ message: 'Email skipped' }, { status: 200 });
    }

    // Sekali per pengajuan — permintaan ulang nggak ngirim lagi.
    if (action === 'TICKET_CREATED') {
      const ticketRef = dbAdmin.collection('tickets').doc(String(ticketId));
      const claimed = await dbAdmin.runTransaction(async (tx) => {
        const current = await tx.get(ticketRef);
        if (current.data()?.createdEmailSentAt) return false;
        tx.update(ticketRef, { createdEmailSentAt: new Date() });
        return true;
      });
      if (!claimed) return NextResponse.json({ message: 'Email sudah terkirim' }, { status: 200 });
    }

    const transporter = createMailTransport();

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
    const isBreville = brand === 'Breville';
    const trackPath = isBreville ? '/breville/service' : '/service';
    const brandName = isBreville ? 'Breville' : 'Bose';
    const displayName = customerName || 'Pelanggan';

    // Brand tiket nentuin logo & teks — bisnis ini servis Bose maupun Breville.
    const displayProduct = productName || 'Perangkat Anda';
    const shortTicketId = ticketId.replace(/-/g, '').slice(0, 14).toUpperCase();

    // Determine notification type — prefer explicit `action` field, fall back to `status`
    const notificationType = action || status || 'STATUS_UPDATE';

    // Ketentuan unit tidak diambil — ditempel di email saat unit diterima (drop) dan
    // saat selesai, biar pelanggan punya salinan tertulis (lihat lib/unclaimedPolicy).
    const policyHtml = section(`Ketentuan pengambilan unit (${UNCLAIMED_DAYS} hari)`, escapeHtml(unclaimedPolicyText(brand)));

    const hello = `Halo ${strong(displayName)}`;
    const product = strong(displayProduct);
    const ticketRow = { label: 'Nomor tiket', value: `#${shortTicketId}` };
    const pinTrackUrl = `${siteUrl}${trackPath}${trackPath === '/service' ? '?tab=TRACK' : ''}${pin ? `${trackPath === '/service' ? '&' : '?'}pin=${pin}` : ''}`;

    // Notifikasi untuk tim toko — dipakai juga sebagai email kedua saat unit tiba di pusat.
    const storeSubject = `[Notifikasi Cabang] Unit ${displayProduct} (Tiket #${shortTicketId}) Telah Tiba di Service Center`;
    const storeBody = () => [
      p(`Halo rekan tim ${strong(storeName || 'Cabang')}, unit kiriman dari cabang Anda sudah ${strong('diterima dengan baik')} oleh Front Desk Service Center Pusat${receivedByName ? ` (${receivedByName})` : ''} dan sudah dipindahkan ke Area Service untuk antrean teknisi.`),
      details([
        ticketRow,
        { label: 'Pelanggan', value: displayName },
        { label: 'Perangkat', value: displayProduct },
        serialNumber && serialNumber !== '-' && { label: 'Serial number', value: serialNumber },
        issue && { label: 'Keluhan', value: issue },
        { label: 'Status', value: 'Di Area Service, menunggu antrean teknisi' },
      ]),
      p('Terima kasih atas koordinasi pengiriman unit. Perkembangan tiket ini bisa dipantau lewat Admin Portal Service Center.'),
    ].join('');
    const render = (o: { title: string; body: string; preheader?: string; note: string }) => emailLayout({
      siteUrl,
      brand: brandName,
      eyebrow: 'Service Center Indonesia',
      preheader: o.preheader || `Tiket #${shortTicketId}`,
      title: o.title,
      body: o.body,
      footer: [`${brandName} Indonesia Service Center`, companyOf(brandName), o.note],
    });

    let subject = '';
    let headlineHtml = '';
    let bodyHtml = '';
    // Jenis yang sudah punya tombol sendiri tidak ditambah tombol umum, biar tidak dobel.
    let ownButton = false;
    const statusLabel = status ? escapeHtml(status) : escapeHtml(notificationType);

    if (notificationType === 'COMPLETED_REPAIRED') {
      subject = `Perangkat Anda sudah selesai diperbaiki - Tiket #${shortTicketId}`;
      headlineHtml = 'Perbaikan selesai';
      bodyHtml = [
        p(`${hello}, ${product} Anda sudah berhasil diperbaiki oleh teknisi kami dan siap diambil atau dikirimkan kembali.`),
        details([ticketRow, { label: 'Status', value: 'Perbaikan selesai, siap dikembalikan' }]),
        p(`Tim kami akan menghubungi Anda untuk mengatur pengambilan atau pengiriman perangkat. Terima kasih atas kepercayaan Anda kepada ${brandName} Indonesia.`),
        policyHtml,
      ].join('');
    } else if (notificationType === 'COMPLETED_WRITTEN_OFF') {
      subject = `Informasi penting - Tiket service #${shortTicketId}`;
      headlineHtml = 'Hasil pengecekan perangkat Anda';
      bodyHtml = [
        p(`${hello}, setelah dicek menyeluruh oleh teknisi kami, dengan berat hati kami sampaikan bahwa ${product} Anda tidak dapat diperbaiki.`),
        details([ticketRow, { label: 'Hasil diagnosa', value: 'Unit tidak dapat diperbaiki' }]),
        p('Tim kami akan segera menghubungi Anda untuk membahas langkah selanjutnya, termasuk opsi penggantian unit atau proses klaim. Mohon maaf atas ketidaknyamanan ini.'),
      ].join('');
    } else if (notificationType === 'WAITING_SPAREPART') {
      subject = `Menunggu sparepart - Tiket service #${shortTicketId}`;
      headlineHtml = 'Menunggu ketersediaan sparepart';
      bodyHtml = [
        p(`${hello}, teknisi kami sudah selesai mengecek ${product} Anda. Saat ini kami menunggu sparepart yang dibutuhkan untuk perbaikan.`),
        details([ticketRow, { label: 'Status', value: 'Menunggu sparepart' }]),
        p('Kami akan mengabari Anda begitu sparepart tersedia dan perbaikan bisa dilanjutkan. Terima kasih atas kesabaran Anda.'),
      ].join('');
    } else if (notificationType === 'RESEND_PIN') {
      const { pin } = body;
      subject = `PIN tracking tiket service Anda - #${shortTicketId}`;
      headlineHtml = 'PIN tracking tiket Anda';
      ownButton = true;
      bodyHtml = [
        p(`${hello}, berikut PIN tracking untuk tiket service ${product} yang Anda minta.`),
        codeBlock('PIN tracking', escapeHtml(pin), 'Jangan bagikan PIN ini kepada siapa pun.'),
        actions(button('Buka tiket saya', `${siteUrl}${trackPath}?tab=TRACK&pin=${pin}`)),
      ].join('');
    } else if (notificationType === 'REVIEW_REQUEST') {
      subject = `Bagikan pengalaman service Anda - Tiket #${shortTicketId}`;
      headlineHtml = 'Bagaimana pengalaman service Anda?';
      bodyHtml = [
        p(`${hello}, tiket service ${product} Anda sudah selesai ditangani. Semoga pengalaman Anda bersama tim kami menyenangkan.`),
        details([ticketRow]),
        p('Ulasan Anda membantu kami meningkatkan layanan. Hanya butuh sekitar 1 menit.'),
        mapsLink ? actions(button('Beri ulasan di Google Maps', mapsLink.replace(/&amp;/g, '&'))) : '',
      ].join('');
    } else if (notificationType === 'WALKIN_CREATED' || notificationType === 'TICKET_CREATED') {
      subject = `Tiket service Anda sudah dibuat - PIN ${pin}`;
      headlineHtml = 'Tiket service sudah dibuat';
      ownButton = true;
      const unitsHtml = (Array.isArray(units) ? units : []).map((u: any) => details([
        { label: `Tiket #${escapeHtml(String(u.ticketId || '').toUpperCase())}`, value: escapeHtml(u.productName || '-') },
        { label: 'Kendala', value: escapeHtml(u.issue || '-') },
        u.kelengkapan && { label: 'Kelengkapan', value: escapeHtml(u.kelengkapan) },
      ])).join('');
      bodyHtml = [
        p(`${hello}, ${notificationType === 'TICKET_CREATED'
          ? 'pengajuan servis Anda sudah kami terima. Tim kami akan melanjutkan lewat chat di halaman tiket. Berikut rinciannya.'
          : 'terima kasih sudah mempercayakan perangkat Anda kepada kami. Berikut rincian tiket service Anda.'}`),
        unitsHtml,
        codeBlock('PIN tracking', pin, 'Berlaku untuk semua unit di atas. Simpan email ini.'),
        actions(button('Lihat status tiket', pinTrackUrl)),
        steps('Cara cek status perbaikan', [
          `Buka ${strong(`${siteUrl.replace(/^https?:\/\//, '')}${trackPath}`)} lewat browser HP atau laptop.`,
          `Masuk ke tab ${strong('Tracking')}, lalu masukkan PIN 6 digit di atas.`,
          'Status dan riwayat perbaikan perangkat langsung tampil.',
        ]),
        section(`Batas pengambilan unit ${UNCLAIMED_DAYS} hari`, `${escapeHtml(unclaimedPolicyHandover().id)}<br/><br/>${strong(`${UNCLAIMED_DAYS}-day pickup deadline`)}<br/>${escapeHtml(unclaimedPolicyHandover().en)}`),
      ].join('');
    } else if (notificationType === 'DEVICE_ARRIVED') {
      subject = `Perangkat Anda sudah tiba di Service Center - #${shortTicketId}`;
      headlineHtml = 'Perangkat sudah tiba di Service Center';
      ownButton = true;
      bodyHtml = [
        p(`${hello}, ${product} Anda sudah tiba di ${strong('Service Center Pusat')} dan diterima oleh tim Front Desk.`),
        details([
          ticketRow,
          { label: 'Status', value: 'Menunggu antrean teknisi' },
          storeName && { label: 'Dikirim dari cabang', value: storeName },
        ]),
        p('Perangkat sedang menunggu giliran pemeriksaan oleh teknisi. Kami akan mengabari otomatis saat pemeriksaan dimulai atau jika ada penawaran biaya dan sparepart yang perlu dikonfirmasi.'),
        pin ? codeBlock('PIN tracking', pin, 'Pakai PIN ini untuk memantau status perbaikan di website kami.') : '',
        actions(button('Pantau status tiket', pinTrackUrl)),
        policyHtml,
      ].join('');
    } else if (notificationType === 'STORE_STAFF_UNIT_ARRIVED') {
      subject = storeSubject;
      headlineHtml = 'Unit tiba di Service Center Pusat';
      bodyHtml = storeBody();
    } else if (notificationType === 'ARRIVED_AT_STORE') {
      const arrivedStore = storeName || 'Toko Cabang';
      subject = `Unit Anda sudah tiba di ${arrivedStore} dan siap diambil - #${shortTicketId}`;
      headlineHtml = 'Unit Anda siap diambil';
      ownButton = true;
      bodyHtml = [
        p(`${hello}, ${product} Anda sudah tiba di ${strong(escapeHtml(arrivedStore))} dan siap diambil.`),
        details([ticketRow, { label: 'Lokasi pengambilan', value: escapeHtml(arrivedStore) }]),
        actions(button('Lihat tiket saya', pinTrackUrl)),
        policyHtml,
      ].join('');
    } else {
      // Generic STATUS_UPDATE — covers all other drag-and-drop status changes
      subject = `Update status tiket service - #${shortTicketId}`;
      headlineHtml = 'Status tiket service diperbarui';
      bodyHtml = [
        p(`${hello}, ada pembaruan untuk tiket service ${product} Anda.`),
        details([ticketRow, { label: 'Status terbaru', value: statusLabel }]),
        message ? section('Pesan dari teknisi', message) : '',
        p('Ada pertanyaan? Balas lewat chat di halaman tiket Anda.'),
      ].join('');
    }

    if (notificationType === 'CHAT_REPLY_NOTIFY') {
      const replyText = message || 'Tim After Sales kami mengirimkan pembaruan baru di chat tiket Anda.';
      const replyPreview = replyText.length > 420 ? `${replyText.slice(0, 420)}...` : replyText;
      const trackHref = `${siteUrl}${trackPath}?tab=TRACK${pin ? `&pin=${encodeURIComponent(String(pin))}` : ''}`;
      subject = `Balasan baru dari tim service - Tiket #${shortTicketId}`;
      headlineHtml = 'Pesan baru dari tim service';
      ownButton = true;
      bodyHtml = [
        p(`${hello}, tim After Sales kami baru membalas tiket service ${product} Anda.`),
        section(`Tiket #${shortTicketId}${pin ? `, PIN ${pin}` : ''}`, `<div style="font-size:14.5px;color:#111111;white-space:pre-line;">${replyPreview}</div>`),
        actions(button('Buka chat dan balas', trackHref)),
        fine('Klik tombol di atas untuk membaca pesan lengkap atau membalas tim kami.'),
      ].join('');
    }

    const fullHtml = render({
      title: headlineHtml,
      body: bodyHtml + (ownButton ? '' : actions(button('Lihat tiket saya', `${siteUrl}${trackPath}`))),
      note: 'Email ini dikirim otomatis. Mohon tidak membalas langsung email ini.',
    });

    await transporter.sendMail({
      from: mailFrom(`${brandName} Indonesia Service`),
      replyTo: mailReplyTo(),
      to: email,
      subject,
      html: fullHtml,
    });

    console.log(`[SERVICE EMAIL] Sent "${notificationType}" → ${email} (ticket: ${ticketId})`);

    if (storeStaffEmail && notificationType === 'DEVICE_ARRIVED') {
      try {
        const storeFullHtml = render({
          title: 'Unit tiba di Service Center Pusat',
          body: storeBody(),
          note: 'Email notifikasi otomatis internal cabang.',
        });
        await transporter.sendMail({
          from: mailFrom(`${brandName} Indonesia Service`),
          replyTo: mailReplyTo(),
          to: storeStaffEmail,
          subject: storeSubject,
          html: storeFullHtml,
        });
        console.log(`[SERVICE EMAIL] Also sent store notification → ${storeStaffEmail} (ticket: ${ticketId})`);
      } catch (storeMailErr) {
        console.warn('[SERVICE EMAIL] Failed to send store notification mail:', storeMailErr);
      }
    }

    return NextResponse.json({ message: 'Email notifikasi service berhasil dikirim' }, { status: 200 });

  } catch (error: any) {
    console.error('[SERVICE EMAIL ERROR]:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
