import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { billedRepairAmount, isCancelledTicket } from '@/lib/serviceBilling';
import { customerDecisionFields } from '@/lib/ticketCost';
import {
  formatDokuChannelLabel,
  getDokuEnv,
  type DokuEnv,
  type DokuLineItemInput,
} from '@/lib/doku';

const adminFieldValues = {
  serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  increment: (n: number) => admin.firestore.FieldValue.increment(n),
};

export interface ServiceBillingState {
  isCancelled: boolean;
  totalBill: number;
  alreadyPaid: number;
  outstanding: number;
  isFullyPaid: boolean;
}

/**
 * Computes authoritative bill, paid amount, and remaining amount on a service ticket.
 * Never trusts client-submitted amounts.
 */
export function computeServiceBillingState(ticket: Record<string, unknown>): ServiceBillingState {
  const cancelled = isCancelledTicket(ticket);
  if (cancelled) {
    const cancelFee = Math.max(0, Number(ticket?.cancelFee) || 0);
    const alreadyPaid = ticket?.cancelFeePaid
      ? cancelFee
      : ticket?.paymentConfirmed && (ticket?.dokuPayment as Record<string, unknown> | undefined)?.purpose === 'CANCEL_FEE'
      ? Math.max(0, Number(ticket?.paymentConfirmedAmount) || 0)
      : 0;
    const outstanding = Math.max(0, cancelFee - alreadyPaid);
    return {
      isCancelled: true,
      totalBill: cancelFee,
      alreadyPaid,
      outstanding,
      isFullyPaid: cancelFee > 0 ? outstanding === 0 : true,
    };
  }

  const totalBill = Math.max(0, billedRepairAmount(ticket));
  const rawPaid = Number(ticket?.paymentConfirmedAmount) || 0;
  const alreadyPaid =
    ticket?.paymentConfirmed || ticket?.paymentStatus === 'PAID' || ticket?.paymentStatus === 'PARTIAL'
      ? Math.max(0, rawPaid)
      : 0;
  const outstanding = Math.max(0, totalBill - alreadyPaid);
  return {
    isCancelled: false,
    totalBill,
    alreadyPaid,
    outstanding,
    isFullyPaid: totalBill > 0 ? outstanding === 0 : false,
  };
}

export function buildServiceDokuLineItems(
  ticket: Record<string, unknown>,
  ticketId: string,
  outstanding: number,
  totalBill: number
): DokuLineItemInput[] {
  const cancelled = isCancelledTicket(ticket);
  if (cancelled) {
    return [
      {
        id: `CANCEL-${ticketId}`.slice(0, 64),
        name: `Biaya Pengecekan / Pembatalan Servis (${ticketId})`,
        price: outstanding,
        quantity: 1,
      },
    ];
  }

  if (outstanding !== totalBill) {
    return [
      {
        id: `DIFF-${ticketId}`.slice(0, 64),
        name: `Pelunasan Kekurangan Biaya Servis (${ticketId})`,
        price: outstanding,
        quantity: 1,
      },
    ];
  }

  const rawItems = Array.isArray(ticket?.costDetails) ? ticket.costDetails : [];
  const discount = Math.max(0, Number(ticket?.costDiscount) || 0);
  if (rawItems.length === 0 || discount > 0) {
    return [
      {
        id: `SRV-${ticketId}`.slice(0, 64),
        name: `Biaya Perbaikan ${String(ticket?.productName || 'Perangkat').trim()} (${ticketId})`,
        price: outstanding,
        quantity: 1,
      },
    ];
  }

  const mapped: DokuLineItemInput[] = rawItems
    .filter((it: Record<string, unknown>) => !it?.isFree && Number(it?.price || 0) > 0)
    .map((it: Record<string, unknown>, idx: number) => ({
      id: String(it?.productId || `ITEM-${idx + 1}`),
      name: String(it?.name || 'Jasa / Sparepart Servis').trim(),
      price: Math.round(Number(it?.price || 0)),
      quantity: Math.max(1, parseInt(String(it?.quantity ?? it?.qty ?? 1), 10) || 1),
    }));

  const sum = mapped.reduce((s, it) => s + it.price * it.quantity, 0);
  if (mapped.length > 0 && sum === outstanding) {
    return mapped;
  }

  return [
    {
      id: `SRV-${ticketId}`.slice(0, 64),
      name: `Biaya Perbaikan ${String(ticket?.productName || 'Perangkat').trim()} (${ticketId})`,
      price: outstanding,
      quantity: 1,
    },
  ];
}

export interface MarkDokuPaidInput {
  ticketId: string;
  invoiceNumber: string;
  paidAmount: number;
  channel: string;
  acquirer: string;
  transactionDate: string;
  rawStatus: string;
  source: 'webhook' | 'status_check' | 'checkout_precheck';
  env?: DokuEnv;
}

export interface MarkDokuPaidResult {
  ok: boolean;
  alreadyProcessed: boolean;
  duplicateGuardTriggered?: boolean;
  channelLabel: string;
  paymentConfirmedAmount: number;
  outstanding: number;
}

/**
 * Idempotently marks a DOKU transaction & its linked service ticket as PAID inside a Firestore transaction.
 * Does NOT auto-close the physical ticket so Front Desk still records handover proof photos upon unit pickup.
 */
export async function markTicketDokuPaid(input: MarkDokuPaidInput): Promise<MarkDokuPaidResult> {
  const ticketRef = dbAdmin.collection('tickets').doc(input.ticketId);
  const txRef = dbAdmin.collection('doku_transactions').doc(input.invoiceNumber);

  return dbAdmin.runTransaction(async (tx) => {
    const [ticketSnap, txSnap] = await Promise.all([tx.get(ticketRef), tx.get(txRef)]);
    if (!ticketSnap.exists) {
      throw new Error(`Tiket ${input.ticketId} tidak ditemukan.`);
    }

    const cur = ticketSnap.data()!;
    const txData = txSnap.exists ? txSnap.data()! : null;
    const channelLabel = formatDokuChannelLabel(input.channel, input.acquirer);

    if (txData?.status === 'PAID') {
      const existingAmt = Number(cur.paymentConfirmedAmount || txData.paidAmount || input.paidAmount || 0);
      return {
        ok: true,
        alreadyProcessed: true,
        channelLabel: String(txData.channelLabel || cur.paymentMethod || channelLabel),
        paymentConfirmedAmount: existingAmt,
        outstanding: 0,
      };
    }

    const billing = computeServiceBillingState(cur);

    // Double-payment guard: jika tagihan tiket sudah lunas dari invoice lain / kasir manual
    if (billing.totalBill > 0 && billing.alreadyPaid >= billing.totalBill) {
      const now = admin.firestore.FieldValue.serverTimestamp();
      if (txSnap.exists) {
        tx.update(txRef, {
          status: 'OVERPAID_DUPLICATE_DETECTED',
          rawStatus: input.rawStatus,
          channel: input.channel,
          acquirer: input.acquirer,
          channelLabel,
          paidAt: input.transactionDate || new Date().toISOString(),
          duplicateWarning: 'Tiket sudah berstatus lunas sebelum notifikasi ini diterima.',
          updatedAt: now,
        });
      }
      const warnText = `[PERINGATAN DOUBLE PAYMENT DOKU] Notifikasi sukses DOKU untuk ${input.invoiceNumber} (Rp ${Math.round(input.paidAmount).toLocaleString('id-ID')}) diterima padahal tiket sudah berstatus Lunas. Mohon cek & proses refund jika diperlukan.`;
      tx.update(ticketRef, {
        dokuDuplicate: {
          invoiceNumber: input.invoiceNumber,
          amount: Math.round(input.paidAmount),
          detectedAt: new Date().toISOString(),
          resolved: false,
        },
        updatedAt: now,
      });
      tx.set(ticketRef.collection('internalMessages').doc(), {
        text: warnText,
        senderId: 'system',
        senderName: 'Sistem DOKU',
        isAdmin: true,
        createdAt: now,
      });
      tx.set(ticketRef.collection('logs').doc(), {
        text: warnText,
        createdAt: now,
      });
      return {
        ok: true,
        alreadyProcessed: true,
        duplicateGuardTriggered: true,
        channelLabel,
        paymentConfirmedAmount: billing.alreadyPaid,
        outstanding: 0,
      };
    }

    const effectivePaid = input.paidAmount > 0 ? Math.round(input.paidAmount) : billing.outstanding;
    const newPaidTotal = billing.alreadyPaid + effectivePaid;
    const stillOwes = Math.max(0, billing.totalBill - newPaidTotal);
    const isNowFullyPaid = billing.totalBill > 0 ? stillOwes === 0 : true;
    const paidAtIso = input.transactionDate || new Date().toISOString();
    const now = admin.firestore.FieldValue.serverTimestamp();
    const env = input.env || (txData?.env as DokuEnv | undefined) || getDokuEnv();

    if (txSnap.exists) {
      tx.update(txRef, {
        status: 'PAID',
        paidAmount: effectivePaid,
        channel: input.channel,
        acquirer: input.acquirer,
        channelLabel,
        rawStatus: input.rawStatus,
        source: input.source,
        paidAt: paidAtIso,
        updatedAt: now,
      });
    } else {
      tx.set(txRef, {
        ticketId: input.ticketId,
        invoiceNumber: input.invoiceNumber,
        amount: effectivePaid,
        paidAmount: effectivePaid,
        env,
        status: 'PAID',
        channel: input.channel,
        acquirer: input.acquirer,
        channelLabel,
        rawStatus: input.rawStatus,
        source: input.source,
        paidAt: paidAtIso,
        createdAt: now,
        updatedAt: now,
      });
    }

    // Jika status tiket masih Awaiting Approval (race condition langka), ikut ACC sekaligus
    const approvalExtra =
      !billing.isCancelled &&
      (cur.costStatus === 'Awaiting Approval' || cur.status === 'Waiting Approval')
        ? customerDecisionFields(cur, true, adminFieldValues)
        : {};

    const overpaidBy = Math.max(0, newPaidTotal - billing.totalBill);
    const overpayFields =
      billing.totalBill > 0 && overpaidBy > 0
        ? {
            dokuDuplicate: {
              invoiceNumber: input.invoiceNumber,
              amount: overpaidBy,
              detectedAt: new Date().toISOString(),
              resolved: false,
              reason: 'Nominal masuk melebihi tagihan (biaya diturunkan setelah link dibuat)',
            },
          }
        : {};

    const chatText = isNowFullyPaid
      ? `✅ Pembayaran sebesar Rp ${effectivePaid.toLocaleString('id-ID')} via ${channelLabel} (Ref: ${input.invoiceNumber}) telah diterima & terverifikasi LUNAS.`
      : `✅ Pembayaran sebagian Rp ${effectivePaid.toLocaleString('id-ID')} via ${channelLabel} (Ref: ${input.invoiceNumber}) diterima. Sisa tagihan: Rp ${stillOwes.toLocaleString('id-ID')}.`;

    const existingDoku = (cur.dokuPayment || {}) as Record<string, unknown>;
    tx.update(ticketRef, {
      ...approvalExtra,
      ...overpayFields,
      paymentConfirmed: isNowFullyPaid,
      paymentConfirmedAmount: newPaidTotal,
      paymentStatus: isNowFullyPaid ? 'PAID' : 'PARTIAL',
      paymentMethod: channelLabel,
      paymentConfirmedAt: now,
      paymentConfirmedBy: {
        uid: 'doku',
        name: channelLabel,
        storeId: cur.location || null,
      },
      ...(billing.isCancelled ? { cancelFeePaid: isNowFullyPaid } : {}),
      dokuPayment: {
        ...existingDoku,
        invoiceNumber: input.invoiceNumber,
        url: String(existingDoku.url || txData?.url || ''),
        amount: effectivePaid,
        channel: input.channel,
        acquirer: input.acquirer,
        channelLabel,
        env,
        status: 'PAID',
        paidAt: paidAtIso,
      },
      unreadCustomer: true,
      unreadAdmin: true,
      lastMessage: chatText,
      updatedAt: now,
    });

    tx.set(ticketRef.collection('messages').doc(), {
      text: chatText,
      senderId: 'system',
      senderName: cur.brand === 'Breville' ? 'Breville Care' : 'Sistem Pembayaran',
      isAdmin: false,
      isSystem: true,
      createdAt: now,
    });

    tx.set(ticketRef.collection('logs').doc(), {
      text: `Pembayaran DOKU terverifikasi (${input.source}): Rp ${effectivePaid.toLocaleString('id-ID')} via ${channelLabel} [${input.invoiceNumber}].`,
      createdAt: now,
    });

    return {
      ok: true,
      alreadyProcessed: false,
      channelLabel,
      paymentConfirmedAmount: newPaidTotal,
      outstanding: stillOwes,
    };
  });
}
