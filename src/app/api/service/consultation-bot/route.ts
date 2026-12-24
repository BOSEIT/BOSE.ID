import { tooManyRequests } from '@/lib/rateLimit';
import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { sameCustomer, sameUnit } from '@/lib/ticketMerge';
import { notifyAfterSalesStaff } from '@/lib/afterSalesAlert';
import { sendPushToRoles } from '@/lib/pushNotify';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { analyzeTicketSlaForAi } from '@/lib/serviceSlaAnalysis';
import { tryAutoMergeTicket } from '@/lib/ticketAutoMerge';
import { getServiceOperatingHours, HUMAN_WAIT_TIMEOUT_MS } from '@/lib/serviceOperatingHours';
import { billedTotal } from '@/lib/serviceBilling';
import { isClosingAckMessage, isCustomerAwaitingReply, isStaffModeArmed, staffRequestBanner } from '@/lib/aiTimeoutGuard';
import { sendRepairInvoice } from '@/lib/repairInvoiceMail';
import { canAutoSendInvoice, isInvoiceRequest, INVOICE_AUTO_COOLDOWN_MS } from '@/lib/invoiceRequest';
import {
  buildConsultationFollowUpReply,
  buildInitialConsultationReply,
  isExplicitStaffRequest,
} from '@/lib/bot/consultationEngine';
import { runServiceAiReply, type AiChatHistoryItem, type SanitizedCostItem } from '@/lib/bot/serviceAiAgent';

const STAFF_COORDINATION_RE =
  /\b(berkoordinasi dengan admin|hubungi (tim )?after\s*sales|admin\/?frontdesk|meneruskan permintaan ini ke tim|atur proses serah terima|ditindaklanjuti langsung oleh tim|tim after sales kami sudah menerima)\b/i;

const botSuggestsStaffCoordination = (replyText: string, intent: string): boolean =>
  intent === 'request_human' || STAFF_COORDINATION_RE.test(replyText || '');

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

const AI_MANAGER_PUSH_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const TECH_MANAGER_ROLES = ['SUPERADMIN', 'TECH', 'TECH_CE', 'TECH_PRO', 'TECH_BREVILLE'];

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

function staffRequestFields(
  ticket: FirebaseFirestore.DocumentData,
  alreadyPending: boolean,
  now: FirebaseFirestore.FieldValue,
  reason: string
) {
  return {
    humanRequested: true,
    humanRequestedAt: now,
    humanRequestReason: reason,
    humanTimeoutHandledAt: null,
    // Awal hitungan KPI: hanya diisi sekali per sesi tunggu.
    staffWaitSince: alreadyPending ? ticket.staffWaitSince || ticket.humanRequestedAt || now : now,
  };
}

/**
 * POST /api/service/consultation-bot
 * Bot gratis (tanpa AI API) untuk menjawab cepat konsultasi & pertanyaan faktual status tiket
 * tanpa mengganggu percakapan langsung admin manusia.
 */
export async function POST(request: Request) {
  if (tooManyRequests(request, 'consult-bot', 60)) {
    return NextResponse.json({ error: 'Terlalu banyak permintaan. Coba lagi beberapa menit.' }, { status: 429 });
  }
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

  let ticketId = String(body.ticketId || '').trim();
  if (!ticketId) {
    return NextResponse.json({ error: 'ticketId wajib diisi' }, { status: 400 });
  }

  try {
    let ticketRef = dbAdmin.collection('tickets').doc(ticketId);
    let snap = await ticketRef.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Tiket tidak ditemukan' }, { status: 404 });
    }
    let ticket = snap.data()!;

    if (!(await authorizeTicketRequest(request, ticket, body.pin))) {
      return NextResponse.json({ error: 'Tidak diizinkan' }, { status: 401 });
    }

    if (['Closed', 'Cancelled', 'Void'].includes(ticket.status)) {
      return NextResponse.json({ ok: true, skipped: 'ticket_finished' });
    }

    const mode: 'initial' | 'reply' | 'human_timeout' =
      body.mode === 'reply' ? 'reply' : body.mode === 'human_timeout' ? 'human_timeout' : 'initial';

    // Jika customer chat di tiket online pra-fisik (Consultation / Awaiting Device) padahal sudah ada
    // 1 tiket walk-in / unit diterima yang 100% pasti sama (customer + unit/SN sama, tidak ambigu),
    // AI otomatis menggabungkan tiket ini ke tiket aktif lalu langsung menjawab di tiket tujuan.
    if (mode === 'reply' && ['Consultation', 'Awaiting Device'].includes(String(ticket.status || '')) && !ticket.mergedIntoTicketId) {
      const autoMerge = await tryAutoMergeTicket(ticketId, ticket).catch(() => ({ merged: false as const }));
      if (autoMerge.merged && autoMerge.role === 'source' && autoMerge.targetId) {
        const targetSnap = await dbAdmin.collection('tickets').doc(autoMerge.targetId).get();
        if (targetSnap.exists) {
          ticketId = targetSnap.id;
          ticketRef = targetSnap.ref;
          snap = targetSnap;
          ticket = targetSnap.data()!;
        }
      }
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
    const slaAnalysis = analyzeTicketSlaForAi(ticket);

    const reqMs = toMs(ticket.humanRequestedAt) || toMs(ticket.updatedAt);
    // Status "Minta Staf" bertahan sampai staf membalas. Setelah 10 menit AI boleh menjawab lagi
    // (humanTimeoutHandledAt >= humanRequestedAt) tanpa menghapus status itu.
    const staffPending = ticket.humanRequested === true;
    const aiTookOver = staffPending && toMs(ticket.humanTimeoutHandledAt) >= reqMs;
    const waitStartMs = toMs(ticket.staffWaitSince) || reqMs;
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
        .slice(-6)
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
        slaAnalysis,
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
        await ticketRef.update({ humanRequested: false, humanRequestedAt: null, humanRequestReason: null, staffWaitSince: null });
        return NextResponse.json({ ok: true, skipped: 'human_already_replied' });
      }
      const chat = msgSnap.docs.map(d => ({ ...d.data(), atMs: toMs(d.data().createdAt) }));
      if (!isCustomerAwaitingReply(chat, toMs(ticket.customerRequestedStaffAt))) {
        if (toMs(ticket.humanTimeoutHandledAt) < reqMs) {
          await ticketRef.update({
            humanTimeoutHandledAt: admin.firestore.FieldValue.serverTimestamp(),
          });
        }
        return NextResponse.json({ ok: true, skipped: 'customer_not_waiting' });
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
        .find(m => !m.isAdmin && !m.isSystem && !m.isBot && m.senderId !== 'bot' && m.senderId !== 'system' && typeof m.text === 'string' && m.text.trim())
        ?.text;
      if (!lastCustMsg) {
        return NextResponse.json({ ok: true, skipped: 'no_customer_message' });
      }
      const followQuery = String(lastCustMsg).trim();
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
        'Tim After Sales sedang menangani antrean lain; sementara saya bantu lanjutkan.';
      const hoursPart = !opHours.isOpen ? ` (Di luar jam kerja: ${opHours.hoursLabel})` : '';
      const continuePart = followReply?.text
        ? `\n\n${followReply.text}`
        : '\n\nSilakan sampaikan pertanyaan Anda.';
      const fullText = `${apologyLead}${hoursPart}${continuePart}`;

      const botName = ticket.brand === 'Breville' ? 'Asisten Breville Care' : 'Asisten Bose Service';
      const now = admin.firestore.FieldValue.serverTimestamp();
      const custNameTimeout = String(ticket.userName || ticket.guestName || 'Pelanggan').trim();
      const timeoutPushNote = `Timeout >10m · AI balas sementara (${followQuery.slice(0, 75)}) — staf belum balas`;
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
      await ticketRef.collection('internalMessages').add({
        text: `⏱️ [Timeout Mode Staf >10 Menit]\nCustomer (${custNameTimeout}) memilih Minta Dijawab Staf, namun >10 menit belum ada balasan staf.\nAsisten AI sudah menjawab sementara: "${followQuery.slice(0, 140)}".\nMohon After Sales segera menindaklanjuti chat pelanggan.`,
        senderId: 'ai-manager',
        senderName: 'AI Service Manager',
        senderRole: 'MANAGER',
        isAdmin: true,
        isAiManager: true,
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
        aiManagerEscalated: true,
        aiManagerEscalatedAt: now,
        aiManagerDivision: 'AFTER_SALES',
        aiManagerReason: timeoutPushNote.slice(0, 140),
        aiManagerLastPushAt: now,
        handoffUnreadForAdmin: true,
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'CUSTOMER',
          byName: `${custNameTimeout} (Staf >10m)`,
          note: timeoutPushNote.slice(0, 140),
          timestampValue: now,
        }),
      });

      await notifyAfterSalesStaff({
        ticketId,
        ticket,
        trigger: 'human_timeout',
        customerMessage: `${followQuery.slice(0, 120)} — AI sudah balas sementara (>10m belum dibalas staf)`,
        forceWa: true,
      }).catch(() => {});

      return NextResponse.json({ ok: true, intent: 'human_timeout_resume', resumedAi: true });
    }

    // Jika customer menekan "Minta Staf Balas" atau mode Staf aktif, tahan bot 10 menit agar tim manusia sempat merespons.
    // Jika customer kembali bertanya lagi saat menunggu staf ("kapan saya bisa serah terima?"), naikkan/push ke paling atas After Sales.
    // Pelanggan minta invoice & tagihannya sudah pasti: langsung kirim ke email tiket
    // (bukan alamat yang diketik di chat). Selain itu lanjut ke alur bot/staf biasa.
    if (mode === 'reply' && isInvoiceRequest(String(body.message || '')) && canAutoSendInvoice(ticket)) {
      const claimed = await dbAdmin.runTransaction(async (tx) => {
        const cur = await tx.get(ticketRef);
        if (Date.now() - toMs(cur.data()?.invoiceAutoSentAt) < INVOICE_AUTO_COOLDOWN_MS) return false;
        tx.update(ticketRef, { invoiceAutoSentAt: admin.firestore.FieldValue.serverTimestamp() });
        return true;
      });
      if (claimed) {
        try {
          if ((await sendRepairInvoice(ticketId))?.emailSent) {
            return NextResponse.json({ ok: true, intent: 'invoice_sent' });
          }
        } catch (e) {
          console.error('Kirim invoice otomatis gagal:', e);
        }
      }
    }

    let staffAlreadyReplied = false;
    let autoResumedByTimeout = false;
    const customerMsgSnippet = String(body.message || '').trim().slice(0, 120);
    const custNameLabel = String(ticket.userName || ticket.guestName || 'Pelanggan');
    const isClosingAck = mode === 'reply' && isClosingAckMessage(String(body.message || ''));

    // Tombol "Minta Dijawab Staf" ditekan sebelum ada pertanyaan: pesan inilah pertanyaannya.
    if (mode === 'reply' && customerMsgSnippet && !isClosingAck && isStaffModeArmed(toMs(ticket.staffModeArmedAt))) {
      const nowArmed = admin.firestore.FieldValue.serverTimestamp();
      const topic = String(ticket.staffModeArmedReason || '').trim();
      const reason = !topic || topic === 'Pelanggan memilih chat langsung ke After Sales'
        ? customerMsgSnippet
        : `${topic}: ${customerMsgSnippet}`.slice(0, 200);
      await ticketRef.update({
        needsHumanReply: true,
        unreadAdmin: true,
        waitingReply: true,
        ...staffRequestFields(ticket, staffPending, nowArmed, reason),
        customerRequestedStaffAt: nowArmed,
        staffModeArmedAt: null,
        staffModeArmedReason: null,
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'CUSTOMER',
          byName: custNameLabel,
          note: `Minta Dijawab Staf: ${reason}`.slice(0, 140),
          timestampValue: nowArmed,
        }),
        updatedAt: nowArmed,
      });
      await ticketRef.collection('messages').add({
        text: staffRequestBanner(reason, opHours.isOpen),
        senderId: 'system',
        senderName: 'Sistem',
        isSystem: true,
        createdAt: nowArmed,
      });
      await notifyAfterSalesStaff({
        ticketId,
        ticket,
        trigger: 'human_request',
        customerMessage: reason,
        forceWa: true,
      }).catch(() => {});
      return NextResponse.json({ ok: true, skipped: 'human_requested', staffMode: true });
    }

    // "Baik / terima kasih" selagi menunggu staf bukan pertanyaan: jangan disela AI, jangan nge-up staf.
    if (isClosingAck && staffPending) {
      const lastBotText = String(
        [...msgSnap.docs].reverse().map(d => d.data()).find(m => !m.isSystem && (m.isAdmin || m.isBot))?.text || ''
      );
      if (!aiTookOver || !lastBotText.includes('?')) {
        return NextResponse.json({ ok: true, skipped: 'closing_ack' });
      }
    }

    if (staffPending && lastHumanMs >= waitStartMs) {
      staffAlreadyReplied = true;
    } else if (staffPending && !aiTookOver) {
      if (!staleWait && !updatedAfterReq) {
        const nowReq = admin.firestore.FieldValue.serverTimestamp();
        const upNote = customerMsgSnippet
          ? `Up · Tanya lagi (Mode Staf): "${customerMsgSnippet}"`
          : 'Up · Pelanggan menunggu balasan After Sales';
        await ticketRef.update({
          needsHumanReply: true,
          unreadAdmin: true,
          waitingReply: true,
          aiManagerEscalated: true,
          aiManagerEscalatedAt: nowReq,
          aiManagerDivision: 'AFTER_SALES',
          aiManagerReason: upNote,
          ...buildHandoffSignal({
            target: 'ADMIN',
            byRole: 'CUSTOMER',
            byName: custNameLabel,
            note: upNote.slice(0, 140),
            timestampValue: nowReq,
          }),
          updatedAt: nowReq,
        });
        await notifyAfterSalesStaff({
          ticketId,
          ticket,
          trigger: 'human_request',
          customerMessage: customerMsgSnippet || 'Menunggu balasan After Sales',
          forceWa: Boolean(customerMsgSnippet),
        }).catch(() => {});
        return NextResponse.json({ ok: true, skipped: 'human_requested', escalatedUp: true });
      }
      autoResumedByTimeout = staleWait;
    }
    const keepStaffPending = staffPending && !staffAlreadyReplied;

    const humanActiveRecently = lastHumanMs > 0 && Date.now() - lastHumanMs < HUMAN_WAIT_TIMEOUT_MS;

    // Jika staf manusia baru saja membalas (< 10 menit lalu), biarkan staf melanjutkan langsung tanpa disela AI
    if (humanActiveRecently) {
      const nowActive = admin.firestore.FieldValue.serverTimestamp();
      const followNote = customerMsgSnippet
        ? `Balasan customer: "${customerMsgSnippet}"`
        : 'Pesan baru pelanggan';
      await ticketRef.update({
        needsHumanReply: true,
        unreadAdmin: true,
        waitingReply: true,
        // Pasang hitungan 10 menit: kalau staf lalu diam, AI ambil alih. Balasan staf menghapusnya lagi.
        ...(mode === 'reply' && !keepStaffPending && !isClosingAck ? staffRequestFields(ticket, false, nowActive, followNote.slice(0, 140)) : {}),
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'CUSTOMER',
          byName: custNameLabel,
          note: followNote.slice(0, 140),
          timestampValue: nowActive,
        }),
        updatedAt: nowActive,
      });
      await notifyAfterSalesStaff({
        ticketId,
        ticket,
        trigger: 'waiting_reply',
        customerMessage: customerMsgSnippet || 'Pesan baru',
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
      slaAnalysis,
    };

    const userMessage = String(body.message || '').trim();
    let botReply = buildInitialConsultationReply(ctx);
    let answeredByAi = false;

    if (mode === 'reply') {
      const loaded = await loadAiReply(userMessage, ctx);
      answeredByAi = loaded.answeredByAi;
      botReply = loaded.response;
      if (autoResumedByTimeout && botReply.text) {
        const prefix = `Tim After Sales sedang menangani antrean lain; sementara saya bantu lanjutkan.${!opHours.isOpen ? ` (Di luar jam kerja: ${opHours.hoursLabel})` : ''}\n\n`;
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
    const isFactualUpdateIntent = FACTUAL_SELF_SERVICE_INTENTS.has(botReply.intent);
    // Selama AI mengambil alih (staf belum balas), AI tetap menjawab pelanggan.
    const shouldSkipChatWall =
      mode === 'reply' &&
      !autoResumedByTimeout &&
      !keepStaffPending &&
      (answeredByAi
        ? !isFreshConsultation && botReply.escalateToHuman && (isHandoverOrExchange || !isFactualUpdateIntent)
        : (!isFreshConsultation && !isFactualUpdateIntent) ||
          (isHandoverOrExchange && botReply.escalateToHuman));

    const explicitStaffAsk = mode === 'reply' && isExplicitStaffRequest(userMessage);
    const suggestsStaffCoord = mode === 'reply' && botSuggestsStaffCoordination(botReply.text, botReply.intent);
    // AI tidak bisa menjawab sendiri / perlu konfirmasi staf → otomatis masuk "Minta Staf",
    // tanpa menunggu pelanggan menekan tombol.
    const aiNeedsStaff =
      explicitStaffAsk || Boolean(botReply.requestStaffMode) || suggestsStaffCoord || Boolean(botReply.escalateToHuman);
    // Kalau sudah menunggu staf, jangan bungkam AI lagi kecuali pelanggan sendiri meminta staf.
    const shouldFlipToStaffMode = !autoResumedByTimeout && aiNeedsStaff && (!keepStaffPending || explicitStaffAsk);

    const chatEscalationNote = (
      autoResumedByTimeout
        ? `Timeout >10m · AI balas sementara (${userMessage.slice(0, 75)}) — staf belum balas`
        : botReply.escalationSummary ||
          (explicitStaffAsk
            ? `Customer minta dijawab staf: "${userMessage.slice(0, 95)}"`
            : userMessage
            ? `Chat perlu tindak lanjut: "${userMessage.slice(0, 95)}"`
            : 'Perlu tindak lanjut After Sales')
    ).slice(0, 140);

    if (shouldSkipChatWall) {
      // Kalau di fase serah-terima customer belum pernah dapat konfirmasi eskalasi dari bot tepat sebelum pesan ini,
      // boleh kirim sekali saja konfirmasi singkat jika belum ada bot eskalasi beruntun; kalau sudah, langsung hening + notif + up ke After Sales.
      const lastBotDoc = [...msgSnap.docs].reverse().find(d => d.data().isBot === true)?.data();
      const alreadyEscalatedRecently = lastBotDoc?.intent === 'escalate_human';
      const nowSkip = admin.firestore.FieldValue.serverTimestamp();
      const upNote = alreadyEscalatedRecently && userMessage
        ? `Up · Tanya lagi: "${userMessage.slice(0, 110)}"`
        : chatEscalationNote;

      if (isHandoverOrExchange && !alreadyEscalatedRecently && botReply.text) {
        const botName = ticket.brand === 'Breville' ? 'Asisten Breville Care' : 'Asisten Bose Service';
        await ticketRef.collection('messages').add({
          text: botReply.text,
          senderId: 'bot',
          senderName: botName,
          isAdmin: true,
          isBot: true,
          isSystem: false,
          intent: 'escalate_human',
          createdAt: nowSkip,
        });
        await ticketRef.update({
          lastMessage: botReply.text.slice(0, 300),
          lastMessageSender: 'bot',
          botLastIntent: 'escalate_human',
          needsHumanReply: true,
          unreadAdmin: true,
          waitingReply: true,
          ...staffRequestFields(ticket, keepStaffPending, nowSkip, upNote),
          aiManagerEscalated: true,
          aiManagerEscalatedAt: nowSkip,
          aiManagerDivision: 'AFTER_SALES',
          aiManagerReason: upNote,
          ...buildHandoffSignal({
            target: 'ADMIN',
            byRole: 'CUSTOMER',
            byName: custNameLabel,
            note: upNote,
            timestampValue: nowSkip,
          }),
          ...(autoResumedByTimeout ? { humanTimeoutHandledAt: nowSkip } : {}),
          updatedAt: nowSkip,
        });
        await notifyAfterSalesStaff({
          ticketId,
          ticket,
          trigger: 'human_request',
          customerMessage: upNote,
          forceWa: true,
        }).catch(() => {});
        return NextResponse.json({ ok: true, intent: 'escalate_human', escalateToHuman: true, staffMode: true, ai: true });
      }

      await ticketRef.update({
        needsHumanReply: true,
        unreadAdmin: true,
        waitingReply: true,
        ...staffRequestFields(ticket, keepStaffPending, nowSkip, upNote),
        aiManagerEscalated: true,
        aiManagerEscalatedAt: nowSkip,
        aiManagerDivision: 'AFTER_SALES',
        aiManagerReason: upNote,
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'CUSTOMER',
          byName: custNameLabel,
          note: upNote,
          timestampValue: nowSkip,
        }),
        ...(autoResumedByTimeout ? { humanTimeoutHandledAt: nowSkip } : {}),
        botLastIntent: botReply.intent,
        updatedAt: nowSkip,
      });
      await notifyAfterSalesStaff({
        ticketId,
        ticket,
        trigger: 'human_request',
        customerMessage: upNote,
        forceWa: Boolean(explicitStaffAsk || alreadyEscalatedRecently),
      }).catch(() => {});
      return NextResponse.json({ ok: true, skipped: 'needs_human_only', staffMode: true, intent: botReply.intent });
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

    // AI Manager Push berjalan baik karena SLA lewat batas MAUPUN eskalasi chat (misal tolak trade-in,
    // minta ambil di toko cabang, koordinasi frontdesk, atau minta dijawab staf).
    const lastAiPushMs = toMs(ticket.aiManagerLastPushAt);
    const pushToTech = slaAnalysis.targetTeamToPush === 'TECH' || slaAnalysis.targetTeamToPush === 'BOTH';
    const isChatTriggeredEscalation = shouldFlipToStaffMode || mode === 'reply' && (botReply.escalateToHuman || shouldFlipToStaffMode || autoResumedByTimeout);
    const shouldRunSlaPush =
      mode === 'reply' &&
      slaAnalysis.isOverdue &&
      Boolean(slaAnalysis.managerAlertSummaryId) &&
      (botReply.escalateToHuman || ['status_check', 'sla_eta'].includes(botReply.intent)) &&
      (!lastAiPushMs || Date.now() - lastAiPushMs >= AI_MANAGER_PUSH_COOLDOWN_MS);

    const managerPushNote =
      (shouldRunSlaPush && slaAnalysis.managerAlertSummaryId) ||
      (isChatTriggeredEscalation ? chatEscalationNote : null);
    const shouldEscalateManager = Boolean(shouldRunSlaPush || isChatTriggeredEscalation);
    const shouldSendHandoffNow =
      Boolean(managerPushNote) &&
      (shouldRunSlaPush ||
        shouldFlipToStaffMode ||
        autoResumedByTimeout ||
        !lastAiPushMs ||
        Date.now() - lastAiPushMs >= AI_MANAGER_PUSH_COOLDOWN_MS);

    const metaPatch: Record<string, unknown> = {
      lastMessage: botReply.text.slice(0, 300),
      lastMessageSender: 'bot',
      botLastIntent: botReply.intent,
      answeredAt: now,
      updatedAt: now,
      unreadCustomer: true,
      unreadAdmin: true,
      botNeedsReview: mode === 'reply' && !botReply.escalateToHuman && !shouldFlipToStaffMode,
      waitingReply: botReply.escalateToHuman || shouldFlipToStaffMode || autoResumedByTimeout || keepStaffPending,
      needsHumanReply: botReply.escalateToHuman || shouldFlipToStaffMode || autoResumedByTimeout || keepStaffPending,
      ...(shouldFlipToStaffMode
        ? staffRequestFields(ticket, keepStaffPending, now, chatEscalationNote)
        : staffAlreadyReplied
        ? { humanRequested: false, humanRequestReason: null, humanRequestedAt: null, staffWaitSince: null }
        : {}),
      ...(autoResumedByTimeout ? { humanTimeoutHandledAt: now } : {}),
      ...(siblingActiveTicket ? { duplicateHintTicketId: siblingActiveTicket.id } : {}),
      ...(shouldEscalateManager && managerPushNote
        ? {
            aiManagerEscalated: true,
            aiManagerEscalatedAt: now,
            aiManagerDivision: pushToTech ? 'TECH' : 'AFTER_SALES',
            aiManagerReason: managerPushNote,
            ...(slaAnalysis.isOverdue ? { aiManagerOverdueFlag: true } : {}),
          }
        : {}),
      ...(shouldSendHandoffNow && managerPushNote
        ? {
            ...buildHandoffSignal({
              target: pushToTech ? 'TECH' : 'ADMIN',
              byRole: shouldFlipToStaffMode ? 'CUSTOMER' : 'ADMIN',
              byName: shouldFlipToStaffMode ? custNameLabel : 'AI Manager',
              note: managerPushNote.slice(0, 140),
              timestampValue: now,
            }),
            handoffUnreadForAdmin: true,
            handoffUnreadForTech: pushToTech,
            aiManagerLastPushAt: now,
          }
        : {}),
    };

    await ticketRef.update(metaPatch);

    if (shouldSendHandoffNow && managerPushNote) {
      const internalText = [
        `🤖 [AI Service Manager · ${shouldRunSlaPush ? 'Push SLA' : 'Eskalasi Chat'}]`,
        `Customer (${custNameLabel}) mengirim pesan: "${userMessage.slice(0, 180)}"`,
        managerPushNote,
      ].join('\n');

      await ticketRef.collection('internalMessages').add({
        text: internalText,
        senderId: 'ai-manager',
        senderName: 'AI Service Manager',
        senderRole: 'MANAGER',
        isAdmin: true,
        isAiManager: true,
        createdAt: now,
      });

      if (pushToTech) {
        const prodName = String(ticket.productName || ticketId);
        await sendPushToRoles(TECH_MANAGER_ROLES, {
          title: `AI Manager · ${ticketId} (${slaAnalysis.stageBusinessDays} hr kerja)`,
          body: `${prodName} (${ticket.status}) ditanya customer — mohon segera ditindaklanjuti.`,
          url: `/admin9726/service?ticket=${encodeURIComponent(ticketId)}`,
          tag: `ai-manager-${ticketId}`,
        });
      }

      await notifyAfterSalesStaff({
        ticketId,
        ticket,
        trigger: shouldFlipToStaffMode ? 'human_request' : autoResumedByTimeout ? 'human_timeout' : shouldRunSlaPush ? 'sla_overdue' : 'escalate',
        customerMessage: managerPushNote,
        forceWa: explicitStaffAsk || autoResumedByTimeout,
      }).catch(() => {});
    } else if (botReply.escalateToHuman) {
      await notifyAfterSales();
    }

    return NextResponse.json({
      ok: true,
      intent: botReply.intent,
      escalateToHuman: botReply.escalateToHuman,
      staffMode: shouldFlipToStaffMode,
    });
  } catch (err: unknown) {
    console.error('[/api/service/consultation-bot]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal memproses bot konsultasi.' },
      { status: 500 }
    );
  }
}
