import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { toDateObj } from '@/lib/serviceSummaryMetrics';
import { isExpirableStaffFlag, isStaffRequestExpired } from '@/lib/staffRequestExpiry';
import { tsToMs } from '@/lib/staffResponseKpi';
import { buildTicketChatSignature } from '@/lib/aiManagerAutopilot';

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

/** Lepas tanda "Minta Staf" pada tiket yang pelanggannya sudah diam 2 hari kerja. */
async function expireIdleStaffRequests() {
  const flagged = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const field of ['humanRequested', 'aiManagerEscalated']) {
    const snap = await dbAdmin.collection('tickets').where(field, '==', true).get();
    snap.docs.forEach((d) => flagged.set(d.id, d));
  }

  const result = { checked: 0, expired: 0, errors: [] as string[] };
  for (const docSnap of flagged.values()) {
    const first = docSnap.data();
    if (!isExpirableStaffFlag(first) || !isStaffRequestExpired(first, 0)) continue;
    result.checked++;
    try {
      // Pastikan dari isi chat: tidak semua jalur chat pelanggan mengisi lastCustomerMessageAt.
      const msgs = await docSnap.ref.collection('messages').orderBy('createdAt', 'desc').limit(30).get();
      const lastCustomer = msgs.docs.map((d) => d.data()).find((m) => !m.isAdmin && !m.isSystem && !m.isBot && m.senderId !== 'bot' && m.senderId !== 'system');
      const done = await dbAdmin.runTransaction(async (tx) => {
        const cur = (await tx.get(docSnap.ref)).data();
        if (!cur || !isStaffRequestExpired(cur, tsToMs(lastCustomer?.createdAt))) return false;
        // needsHumanReply/waitingReply sengaja tidak diubah: yang belum dibalas tetap di "Wajib Balas".
        tx.update(docSnap.ref, {
          humanRequested: false,
          humanRequestedAt: null,
          humanRequestReason: null,
          humanTimeoutHandledAt: null,
          staffWaitSince: null,
          staffRequestExpiredAt: FieldValue.serverTimestamp(),
          ...(cur.aiManagerDivision !== 'TECH' ? { aiManagerEscalated: false } : {}),
          // Tandai chat ini sudah diperiksa supaya Scan Chat tidak menandainya lagi dari pesan lama.
          aiChatAuditSig: buildTicketChatSignature({
            ...cur,
            humanRequested: false,
            ...(cur.aiManagerDivision !== 'TECH' ? { aiManagerEscalated: false } : {}),
          }),
        });
        tx.set(docSnap.ref.collection('logs').doc(), {
          text: 'Tanda "Minta Staf" dilepas otomatis: pelanggan tidak merespons selama 2 hari kerja.',
          createdAt: FieldValue.serverTimestamp(),
        });
        return true;
      });
      if (done) result.expired++;
    } catch (err: unknown) {
      result.errors.push(`${docSnap.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return result;
}

export async function GET(request: Request) {
  if (!CRON_SECRET || request.headers.get('authorization') !== `Bearer ${CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const summary = await runConsultationCleanup();
  const staffRequests = await expireIdleStaffRequests();
  return NextResponse.json({ ok: true, ...summary, staffRequests });
}

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff || !['SUPERADMIN', 'AFTER_SALES', 'ADMIN'].includes(staff.role)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const summary = await runConsultationCleanup();
  const staffRequests = await expireIdleStaffRequests();
  return NextResponse.json({ ok: true, ...summary, staffRequests });
}
