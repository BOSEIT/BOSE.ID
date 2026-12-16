import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { billedRepairAmount, isCancelledTicket } from '@/lib/serviceBilling';
import { customerDecisionFields } from '@/lib/ticketCost';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { UNCLAIMED_DAYS, UNCLAIMED_POLICY_VERSION, policyResponseBlocker } from '@/lib/unclaimedPolicy';
import { checkDokuOrderStatus } from '@/lib/doku';
import { isDokuServerEnabled } from '@/lib/dokuConfig';
import { computeServiceBillingState, markTicketDokuPaid } from '@/lib/serviceDokuPayment';
import { notifyAfterSalesStaff } from '@/lib/afterSalesAlert';
import { getServiceOperatingHours } from '@/lib/serviceOperatingHours';
import { buildHandoffSignal } from '@/lib/ticketHandoff';
import { findUnansweredCustomerForHuman, isStaffModeArmed, staffRequestBanner } from '@/lib/aiTimeoutGuard';

const adminFieldValues = {
  serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  increment: (n: number) => admin.firestore.FieldValue.increment(n),
};

// Keputusan pelanggan cuma sah selama penawaran masih nunggu jawaban — request dobel
// (2 tab, double-tap, link lama dibuka lagi) nggak boleh nimpa keputusan sebelumnya
// atau narik status tiket yang udah jalan mundur ke 'Approved - Ready to Repair'.
const DECIDED_COST_STATUSES = ['Approved', 'Offer Rejected', 'Rejected'];
const isAwaitingDecision = (t: Record<string, unknown>) =>
  !DECIDED_COST_STATUSES.includes(String(t.costStatus || '')) &&
  (t.costStatus === 'Awaiting Approval' || t.status === 'Waiting Approval');

class Conflict extends Error {}

// POST /api/service/cost-decision
// Memproses persetujuan / penolakan penawaran biaya (Quotation) oleh pelanggan
// menggunakan Admin SDK agar tidak terblokir firestore.rules ketika pelanggan
// mengakses tiket Walk-In (userId = GUEST-...) atau masuk lewat PIN tracking
// dari browser/HP berbeda tanpa login akun pemilik tiket.
export async function POST(request: Request) {
  let body: {
    ticketId?: string;
    pin?: string;
    approved?: boolean;
    paymentPreference?: 'PAY_NOW' | 'PAY_AT_PICKUP';
    unclaimedPolicyAccepted?: boolean;
    accepted?: boolean;
    action?: 'cost_decision' | 'mark_read' | 'message_meta' | 'request_human' | 'resume_ai' | 'warranty_claim' | 'shipping_proof' | 'policy_response' | 'switch_payment_preference';
    lastMessage?: string;
    isMedia?: boolean;
    reason?: string;
    invoiceUrl?: string;
    shippingProofUrl?: string;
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
    const t = snap.data()!;

    if (!(await authorizeTicketRequest(request, t, body.pin))) {
      return NextResponse.json({ error: 'Tidak diizinkan' }, { status: 401 });
    }

    const now = admin.firestore.FieldValue.serverTimestamp();
    const action = body.action || 'cost_decision';

    if (action === 'mark_read') {
      if (t.unreadCustomer) {
        await ticketRef.update({ unreadCustomer: false });
      }
      return NextResponse.json({ ok: true });
    }

    if (action === 'message_meta') {
      // Lampiran tidak lewat consultation-bot, jadi Mode Staf yang disiagakan diaktifkan di sini.
      const armedMedia = Boolean(body.isMedia) && isStaffModeArmed(t.staffModeArmedAt?.toMillis?.() ?? 0);
      await ticketRef.update({
        unreadAdmin: true,
        waitingReply: true,
        ...(body.isMedia ? { needsHumanReply: true } : {}),
        ...(armedMedia
          ? {
              humanRequested: true,
              humanRequestedAt: now,
              customerRequestedStaffAt: now,
              humanRequestReason: String(t.staffModeArmedReason || 'Pelanggan mengirim lampiran'),
              humanTimeoutHandledAt: null,
              staffWaitSince: t.humanRequested ? t.staffWaitSince || t.humanRequestedAt || now : now,
              staffModeArmedAt: null,
              staffModeArmedReason: null,
            }
          : {}),
        lastMessageSender: 'customer',
        lastMessage: String(body.lastMessage || '').slice(0, 500),
        lastCustomerMessageAt: now,
        updatedAt: now,
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'request_human') {
      if (isCancelledTicket(t) || t.status === 'Closed') {
        return NextResponse.json({ error: 'Tiket sudah ditutup atau dibatalkan' }, { status: 409 });
      }

      // Tanpa pertanyaan yang menunggu staf, tombol ini cuma menyiagakan Mode Staf. Tiket baru masuk
      // antrean setelah pelanggan mengirim pesan (lihat consultation-bot & message_meta).
      const recentMsgsSnap = await ticketRef.collection('messages').orderBy('createdAt', 'desc').limit(30).get();
      const recentMsgs = [...recentMsgsSnap.docs].reverse().map(d => {
        const m = d.data();
        return { ...m, atMs: m.createdAt?.toMillis?.() ?? 0 };
      });
      const rawReason = String(body.reason || '').trim();
      const { hasQuestion, lastCustomerText: lastCustText } = findUnansweredCustomerForHuman(recentMsgs);
      if (!hasQuestion) {
        await ticketRef.update({ staffModeArmedAt: now, staffModeArmedReason: rawReason.slice(0, 200) });
        return NextResponse.json({ ok: true, deferredUntilMessage: true });
      }

      const isGenericToggleReason = !rawReason || rawReason === 'Pelanggan memilih chat langsung ke After Sales';
      const cleanReason = (isGenericToggleReason ? lastCustText : rawReason).slice(0, 200);
      const opHours = getServiceOperatingHours();
      await ticketRef.update({
        needsHumanReply: true,
        humanRequested: true,
        humanRequestedAt: now,
        customerRequestedStaffAt: now,
        humanRequestReason: cleanReason,
        humanTimeoutHandledAt: null,
        staffModeArmedAt: null,
        staffModeArmedReason: null,
        staffWaitSince: t.humanRequested ? t.staffWaitSince || t.humanRequestedAt || now : now,
        unreadAdmin: true,
        waitingReply: true,
        lastMessageSender: 'customer',
        lastMessage: lastCustText.slice(0, 500),
        ...buildHandoffSignal({
          target: 'ADMIN',
          byRole: 'CUSTOMER',
          byName: String(t.userName || t.guestName || 'Pelanggan'),
          note: `Minta Dijawab Staf: ${cleanReason}`.slice(0, 140),
          timestampValue: now,
        }),
        updatedAt: now,
      });
      await ticketRef.collection('messages').add({
        text: staffRequestBanner(cleanReason, opHours.isOpen),
        senderId: 'system',
        senderName: 'Sistem',
        isSystem: true,
        createdAt: now,
      });
      await ticketRef.collection('logs').add({
        text: `Pelanggan beralih ke mode Chat After Sales (${cleanReason}).`,
        createdAt: now,
      });
      await notifyAfterSalesStaff({
        ticketId,
        ticket: t,
        trigger: 'human_request',
        customerMessage: cleanReason,
        forceWa: true,
      }).catch(() => {});
      return NextResponse.json({ ok: true });
    }

    if (action === 'resume_ai') {
      if (isCancelledTicket(t) || t.status === 'Closed') {
        return NextResponse.json({ error: 'Tiket sudah ditutup atau dibatalkan' }, { status: 409 });
      }
      // AI aktif lagi, tapi permintaan ke staf tetap tercatat sampai staf membalas.
      await ticketRef.update({
        staffModeArmedAt: null,
        staffModeArmedReason: null,
        ...(t.humanRequested ? { humanTimeoutHandledAt: now } : {}),
        updatedAt: now,
      });
      await ticketRef.collection('messages').add({
        text: t.humanRequested
          ? '🤖 Asisten AI aktif kembali. Permintaan Anda ke tim After Sales tetap tercatat dan akan dibalas staf.'
          : '🤖 Anda kembali beralih ke mode Asisten AI.',
        senderId: 'system',
        senderName: 'Sistem',
        isSystem: true,
        createdAt: now,
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'warranty_claim') {
      if (!body.invoiceUrl) {
        return NextResponse.json({ error: 'invoiceUrl wajib diisi' }, { status: 400 });
      }
      if (isCancelledTicket(t) || t.status === 'Closed') {
        return NextResponse.json({ error: 'Tiket sudah ditutup atau dibatalkan' }, { status: 409 });
      }
      if (t.warrantyStatus) {
        return NextResponse.json({ error: 'Klaim garansi sudah pernah diajukan' }, { status: 409 });
      }
      await ticketRef.update({
        isWarranty: true,
        warrantyStatus: 'Pending',
        invoiceUrl: String(body.invoiceUrl),
        updatedAt: now,
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'shipping_proof') {
      if (!body.shippingProofUrl) {
        return NextResponse.json({ error: 'shippingProofUrl wajib diisi' }, { status: 400 });
      }
      // Tombol kirim resi muncul di tahap Consultation, atau di Awaiting Device bila customer
      // memilih "Langsung Kirim Unit" tanpa melampirkan resi saat awal buat tiket.
      if (t.status !== 'Consultation' && !(t.status === 'Awaiting Device' && !t.shippingProofUrl)) {
        return NextResponse.json({ error: 'Bukti pengiriman sudah tercatat atau status tiket sudah berjalan' }, { status: 409 });
      }
      await ticketRef.update({
        status: 'Awaiting Device',
        shippingProofUrl: String(body.shippingProofUrl),
        updatedAt: now,
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'policy_response') {
      if (typeof body.accepted !== 'boolean') {
        return NextResponse.json({ error: 'Parameter accepted wajib berupa boolean' }, { status: 400 });
      }
      const accepted = body.accepted;
      try {
        await dbAdmin.runTransaction(async (tx) => {
          const current = await tx.get(ticketRef);
          const blocker = policyResponseBlocker(current.data(), accepted);
          if (blocker) throw new Conflict(blocker);
          const text = accepted
            ? `✅ Pelanggan MENYETUJUI ketentuan batas pengambilan unit ${UNCLAIMED_DAYS} hari lewat halaman tiket.`
            : `❌ Pelanggan TIDAK MENYETUJUI ketentuan batas pengambilan unit ${UNCLAIMED_DAYS} hari. Tim kami akan menghubungi Anda untuk membahasnya.`;
          tx.update(ticketRef, {
            customerPolicyResponse: { accepted, version: UNCLAIMED_POLICY_VERSION, at: now },
            // Riwayat jawaban tetap tersimpan walau customer berubah pikiran.
            customerPolicyHistory: admin.firestore.FieldValue.arrayUnion({ accepted, version: UNCLAIMED_POLICY_VERSION, at: new Date() }),
            lastMessage: text,
            updatedAt: now,
            // Tidak Setuju perlu ditindaklanjuti After Sales, jadi muncul sebagai notifikasi.
            ...(accepted ? {} : { unreadAdmin: true, waitingReply: true, lastMessageSender: 'customer' }),
          });
          tx.set(ticketRef.collection('messages').doc(), { text, senderId: 'system', senderName: 'Sistem', isSystem: true, createdAt: now });
          tx.set(ticketRef.collection('logs').doc(), { text: `${text} Versi ketentuan: ${UNCLAIMED_POLICY_VERSION}.`, createdAt: now });
        });
      } catch (err) {
        if (err instanceof Conflict) return NextResponse.json({ error: err.message }, { status: 409 });
        throw err;
      }
      return NextResponse.json({ ok: true, accepted });
    }

    if (action === 'switch_payment_preference') {
      const nextPref = body.paymentPreference === 'PAY_NOW' ? 'PAY_NOW' : 'PAY_AT_PICKUP';
      if (nextPref === 'PAY_NOW' && !isDokuServerEnabled()) {
        return NextResponse.json(
          { error: 'Pembayaran online DOKU sedang dinonaktifkan sementara.', code: 'DOKU_DISABLED' },
          { status: 503 }
        );
      }
      const billing = computeServiceBillingState(t);
      if (billing.isFullyPaid && billing.totalBill > 0) {
        return NextResponse.json({ error: 'Pembayaran tiket ini sudah lunas.' }, { status: 409 });
      }
      // Sebelum pindah ke bayar nanti di toko, pastikan sesi DOKU yang ada memang belum dibayar
      const dokuP = (t.dokuPayment || {}) as Record<string, unknown>;
      if (nextPref === 'PAY_AT_PICKUP' && dokuP.invoiceNumber && dokuP.status === 'PENDING') {
        try {
          const live = await checkDokuOrderStatus(String(dokuP.invoiceNumber));
          if (live.paid) {
            await markTicketDokuPaid({
              ticketId,
              invoiceNumber: String(dokuP.invoiceNumber),
              paidAmount: live.amount || billing.outstanding,
              channel: live.channel,
              acquirer: live.acquirer,
              transactionDate: live.transactionDate,
              rawStatus: live.rawTxStatus,
              source: 'status_check',
              env: live.env,
            });
            return NextResponse.json({ error: 'Pembayaran di DOKU ternyata sudah berhasil & lunas!' }, { status: 409 });
          }
        } catch {
          // lanjut update preference bila status DOKU belum terbaca
        }
      }

      const prefLabel =
        nextPref === 'PAY_AT_PICKUP'
          ? 'Pelanggan memilih untuk membayar saat pengambilan / serah terima unit di toko (via DOKU).'
          : 'Pelanggan memilih untuk melakukan pembayaran sekarang via DOKU.';
      await ticketRef.update({
        paymentPreference: nextPref,
        ...(nextPref === 'PAY_AT_PICKUP' && !t.paymentConfirmed ? { paymentStatus: 'PAY_AT_PICKUP' } : {}),
        updatedAt: now,
      });
      await ticketRef.collection('logs').doc().set({ text: prefLabel, createdAt: now });
      return NextResponse.json({ ok: true, paymentPreference: nextPref });
    }

    if (typeof body.approved !== 'boolean') {
      return NextResponse.json({ error: 'Parameter approved wajib berupa boolean' }, { status: 400 });
    }

    const approved = body.approved;
    const policyAccepted = approved && body.unclaimedPolicyAccepted === true;
    let result: { status: string; costStatus: string; paymentPreference?: string } | null = null;
    try {
      result = await dbAdmin.runTransaction(async (tx) => {
        // Baca ulang di dalam transaksi — snapshot di atas cuma buat otorisasi.
        const fresh = await tx.get(ticketRef);
        const cur = fresh.data()!;
        if (isCancelledTicket(cur) || cur.status === 'Closed') {
          throw new Conflict('Tiket sudah ditutup atau dibatalkan.');
        }
        if (!isAwaitingDecision(cur)) {
          throw new Conflict('Penawaran biaya ini sudah diproses sebelumnya.');
        }

        const total = billedRepairAmount(cur);
        const decisionFields = customerDecisionFields(cur, approved, adminFieldValues);
        const dokuActive = isDokuServerEnabled();
        const chosenPref =
          total === 0
            ? 'FREE'
            : dokuActive && body.paymentPreference === 'PAY_NOW'
            ? 'PAY_NOW'
            : 'PAY_AT_PICKUP';

        if (approved) {
          const prefChatNote =
            total === 0 || !dokuActive
              ? ''
              : chosenPref === 'PAY_NOW'
              ? ' Pelanggan memilih pembayaran sekarang melalui DOKU.'
              : ' Pelanggan memilih pembayaran saat pengambilan / serah terima di toko.';
          const waitPart = decisionFields.status === 'Waiting Sparepart';
          const approveMsg = `✅ Pelanggan telah menyetujui biaya perbaikan.${prefChatNote} ${waitPart ? 'Perbaikan dilanjutkan begitu sparepart tiba.' : 'Teknisi akan melanjutkan proses perbaikan.'}`;
          tx.update(ticketRef, {
            ...decisionFields,
            paymentPreference: chosenPref,
            paymentStatus: total === 0 ? 'PAID' : chosenPref === 'PAY_NOW' ? 'PENDING_DOKU' : 'PAY_AT_PICKUP',
            // Terpisah dari unclaimedPolicyAccepted (persetujuan saat tiket dibuat) biar
            // dua-duanya tetap ada sebagai bukti.
            ...(policyAccepted ? { costApprovalPolicy: { version: UNCLAIMED_POLICY_VERSION, acceptedAt: now } } : {}),
            unreadAdmin: true,
            lastMessage: approveMsg,
            updatedAt: now,
          });
          tx.set(ticketRef.collection('logs').doc(), {
            text: `Pelanggan MENYETUJUI biaya perbaikan${total > 0 ? (dokuActive ? ` (${chosenPref === 'PAY_NOW' ? 'Bayar Sekarang via DOKU' : 'Bayar Saat Pengambilan di Toko'})` : ' (Pembayaran Manual / Di Toko)') : ' (Gratis)'}${policyAccepted ? ` dan ketentuan batas pengambilan unit (versi ${UNCLAIMED_POLICY_VERSION})` : ''}. ${waitPart ? 'Menunggu sparepart.' : 'Status pindah ke Disetujui, Siap Dikerjakan.'}`,
            createdAt: now,
          });
          tx.set(ticketRef.collection('messages').doc(), {
            text: approveMsg,
            senderId: 'system',
            senderName: cur.brand === 'Breville' ? 'Breville Care' : 'System',
            isAdmin: false,
            isSystem: true,
            createdAt: now,
          });
        } else {
          const rejectLastMsg = `⚠️ Pelanggan menolak penawaran biaya Rp ${total.toLocaleString('id-ID')}. Perlu negosiasi After Sales.`;
          const rejectChatMsg = `⚠️ Pelanggan menolak penawaran biaya Rp ${total.toLocaleString('id-ID')}. Tim After Sales akan segera menghubungi Anda untuk berdiskusi dan membantu penyesuaian biaya.`;
          const rejectInternalMsg = `[PELANGGAN MENOLAK HARGA] Pelanggan menolak estimasi biaya sebesar Rp ${total.toLocaleString('id-ID')}. Mohon tim After Sales untuk menghubungi pelanggan via Chat/WA untuk negosiasi atau penyesuaian biaya.`;

          tx.update(ticketRef, {
            ...decisionFields,
            customerRejectedCostAt: now,
            unreadAdminInternal: true,
            unreadAdmin: true,
            lastMessage: rejectLastMsg,
            updatedAt: now,
          });
          tx.set(ticketRef.collection('messages').doc(), {
            text: rejectChatMsg,
            senderId: 'system',
            senderName: cur.brand === 'Breville' ? 'Breville Care' : 'Sistem Billing',
            isAdmin: false,
            isSystem: true,
            createdAt: now,
          });
          tx.set(ticketRef.collection('internalMessages').doc(), {
            text: rejectInternalMsg,
            senderId: 'system',
            senderName: 'System',
            isAdmin: true,
            createdAt: now,
          });
          tx.set(ticketRef.collection('logs').doc(), {
            text: 'Pelanggan MENOLAK penawaran biaya. Menunggu admin memproses pembatalan.',
            createdAt: now,
          });
        }
        return {
          status: decisionFields.status ?? cur.status,
          costStatus: decisionFields.costStatus,
          paymentPreference: approved ? chosenPref : undefined,
        };
      });
    } catch (err) {
      if (err instanceof Conflict) {
        return NextResponse.json({ error: err.message, code: 'ALREADY_DECIDED' }, { status: 409 });
      }
      throw err;
    }

    return NextResponse.json({ ok: true, approved, ...result });
  } catch (err: unknown) {
    console.error('[/api/service/cost-decision]', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Gagal memproses keputusan biaya' }, { status: 500 });
  }
}

