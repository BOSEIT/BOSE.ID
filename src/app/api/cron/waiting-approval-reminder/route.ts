import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, companyOf, p, strong, details, itemList, totals, button, actions } from '@/lib/email/layout';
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

    const costLines = costDetails.length > 0
      ? costDetails.map((c) => {
          const qty = Math.max(1, parseInt(String(c.quantity ?? c.qty ?? 1), 10) || 1);
          const lineTotal = c.isFree ? 0 : Math.max(0, Number(c.price || 0)) * qty;
          return {
            name: `${escapeHtml(c.name || 'Komponen / Jasa Servis')}${qty > 1 ? ` (${qty}x)` : ''}`,
            amount: c.isFree ? 'Gratis (garansi)' : formatRp(lineTotal),
          };
        })
      : [{ name: 'Estimasi biaya perbaikan', amount: totalCost > 0 ? formatRp(totalCost) : 'Sesuai rincian tiket' }];

    const isSecond = stage === 'H5';
    const subject = isSecond
      ? `Pengingat terakhir: persetujuan biaya servis - Tiket #${shortId}`
      : `Menunggu persetujuan biaya servis Anda - Tiket #${shortId}`;

    const html = emailLayout({
      siteUrl: SITE_URL,
      brand,
      eyebrow: 'Service Center Indonesia',
      preheader: `Kami menunggu persetujuan Anda untuk tiket #${shortId}.`,
      title: isSecond ? 'Pengingat kedua: konfirmasi biaya servis' : 'Konfirmasi biaya servis',
      body: [
        p(`Halo ${strong(escapeHtml(t.userName || t.guestName || 'Pelanggan'))}, ${strong(escapeHtml(t.productName || 'perangkat Anda'))} sudah selesai diperiksa dan masih menunggu keputusan Anda ${isSecond ? 'sejak 5 hari yang lalu' : 'sejak 2 hari yang lalu'}.`),
        details([{ label: 'Nomor tiket', value: `#${shortId}` }]),
        itemList(costLines),
        totals([
          costDetails.length > 0 && charges.discount > 0 && { label: 'Diskon', value: `- ${formatRp(charges.discount)}` },
          { label: 'Total estimasi', value: totalCost > 0 ? formatRp(totalCost) : '-', grand: true },
        ]),
        p(`Buka halaman tiket untuk memilih ${strong('Setujui Perbaikan')} atau ${strong('Batalkan / Ambil Kembali')}, supaya perangkat Anda bisa segera kami proses.`),
        actions(button('Konfirmasi tiket sekarang', trackUrl)),
      ].join(''),
      footer: [`${brand} Indonesia Service Center`, companyOf(brand)],
    });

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
