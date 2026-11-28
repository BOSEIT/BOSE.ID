import { NextResponse } from 'next/server';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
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

    // Logo di-embed sebagai base64 sebelumnya — banyak email client (mis. Outlook desktop)
    // nggak render data-URI di <img>, jatuh ke alt text doang ("BOSE" polos, kayak font
    // bukan logo). Pakai URL asli yang di-hosting, lebih kompatibel lintas email client.
    // Brand tiket nentuin logo & teks — bisnis ini servis Bose maupun Breville.
    const logoSrc = `${siteUrl}${isBreville ? '/breville-logo.png' : '/bose-logo.png'}`;
    const displayProduct = productName || 'Perangkat Anda';
    const shortTicketId = ticketId.replace(/-/g, '').slice(0, 14).toUpperCase();

    // Determine notification type — prefer explicit `action` field, fall back to `status`
    const notificationType = action || status || 'STATUS_UPDATE';

    // Ketentuan unit tidak diambil — ditempel di email saat unit diterima (drop) dan
    // saat selesai, biar pelanggan punya salinan tertulis (lihat lib/unclaimedPolicy).
    const policyHtml = `
      <div style="background:#fafafa;padding:18px 20px;border-radius:8px;margin:24px 0;border:1px solid #eaeaea;">
        <p style="margin:0 0 6px;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:1px;color:#131317;">Ketentuan Pengambilan Unit (${UNCLAIMED_DAYS} Hari)</p>
        <p style="margin:0;font-size:11px;color:#666;line-height:1.7;">${escapeHtml(unclaimedPolicyText(brand))}</p>
      </div>`;

    let subject = '';
    let headlineHtml = '';
    let bodyHtml = '';
    let accentColor = '#131317';
    let statusLabel = status || notificationType;

    if (notificationType === 'COMPLETED_REPAIRED') {
      subject = `Perangkat Anda Berhasil Diperbaiki! — Tiket #${shortTicketId}`;
      accentColor = '#16a34a';
      headlineHtml = 'Kabar Baik — Perbaikan Selesai';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Kami dengan senang hati mengabarkan bahwa <strong>${displayProduct}</strong> Anda telah berhasil diperbaiki oleh teknisi kami dan siap untuk diambil atau dikirimkan kembali.
        </p>
        <div style="background:#f0fdf4;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid ${accentColor};">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
          <p style="margin:0 0 14px;font-size:18px;font-weight:900;font-family:monospace;letter-spacing:2px;color:#131317;">#${shortTicketId}</p>
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Status</p>
          <p style="margin:0;font-size:12px;font-weight:bold;letter-spacing:1px;color:${accentColor};">PERBAIKAN SELESAI — SIAP DIKEMBALIKAN</p>
        </div>
        <p style="font-size:13px;color:#555;line-height:1.7;">Tim kami akan menghubungi Anda untuk mengatur pengambilan atau pengiriman perangkat. Terima kasih atas kepercayaan Anda kepada ${brandName} Indonesia.</p>
        ${policyHtml}
      `;
    } else if (notificationType === 'COMPLETED_WRITTEN_OFF') {
      subject = `Update Penting — Tiket Service #${shortTicketId}`;
      accentColor = '#dc2626';
      headlineHtml = 'Update Tiket Service Anda';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Setelah dilakukan pengecekan menyeluruh oleh teknisi kami, kami perlu menyampaikan bahwa <strong>${displayProduct}</strong> Anda tidak dapat diperbaiki.
        </p>
        <div style="background:#fef2f2;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid ${accentColor};">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
          <p style="margin:0 0 14px;font-size:18px;font-weight:900;font-family:monospace;letter-spacing:2px;color:#131317;">#${shortTicketId}</p>
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Hasil Diagnosa</p>
          <p style="margin:0;font-size:12px;font-weight:bold;letter-spacing:1px;color:${accentColor};">UNIT TIDAK DAPAT DIPERBAIKI</p>
        </div>
        <p style="font-size:13px;color:#555;line-height:1.7;">Tim kami akan segera menghubungi Anda untuk mendiskusikan langkah selanjutnya, termasuk opsi penggantian unit atau proses klaim lebih lanjut. Mohon maaf atas ketidaknyamanan yang ditimbulkan.</p>
      `;
    } else if (notificationType === 'WAITING_SPAREPART') {
      subject = `Update Tiket Service — Menunggu Sparepart | #${shortTicketId}`;
      accentColor = '#d97706';
      headlineHtml = 'Menunggu Ketersediaan Sparepart';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Teknisi kami telah menyelesaikan pengecekan pada <strong>${displayProduct}</strong> Anda. Saat ini kami sedang menunggu ketersediaan sparepart yang diperlukan untuk perbaikan.
        </p>
        <div style="background:#fffbeb;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid ${accentColor};">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
          <p style="margin:0 0 14px;font-size:18px;font-weight:900;font-family:monospace;letter-spacing:2px;color:#131317;">#${shortTicketId}</p>
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Status</p>
          <p style="margin:0;font-size:12px;font-weight:bold;letter-spacing:1px;color:${accentColor};">MENUNGGU SPAREPART</p>
        </div>
        <p style="font-size:13px;color:#555;line-height:1.7;">Kami akan segera menginformasikan Anda begitu sparepart tersedia dan proses perbaikan dapat dilanjutkan. Terima kasih atas kesabaran Anda.</p>
      `;
    } else if (notificationType === 'RESEND_PIN') {
      const { pin } = body;
      subject = `PIN Tracking Tiket Service Anda — #${shortTicketId}`;
      accentColor = '#131317';
      headlineHtml = 'PIN Tracking Tiket Anda';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Berikut adalah PIN tracking untuk tiket service <strong>${displayProduct}</strong> Anda yang diminta.
        </p>
        <div style="background:#f8f8f8;padding:28px;border-radius:8px;margin:30px 0;text-align:center;border:2px dashed #131317;">
          <p style="margin:0 0 8px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:2px;">PIN Tracking Anda</p>
          <p style="margin:0;font-size:40px;font-weight:900;font-family:monospace;letter-spacing:8px;color:#131317;">${pin}</p>
        </div>
        <p style="font-size:13px;color:#555;line-height:1.7;">Gunakan PIN ini untuk mengakses halaman status tiket service Anda. Jangan bagikan PIN ini kepada siapapun.</p>
        <div style="margin:28px 0;text-align:center;">
          <a href="${siteUrl}${trackPath}?tab=TRACK&pin=${pin}" style="background:#131317;color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Masuk ke Tiket Saya</a>
        </div>
      `;
    } else if (notificationType === 'REVIEW_REQUEST') {
      subject = `Bagikan Pengalaman Service Anda — Tiket #${shortTicketId}`;
      accentColor = '#f59e0b';
      headlineHtml = 'Ulasan Anda Sangat Berarti ⭐';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Tiket service <strong>${displayProduct}</strong> Anda telah selesai ditangani. Kami berharap pengalaman Anda bersama tim teknisi kami menyenangkan.
        </p>
        <div style="background:#fffbeb;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid ${accentColor};text-align:center;">
          <p style="margin:0 0 8px;font-size:28px;">★★★★★</p>
          <p style="margin:0 0 6px;font-size:13px;color:#555;">Bagaimana pengalaman Anda dengan layanan servis kami?</p>
          <p style="margin:0;font-size:16px;font-weight:900;color:#131317;">Tiket #${shortTicketId}</p>
        </div>
        <p style="font-size:13px;color:#555;line-height:1.7;">Ulasan Anda membantu kami meningkatkan kualitas layanan. Hanya butuh 1 menit!</p>
        ${mapsLink ? `
        <div style="margin:28px 0;text-align:center;">
          <a href="${mapsLink}" style="background:${accentColor};color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Beri Ulasan di Google Maps ⭐</a>
        </div>
        ` : ''}
      `;
    } else if (notificationType === 'WALKIN_CREATED' || notificationType === 'TICKET_CREATED') {
      const trackUrl = `${siteUrl}${trackPath}${trackPath === '/service' ? '?tab=TRACK' : ''}${pin ? `${trackPath === '/service' ? '&' : '?'}pin=${pin}` : ''}`;
      subject = `Tiket Service Anda Berhasil Dibuat — PIN ${pin}`;
      accentColor = '#131317';
      headlineHtml = 'Tiket Service Berhasil Dibuat';
      const unitsHtml = (Array.isArray(units) ? units : []).map((u: any) => `
        <div style="padding:14px 0;border-bottom:1px solid #f0f0f0;">
          <p style="margin:0 0 4px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Tiket #${escapeHtml(String(u.ticketId || '').toUpperCase())}</p>
          <p style="margin:0 0 4px;font-size:14px;font-weight:900;color:#131317;">${escapeHtml(u.productName || '-')}</p>
          <p style="margin:0 0 2px;font-size:12px;color:#555;"><strong>Kendala:</strong> ${escapeHtml(u.issue || '-')}</p>
          ${u.kelengkapan ? `<p style="margin:0;font-size:12px;color:#555;"><strong>Kelengkapan:</strong> ${escapeHtml(u.kelengkapan)}</p>` : ''}
        </div>
      `).join('');
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          ${notificationType === 'TICKET_CREATED'
            ? 'Pengajuan servis Anda sudah kami terima. Tim kami akan melanjutkan lewat chat di halaman tiket. Berikut rincian tiket service Anda:'
            : 'Terima kasih telah mempercayakan perangkat Anda kepada kami. Berikut rincian tiket service Anda:'}
        </p>
        <div style="margin:20px 0;">${unitsHtml}</div>
        <div style="background:#f8f8f8;padding:28px;border-radius:8px;margin:24px 0;text-align:center;border:2px dashed #131317;">
          <p style="margin:0 0 8px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:2px;">PIN Tracking Anda</p>
          <p style="margin:0;font-size:40px;font-weight:900;font-family:monospace;letter-spacing:8px;color:#131317;">${pin}</p>
          <p style="margin:10px 0 0;font-size:10px;color:#999;">Berlaku untuk semua unit di atas — simpan email ini.</p>
        </div>
        <div style="padding:18px 20px;border-radius:8px;margin:24px 0;border:1.5px solid #131317;">
          <p style="margin:0 0 8px;font-size:13px;font-weight:900;color:#131317;">Batas Pengambilan Unit ${UNCLAIMED_DAYS} Hari</p>
          <p style="margin:0 0 12px;font-size:12px;color:#333;line-height:1.7;">${escapeHtml(unclaimedPolicyHandover().id)}</p>
          <p style="margin:0 0 8px;font-size:12px;font-weight:900;color:#131317;">${UNCLAIMED_DAYS}-Day Pickup Deadline</p>
          <p style="margin:0;font-size:12px;color:#555;line-height:1.7;">${escapeHtml(unclaimedPolicyHandover().en)}</p>
        </div>
        <div style="background:#eef2ff;padding:20px 24px;border-radius:8px;margin:24px 0;">
          <p style="margin:0 0 10px;font-size:11px;font-weight:900;text-transform:uppercase;letter-spacing:1px;color:#131317;">Cara Cek Status Perbaikan</p>
          <ol style="margin:0;padding-left:18px;font-size:12px;color:#555;line-height:1.8;">
            <li>Buka <strong>${siteUrl.replace(/^https?:\/\//, '')}${trackPath}</strong> lewat browser HP atau laptop Anda.</li>
            <li>Masuk ke tab <strong>Tracking</strong>, lalu masukkan PIN 6 digit di atas.</li>
            <li>Status &amp; riwayat perbaikan perangkat Anda akan langsung tampil.</li>
          </ol>
        </div>
        <div style="margin:28px 0;text-align:center;">
          <a href="${trackUrl}" style="background:${accentColor};color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Lihat Status Tiket Saya</a>
        </div>
      `;
    } else if (notificationType === 'DEVICE_ARRIVED') {
      const trackUrl = `${siteUrl}${trackPath}${trackPath === '/service' ? '?tab=TRACK' : ''}${pin ? `${trackPath === '/service' ? '&' : '?'}pin=${pin}` : ''}`;
      subject = `Perangkat Anda Telah Tiba di Service Center & Masuk Antrean — #${shortTicketId}`;
      accentColor = '#2563eb';
      headlineHtml = 'Perangkat Tiba di Service Center';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Kabar baik! Perangkat <strong>${displayProduct}</strong> Anda telah tiba dengan selamat di <strong>Service Center Pusat</strong> kami dan telah diterima oleh tim Front Desk.
        </p>
        <div style="background:#f0f9ff;padding:24px;border-radius:8px;margin:24px 0;border-left:4px solid ${accentColor};">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
          <p style="margin:0 0 14px;font-size:18px;font-weight:900;font-family:monospace;letter-spacing:2px;color:#131317;">#${shortTicketId}</p>
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Status Terkini</p>
          <p style="margin:0 0 10px;font-size:13px;font-weight:bold;color:${accentColor};">TIBA DI SERVICE CENTER — MENUNGGU ANTREAN TEKNISI (IN QUEUE)</p>
          ${storeName ? `<p style="margin:0;font-size:12px;color:#555;"><strong>Pengiriman dari Cabang:</strong> ${storeName}</p>` : ''}
        </div>
        <div style="background:#f8fafc;padding:20px;border-radius:8px;margin:20px 0;border:1px solid #e2e8f0;">
          <p style="margin:0 0 8px;font-size:12px;font-weight:bold;color:#1e293b;">Proses Selanjutnya:</p>
          <p style="margin:0;font-size:12px;color:#64748b;line-height:1.7;">
            Perangkat Anda saat ini telah diserahterimakan ke Area Service dan sedang dalam antrean teknisi spesialis kami untuk dilakukan diagnosa menyeluruh. Kami akan segera memberikan pembaruan otomatis saat pemeriksaan dimulai atau jika ada konfirmasi penawaran biaya dan suku cadang.
          </p>
        </div>
        ${policyHtml}
        ${pin ? `
        <div style="background:#f8f8f8;padding:24px;border-radius:8px;margin:24px 0;text-align:center;border:2px dashed #131317;">
          <p style="margin:0 0 8px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:2px;">PIN Tracking Anda</p>
          <p style="margin:0;font-size:36px;font-weight:900;font-family:monospace;letter-spacing:8px;color:#131317;">${pin}</p>
          <p style="margin:8px 0 0;font-size:10px;color:#999;">Gunakan PIN ini untuk memantau status perbaikan di website kami.</p>
        </div>
        ` : ''}
        <div style="margin:28px 0;text-align:center;">
          <a href="${trackUrl}" style="background:${accentColor};color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Pantau Status Tiket Saya</a>
        </div>
      `;
    } else if (notificationType === 'STORE_STAFF_UNIT_ARRIVED') {
      subject = `[Notifikasi Cabang] Unit ${displayProduct} (Tiket #${shortTicketId}) Telah Tiba di Service Center`;
      accentColor = '#059669';
      headlineHtml = 'Unit Tiba di Service Center Pusat';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Halo Rekan Tim <strong>${storeName || 'Cabang'}</strong>,<br/>
          Unit kiriman dari cabang Anda telah <strong>berhasil diterima dengan selamat</strong> oleh tim Front Desk Service Center Pusat${receivedByName ? ` (${receivedByName})` : ''} dan telah dipindahkan ke Area Service untuk antrean teknisi.
        </p>
        <div style="background:#f0fdf4;padding:24px;border-radius:8px;margin:24px 0;border-left:4px solid ${accentColor};">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
          <p style="margin:0 0 14px;font-size:18px;font-weight:900;font-family:monospace;letter-spacing:2px;color:#131317;">#${shortTicketId}</p>
          <p style="margin:0 0 6px;font-size:12px;color:#333;"><strong>Pelanggan:</strong> ${displayName}</p>
          <p style="margin:0 0 6px;font-size:12px;color:#333;"><strong>Perangkat:</strong> ${displayProduct}</p>
          ${serialNumber && serialNumber !== '-' ? `<p style="margin:0 0 6px;font-size:12px;color:#333;"><strong>Serial Number:</strong> ${serialNumber}</p>` : ''}
          ${issue ? `<p style="margin:0 0 6px;font-size:12px;color:#333;"><strong>Keluhan:</strong> ${issue}</p>` : ''}
          <div style="margin-top:12px;padding-top:10px;border-top:1px dashed #bbf7d0;">
            <p style="margin:0;font-size:12px;font-weight:bold;color:${accentColor};">STATUS: DI AREA SERVICE — MENUNGGU ANTREAN TEKNISI (IN QUEUE)</p>
          </div>
        </div>
        <p style="font-size:13px;color:#555;line-height:1.7;">
          Terima kasih atas koordinasi pengiriman unit dari cabang. Rekan cabang dapat terus memantau pergerakan tiket ini melalui Admin Portal Service Center.
        </p>
      `;
    } else if (notificationType === 'ARRIVED_AT_STORE') {
      const trackUrl = `${siteUrl}${trackPath}${trackPath === '/service' ? '?tab=TRACK' : ''}${pin ? `${trackPath === '/service' ? '&' : '?'}pin=${pin}` : ''}`;
      const arrivedStore = storeName || 'Toko Cabang';
      subject = `Unit Anda Telah Tiba di ${arrivedStore} & Siap Diambil — #${shortTicketId}`;
      accentColor = '#059669';
      headlineHtml = 'Unit Tiba di Toko · Siap Diambil';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Perangkat <strong>${displayProduct}</strong> Anda telah tiba di <strong>${escapeHtml(arrivedStore)}</strong> dan sudah siap untuk diambil.
        </p>
        <div style="background:#f0fdf4;padding:24px;border-radius:8px;margin:24px 0;border-left:4px solid ${accentColor};">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
          <p style="margin:0 0 14px;font-size:18px;font-weight:900;font-family:monospace;letter-spacing:2px;color:#131317;">#${shortTicketId}</p>
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Lokasi Pengambilan</p>
          <p style="margin:0;font-size:13px;font-weight:bold;color:${accentColor};">${escapeHtml(arrivedStore)}</p>
        </div>
        ${policyHtml}
        <div style="margin:28px 0;text-align:center;">
          <a href="${trackUrl}" style="background:${accentColor};color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Lihat Tiket Saya</a>
        </div>
      `;
    } else {
      // Generic STATUS_UPDATE — covers all other drag-and-drop status changes
      subject = `Update Status Tiket Service — #${shortTicketId}`;
      accentColor = '#2563eb';
      headlineHtml = 'Status Tiket Service Diperbarui';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Ada pembaruan terbaru untuk tiket service <strong>${displayProduct}</strong> Anda.
        </p>
        <div style="background:#f8f8f8;padding:24px;border-radius:8px;margin:30px 0;border-left:4px solid ${accentColor};">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
          <p style="margin:0 0 14px;font-size:18px;font-weight:900;font-family:monospace;letter-spacing:2px;color:#131317;">#${shortTicketId}</p>
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Status Terbaru</p>
          <p style="margin:0 0 14px;font-size:14px;font-weight:bold;color:${accentColor};">${statusLabel}</p>
          ${message ? `
          <p style="margin:16px 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Pesan dari Teknisi</p>
          <p style="margin:0;font-size:13px;color:#333;line-height:1.6;">${message}</p>
          ` : ''}
        </div>
        <p style="font-size:13px;color:#555;line-height:1.7;">Jika Anda memiliki pertanyaan, jangan ragu untuk membalas tiket Anda melalui halaman service kami.</p>
      `;
    }

    if (notificationType === 'CHAT_REPLY_NOTIFY') {
      const replyText = message || 'Tim After Sales kami mengirimkan pembaruan baru di chat tiket Anda.';
      const replyPreview = replyText.length > 420 ? `${replyText.slice(0, 420)}...` : replyText;
      const trackHref = `${siteUrl}${trackPath}?tab=TRACK${pin ? `&pin=${encodeURIComponent(String(pin))}` : ''}`;
      subject = `Balasan Baru Tim Service — Tiket #${shortTicketId}`;
      accentColor = '#131317';
      headlineHtml = 'Pesan Baru Dari Tim Service';
      bodyHtml = `
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${displayName}</strong>,<br/>
          Tim After Sales kami baru saja membalas tiket service <strong>${displayProduct}</strong> Anda:
        </p>
        <div style="background:#f8fafc;padding:22px;border-radius:8px;margin:24px 0;border-left:4px solid #131317;">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Tiket #${shortTicketId}${pin ? ` &bull; PIN ${pin}` : ''}</p>
          <p style="margin:0;font-size:14px;color:#131317;line-height:1.7;white-space:pre-line;">${replyPreview}</p>
        </div>
        <div style="margin:28px 0;text-align:center;">
          <a href="${trackHref}" style="background:#131317;color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Buka Chat &amp; Balas Tiket</a>
        </div>
        <p style="font-size:12px;color:#777;line-height:1.6;">Klik tombol di atas untuk membaca pesan lengkap atau membalas langsung ke tim kami.</p>
      `;
    }

    const fullHtml = `
      <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;color:#131317;border:1px solid #eaeaea;">

        <div style="background:#131317;padding:36px 30px;text-align:center;">
          <div style="display:inline-block;background-color:#ffffff;padding:10px 24px;border-radius:4px;margin-bottom:14px;">
            <img src="${logoSrc}" alt="${brandName.toUpperCase()}" width="110" height="28" style="display:block;height:28px;width:auto;" />
          </div>
          <p style="color:#888888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin:0;">Service Center — Indonesia</p>
        </div>

        <div style="padding:40px 30px;">
          <h2 style="font-size:20px;margin-top:0;font-weight:900;text-transform:uppercase;letter-spacing:1px;color:#131317;">${headlineHtml}</h2>
          ${bodyHtml}

          ${notificationType !== 'WALKIN_CREATED' && notificationType !== 'TICKET_CREATED' && notificationType !== 'CHAT_REPLY_NOTIFY' ? `
          <div style="margin:36px 0;text-align:center;">
            <a href="${siteUrl}${trackPath}" style="background:#131317;color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Lihat Tiket Saya</a>
          </div>
          ` : ''}
        </div>

        <div style="background:#fafafa;padding:30px;text-align:center;border-top:1px solid #eaeaea;">
          <p style="margin:0;font-size:11px;color:#888888;">${brandName} Indonesia Service Center — PT Inti Berkat Jaya</p>
          <p style="margin:5px 0 0;font-size:11px;color:#bbbbbb;">Email ini dikirim secara otomatis. Jangan membalas langsung ke email ini.</p>
        </div>

      </div>
    `;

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
        const storeShortTicketId = shortTicketId;
        const storeSubject = `[Notifikasi Cabang] Unit ${displayProduct} (Tiket #${storeShortTicketId}) Telah Tiba di Service Center`;
        const storeAccentColor = '#059669';
        const storeBodyHtml = `
          <p style="font-size:14px;color:#555;line-height:1.7;">
            Halo Rekan Tim <strong>${storeName || 'Cabang'}</strong>,<br/>
            Unit kiriman dari cabang Anda telah <strong>berhasil diterima dengan selamat</strong> oleh tim Front Desk Service Center Pusat${receivedByName ? ` (${receivedByName})` : ''} dan telah dipindahkan ke Area Service untuk antrean teknisi.
          </p>
          <div style="background:#f0fdf4;padding:24px;border-radius:8px;margin:24px 0;border-left:4px solid ${storeAccentColor};">
            <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
            <p style="margin:0 0 14px;font-size:18px;font-weight:900;font-family:monospace;letter-spacing:2px;color:#131317;">#${storeShortTicketId}</p>
            <p style="margin:0 0 6px;font-size:12px;color:#333;"><strong>Pelanggan:</strong> ${displayName}</p>
            <p style="margin:0 0 6px;font-size:12px;color:#333;"><strong>Perangkat:</strong> ${displayProduct}</p>
            ${serialNumber && serialNumber !== '-' ? `<p style="margin:0 0 6px;font-size:12px;color:#333;"><strong>Serial Number:</strong> ${serialNumber}</p>` : ''}
            ${issue ? `<p style="margin:0 0 6px;font-size:12px;color:#333;"><strong>Keluhan:</strong> ${issue}</p>` : ''}
            <div style="margin-top:12px;padding-top:10px;border-top:1px dashed #bbf7d0;">
              <p style="margin:0;font-size:12px;font-weight:bold;color:${storeAccentColor};">STATUS: DI AREA SERVICE — MENUNGGU ANTREAN TEKNISI (IN QUEUE)</p>
            </div>
          </div>
          <p style="font-size:13px;color:#555;line-height:1.7;">
            Terima kasih atas koordinasi pengiriman unit dari cabang. Rekan cabang dapat terus memantau pergerakan tiket ini melalui Admin Portal Service Center.
          </p>
        `;
        const storeFullHtml = `
          <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;color:#131317;border:1px solid #eaeaea;">
            <div style="background:#131317;padding:36px 30px;text-align:center;">
              <div style="display:inline-block;background-color:#ffffff;padding:10px 24px;border-radius:4px;margin-bottom:14px;">
                <img src="${logoSrc}" alt="${brandName.toUpperCase()}" width="110" height="28" style="display:block;height:28px;width:auto;" />
              </div>
              <p style="color:#888888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin:0;">Service Center — Indonesia</p>
            </div>
            <div style="padding:40px 30px;">
              <h2 style="font-size:20px;margin-top:0;font-weight:900;text-transform:uppercase;letter-spacing:1px;color:#131317;">Unit Tiba di Service Center Pusat</h2>
              ${storeBodyHtml}
            </div>
            <div style="background:#fafafa;padding:30px;text-align:center;border-top:1px solid #eaeaea;">
              <p style="margin:0;font-size:11px;color:#888888;">${brandName} Indonesia Service Center — PT Inti Berkat Jaya</p>
              <p style="margin:5px 0 0;font-size:11px;color:#bbbbbb;">Email notifikasi otomatis internal cabang.</p>
            </div>
          </div>
        `;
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
