import webpush from 'web-push';
import { dbAdmin } from './firebaseAdmin';

interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export async function sendPushToAdmins(payload: PushPayload) {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return;

  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT ?? 'mailto:admin@bose.id',
    publicKey,
    privateKey
  );

  try {
    const snap = await dbAdmin.collection('push_subscriptions').get();
    const sends = snap.docs.map(async (doc) => {
      const { subscription } = doc.data() as { subscription: webpush.PushSubscription };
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
  } catch {
    // Non-fatal — push is best-effort
  }
}
