import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { authorizeTicketRequest } from '@/lib/serviceTicketAuth';
import { normalizePhone } from '@/lib/phone';
import { sendWhatsApp, whatsappConfigured } from '@/lib/whatsapp';
import { buildWaCreatedText, buildWaFinishedText } from '@/lib/waTemplates';
import { isCostPendingTicket } from '@/lib/ticketHandoff';

const TICKET_CREATED_WINDOW_MS = 30 * 60 * 1000;

type WaEvent = 'TICKET_CREATED' | 'TICKET_FINISHED';

interface TicketDocData {
  id: string;
  phone?: string;
  customerPhone?: string;
  userName?: string;
  guestName?: string;
  brand?: string;
  productName?: string;
  trackingPin?: string;
  origin?: string;
  status?: string;
  location?: string;
  originStoreId?: string;
  originStore?: string;
  ticketType?: string;
  batchId?: string;
  createdAt?: { toDate?: () => Date } | string | Date;
  costStatus?: string | null;
  noFaultFound?: boolean;
  voidCheck?: boolean;
  partDiscontinued?: boolean;
  [key: string]: unknown;
}

function createdAgeMs(t: TicketDocData): number | null {
  const ts = t?.createdAt;
  if (!ts) return 0;
  const ms = typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof ts.toDate === 'function'
    ? ts.toDate().getTime()
    : new Date(ts as string | Date).getTime();
  return Number.isNaN(ms) ? null : Date.now() - ms;
}

async function resolveStoreInfo(storeId?: string): Promise<{ name: string; isServiceCenter: boolean }> {
  if (!storeId) return { name: '', isServiceCenter: false };
  try {
    const snap = await dbAdmin.collection('stores').doc(storeId).get();
    if (snap.exists) {
      const data = snap.data() || {};
      return { name: String(data.name || storeId), isServiceCenter: !!data.isServiceCenter };
    }
  } catch {
    // Abaikan lookup store yang gagal — pakai ID saja.
  }
  return { name: storeId, isServiceCenter: false };
}

export async function POST(request: Request) {
  let body: {
    event?: WaEvent;
    ticketId?: string;
    ticketIds?: string[];
    pin?: string;
    targetStatus?: string;
    force?: boolean;
    dryRun?: boolean;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body JSON tidak valid' }, { status: 400 });
  }

  const event = body.event;
  const ticketId = String(body.ticketId || '').trim();
  if (!ticketId || (event !== 'TICKET_CREATED' && event !== 'TICKET_FINISHED')) {
    return NextResponse.json({ error: 'Parameter event atau ticketId tidak valid' }, { status: 400 });
  }

  try {
    const primaryRef = dbAdmin.collection('tickets').doc(ticketId);
    const primarySnap = await primaryRef.get();
    if (!primarySnap.exists) {
      return NextResponse.json({ error: 'Tiket tidak ditemukan' }, { status: 404 });
    }
    const primary = { id: primarySnap.id, ...(primarySnap.data() as Record<string, unknown>) } as TicketDocData;

    const staff = await verifyAdminRequest(request);
    if (event === 'TICKET_FINISHED' && !staff) {
      return NextResponse.json({ error: 'Hanya staf terotorisasi yang boleh mengirim notifikasi selesai' }, { status: 401 });
    }
    if (!staff) {
      const authorized = await authorizeTicketRequest(request, primary, body.pin);
      if (!authorized) {
        return NextResponse.json({ error: 'Tidak diizinkan' }, { status: 401 });
      }
      const age = createdAgeMs(primary);
      if (age !== null && age > TICKET_CREATED_WINDOW_MS) {
        return NextResponse.json({ ok: true, skipped: 'created_window_expired' });
      }
    }

    if (primary.ticketType === 'INTERNAL_STOCK_REPAIR') {
      return NextResponse.json({ ok: true, skipped: 'internal_stock' });
    }

    // Opsional: toggle global lewat settings/serviceWa (default aktif semua jika doc belum ada).
    let settingsDryRun = false;
    try {
      const cfgSnap = await dbAdmin.collection('settings').doc('serviceWa').get();
      if (cfgSnap.exists) {
        const cfg = cfgSnap.data() || {};
        if (cfg.enabled === false) return NextResponse.json({ ok: true, skipped: 'disabled_by_settings' });
        if (event === 'TICKET_CREATED' && cfg.ticketCreated === false) {
          return NextResponse.json({ ok: true, skipped: 'created_disabled' });
        }
        if (event === 'TICKET_FINISHED' && cfg.ticketFinished === false) {
          return NextResponse.json({ ok: true, skipped: 'finished_disabled' });
        }
        if (cfg.dryRun === true) settingsDryRun = true;
      }
    } catch {
      // Gunakan default aktif jika gagal baca settings.
    }

    const rawPhone = primary.phone || primary.customerPhone || '';
    const phone = normalizePhone(rawPhone);
    if (!phone || phone.length < 9) {
      return NextResponse.json({ ok: true, skipped: 'no_phone' });
    }

    const force = !!(staff && body.force);
    const isArrivedAtStore = event === 'TICKET_FINISHED' && (body.targetStatus || primary.status) === 'Arrived at Store';
    const sentField =
      event === 'TICKET_CREATED'
        ? 'createdWaSentAt'
        : isArrivedAtStore
          ? 'arrivedStoreWaSentAt'
          : 'readyWaSentAt';

    if (event === 'TICKET_FINISHED' && isCostPendingTicket(primary)) {
      return NextResponse.json({ ok: true, skipped: 'cost_pending' });
    }

    // Klaim pengiriman secara atomik agar double-click / multi-tab tidak mengirim WA ganda.
    const lockDryRun = body.dryRun === true || settingsDryRun || process.env.WA_DRY_RUN === '1';
    if (!force && !lockDryRun) {
      let alreadySent = false;
      await dbAdmin.runTransaction(async (tx) => {
        const fresh = await tx.get(primaryRef);
        const cur = fresh.data() || {};
        if (cur[sentField]) {
          alreadySent = true;
          return;
        }
        tx.update(primaryRef, {
          [sentField]: admin.firestore.FieldValue.serverTimestamp(),
        });
      });
      if (alreadySent) {
        return NextResponse.json({ ok: true, skipped: 'already_sent' });
      }
    }

    const storeInfo = await resolveStoreInfo(primary.location || primary.originStoreId || primary.originStore);
    let message = '';
    let batchRefs: FirebaseFirestore.DocumentReference[] = [primaryRef];

    if (event === 'TICKET_CREATED') {
      const requestedIds = Array.isArray(body.ticketIds) && body.ticketIds.length > 0
        ? Array.from(new Set(body.ticketIds.map(id => String(id).trim()).filter(Boolean))).slice(0, 20)
        : [ticketId];

      const units: { id: string; productName?: string }[] = [];
      const refs: FirebaseFirestore.DocumentReference[] = [];
      for (const id of requestedIds) {
        if (id === primaryRef.id) {
          units.push({ id: primary.id, productName: primary.productName });
          refs.push(primaryRef);
          continue;
        }
        const snap = await dbAdmin.collection('tickets').doc(id).get();
        if (!snap.exists) continue;
        const d = snap.data() || {};
        const sameBatch = (primary.batchId && d.batchId === primary.batchId) || (primary.trackingPin && d.trackingPin === primary.trackingPin);
        if (!sameBatch) continue;
        units.push({ id: snap.id, productName: d.productName });
        refs.push(snap.ref);
      }
      if (refs.length > 0) batchRefs = refs;

      message = buildWaCreatedText({
        customerName: primary.userName || primary.guestName,
        brand: primary.brand,
        trackingPin: primary.trackingPin,
        units: units.length > 0 ? units : [{ id: primary.id, productName: primary.productName }],
        origin: primary.origin,
        storeName: storeInfo.name,
        isAtServiceCenter: storeInfo.isServiceCenter || primary.status === 'In Queue',
      });
    } else {
      const targetStatus = body.targetStatus || primary.status || 'Ready to Pickup';
      message = buildWaFinishedText({
        ticket: primary,
        targetStatus,
        storeName: storeInfo.name,
      });
    }

    if (lockDryRun) {
      return NextResponse.json({
        ok: true,
        dryRun: true,
        event,
        to: phone,
        preview: message,
      });
    }

    if (!whatsappConfigured()) {
      // Lepas kunci agar nanti tetap bisa dicoba ulang jika provider baru dikonfigurasi.
      if (!force) {
        await primaryRef.update({ [sentField]: admin.firestore.FieldValue.delete() }).catch(() => {});
      }
      return NextResponse.json({ ok: true, skipped: 'wa_not_configured' });
    }

    const result = await sendWhatsApp({ to: phone, text: message });
    const now = admin.firestore.FieldValue.serverTimestamp();
    const statusField = event === 'TICKET_CREATED' ? 'createdWaStatus' : isArrivedAtStore ? 'arrivedStoreWaStatus' : 'readyWaStatus';
    const providerField = event === 'TICKET_CREATED' ? 'createdWaProvider' : 'readyWaProvider';

    if (!result.sent) {
      await Promise.all(
        batchRefs.map(ref =>
          ref.update({
            ...(!force ? { [sentField]: admin.firestore.FieldValue.delete() } : {}),
            [statusField]: `failed: ${result.error || 'unknown'}`,
          }).catch(() => {})
        )
      );
      return NextResponse.json({ ok: false, sent: false, error: result.error, provider: result.provider }, { status: 200 });
    }

    await Promise.all(
      batchRefs.map(async (ref) => {
        await ref.update({
          [sentField]: now,
          [statusField]: result.sent ? 'sent' : 'failed',
          [providerField]: result.provider,
          lastWaSentAt: now,
          lastWaEvent: event,
        });
        await ref.collection('logs').add({
          text: event === 'TICKET_CREATED'
            ? `Auto-WA konfirmasi tiket baru terkirim ke +${phone} (${result.provider}).`
            : `Auto-WA unit siap (${body.targetStatus || primary.status}) terkirim ke +${phone} (${result.provider}).`,
          createdAt: now,
        });
      })
    );

    return NextResponse.json({ ok: true, sent: true, provider: result.provider, count: batchRefs.length });
  } catch (err: unknown) {
    console.error('[SEND-WA ERROR]', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Gagal memproses notifikasi WhatsApp' }, { status: 500 });
  }
}
