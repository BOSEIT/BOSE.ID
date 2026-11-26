import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { sameCustomer, sameUnit } from '@/lib/ticketMerge';
import {
  buildConsultationFollowUpReply,
  buildInitialConsultationReply,
} from '@/lib/bot/consultationEngine';

const FACTUAL_SELF_SERVICE_INTENTS = new Set([
  'status_check',
  'location_dropoff',
  'service_eligibility',
  'shipping_confirm',
  'sla_eta',
  'accessories_to_send',
  'approval_ui_issue',
  'thanks',
]);

function toMs(ts: any): number {
  if (!ts) return 0;
  if (typeof ts?.toMillis === 'function') return ts.toMillis();
  if (typeof ts?._seconds === 'number') return ts._seconds * 1000;
  return 0;
}

/**
 * POST /api/service/consultation-bot
 * Bot gratis (tanpa AI API) untuk menjawab cepat konsultasi & pertanyaan faktual status tiket
 * tanpa mengganggu percakapan langsung admin manusia.
 */
export async function POST(request: Request) {
  let body: {
    ticketId?: string;
    pin?: string;
    mode?: 'initial' | 'reply';
    message?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  const ticketId = String(body.ticketId || '').trim();
  if (!ticketId) {
    return NextResponse.json({ error: 'ticketId wajib diisi' }, { status: 400 });
  }

  try {
    const ticketRef = dbAdmin.collection('tickets').doc(ticketId);
    const snap = await ticketRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Tiket tidak ditemukan' }, { status: 404 });
    }
    const ticket = snap.data()!;

    if (!(await authorizeTicketRequest(request, ticket, body.pin))) {
      return NextResponse.json({ error: 'Tidak diizinkan' }, { status: 401 });
    }

    if (['Closed', 'Cancelled', 'Void'].includes(ticket.status)) {
      return NextResponse.json({ ok: true, skipped: 'ticket_finished' });
    }

    // Jika customer sudah menekan "Minta Staf Balas", bot berhenti membalas agar tidak mengganggu antrean manusia
    if (ticket.humanRequested === true) {
      return NextResponse.json({ ok: true, skipped: 'human_requested' });
    }

    const msgSnap = await ticketRef.collection('messages').orderBy('createdAt', 'asc').get();
    const humanAdminMsgs = msgSnap.docs.filter(d => {
      const m = d.data();
      return m.isAdmin === true && !m.isSystem && !m.isBot && m.senderId !== 'bot' && m.senderId !== 'system';
    });
    const hasHumanAdminReply = humanAdminMsgs.length > 0;
    const lastHumanMs = hasHumanAdminReply
      ? toMs(humanAdminMsgs[humanAdminMsgs.length - 1].data().createdAt)
      : 0;
    const humanActiveRecently = lastHumanMs > 0 && Date.now() - lastHumanMs < 30 * 60 * 1000;

    // Jika staf manusia baru saja membalas (< 30 menit lalu), biarkan staf melanjutkan langsung tanpa disela bot
    if (humanActiveRecently) {
      await ticketRef.update({ needsHumanReply: true, unreadAdmin: true, waitingReply: true, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      return NextResponse.json({ ok: true, skipped: 'human_active_recently' });
    }

    const mode = body.mode === 'reply' ? 'reply' : 'initial';
    if (mode === 'initial') {
      if (ticket.status !== 'Consultation' || hasHumanAdminReply) {
        return NextResponse.json({ ok: true, skipped: 'initial_not_applicable' });
      }
      const alreadyHasInitialBot = msgSnap.docs.some(d => d.data().isBot === true);
      if (alreadyHasInitialBot) {
        return NextResponse.json({ ok: true, skipped: 'already_replied_initial' });
      }
    }

    // Jika tiket masih Consultation/Awaiting Device, cek apakah ada tiket aktif lain (Walk-In / sudah In Queue+)
    // milik customer & unit yang sama agar bot bisa langsung memberi info status tiket aslinya & memberi alert ke Admin.
    let siblingActiveTicket: { id: string; status: string; dropOffStoreName?: string } | null = null;
    if (mode === 'reply' && ['Consultation', 'Awaiting Device'].includes(ticket.status) && !ticket.mergedIntoTicketId) {
      const queries: Promise<FirebaseFirestore.QuerySnapshot>[] = [];
      if (ticket.phone) {
        queries.push(dbAdmin.collection('tickets').where('phone', '==', ticket.phone).limit(10).get());
      }
      if (ticket.userEmail && !String(ticket.userEmail).endsWith('.local')) {
        queries.push(dbAdmin.collection('tickets').where('userEmail', '==', ticket.userEmail).limit(10).get());
      }
      if (queries.length > 0) {
        const snaps = await Promise.all(queries);
        const candidates = new Map<string, any>();
        snaps.forEach(s => s.docs.forEach(d => candidates.set(d.id, { id: d.id, ...d.data() })));
        for (const cand of candidates.values()) {
          if (cand.id === ticketId || cand.mergedIntoTicketId) continue;
          if (['Consultation', 'Closed', 'Cancelled', 'Void'].includes(cand.status)) continue;
          if (sameCustomer(ticket, cand) && sameUnit(ticket, cand)) {
            siblingActiveTicket = {
              id: cand.id,
              status: cand.status,
              dropOffStoreName: cand.dropOffStoreName || cand.location || '',
            };
            break;
          }
        }
      }
    }

    const ctx = {
      brand: ticket.brand,
      productName: ticket.productName,
      issueSummary: ticket.issueSummary,
      unitOrigin: ticket.unitOrigin,
      userName: ticket.userName,
      status: ticket.status,
      costStatus: ticket.costStatus,
      totalCost: ticket.totalCost,
      paymentStatus: ticket.paymentStatus,
      paymentConfirmed: ticket.paymentConfirmed,
      hasShippingProof: Boolean(ticket.shippingProofUrl),
      hasPendingPart: Boolean(ticket.partApprovalPending || ticket.manualPendingPart),
      dropOffStoreName: ticket.dropOffStoreName || ticket.pickupStore || '',
      siblingActiveTicket,
    };

    const botReply =
      mode === 'initial'
        ? buildInitialConsultationReply(ctx)
        : buildConsultationFollowUpReply(String(body.message || ''), ctx);

    // Di luar tahap Consultation (atau bila staf sudah pernah ambil alih), bot HANYA membalas pertanyaan faktual
    // (cek status, alamat, resi, SLA, garansi, pembayaran) — tidak menimpa chat dengan fallback generik.
    const isFreshConsultation = ticket.status === 'Consultation' && !hasHumanAdminReply;
    if (mode === 'reply' && !isFreshConsultation && !FACTUAL_SELF_SERVICE_INTENTS.has(botReply.intent)) {
      await ticketRef.update({
        needsHumanReply: true,
        unreadAdmin: true,
        waitingReply: true,
        botLastIntent: botReply.intent,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      return NextResponse.json({ ok: true, skipped: 'needs_human_only', intent: botReply.intent });
    }

    const botName = ticket.brand === 'Breville' ? 'Asisten Breville Care' : 'Asisten Bose Service';
    const now = admin.firestore.FieldValue.serverTimestamp();

    await ticketRef.collection('messages').add({
      text: botReply.text,
      senderId: 'bot',
      senderName: botName,
      isAdmin: true,
      isBot: true,
      isSystem: false,
      intent: botReply.intent,
      createdAt: now,
    });

    // PENTING: unreadAdmin TETAP true saat ada balasan baru agar penanda di sidebar Admin
    // tidak hilang diam-diam sampai admin benar-benar membuka tiket ini; sementara needsHumanReply &
    // waitingReply membedakan apakah tiket wajib dibalas manual atau sudah dijawab bot.
    const metaPatch: Record<string, unknown> = {
      lastMessage: botReply.text.slice(0, 300),
      lastMessageSender: 'bot',
      botLastIntent: botReply.intent,
      answeredAt: now,
      updatedAt: now,
      unreadCustomer: true,
      unreadAdmin: true,
      waitingReply: botReply.escalateToHuman,
      needsHumanReply: botReply.escalateToHuman,
      ...(siblingActiveTicket ? { duplicateHintTicketId: siblingActiveTicket.id } : {}),
    };

    await ticketRef.update(metaPatch);

    return NextResponse.json({
      ok: true,
      intent: botReply.intent,
      escalateToHuman: botReply.escalateToHuman,
    });
  } catch (err: unknown) {
    console.error('[/api/service/consultation-bot]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal memproses bot konsultasi.' },
      { status: 500 }
    );
  }
}
