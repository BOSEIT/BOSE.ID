import { NextResponse } from 'next/server';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { sendWhatsApp } from '@/lib/whatsapp';
import { sendPushToAdmins } from '@/lib/pushNotify';
import {
  READY_FOR_PICKUP_STATUSES, UNCLAIMED_DAYS, UNCLAIMED_REMIND_BEFORE_DAYS,
  isReadyForPickup, readyAtOf, unclaimedDeadline, unclaimedDaysLeft, isUnclaimedOverdue,
  formatDateID, formatDeadlineID, unclaimedPolicyText,
} from '@/lib/unclaimedPolicy';

// Cron harian (vercel.json) — unit servis yang sudah siap diambil tapi belum diambil.
//
//  • Hitungan mulai dari `readyAt`. Status "Ready" ditulis dari banyak tempat
//    (Kanban, Chat Room, Quick Chat, dst.), jadi alih-alih nambal semuanya, cron
//    ini yang nyatet `readyAt` begitu pertama kali lihat tiket di status siap
//    diambil. Selisih paling lama 1 hari, dan selalu menguntungkan pelanggan.
//  • Hitungan diulang kalau unit pindah tempat atau keluar dari status siap diambil
//    (dijadwalkan/dikirim ke cabang, dikerjakan ulang) — pelanggan nggak kehilangan
//    hari selama unitnya memang belum bisa diambil.
//  • H-7 (hari ke-83): pengingat ke pelanggan (WA + email + chat tiket), WA ke
//    semua After Sales yang punya nomor, dan WA ke toko tempat unit di-drop.
//  • Lewat jam tutup hari ke-90: tiket ditandai `unclaimedOverdue` — TIDAK ditutup/dibuang
//    otomatis. Keputusan akhir atas unit dicatat staf dari Chat Room admin.
//
// Tiap langkah idempoten (dicek lewat field *_At), jadi aman kalau cron jalan dua kali.

const CRON_SECRET = process.env.CRON_SECRET;

// Status aktif yang unitnya belum/nggak lagi bisa diambil — stempel lama di sini dibersihkan.
const NOT_READY_STATUSES = [
  'Ready to Ship', 'Shipped to Store', 'Shipped to Customer', 'Completed', 'Void', 'In Queue', 'On Check',
  'Waiting Sparepart', 'In Repair', 'Waiting Pricing', 'Waiting Approval', 'Waiting Cancel',
  'Approved - Ready to Repair', 'Cancel Perbaikan', 'Cancelled - Pending Payment',
];

const clearedReadyFields = () => ({
  readyAt: FieldValue.delete(),
  readyStatus: FieldValue.delete(),
  unclaimedReminderAt: FieldValue.delete(),
  unclaimedReminderChannels: FieldValue.delete(),
  unclaimedOverdue: FieldValue.delete(),
  unclaimedOverdueAt: FieldValue.delete(),
  unclaimedDeadline: FieldValue.delete(),
});

const RESET_LOG = 'Hitungan batas pengambilan diulang karena unit pindah tempat atau belum bisa diambil.';
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id';

const brandOf = (t: any) => (t.brand === 'Breville' ? 'Breville' : 'Bose');
const trackUrlOf = (t: any) =>
  `${SITE_URL}${brandOf(t) === 'Breville' ? '/breville/service' : '/service'}${t.trackingPin ? `?tab=TRACK&pin=${t.trackingPin}` : ''}`;
const escapeHtml = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function staffRecipients() {
  const snap = await dbAdmin.collection('users').where('role', '==', 'AFTER_SALES').get();
  return snap.docs.map(d => d.data()).filter(u => u.waNumber && u.isApproved !== false);
}

async function storeOf(t: any): Promise<{ name: string; waNumber: string } | null> {
  const storeId = t.originStoreId || t.createdByStoreId || t.location;
  if (!storeId || storeId === 'Pusat') return null;
  const snap = await dbAdmin.collection('stores').doc(String(storeId)).get();
  if (!snap.exists) return null;
  return { name: snap.data()?.name || String(storeId), waNumber: snap.data()?.waNumber || '' };
}

async function sendCustomerEmail(t: any, deadline: Date, pickupPlace: string) {
  if (!t.userEmail || String(t.userEmail).endsWith('.local') || !mailConfigured()) return false;
  const brand = brandOf(t);
  const html = `
    <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;color:#131317;border:1px solid #eaeaea;">
      <div style="background:#131317;padding:36px 30px;text-align:center;">
        <div style="display:inline-block;background-color:#ffffff;padding:10px 24px;border-radius:4px;margin-bottom:14px;">
          <img src="${SITE_URL}${brand === 'Breville' ? '/breville-logo.png' : '/bose-logo.png'}" alt="${brand.toUpperCase()}" width="110" height="28" style="display:block;height:28px;width:auto;" />
        </div>
        <p style="color:#888888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin:0;">Service Center — Indonesia</p>
      </div>
      <div style="padding:40px 30px;">
        <h2 style="font-size:20px;margin-top:0;font-weight:900;text-transform:uppercase;letter-spacing:1px;">Pengingat: Unit Belum Diambil</h2>
        <p style="font-size:14px;color:#555;line-height:1.7;">
          Hai <strong>${escapeHtml(t.userName || 'Pelanggan')}</strong>,<br/>
          Unit <strong>${escapeHtml(t.productName || 'Anda')}</strong> sudah siap diambil di <strong>${escapeHtml(pickupPlace)}</strong> sejak ${UNCLAIMED_DAYS - UNCLAIMED_REMIND_BEFORE_DAYS} hari lalu dan belum diambil.
        </p>
        <div style="background:#fffbeb;padding:24px;border-radius:8px;margin:28px 0;border-left:4px solid #d97706;">
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Batas Pengambilan</p>
          <p style="margin:0 0 14px;font-size:20px;font-weight:900;color:#131317;">${formatDeadlineID(deadline)}</p>
          <p style="margin:0 0 6px;font-size:10px;color:#888;text-transform:uppercase;letter-spacing:1px;">Nomor Tiket</p>
          <p style="margin:0;font-size:14px;font-weight:900;font-family:monospace;letter-spacing:2px;">#${escapeHtml(t.id)}</p>
        </div>
        <p style="font-size:12px;color:#777;line-height:1.7;">${escapeHtml(unclaimedPolicyText(brand))}</p>
        <div style="margin:28px 0;text-align:center;">
          <a href="${trackUrlOf(t)}" style="background:#131317;color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Lihat Tiket Saya</a>
        </div>
      </div>
      <div style="background:#fafafa;padding:30px;text-align:center;border-top:1px solid #eaeaea;">
        <p style="margin:0;font-size:11px;color:#888888;">${brand} Indonesia Service Center — PT Inti Berkat Jaya</p>
      </div>
    </div>`;
  await createMailTransport().sendMail({
    from: mailFrom(`${brand} Indonesia Service`),
    replyTo: mailReplyTo(),
    to: t.userEmail,
    subject: `Pengingat: ${t.productName || 'Unit'} Anda belum diambil — batas ${formatDeadlineID(deadline)}`,
    html,
  });
  return true;
}

export async function GET(request: Request) {
  if (!CRON_SECRET || request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const now = new Date();
  const result = { scanned: 0, readyStamped: 0, readyReset: 0, reminded: 0, overdue: 0, errors: [] as string[] };

  const notReadySnap = await dbAdmin.collection('tickets').where('status', 'in', NOT_READY_STATUSES).get();
  for (const docSnap of notReadySnap.docs) {
    if (!docSnap.data().readyAt) continue;
    try {
      await docSnap.ref.update(clearedReadyFields());
      await docSnap.ref.collection('logs').add({ text: RESET_LOG, createdAt: FieldValue.serverTimestamp() });
      result.readyReset++;
    } catch (err: any) {
      result.errors.push(`${docSnap.id}: ${err?.message || err}`);
    }
  }

  const snap = await dbAdmin.collection('tickets').where('status', 'in', READY_FOR_PICKUP_STATUSES).get();
  const staff = snap.size ? await staffRecipients() : [];

  for (const docSnap of snap.docs) {
    result.scanned++;
    const t: any = { id: docSnap.id, ...docSnap.data() };
    const ref = docSnap.ref;
    // Tiket hasil gabung bukan unit yang menunggu diambil.
    if (t.mergedIntoTicketId) continue;
    try {
      // Dijadwalkan kirim ke cabang — belum bisa diambil, hitungan belum mulai.
      if (!isReadyForPickup(t)) {
        if (t.readyAt) {
          await ref.update(clearedReadyFields());
          await ref.collection('logs').add({ text: RESET_LOG, createdAt: FieldValue.serverTimestamp() });
          result.readyReset++;
        }
        continue;
      }

      const readyAt = readyAtOf(t);
      if (!readyAt) {
        await ref.update({ ...clearedReadyFields(), readyAt: FieldValue.serverTimestamp(), readyStatus: t.status });
        if (t.readyAt) {
          await ref.collection('logs').add({ text: RESET_LOG, createdAt: FieldValue.serverTimestamp() });
          result.readyReset++;
        }
        result.readyStamped++;
        continue;
      }
      if (!t.readyStatus) await ref.update({ readyStatus: t.status });

      const left = unclaimedDaysLeft(readyAt, now);
      const age = UNCLAIMED_DAYS - left;
      const deadline = unclaimedDeadline(readyAt);
      const store = await storeOf(t);
      // Ready to Pickup = diambil di Service Center; Arrived at Store = sudah dikirim balik ke toko drop.
      const pickupPlace = t.status === 'Arrived at Store' && store ? store.name : 'Service Center';
      const brand = brandOf(t);

      // ── H-7: PENGINGAT ────────────────────────────────────────────────
      if (left <= UNCLAIMED_REMIND_BEFORE_DAYS && !t.unclaimedReminderAt) {
        const deadlineText = formatDeadlineID(deadline);
        const customerText = `Halo ${t.userName || 'Kak'}, unit *${t.productName || 'Anda'}* (Tiket ${t.id}) sudah siap diambil di ${pickupPlace} sejak ${age} hari lalu.\n\nMohon diambil paling lambat *${deadlineText}* (${left > 0 ? `tinggal ${left} hari` : 'hari ini hari terakhir'}). Sesuai ketentuan servis (batas 3 bulan / ${UNCLAIMED_DAYS} hari) yang disetujui saat unit diterima, unit yang tidak diambil lewat dari 3 bulan (${UNCLAIMED_DAYS} hari) dianggap ditinggalkan dan akan didaur ulang/musnahkan tanpa ganti rugi.\n\nCek tiket: ${trackUrlOf(t)}\n\nTerima kasih — ${brand} Indonesia Service Center`;
        const staffText = `⏰ [H-${UNCLAIMED_REMIND_BEFORE_DAYS} UNIT BELUM DIAMBIL]\nTiket: ${t.id}\nUnit: ${t.productName || '-'}\nPelanggan: ${t.userName || '-'} (${t.phone || 'tanpa no. HP'})\nLokasi unit: ${pickupPlace}\nSiap diambil: ${formatDateID(readyAt)} (${age} hari)\nBatas: ${deadlineText}\n\nMohon follow up pelanggan.`;

        const channels: Record<string, boolean> = {};
        if (t.phone) {
          const r = await sendWhatsApp({
            to: t.phone, text: customerText,
            template: { name: 'unclaimed_reminder', params: [t.userName || 'Pelanggan', t.productName || 'Unit', t.id, pickupPlace, deadlineText] },
          });
          channels.customerWa = r.sent;
        }
        channels.customerEmail = await sendCustomerEmail(t, deadline, pickupPlace).catch(() => false);

        const staffTargets = [...staff.map(s => s.waNumber), ...(store?.waNumber ? [store.waNumber] : [])];
        let staffSent = 0;
        for (const to of new Set(staffTargets)) {
          const r = await sendWhatsApp({
            to, text: staffText,
            template: { name: 'unclaimed_staff_alert', params: [t.id, t.productName || '-', t.userName || '-', pickupPlace, deadlineText] },
          });
          if (r.sent) staffSent++;
        }
        channels.staffWa = staffSent > 0;

        await ref.update({
          unclaimedReminderAt: FieldValue.serverTimestamp(),
          unclaimedDeadline: Timestamp.fromDate(deadline),
          unclaimedReminderChannels: channels,
          unreadCustomer: true,
          lastMessage: `Pengingat: mohon ambil unit sebelum ${deadlineText}`,
        });
        await ref.collection('messages').add({
          text: `⏰ PENGINGAT PENGAMBILAN UNIT\nUnit Anda sudah siap diambil di ${pickupPlace} sejak ${formatDateID(readyAt)}. Mohon diambil paling lambat ${deadlineText}. Unit yang tidak diambil lewat dari ${UNCLAIMED_DAYS} hari dianggap ditinggalkan sesuai ketentuan servis.`,
          senderId: 'system', senderName: 'System Update', isSystem: true, createdAt: FieldValue.serverTimestamp(),
        });
        await ref.collection('logs').add({
          text: `Pengingat H-${UNCLAIMED_REMIND_BEFORE_DAYS} unit belum diambil dikirim otomatis (WA pelanggan: ${channels.customerWa ? 'terkirim' : 'tidak'}, email: ${channels.customerEmail ? 'terkirim' : 'tidak'}, WA staf/toko: ${staffSent}). Batas: ${deadlineText}.`,
          createdAt: FieldValue.serverTimestamp(),
        });
        result.reminded++;
      }

      // ── LEWAT JAM TUTUP HARI KE-90: MELEWATI BATAS ────────────────────────────────────
      if (isUnclaimedOverdue(readyAt, now) && !t.unclaimedOverdueAt) {
        await ref.update({
          unclaimedOverdue: true,
          unclaimedOverdueAt: FieldValue.serverTimestamp(),
          unclaimedDeadline: Timestamp.fromDate(deadline),
          unreadAdminInternal: true,
        });
        await ref.collection('internalMessages').add({
          text: `🚨 [MELEWATI BATAS ${UNCLAIMED_DAYS} HARI]\nUnit belum diambil sejak ${formatDateID(readyAt)}. Sesuai ketentuan, unit dianggap ditinggalkan. Mohon catat keputusan akhir (daur ulang/pemusnahan/simpan) lewat tombol "Catat Penyelesaian Unit" di Chat Room — jangan dieksekusi tanpa dicatat.`,
          senderId: 'system', senderName: 'System', isAdmin: true, createdAt: FieldValue.serverTimestamp(),
        });
        await ref.collection('logs').add({
          text: `Unit melewati batas ${UNCLAIMED_DAYS} hari sejak siap diambil (${formatDateID(readyAt)}). Ditandai "Melewati Batas" — menunggu keputusan staf.`,
          createdAt: FieldValue.serverTimestamp(),
        });
        const overdueText = `🚨 [MELEWATI BATAS ${UNCLAIMED_DAYS} HARI]\nTiket: ${t.id}\nUnit: ${t.productName || '-'}\nPelanggan: ${t.userName || '-'}\nLokasi unit: ${pickupPlace}\n\nMohon catat keputusan akhir unit di Service Center.`;
        for (const to of new Set(staff.map(s => s.waNumber))) {
          await sendWhatsApp({
            to, text: overdueText,
            template: { name: 'unclaimed_staff_overdue', params: [t.id, t.productName || '-', t.userName || '-', pickupPlace] },
          });
        }
        result.overdue++;
      }
    } catch (err: any) {
      result.errors.push(`${t.id}: ${err?.message || err}`);
    }
  }

  if (result.overdue > 0) {
    await sendPushToAdmins({
      title: `${result.overdue} unit melewati batas ${UNCLAIMED_DAYS} hari`,
      body: 'Unit servis belum diambil pelanggan — mohon catat keputusan akhirnya.',
      url: '/admin9726/service',
      tag: 'unclaimed-overdue',
    });
  }

  console.log('[cron unclaimed-units]', JSON.stringify(result));
  return NextResponse.json(result);
}
