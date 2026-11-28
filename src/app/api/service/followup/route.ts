import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { sendPushToRoles } from '@/lib/pushNotify';

const FOLLOWUP_ROLES = ['SUPERADMIN', 'ADMIN', 'AFTER_SALES', 'TECH', 'TECH_CE', 'TECH_PRO', 'TECH_BREVILLE'];

export async function POST(request: Request) {
  const staff = await verifyAdminRequest(request);
  if (!staff) {
    return NextResponse.json({ error: 'Tidak diizinkan.' }, { status: 401 });
  }

  try {
    const body = (await request.json()) as {
      ticketId?: string;
      note?: string;
      actorName?: string;
    };

    const ticketId = String(body.ticketId || '').trim();
    if (!ticketId) {
      return NextResponse.json({ error: 'ID Tiket wajib diisi.' }, { status: 400 });
    }

    const ticketRef = dbAdmin.collection('tickets').doc(ticketId);
    const snap = await ticketRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Tiket tidak ditemukan.' }, { status: 404 });
    }

    const data = snap.data() || {};
    const staffSnap = await dbAdmin.collection('users').doc(staff.uid).get().catch(() => null);
    const staffData = staffSnap?.exists ? staffSnap.data() || {} : {};
    const senderName =
      String(body.actorName || '').trim() ||
      String(staffData.fullName || staffData.firstName || staffData.email || 'Resepsionis');

    const status = String(data.status || '-');
    const product = String(data.productName || ticketId);
    const tech = String(data.agentName || '').trim();
    const customNote = String(body.note || '').trim().slice(0, 200);
    const summaryNote =
      customNote ||
      `Follow-up Meja Resepsionis: mohon segera selesaikan status tiket (${status})${tech ? ` — Teknisi: ${tech}` : ''}.`;

    const isTechStage = Boolean(tech) || ['In Queue', 'On Check', 'Approved - Ready to Repair', 'In Repair'].includes(status);

    await ticketRef.update({
      ...buildHandoffSignal({
        target: isTechStage ? 'TECH' : 'ADMIN',
        byRole: 'ADMIN',
        byName: senderName,
        note: summaryNote,
        timestampValue: FieldValue.serverTimestamp(),
      }),
      handoffUnreadForAdmin: true,
      handoffUnreadForTech: true,
      followUpAt: FieldValue.serverTimestamp(),
      followUpBy: senderName,
      followUpNote: summaryNote,
      updatedAt: FieldValue.serverTimestamp(),
    });

    await ticketRef.collection('logs').add({
      text: `Follow-Up Meja Resepsionis (${senderName}): ${summaryNote}`,
      createdAt: FieldValue.serverTimestamp(),
    });

    await ticketRef.collection('messages').add({
      text: `[Internal Follow-Up · ${senderName}] ${summaryNote}`,
      senderId: staff.uid,
      senderName,
      isInternal: true,
      isSystem: true,
      createdAt: FieldValue.serverTimestamp(),
    });

    await sendPushToRoles(FOLLOWUP_ROLES, {
      title: `Follow-Up Tiket ${ticketId}`,
      body: `${product} (${status})${tech ? ` · ${tech}` : ''} — dicek di meja resepsionis`,
      url: `/admin9726/service?ticket=${encodeURIComponent(ticketId)}`,
      tag: `followup-${ticketId}`,
    });

    return NextResponse.json({ ok: true, ticketId, note: summaryNote });
  } catch (err) {
    console.error('[FOLLOWUP POST]', err);
    return NextResponse.json({ error: 'Gagal mengirim follow-up tiket.' }, { status: 500 });
  }
}
