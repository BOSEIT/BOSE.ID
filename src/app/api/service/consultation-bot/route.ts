import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { sameCustomer, sameUnit } from '@/lib/ticketMerge';
import { notifyAfterSalesStaff } from '@/lib/afterSalesAlert';
import { getServiceOperatingHours, HUMAN_WAIT_TIMEOUT_MS } from '@/lib/serviceOperatingHours';
import { billedTotal } from '@/lib/serviceBilling';
import {
  buildConsultationFollowUpReply,
  buildInitialConsultationReply,
} from '@/lib/bot/consultationEngine';
import { runServiceAiReply, type AiChatHistoryItem, type SanitizedCostItem } from '@/lib/bot/serviceAiAgent';

const FACTUAL_SELF_SERVICE_INTENTS = new Set([
  'status_check',
  'cost_detail',
  'diagnosis_detail',
  'location_dropoff',
  'shipping_confirm',
  'service_eligibility',
  'sla_eta',
  'warranty_info',
  'trade_in',
  'product_info',
  'sparepart_info',
  'accessories_to_send',
  'thanks',
]);

const HANDOVER_STAGE_STATUSES = new Set([
  'Completed',
  'Ready to Pickup',
  'Ready to Ship',
  'Shipped to Store',
  'Arrived at Store',
  'Shipped to Customer',
  'Cancelled - Pending Payment',
]);

function toMs(ts: unknown): number {
  if (!ts || typeof ts !== 'object') return 0;
  const obj = ts as { toMillis?: () => number; _seconds?: number };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj._seconds === 'number') return obj._seconds * 1000;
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
    mode?: 'initial' | 'reply' | 'human_timeout';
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

    const msgSnap = await ticketRef.collection('messages').orderBy('createdAt', 'asc').get();
    const humanAdminMsgs = msgSnap.docs.filter(d => {
      const m = d.data();
      return m.isAdmin === true && !m.isSystem && !m.isBot && m.senderId !== 'bot' && m.senderId !== 'system';
    });
    const hasHumanAdminReply = humanAdminMsgs.length > 0;
    const lastHumanMs = hasHumanAdminReply
      ? toMs(humanAdminMsgs[humanAdminMsgs.length - 1].data().createdAt)
      : 0;
    const opHours = getServiceOperatingHours();

    const mode: 'initial' | 'reply' | 'human_timeout' =
      body.mode === 'reply' ? 'reply' : body.mode === 'human_timeout' ? 'human_timeout' : 'initial';

    const reqMs = toMs(ticket.humanRequestedAt) || toMs(ticket.updatedAt);
    const staleWait = reqMs > 0 && Date.now() - reqMs >= HUMAN_WAIT_TIMEOUT_MS;
    const updatedAfterReq =
      reqMs > 0 && (toMs(ticket.costSubmittedAt) > reqMs || toMs(ticket.answeredAt) > reqMs || lastHumanMs >= reqMs);

    const effectiveCost = billedTotal(ticket);
    const sanitizedCostItems: SanitizedCostItem[] = Array.isArray(ticket.costDetails)
      ? ticket.costDetails
          .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object' && 'name' in it && (it as { name?: unknown }).name))
          .map((it) => ({
            name: String(it.name),
            price: Number(it.price || 0),
            qty: Math.max(1, Number(it.qty || 1)),
            ...(it.isFree ? { isFree: true } : {}),
          }))
      : [];
    const neededParts: string[] = Array.isArray(ticket.partApproval?.items)
      ? (ticket.partApproval.items as Array<{ name?: unknown }>).map(p => String(p?.name || '')).filter(Boolean)
      : Array.isArray(ticket.neededSpareparts)
      ? (ticket.neededSpareparts as Array<{ name?: unknown } | string>).map(p => String(typeof p === 'string' ? p : p?.name || '')).filter(Boolean)
      : [];

    const loadAiReply = async (promptText: string, ctxPayload: Record<string, unknown>) => {
      const history: AiChatHistoryItem[] = msgSnap.docs
        .map(d => d.data())
        .filter(m => typeof m.text === 'string' && m.text.trim())
        .slice(-10)
        .map(m => ({
          sender: m.isSystem ? 'system' : m.isBot || m.senderId === 'bot' ? 'bot' : m.isAdmin ? 'admin' : 'customer',
          text: String(m.text).trim(),
        }));

      let customPlaybookNote = '';
      let learnedRules: string[] = [];
      try {
        const pbSnap = await dbAdmin.collection('settings').doc('service_ai_playbook').get();
        if (pbSnap.exists) {
          customPlaybookNote = String(pbSnap.data()?.notes || '').trim();
          if (Array.isArray(pbSnap.data()?.learnedRules)) {
            learnedRules = pbSnap.data()!.learnedRules.map((r: unknown) => String(r)).filter(Boolean);
          }
        }
      } catch {
        // Optional Firestore playbook override
      }

      const aiReply = await runServiceAiReply(promptText, {
        ...ctxPayload,
        ticketId,
        isExchange: Boolean(ticket.isExchange),
        isWarranty: Boolean(ticket.isWarranty),
        paymentPreference: ticket.paymentPreference || '',
        locationName: ticket.location || ticket.originStore || '',
        effectiveCost,
        costDiscount: Number(ticket.costDiscount || 0),
        cancelFee: Number(ticket.cancelFee || 0),
        costItems: sanitizedCostItems,
        techNotes: String(ticket.techNotes || '').trim() || undefined,
        neededSpareparts: neededParts,
        rejectionReason: String(ticket.rejectionReason || '').trim() || undefined,
        scheduledShipDate: String(ticket.scheduledShipDate || '').trim() || undefined,
        history,
        customPlaybookNote,
        learnedRules,
      });

      return aiReply
        ? { response: aiReply, answeredByAi: true }
        : { response: buildConsultationFollowUpReply(promptText, ctxPayload), answeredByAi: false };
    };

    if (mode === 'human_timeout') {
      if (ticket.humanRequested !== true || !staleWait) {
        return NextResponse.json({ ok: true, skipped: 'timeout_not_reached' });
      }
      if (lastHumanMs >= reqMs) {
        await ticketRef.update({ humanRequested: false, humanRequestedAt: null, humanRequestReason: null });
        return NextResponse.json({ ok: true, skipped: 'human_already_replied' });
      }

      const claimed = await dbAdmin.runTransaction(async (tx) => {
        const cur = await tx.get(ticketRef);
        if (!cur.exists) return false;
        const d = cur.data()!;
        const curReqMs = toMs(d.humanRequestedAt) || toMs(d.updatedAt);
        const curHandledMs = toMs(d.humanTimeoutHandledAt);
        if (d.humanRequested !== true || Date.now() - curReqMs < HUMAN_WAIT_TIMEOUT_MS || curHandledMs >= curReqMs) {
          return false;
        }
        tx.update(ticketRef, {
          humanRequested: false,
          humanRequestedAt: null,
          humanRequestReason: null,
          humanTimeoutHandledAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return true;
      });

      if (!claimed) {
        return NextResponse.json({ ok: true, skipped: 'timeout_already_handled' });
      }

      const lastCustMsg = [...msgSnap.docs]
        .reverse()
        .map(d => d.data())
        .find(m => !m.isAdmin && !m.isSystem && !m.isBot && typeof m.text === 'string' && m.text.trim())
        ?.text;
      const followQuery = String(lastCustMsg || ticket.humanRequestReason || 'Halo, mohon info lanjutan unit servis saya.').trim();
      const baseCtx = {
        brand: ticket.brand,
        productName: ticket.productName,
        issueSummary: ticket.issueSummary,
        unitOrigin: ticket.unitOrigin,
        userName: ticket.userName,
        status: ticket.status,
        costStatus: ticket.costStatus,
        totalCost: effectiveCost,
        paymentStatus: ticket.paymentStatus,
        paymentConfirmed: ticket.paymentConfirmed,
        hasShippingProof: Boolean(ticket.shippingProofUrl),
        hasPendingPart: Boolean(ticket.partApprovalPending || ticket.manualPendingPart),
        dropOffStoreName: ticket.dropOffStoreName || ticket.pickupStore || '',
      };

      const { response: followReply } = await loadAiReply(followQuery, baseCtx);
      const apologyLead =
        'Mohon maaf sebesar-besarnya atas waktu tunggunya, saat ini tim After Sales kami sedang cukup sibuk menangani antrean lainnya. Untuk sementara saya (Asisten AI) aktif kembali untuk membantu melanjutkan percakapan Anda.';
      const hoursPart = !opHours.isOpen ? `\n\n${opHours.closedNotice}` : '';
      const continuePart = followReply?.text
        ? `\n\n${followReply.text}`
        : '\n\nSilakan sampaikan pertanyaan Anda di bawah ini, saya siap membantu.';
      const fullText = `${apologyLead}${hoursPart}${continuePart}`;

      const botName = ticket.brand === 'Breville' ? 'Asisten Breville Care' : 'Asisten Bose Service';
      const now = admin.firestore.FieldValue.serverTimestamp();
      await ticketRef.collection('messages').add({
        text: fullText,
        senderId: 'bot',
        senderName: botName,
        isAdmin: true,
        isBot: true,
        isSystem: false,
        intent: 'human_timeout_resume',
        createdAt: now,
      });
      await ticketRef.update({
        lastMessage: fullText.slice(0, 300),
        lastMessageSender: 'bot',
        botLastIntent: 'human_timeout_resume',
        answeredAt: now,
        updatedAt: now,
        unreadCustomer: true,
        unreadAdmin: true,
        botNeedsReview: true,
        waitingReply: true,
        needsHumanReply: true,
      });

      await notifyAfterSalesStaff({
        ticketId,
        ticket,
        trigger: 'human_timeout',
        customerMessage: followQuery,
      }).catch(() => {});

      return NextResponse.json({ ok: true, intent: 'human_timeout_resume', resumedAi: true });
    }

    // Jika customer menekan "Minta Staf Balas", tahan bot selama 10 menit agar tim manusia sempat merespons.
    // Setelah >= 10 menit tanpa balasan atau bila staf sudah update tiket, AI aktif kembali otomatis.
    let autoResumedFromHumanRequest = false;
    let autoResumedByTimeout = false;
    if (ticket.humanRequested === true) {
      if (!staleWait && !updatedAfterReq) {
        await notifyAfterSalesStaff({
          ticketId,
          ticket,
          trigger: 'waiting_reply',
          customerMessage: String(body.message || 'Menunggu balasan After Sales'),
        }).catch(() => {});
        return NextResponse.json({ ok: true, skipped: 'human_requested' });
      }
      autoResumedFromHumanRequest = true;
      autoResumedByTimeout = staleWait && lastHumanMs < reqMs && toMs(ticket.humanTimeoutHandledAt) < reqMs;
    }

    const humanActiveRecently = lastHumanMs > 0 && Date.now() - lastHumanMs < HUMAN_WAIT_TIMEOUT_MS;

    // Jika staf manusia baru saja membalas (< 10 menit lalu), biarkan staf melanjutkan langsung tanpa disela AI
    if (humanActiveRecently) {
      await ticketRef.update({ needsHumanReply: true, unreadAdmin: true, waitingReply: true, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      await notifyAfterSalesStaff({
        ticketId,
        ticket,
        trigger: 'waiting_reply',
        customerMessage: String(body.message || 'Pesan baru'),
      }).catch(() => {});
      return NextResponse.json({ ok: true, skipped: 'human_active_recently' });
    }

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
        const candidates = new Map<string, Record<string, unknown> & { id: string; status?: string; mergedIntoTicketId?: string; dropOffStoreName?: string; location?: string }>();
        snaps.forEach(s => s.docs.forEach(d => candidates.set(d.id, { id: d.id, ...d.data() })));
        for (const cand of candidates.values()) {
          if (cand.id === ticketId || cand.mergedIntoTicketId) continue;
          if (['Consultation', 'Closed', 'Cancelled', 'Void'].includes(String(cand.status || ''))) continue;
          if (sameCustomer(ticket, cand) && sameUnit(ticket, cand)) {
            siblingActiveTicket = {
              id: cand.id,
              status: String(cand.status || ''),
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
      totalCost: effectiveCost,
      paymentStatus: ticket.paymentStatus,
      paymentConfirmed: ticket.paymentConfirmed,
      hasShippingProof: Boolean(ticket.shippingProofUrl),
      hasPendingPart: Boolean(ticket.partApprovalPending || ticket.manualPendingPart),
      dropOffStoreName: ticket.dropOffStoreName || ticket.pickupStore || '',
      siblingActiveTicket,
    };

    const userMessage = String(body.message || '').trim();
    let botReply = buildInitialConsultationReply(ctx);
    let answeredByAi = false;

    if (mode === 'reply') {
      const loaded = await loadAiReply(userMessage, ctx);
      answeredByAi = loaded.answeredByAi;
      botReply = loaded.response;
      if (autoResumedByTimeout && botReply.text) {
        const prefix = `Mohon maaf karena tim After Sales kami sedang cukup sibuk menangani antrean lainnya, Asisten AI kembali membantu melanjutkan percakapan Anda.${!opHours.isOpen ? ` (${opHours.closedNotice})` : ''}\n\n`;
        botReply = { ...botReply, text: `${prefix}${botReply.text}` };
      }
    }

    const notifyAfterSales = async () => {
      await notifyAfterSalesStaff({
        ticketId,
        ticket,
        trigger: 'escalate',
        customerMessage: userMessage || 'Butuh penanganan staf',
      }).catch(() => {});
    };

    // Di tahap serah-terima / tukar unit / setelah ada campur tangan admin:
    // - Bila memakai AI dan AI menilai faktual (escalateToHuman=false), izinkan menjawab (sambil unreadAdmin tetap menyala).
    // - Bila AI/bot menilai butuh After Sales (escalateToHuman=true) atau fallback di luar intent faktual, tahan agar tidak spam & kirim Push Notif.
    const isFreshConsultation = ticket.status === 'Consultation' && !hasHumanAdminReply && !ticket.isExchange;
    const isHandoverOrExchange = HANDOVER_STAGE_STATUSES.has(String(ticket.status || '')) || Boolean(ticket.isExchange);
    const shouldSkipChatWall =
      mode === 'reply' &&
      (answeredByAi
        ? !isFreshConsultation && botReply.escalateToHuman
        : (!isFreshConsultation && !FACTUAL_SELF_SERVICE_INTENTS.has(botReply.intent)) ||
          (isHandoverOrExchange && botReply.escalateToHuman));

    if (shouldSkipChatWall) {
      // Kalau di fase serah-terima customer belum pernah dapat konfirmasi eskalasi dari bot tepat sebelum pesan ini,
      // boleh kirim sekali saja konfirmasi singkat jika belum ada bot eskalasi beruntun; kalau sudah, langsung hening + notif.
      const lastBotDoc = [...msgSnap.docs].reverse().find(d => d.data().isBot === true)?.data();
      const alreadyEscalatedRecently = lastBotDoc?.intent === 'escalate_human';

      if (isHandoverOrExchange && !alreadyEscalatedRecently && botReply.text) {
        const botName = ticket.brand === 'Breville' ? 'Asisten Breville Care' : 'Asisten Bose Service';
        const now = admin.firestore.FieldValue.serverTimestamp();
        await ticketRef.collection('messages').add({
          text: botReply.text,
          senderId: 'bot',
          senderName: botName,
          isAdmin: true,
          isBot: true,
          isSystem: false,
          intent: 'escalate_human',
          createdAt: now,
        });
        await ticketRef.update({
          lastMessage: botReply.text.slice(0, 300),
          lastMessageSender: 'bot',
          botLastIntent: 'escalate_human',
          needsHumanReply: true,
          unreadAdmin: true,
          waitingReply: true,
          ...(autoResumedFromHumanRequest ? { humanRequested: false, humanRequestReason: null, humanRequestedAt: null } : {}),
          ...(autoResumedByTimeout ? { humanTimeoutHandledAt: now } : {}),
          updatedAt: now,
        });
        await notifyAfterSales();
        return NextResponse.json({ ok: true, intent: 'escalate_human', escalateToHuman: true, ai: true });
      }

      await ticketRef.update({
        needsHumanReply: true,
        unreadAdmin: true,
        waitingReply: true,
        ...(autoResumedFromHumanRequest ? { humanRequested: false, humanRequestReason: null, humanRequestedAt: null } : {}),
        ...(autoResumedByTimeout ? { humanTimeoutHandledAt: admin.firestore.FieldValue.serverTimestamp() } : {}),
        botLastIntent: botReply.intent,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      await notifyAfterSales();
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
      botNeedsReview: mode === 'reply' && !botReply.escalateToHuman,
      waitingReply: botReply.escalateToHuman,
      needsHumanReply: botReply.escalateToHuman,
      ...(autoResumedFromHumanRequest ? { humanRequested: false, humanRequestReason: null, humanRequestedAt: null } : {}),
      ...(autoResumedByTimeout ? { humanTimeoutHandledAt: now } : {}),
      ...(siblingActiveTicket ? { duplicateHintTicketId: siblingActiveTicket.id } : {}),
    };

    await ticketRef.update(metaPatch);
    if (botReply.escalateToHuman) {
      await notifyAfterSales();
    }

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
