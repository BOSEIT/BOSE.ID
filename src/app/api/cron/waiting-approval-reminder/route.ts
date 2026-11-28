import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { sendPushToAfterSales } from '@/lib/pushNotify';
import { computeCharges } from '@/lib/serviceBilling';

const CRON_SECRET = process.env.CRON_SECRET;
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id';

const H2_MS = 48 * 3600 * 1000;
const H5_MS = 120 * 3600 * 1000;
const ALLOWED_ROLES = new Set(['SUPERADMIN', 'AFTER_SALES', 'ADMIN']);

const escapeHtml = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const formatRp = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

interface CostDetailItem {
  name?: string;
  price?: number;
  quantity?: number;
  qty?: number;
  isFree?: boolean;
}

interface ReminderTicketDoc {
  id: string;
  mergedIntoTicketId?: string;
  userEmail?: string;
  waitingApprovalStartedAt?: unknown;
  waitingApprovalSince?: unknown;
  updatedAt?: unknown;
  createdAt?: unknown;
  approvalReminderH2At?: unknown;
  approvalReminderH5At?: unknown;
  brand?: string;
  trackingPin?: string;
  costDetails?: CostDetailItem[];
  costDiscount?: number;
  totalCost?: number;
  repairCost?: number;
  userName?: string;
  guestName?: string;
  productName?: string;
}

const toMillis = (v: unknown): number => {
  if (!v) return 0;
  if (typeof v === 'object' && v !== null) {
    const rec = v as { toMillis?: () => number; seconds?: number };
    if (typeof rec.toMillis === 'function') return rec.toMillis();
    if (typeof rec.seconds === 'number') return rec.seconds * 1000;
  }
  if (v instanceof Date) return v.getTime();
  const parsed = Date.parse(String(v));
  return Number.isNaN(parsed) ? 0 : parsed;
};

async function runWaitingApprovalReminders() {
  const now = Date.now();
  const result = {
    scanned: 0,
    remindedH2: 0,
    remindedH5: 0,
    skippedNoEmail: 0,
    skippedNotDue: 0,
    errors: [] as string[],
  };

  if (!mailConfigured()) {
    return { ...result, note: 'SMTP tidak terkonfigurasi — email pengingat dilewati.' };
  }

  const snap = await dbAdmin.collection('tickets').where('status', '==', 'Waiting Approval').get();
  if (snap.empty) return result;

  const transporter = createMailTransport();

  for (const docSnap of snap.docs) {
    result.scanned++;
    const t: ReminderTicketDoc = { id: docSnap.id, ...(docSnap.data() as Record<string, unknown>) };
    if (t.mergedIntoTicketId) continue;

    const email = String(t.userEmail || '').trim();
    if (!email || email.toLowerCase().endsWith('.local')) {
      result.skippedNoEmail++;
      continue;
    }

    const sinceMs = toMillis(t.waitingApprovalStartedAt) || toMillis(t.waitingApprovalSince) || toMillis(t.updatedAt) || toMillis(t.createdAt);
    if (!sinceMs) {
      result.skippedNotDue++;
      continue;
    }

    const elapsedMs = now - sinceMs;
    const isH2Due = elapsedMs >= H2_MS && !t.approvalReminderH2At;
    const isH5Due = elapsedMs >= H5_MS && Boolean(t.approvalReminderH2At) && !t.approvalReminderH5At;

    if (!isH2Due && !isH5Due) {
      result.skippedNotDue++;
      continue;
    }

    const stage: 'H2' | 'H5' = isH5Due ? 'H5' : 'H2';
    const brand = t.brand === 'Breville' ? 'Breville' : 'Bose';
    const trackUrl = `${SITE_URL}${brand === 'Breville' ? '/breville/service' : '/service'}${t.trackingPin ? `?tab=TRACK&pin=${encodeURIComponent(String(t.trackingPin))}` : ''}`;
    const shortId = docSnap.id.replace(/-/g, '').slice(0, 14).toUpperCase();
    const costDetails: CostDetailItem[] = Array.isArray(t.costDetails) ? t.costDetails : [];
    const charges = computeCharges(costDetails, t.costDiscount);
    const totalCost = costDetails.length > 0 ? charges.total : Number(t.totalCost ?? t.repairCost ?? 0);

    const costRowsHtml = costDetails.length > 0
      ? costDetails.map((c) => {
          const qty = Math.max(1, parseInt(String(c.quantity ?? c.qty ?? 1), 10) || 1);
          const lineTotal = c.isFree ? 0 : Math.max(0, Number(c.price || 0)) * qty;
          const qtySuffix = qty > 1 ? ` (${qty}x)` : '';
          return `
          <tr>
            <td style="padding:6px 0;font-size:13px;color:#333;border-bottom:1px solid #f1f5f9;">${escapeHtml(c.name || 'Komponen / Jasa Servis')}${qtySuffix}</td>
            <td style="padding:6px 0;font-size:13px;font-weight:700;color:${c.isFree ? '#16a34a' : '#131317'};text-align:right;border-bottom:1px solid #f1f5f9;">${c.isFree ? 'GRATIS (Garansi)' : formatRp(lineTotal)}</td>
          </tr>`;
        }).join('') + (charges.discount > 0 ? `
          <tr>
            <td style="padding:6px 0;font-size:12px;color:#666;border-bottom:1px solid #f1f5f9;">Diskon</td>
            <td style="padding:6px 0;font-size:12px;font-weight:700;color:#16a34a;text-align:right;border-bottom:1px solid #f1f5f9;">-${formatRp(charges.discount)}</td>
          </tr>` : '')
      : `<tr>
           <td style="padding:6px 0;font-size:13px;color:#333;">Estimasi Biaya Perbaikan</td>
           <td style="padding:6px 0;font-size:13px;font-weight:700;color:#131317;text-align:right;">${totalCost > 0 ? formatRp(totalCost) : 'Sesuai rincian tiket'}</td>
         </tr>`;

    const isSecond = stage === 'H5';
    const subject = isSecond
      ? `Pengingat Terakhir Persetujuan Biaya Servis — Tiket #${shortId}`
      : `Menunggu Persetujuan Biaya Servis Anda — Tiket #${shortId}`;

    const html = `
      <div style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;color:#131317;border:1px solid #eaeaea;">
        <div style="background:#131317;padding:34px 30px;text-align:center;">
          <div style="display:inline-block;background-color:#ffffff;padding:10px 24px;border-radius:4px;margin-bottom:14px;">
            <img src="${SITE_URL}${brand === 'Breville' ? '/breville-logo.png' : '/bose-logo.png'}" alt="${brand.toUpperCase()}" width="110" height="28" style="display:block;height:28px;width:auto;" />
          </div>
          <p style="color:#888888;font-size:10px;text-transform:uppercase;letter-spacing:2px;margin:0;">Service Center — Indonesia</p>
        </div>
        <div style="padding:36px 30px;">
          <h2 style="font-size:19px;margin-top:0;font-weight:900;text-transform:uppercase;letter-spacing:1px;color:#131317;">
            ${isSecond ? 'Pengingat Kedua: Konfirmasi Biaya Servis' : 'Menunggu Konfirmasi Biaya Servis'}
          </h2>
          <p style="font-size:14px;color:#555;line-height:1.7;">
            Hai <strong>${escapeHtml(t.userName || t.guestName || 'Pelanggan')}</strong>,<br/>
            Perangkat <strong>${escapeHtml(t.productName || 'Anda')}</strong> (Tiket <strong>#${shortId}</strong>) telah selesai diperiksa dan saat ini masih menunggu keputusan persetujuan Anda${isSecond ? ' sejak 5 hari yang lalu' : ' sejak 2 hari yang lalu'}.
          </p>
          <div style="background:#fffbeb;padding:20px;border-radius:8px;margin:22px 0;border-left:4px solid #d97706;">
            <p style="margin:0 0 10px;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:1px;color:#92400e;">Rincian Biaya Servis</p>
            <table style="width:100%;border-collapse:collapse;">
              ${costRowsHtml}
              <tr>
                <td style="padding:10px 0 0;font-size:13px;font-weight:900;color:#131317;">Total Estimasi</td>
                <td style="padding:10px 0 0;font-size:15px;font-weight:900;color:#131317;text-align:right;">${totalCost > 0 ? formatRp(totalCost) : '-'}</td>
              </tr>
            </table>
          </div>
          <p style="font-size:13px;color:#555;line-height:1.7;">
            Silakan buka halaman tracking tiket di bawah untuk memilih <strong>Setujui Perbaikan</strong> atau <strong>Batalkan / Ambil Kembali</strong> agar perangkat Anda dapat segera kami proses.
          </p>
          <div style="margin:28px 0;text-align:center;">
            <a href="${trackUrl}" style="background:#131317;color:#ffffff;padding:14px 32px;text-decoration:none;font-weight:bold;font-size:11px;text-transform:uppercase;letter-spacing:2px;border-radius:4px;display:inline-block;">Konfirmasi Tiket Sekarang</a>
          </div>
        </div>
        <div style="background:#fafafa;padding:26px;text-align:center;border-top:1px solid #eaeaea;">
          <p style="margin:0;font-size:11px;color:#888888;">${brand} Indonesia Service Center — PT Inti Berkat Jaya</p>
        </div>
      </div>`;

    try {
      await transporter.sendMail({
        from: mailFrom(`${brand} Indonesia Service`),
        replyTo: mailReplyTo(),
        to: email,
        subject,
        html,
      });

      const stampField = isH5Due ? 'approvalReminderH5At' : 'approvalReminderH2At';
      const labelHari = isH5Due ? 'H+5' : 'H+2';
      await docSnap.ref.update({
        [stampField]: FieldValue.serverTimestamp(),
      });
      await docSnap.ref.collection('messages').add({
        text: `[Pengingat Otomatis ${labelHari}] Email pengingat konfirmasi biaya perbaikan telah dikirim ke ${email}. Mohon konfirmasi Setujui / Batalkan pada tiket ini.`,
        senderId: 'system',
        senderName: 'Sistem Service',
        isAdmin: true,
        isSystem: true,
        createdAt: FieldValue.serverTimestamp(),
      });
      await docSnap.ref.collection('logs').add({
        text: `Auto-reminder Waiting Approval (${labelHari}) terkirim via SMTP email ke ${email}.`,
        createdAt: FieldValue.serverTimestamp(),
      });

      if (isH5Due) result.remindedH5++;
      else result.remindedH2++;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`${docSnap.id}: ${msg}`);
    }
  }

  const totalSent = result.remindedH2 + result.remindedH5;
  if (totalSent > 0) {
    await sendPushToAfterSales({
      title: `${totalSent} pengingat Waiting Approval terkirim`,
      body: `${result.remindedH2} H+2 dan ${result.remindedH5} H+5 dikirim via email pelanggan.`,
      url: '/admin9726/service',
      tag: 'waiting-approval-reminder',
    });
  }

  return result;
}

export async function GET(request: Request) {
  if (!CRON_SECRET || request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const result = await runWaitingApprovalReminders();
  console.log('[cron waiting-approval-reminder]', JSON.stringify(result));
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff || !ALLOWED_ROLES.has(String(staff.role || '').toUpperCase())) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }
  const result = await runWaitingApprovalReminders();
  return NextResponse.json(result);
}
