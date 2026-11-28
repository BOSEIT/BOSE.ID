import webpush from 'web-push';
import { dbAdmin } from './firebaseAdmin';

interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

const AFTER_SALES_ROLES = new Set(['SUPERADMIN', 'AFTER_SALES', 'ADMIN']);

async function dispatchPush(docs: FirebaseFirestore.QueryDocumentSnapshot[], payload: PushPayload) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return;

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? 'mailto:admin@bose.id',
    publicKey,
    privateKey
  );

  const sends = docs.map(async (doc) => {
    const { subscription } = doc.data() as { subscription: webpush.PushSubscription };
    if (!subscription?.endpoint) return;
    try {
      await webpush.sendNotification(subscription, JSON.stringify(payload));
    } catch (err: any) {
      // 410 Gone = subscription expired/removed, clean it up
      if (err.statusCode === 410) {
        await doc.ref.delete();
      }
    }
  });
  await Promise.allSettled(sends);
}

export async function sendPushToAdmins(payload: PushPayload) {
  try {
    const snap = await dbAdmin.collection('push_subscriptions').get();
    await dispatchPush(snap.docs, payload);
  } catch {
    // Non-fatal — push is best-effort
  }
}

/** Kirim Web Push ke staf After Sales / Superadmin yang berlangganan notifikasi. */
export async function sendPushToAfterSales(payload: PushPayload) {
  try {
    const snap = await dbAdmin.collection('push_subscriptions').get();
    const afterSalesDocs = snap.docs.filter((d) => {
      const role = String(d.data()?.role || '').toUpperCase();
      return !role || AFTER_SALES_ROLES.has(role);
    });
    const targets = afterSalesDocs.length > 0 ? afterSalesDocs : snap.docs;
    await dispatchPush(targets, payload);
  } catch {
    // Non-fatal — push is best-effort
  }
}

/** Kirim Web Push ke daftar role tertentu (mis. TECH + SUPERADMIN saat ACC sparepart). */
export async function sendPushToRoles(roles: string[], payload: PushPayload) {
  try {
    const allowed = new Set(roles.map((r) => r.toUpperCase()));
    const snap = await dbAdmin.collection('push_subscriptions').get();
    const matched = snap.docs.filter((d) => {
      const role = String(d.data()?.role || '').toUpperCase();
      return role && allowed.has(role);
    });
    if (matched.length === 0) return;
    await dispatchPush(matched, payload);
  } catch {
    // Non-fatal — push is best-effort
  }
}
