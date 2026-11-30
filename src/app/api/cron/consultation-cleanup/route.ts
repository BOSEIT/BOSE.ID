import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { toDateObj } from '@/lib/serviceSummaryMetrics';

/**
 * Cron harian (/api/cron/consultation-cleanup) + pemicu manual Superadmin/After Sales (POST).
 *
 * Aturan aman untuk tiket status `Consultation` (bukan Walk-In / Internal):
 * - Timer hanya berjalan jika giliran membalas ada di pelanggan (`!unreadAdmin && !waitingReply && lastMessageSender !== 'customer'`).
 * - Idle >= 48 jam (2×24 jam) & belum pernah diingatkan: kirim pesan pengingat halus di chat
 *   bahwa sesi akan otomatis diarsipkan dalam 3×24 jam jika tidak ada balasan.
 * - Idle >= 120 jam (5×24 jam): pindahkan ke `Closed` (`closedReason: 'consultation_expired'`)
 *   agar antrean Front Desk tetap bersih, dengan catatan pelanggan bisa klik "Konsultasi Ulang" kapan saja.
 */
const CRON_SECRET = process.env.CRON_SECRET;
const REMINDER_HOURS = 48; // 2x24 jam
const ARCHIVE_HOURS = 120; // 5x24 jam
const HOUR_MS = 60 * 60 * 1000;

async function runConsultationCleanup() {
  const nowMs = Date.now();
  const snap = await dbAdmin.collection('tickets').where('status', '==', 'Consultation').get();

  const summary = {
    scanned: snap.size,
    reminded: 0,
    archived: 0,
    skippedWaitingAdmin: 0,
    skippedRecent: 0,
    errors: [] as string[],
  };

  for (const docSnap of snap.docs) {
    const t = docSnap.data();
    if (t.origin === 'walk_in' || t.ticketType === 'INTERNAL_STOCK_REPAIR') {
      continue;
    }

    // Jangan pernah auto-arsip jika pelanggan sedang menunggu balasan CS atau bot menandai perlu staf
    if (t.humanRequested || t.needsHumanReply || t.unreadAdmin || t.waitingReply || t.lastMessageSender === 'customer') {
      summary.skippedWaitingAdmin++;
      continue;
    }

    const lastAct = toDateObj(t.answeredAt) || toDateObj(t.updatedAt) || toDateObj(t.createdAt);
    if (!lastAct) continue;

    const idleHours = (nowMs - lastAct.getTime()) / HOUR_MS;
    const now = FieldValue.serverTimestamp();

    try {
      if (idleHours >= ARCHIVE_HOURS) {
        const closeText =
          '📦 Sesi konsultasi ini otomatis diarsipkan karena tidak ada balasan selama 5×24 jam.\n\nJika Anda masih membutuhkan bantuan atau ingin mengirim unit untuk diperiksa, silakan klik tombol "Konsultasi Ulang" di bawah untuk membuka sesi baru tanpa mengisi form dari awal.';
        await docSnap.ref.update({
          status: 'Closed',
          closedReason: 'consultation_expired',
          closedAt: now,
          updatedAt: now,
          unreadAdmin: false,
          waitingReply: false,
          needsHumanReply: false,
          humanRequested: false,
          staffWaitSince: null,
          lastMessage: 'Sesi konsultasi diarsipkan otomatis (idle 5×24 jam).',
        });
        await docSnap.ref.collection('messages').add({
          text: closeText,
          senderId: 'system',
          senderName: 'Sistem',
          isSystem: true,
          createdAt: now,
        });
        await docSnap.ref.collection('logs').add({
          text: `Tiket konsultasi otomatis diarsipkan (Closed) karena tidak ada balasan pelanggan selama >= ${ARCHIVE_HOURS} jam.`,
          createdAt: now,
        });
        summary.archived++;
      } else if (idleHours >= REMINDER_HOURS && !t.consultReminderSentAt) {
        const remindText =
          '⏰ Pengingat Konsultasi: Halo Kak, apakah ada hal lain yang ingin dikonsultasikan untuk unit ini?\n\nJika belum ada balasan dalam 3×24 jam ke depan, sesi ini akan otomatis kami arsipkan agar antrean tetap rapi (tenang saja, Anda tetap bisa klik "Konsultasi Ulang" kapan saja).';
        await docSnap.ref.update({
          consultReminderSentAt: now,
          unreadCustomer: true,
          lastMessage: '⏰ Pengingat: apakah masih ada kendala yang ingin dikonsultasikan?',
        });
        await docSnap.ref.collection('messages').add({
          text: remindText,
          senderId: 'system',
          senderName: 'Sistem',
          isSystem: true,
          createdAt: now,
        });
        summary.reminded++;
      } else {
        summary.skippedRecent++;
      }
    } catch (err: unknown) {
      summary.errors.push(`${docSnap.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return summary;
}

export async function GET(request: Request) {
  if (!CRON_SECRET || request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const summary = await runConsultationCleanup();
  return NextResponse.json({ ok: true, ...summary });
}

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff || !['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(staff.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const summary = await runConsultationCleanup();
  return NextResponse.json({ ok: true, ...summary });
}
