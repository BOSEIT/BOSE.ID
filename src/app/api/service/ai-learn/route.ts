import { NextResponse } from 'next/server';
import admin from 'firebase-admin';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';

const PLAYBOOK_DOC = dbAdmin.collection('settings').doc('service_ai_playbook');
const MAX_LEARNED_RULES = 25;

function getGroqKey(): string {
  return String(process.env.GROQ_API_KEY || process.env.grock_api_key || '').trim();
}

/**
 * POST /api/service/ai-learn
 * Dipanggil otomatis di background saat After Sales membalas chat pelanggan.
 * Mengekstrak pelajaran/koreksi umum (tanpa PII) agar AI otomatis makin pintar pada kasus serupa.
 */
export async function POST(request: Request) {
  try {
    const adminAgent = await verifyAdminRequest(request);
    if (!adminAgent) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const ticketId = String(body?.ticketId || '').trim();
    const adminReply = String(body?.adminReply || '').trim();
    if (!ticketId || adminReply.length < 12) {
      return NextResponse.json({ ok: true, skipped: 'too_short' });
    }

    const apiKey = getGroqKey();
    if (!apiKey) {
      return NextResponse.json({ ok: true, skipped: 'no_ai_key' });
    }

    const ticketRef = dbAdmin.collection('tickets').doc(ticketId);
    const [ticketSnap, msgSnap] = await Promise.all([
      ticketRef.get(),
      ticketRef.collection('messages').orderBy('createdAt', 'desc').limit(6).get(),
    ]);
    if (!ticketSnap.exists) {
      return NextResponse.json({ ok: true, skipped: 'ticket_not_found' });
    }

    const ticket = ticketSnap.data()!;
    const recentMsgs = [...msgSnap.docs]
      .reverse()
      .map(d => d.data())
      .filter(m => typeof m.text === 'string' && m.text.trim())
      .map(m => {
        const who = m.isSystem ? 'SYSTEM' : m.isBot || m.senderId === 'bot' ? 'BOT_AI' : m.isAdmin ? 'AFTER_SALES' : 'CUSTOMER';
        return `[${who}] ${String(m.text).trim().slice(0, 220)}`;
      });

    if (!recentMsgs.some(line => line.startsWith('[CUSTOMER]'))) {
      return NextResponse.json({ ok: true, skipped: 'no_customer_prompt' });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let extracted: { useful?: boolean; rule?: string } | null = null;
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b',
          temperature: 0.1,
          max_tokens: 180,
          messages: [
            {
              role: 'system',
              content:
                'Analis QA Service Center Bose/Breville. Tugasmu cek apakah balasan terbaru AFTER_SALES mengandung ilmu/SOP/cara jawab umum atau koreksi terhadap BOT_AI yang berguna untuk pertanyaan customer serupa di masa depan. ' +
                'SET useful=false jika balasan hanya basa-basi ("baik kak", "siap ditunggu"), konfirmasi resi/alamat pribadi, nominal spesifik 1 tiket saja, atau janji follow-up internal. ' +
                'Jika useful=true, tulis 1 kalimat aturan padat (maks 150 karakter, Bahasa Indonesia, TANPA nama orang, nomor HP, ID tiket, atau alamat pribadi). ' +
                'Output HANYA JSON: {"useful":boolean,"rule":"..."}',
            },
            {
              role: 'user',
              content: `Brand: ${ticket.brand || 'Bose'} | Produk: ${ticket.productName || '-'} | Status: ${ticket.status || '-'}\nCHAT:\n${recentMsgs.join('\n')}\nBALASAN BARU AFTER_SALES:\n"${adminReply.slice(0, 400)}"`,
            },
          ],
        }),
      });
      if (res.ok) {
        const j = await res.json();
        const raw = String(j?.choices?.[0]?.message?.content || '')
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '');
        const match = raw.match(/\{[\s\S]*\}/);
        if (match) extracted = JSON.parse(match[0]);
      }
    } finally {
      clearTimeout(timer);
    }

    const cleanRule = String(extracted?.rule || '').trim();
    if (!extracted?.useful || cleanRule.length < 15 || cleanRule.length > 220) {
      return NextResponse.json({ ok: true, learned: false });
    }

    await dbAdmin.runTransaction(async (tx) => {
      const snap = await tx.get(PLAYBOOK_DOC);
      const existing: string[] = Array.isArray(snap.data()?.learnedRules) ? snap.data()!.learnedRules : [];
      const normalizedNew = cleanRule.toLowerCase();
      if (existing.some(r => r.toLowerCase() === normalizedNew)) return;
      const next = [...existing, cleanRule].slice(-MAX_LEARNED_RULES);
      tx.set(
        PLAYBOOK_DOC,
        {
          learnedRules: next,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    });

    return NextResponse.json({ ok: true, learned: true, rule: cleanRule });
  } catch {
    return NextResponse.json({ ok: true, learned: false });
  }
}
