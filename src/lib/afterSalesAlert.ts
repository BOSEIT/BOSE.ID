import admin from 'firebase-admin';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { sendPushToAfterSales } from '@/lib/pushNotify';
import { sendWhatsApp, whatsappConfigured } from '@/lib/whatsapp';
import { getServiceOperatingHours } from '@/lib/serviceOperatingHours';
import { normalizePhone } from '@/lib/phone';

export interface AfterSalesContact {
  name: string;
  phone: string;
}

export const DEFAULT_AFTER_SALES_CONTACTS = {
  bose: [
    { name: 'Kevin', phone: '6281285965985' },
    { name: 'Yosef', phone: '6285156864781' },
    { name: 'Yati', phone: '6281215558094' },
  ] as AfterSalesContact[],
  breville: [
    { name: 'Breville', phone: '6288808087000' },
  ] as AfterSalesContact[],
};

const REQUEST_FORCE_COOLDOWN_MS = 90 * 1000;
const AUTO_ALERT_COOLDOWN_MS = 15 * 60 * 1000;

function toMs(ts: unknown): number {
  if (!ts || typeof ts !== 'object') return 0;
  const obj = ts as { toMillis?: () => number; _seconds?: number };
  if (typeof obj.toMillis === 'function') return obj.toMillis();
  if (typeof obj._seconds === 'number') return obj._seconds * 1000;
  return 0;
}

async function resolveContactsForTicket(ticket: Record<string, unknown>): Promise<AfterSalesContact[]> {
  const brand = String(ticket.brand || '').trim().toLowerCase();
  const cat = String(ticket.productCategory || '').trim().toUpperCase();
  const isBreville = brand === 'breville' || cat.includes('BREVILLE') || cat === 'BRV';

  try {
    const snap = await dbAdmin.collection('settings').doc('after_sales_alerts').get();
    if (snap.exists) {
      const data = snap.data() || {};
      const customRaw = isBreville ? data.brevilleNumbers : data.boseNumbers;
      if (Array.isArray(customRaw) && customRaw.length > 0) {
        const parsed = customRaw
          .map((item, idx): AfterSalesContact | null => {
            if (typeof item === 'string') {
              const digits = normalizePhone(item);
              return digits.length >= 10 ? { name: `Staff ${idx + 1}`, phone: digits } : null;
            }
            if (item && typeof item === 'object' && 'phone' in item) {
              const digits = normalizePhone(String((item as { phone?: unknown }).phone || ''));
              const name = String((item as { name?: unknown }).name || `Staff ${idx + 1}`);
              return digits.length >= 10 ? { name, phone: digits } : null;
            }
            return null;
          })
          .filter((x): x is AfterSalesContact => x !== null);
        if (parsed.length > 0) return parsed;
      }
    }
  } catch {
    // Non-fatal — gunakan daftar nomor default
  }

  return isBreville ? DEFAULT_AFTER_SALES_CONTACTS.breville : DEFAULT_AFTER_SALES_CONTACTS.bose;
}

export interface NotifyAfterSalesParams {
  ticketId: string;
  ticket: Record<string, unknown>;
  trigger: 'human_request' | 'escalate' | 'waiting_reply' | 'human_timeout' | 'sla_overdue';
  customerMessage?: string;
  forceWa?: boolean;
}

/**
 * Mengirim notifikasi Web Push + WhatsApp otomatis ke tim After Sales (Kevin/Yosef/Yati atau Breville)
 * saat tiket butuh follow-up manusia atau belum terjawab After Sales, disertai cooldown agar tidak spam.
 */
export async function notifyAfterSalesStaff({
  ticketId,
  ticket,
  trigger,
  customerMessage,
  forceWa = false,
}: NotifyAfterSalesParams): Promise<{ pushTriggered: boolean; waSentCount: number }> {
  const customerName = String(ticket.userName || ticket.guestName || 'Pelanggan');
  const productName = String(ticket.productName || 'Perangkat');
  const brandLabel = String(ticket.brand || 'Bose');
  const statusLabel = String(ticket.status || 'Consultation');
  const phoneLabel = String(ticket.phone || '-');
  const snippet = String(customerMessage || ticket.humanRequestReason || ticket.lastMessage || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

  const pushTitleMap: Record<NotifyAfterSalesParams['trigger'], string> = {
    human_request: `Pelanggan Minta After Sales · #${ticketId.slice(0, 10)}`,
    escalate: `Perlu Balasan After Sales · #${ticketId.slice(0, 10)}`,
    waiting_reply: `Chat Lanjutan · #${ticketId.slice(0, 10)}`,
    human_timeout: `Belum Dijawab (>10m) · #${ticketId.slice(0, 10)}`,
    sla_overdue: `SLA Lewat Batas · #${ticketId.slice(0, 10)}`,
  };

  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id').replace(/\/$/, '');
  const chatUrl = `${siteUrl}/admin9726/service?chatTicketId=${encodeURIComponent(ticketId)}`;

  const pushPromise = sendPushToAfterSales({
    title: pushTitleMap[trigger],
    body: `${customerName} (${productName}): ${snippet || 'Menunggu respons tim After Sales'}`,
    url: `/admin9726/service?chatTicketId=${encodeURIComponent(ticketId)}`,
    tag: `ticket-chat-${ticketId}`,
  });

  const lastWaMs = toMs(ticket.lastStaffWaAlertAt);
  const cooldownMs = forceWa ? REQUEST_FORCE_COOLDOWN_MS : AUTO_ALERT_COOLDOWN_MS;
  const shouldSendWa = whatsappConfigured() && (!lastWaMs || Date.now() - lastWaMs >= cooldownMs);

  let waSentCount = 0;
  const waPromise = (async () => {
    if (!shouldSendWa) return;
    const contacts = await resolveContactsForTicket(ticket);
    if (contacts.length === 0) return;

    const opHours = getServiceOperatingHours();
    const triggerTitle =
      trigger === 'human_request'
        ? 'Customer meminta chat langsung ke After Sales'
        : trigger === 'human_timeout'
        ? 'Belum terjawab After Sales (>10 menit, AI lanjut sementara)'
        : trigger === 'waiting_reply'
        ? 'Customer mengirim pesan lanjutan menunggu staf'
        : trigger === 'sla_overdue'
        ? 'AI Manager: Tiket melewati batas waktu wajar — customer menanyakan update'
        : 'AI mengeskalasi kendala/pertanyaan ke After Sales';

    const waText = [
      `🔔 *ALERT AFTER SALES · ${brandLabel.toUpperCase()}*`,
      `Tiket: *#${ticketId}* (${statusLabel})`,
      `Pelanggan: ${customerName} (${phoneLabel})`,
      `Unit: ${productName}`,
      `Info: ${triggerTitle}`,
      snippet ? `Pesan: "${snippet}"` : '',
      !opHours.isOpen ? `⏰ Masuk di luar jam kerja (${opHours.dayNameId} ${opHours.timeWib})` : '',
      `Balas di Portal: ${chatUrl}`,
    ]
      .filter(Boolean)
      .join('\n');

    const results = await Promise.allSettled(
      contacts.map(c => sendWhatsApp({ to: c.phone, text: waText }))
    );

    const succeededNames: string[] = [];
    results.forEach((r, idx) => {
      if (r.status === 'fulfilled' && r.value.sent) {
        waSentCount += 1;
        succeededNames.push(contacts[idx]?.name || contacts[idx]?.phone || 'Staff');
      } else if (r.status === 'fulfilled' && r.value.error) {
        console.warn('[afterSalesAlert] WA gagal ke', contacts[idx]?.name, r.value.error);
      }
    });

    if (waSentCount > 0) {
      await dbAdmin
        .collection('tickets')
        .doc(ticketId)
        .update({
          lastStaffWaAlertAt: admin.firestore.FieldValue.serverTimestamp(),
          lastStaffWaAlertTrigger: trigger,
          lastStaffWaAlertRecipients: succeededNames,
        })
        .catch(() => {});
    }
  })();

  await Promise.allSettled([pushPromise, waPromise]);
  return { pushTriggered: true, waSentCount };
}
