import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { reserveTicketIdsAdmin } from '@/lib/ticketIdServer';
import { UNCLAIMED_POLICY_VERSION, unclaimedPolicyShort } from '@/lib/unclaimedPolicy';
import { buildInitialConsultationReply } from '@/lib/bot/consultationEngine';

/**
 * POST /api/service/reconsult
 * Membuat tiket Konsultasi Ulang 1-klik dari tiket yang sudah diarsipkan (Closed),
 * mewarisi data kontak, produk, SN, dan PIN tracking yang sama serta menautkan
 * `previousTicketId` agar CS melihat riwayat sebelumnya dan metrik SLA tetap akurat.
 */
export async function POST(request: Request) {
  let body: { ticketId?: string; pin?: string; note?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  const prevId = String(body.ticketId || '').trim();
  if (!prevId) {
    return NextResponse.json({ error: 'ticketId wajib diisi' }, { status: 400 });
  }

  try {
    const prevSnap = await dbAdmin.collection('tickets').doc(prevId).get();
    if (!prevSnap.exists) {
      return NextResponse.json({ error: 'Tiket tidak ditemukan' }, { status: 404 });
    }
    const prev = prevSnap.data()!;

    if (!(await authorizeTicketRequest(request, prev, body.pin))) {
      return NextResponse.json({ error: 'Tidak diizinkan' }, { status: 401 });
    }

    if (prev.status !== 'Closed') {
      return NextResponse.json({ error: 'Tiket masih aktif, silakan lanjutkan chat langsung.' }, { status: 409 });
    }

    const brand = prev.brand === 'Breville' ? 'Breville' : 'Bose';
    const [newId] = await reserveTicketIdsAdmin(brand, 1);
    const pin = String(prev.trackingPin || Math.floor(100000 + Math.random() * 900000));
    const note = String(body.note || '').trim();
    const issueSummary = note || String(prev.issueSummary || 'Konsultasi lanjutan');
    const now = admin.firestore.FieldValue.serverTimestamp();
    const conciergeName = brand === 'Breville' ? 'Breville Care' : 'Bose Concierge';
    const botName = brand === 'Breville' ? 'Asisten Breville Care' : 'Asisten Bose Service';

    const botReply = buildInitialConsultationReply({
      brand,
      productName: prev.productName,
      issueSummary,
      unitOrigin: prev.unitOrigin,
      userName: prev.userName,
    });

    const viewerUids = Array.isArray(prev.viewerUids) ? prev.viewerUids : [];
    const newRef = dbAdmin.collection('tickets').doc(newId);

    await newRef.set({
      userId: prev.userId || 'GUEST-RECONSULT',
      viewerUids,
      userName: prev.userName || 'Pelanggan',
      userEmail: prev.userEmail || '',
      phone: prev.phone || '',
      productName: prev.productName || 'Perangkat',
      serialNumber: prev.serialNumber || '-',
      issueSummary,
      kelengkapan: prev.kelengkapan || '',
      unitOrigin: prev.unitOrigin || 'DN',
      brand,
      origin: 'reconsult',
      previousTicketId: prevId,
      unclaimedPolicyAccepted: true,
      unclaimedPolicyVersion: prev.unclaimedPolicyVersion || UNCLAIMED_POLICY_VERSION,
      unclaimedPolicyAcceptedVia: prev.unclaimedPolicyAcceptedVia || 'online_form',
      trackingPin: pin,
      status: 'Consultation',
      createdAt: now,
      updatedAt: now,
      answeredAt: now,
      totalCost: 0,
      unreadAdmin: true,
      unreadCustomer: true,
      waitingReply: false,
      lastMessageSender: 'bot',
      lastMessage: botReply.text.slice(0, 300),
    });

    await newRef.collection('messages').add({
      text: `🔄 Sesi Konsultasi Ulang dibuat (melanjutkan tiket #${prevId}) untuk ${prev.productName || 'perangkat Anda'}.\n\nKetentuan: ${unclaimedPolicyShort()}`,
      senderId: 'system',
      senderName: conciergeName,
      isSystem: true,
      createdAt: now,
    });

    await newRef.collection('messages').add({
      text: botReply.text,
      senderId: 'bot',
      senderName: botName,
      isAdmin: true,
      isBot: true,
      isSystem: false,
      intent: botReply.intent,
      createdAt: now,
    });

    await newRef.collection('logs').add({
      text: `Pelanggan membuka Konsultasi Ulang dari tiket arsip #${prevId}.`,
      createdAt: now,
    });

    return NextResponse.json({
      ok: true,
      ticketId: newId,
      pin,
      brand,
    });
  } catch (err: unknown) {
    console.error('[/api/service/reconsult]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal membuat konsultasi ulang.' },
      { status: 500 }
    );
  }
}
