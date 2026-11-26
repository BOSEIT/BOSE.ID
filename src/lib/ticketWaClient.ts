import { auth } from '@/lib/firebase';

export async function triggerTicketWa(payload: {
  event: 'TICKET_CREATED' | 'TICKET_FINISHED';
  ticketId: string;
  ticketIds?: string[];
  pin?: string;
  targetStatus?: string;
  force?: boolean;
}): Promise<{ ok?: boolean; sent?: boolean; skipped?: string; error?: string; provider?: string }> {
  try {
    const token = (await auth.currentUser?.getIdToken().catch(() => '')) ?? '';
    const res = await fetch('/api/service/send-wa', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    return await res.json().catch(() => ({ ok: res.ok }));
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : 'Network error' };
  }
}
