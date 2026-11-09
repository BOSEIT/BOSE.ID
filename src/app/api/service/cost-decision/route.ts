import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { billedRepairAmount, isCancelledTicket } from '@/lib/serviceBilling';
import { customerDecisionFields } from '@/lib/ticketCost';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { UNCLAIMED_DAYS, UNCLAIMED_POLICY_VERSION, policyResponseBlocker } from '@/lib/unclaimedPolicy';

const adminFieldValues = {
  serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  increment: (n: number) => admin.firestore.FieldValue.increment(n),
};

// Keputusan pelanggan cuma sah selama penawaran masih nunggu jawaban — request dobel
// (2 tab, double-tap, link lama dibuka lagi) nggak boleh nimpa keputusan sebelumnya
// atau narik status tiket yang udah jalan mundur ke 'Approved - Ready to Repair'.
const DECIDED_COST_STATUSES = ['Approved', 'Offer Rejected', 'Rejected'];
const isAwaitingDecision = (t: any) =>
  !DECIDED_COST_STATUSES.includes(t.costStatus) &&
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
    unclaimedPolicyAccepted?: boolean;
    accepted?: boolean;
    action?: 'cost_decision' | 'mark_read' | 'message_meta' | 'warranty_claim' | 'shipping_proof' | 'policy_response';
    lastMessage?: string;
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
      await ticketRef.update({
        unreadAdmin: true,
        waitingReply: true,
        lastMessageSender: 'customer',
        lastMessage: String(body.lastMessage || '').slice(0, 500),
        lastCustomerMessageAt: now,
        updatedAt: now,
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
      // Tombol kirim resi cuma muncul di tahap Consultation — status lain (unit udah
      // di toko / lagi dikerjain) nggak boleh dimundurin ke Awaiting Device.
      if (t.status !== 'Consultation') {
        return NextResponse.json({ error: 'Bukti pengiriman hanya bisa dikirim pada tahap konsultasi' }, { status: 409 });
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

    if (typeof body.approved !== 'boolean') {
      return NextResponse.json({ error: 'Parameter approved wajib berupa boolean' }, { status: 400 });
    }

    const approved = body.approved;
    const policyAccepted = approved && body.unclaimedPolicyAccepted === true;
    let result: { status: string; costStatus: string } | null = null;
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

        if (approved) {
          const approveMsg = '✅ Pelanggan telah menyetujui biaya perbaikan. Teknisi akan melanjutkan proses perbaikan.';
          tx.update(ticketRef, {
            ...decisionFields,
            // Terpisah dari unclaimedPolicyAccepted (persetujuan saat tiket dibuat) biar
            // dua-duanya tetap ada sebagai bukti.
            ...(policyAccepted ? { costApprovalPolicy: { version: UNCLAIMED_POLICY_VERSION, acceptedAt: now } } : {}),
            unreadAdmin: true,
            lastMessage: approveMsg,
            updatedAt: now,
          });
          tx.set(ticketRef.collection('logs').doc(), {
            text: `Pelanggan MENYETUJUI biaya perbaikan${policyAccepted ? ` dan ketentuan batas pengambilan unit (versi ${UNCLAIMED_POLICY_VERSION})` : ''}. Status pindah ke Disetujui, Siap Dikerjakan.`,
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
        return { status: decisionFields.status ?? cur.status, costStatus: decisionFields.costStatus };
      });
    } catch (err) {
      if (err instanceof Conflict) {
        return NextResponse.json({ error: err.message, code: 'ALREADY_DECIDED' }, { status: 409 });
      }
      throw err;
    }

    return NextResponse.json({ ok: true, approved, ...result });
  } catch (err: any) {
    console.error('[/api/service/cost-decision]', err?.message || err);
    return NextResponse.json({ error: 'Gagal memproses keputusan biaya' }, { status: 500 });
  }
}

