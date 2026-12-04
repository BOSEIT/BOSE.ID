import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { normalizePhone } from '@/lib/phone';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, companyOf, p, fine, details, button } from '@/lib/email/layout';

const escapeHtml = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Tiket lama (sebelum ada Breville) nggak punya field brand — anggap Bose.
const ticketBrand = (data: any) => (data?.brand === 'Breville' ? 'Breville' : 'Bose');

// Throttle kirim-ulang PIN per email (best-effort, per instance serverless) — biar
// endpoint ini nggak bisa dipakai buat nge-spam inbox orang.
const resendLog = new Map<string, number>();
const RESEND_COOLDOWN_MS = 60_000;

// POST /api/service/lookup
// Dipakai dari service/page.tsx untuk PIN lookup, email/HP lookup, cek duplikat,
// dan "perangkat lain saya" (siblings) di halaman tracking.
// Admin SDK bypass Firestore rules — rules tickets bisa diperketat ke list: if isStaff().
export async function POST(request: Request) {
  let body: { mode?: string; value?: string; excludeTicketId?: string; pin?: string; brand?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Body tidak valid' }, { status: 400 });
  }

  const { mode } = body;
  if (!mode) {
    return NextResponse.json({ error: 'mode wajib diisi' }, { status: 400 });
  }

  if (mode === 'siblings') {
    // Hasilnya berisi trackingPin tiket-tiket lain — dulu cukup kirim nomor HP / email
    // siapa aja buat dapet semua PIN-nya (lalu buka invoice & data pelanggan). Sekarang
    // wajib bawa ID + PIN tiket yang lagi dibuka; HP/email diambil dari tiket itu sendiri.
    const { excludeTicketId, pin } = body;
    if (!excludeTicketId || !pin) {
      return NextResponse.json({ tickets: [] });
    }
    try {
      const baseSnap = await dbAdmin.collection('tickets').doc(String(excludeTicketId)).get();
      const base = baseSnap.exists ? baseSnap.data()! : null;
      if (!base || !base.trackingPin || base.trackingPin !== String(pin)) {
        return NextResponse.json({ tickets: [] });
      }
      const phone: string | null = base.phone || null;
      const rawEmail: string | null = base.userEmail || null;
      const email: string | null = rawEmail && !rawEmail.toLowerCase().endsWith('.local') ? rawEmail : null;
      if (!phone && !email) {
        return NextResponse.json({ tickets: [] });
      }
      const seen = new Map<string, any>();
      if (phone) {
        const snap = await dbAdmin.collection('tickets').where('phone', '==', phone).limit(20).get();
        snap.docs.forEach(d => seen.set(d.id, d));
      }
      if (email) {
        const snap = await dbAdmin.collection('tickets').where('userEmail', '==', email.toLowerCase()).limit(20).get();
        snap.docs.forEach(d => seen.set(d.id, d));
      }
      const tickets = [...seen.values()]
        .filter(d => d.id !== excludeTicketId && !d.data().mergedIntoTicketId)
        .map(d => ({
          id: d.id,
          productName: d.data().productName ?? 'Produk',
          status: d.data().status ?? '-',
          trackingPin: d.data().trackingPin ?? null,
          brand: ticketBrand(d.data()),
          createdAt: d.data().createdAt?.toMillis?.() ?? 0,
        }))
        .sort((a, b) => b.createdAt - a.createdAt);
      return NextResponse.json({ tickets });
    } catch (err: any) {
      console.error('[/api/service/lookup siblings]', err?.message);
      return NextResponse.json({ error: 'Terjadi kesalahan server' }, { status: 500 });
    }
  }

  const { value } = body;
  if (!value || typeof value !== 'string') {
    return NextResponse.json({ error: 'value wajib diisi' }, { status: 400 });
  }

  const cleanValue = value.trim();

  try {
    // ── PIN LOOKUP ─────────────────────────────────────────────────────────
    // Satu PIN sekarang bisa nunjuk ke lebih dari satu tiket (pengajuan servis
    // banyak barang sekaligus berbagi 1 PIN yang sama / batchId) — makanya balikin
    // array, bukan cuma satu ticketId. Caller yang cuma punya 1 tiket tinggal
    // pakai tickets[0].
    if (mode === 'pin') {
      if (cleanValue.length !== 6 || !/^\d+$/.test(cleanValue)) {
        return NextResponse.json({ error: 'PIN harus 6 digit angka' }, { status: 400 });
      }
      const snap = await dbAdmin.collection('tickets')
        .where('trackingPin', '==', cleanValue)
        .limit(20)
        .get();
      // PIN yang kalah saat tiket digabung tersimpan di mergedPins tiket utamanya.
      const mergedPinSnap = await dbAdmin.collection('tickets').where('mergedPins', 'array-contains', cleanValue).limit(20).get();
      if (snap.empty && mergedPinSnap.empty) {
        return NextResponse.json({ error: 'PIN tidak valid atau tiket tidak ditemukan' }, { status: 404 });
      }
      // Tiket yang sudah digabung diarahkan ke tiket utamanya, jadi PIN lama tetap jalan.
      const mergedIds = [...new Set(snap.docs.map(d => d.data().mergedIntoTicketId).filter(Boolean))] as string[];
      const mergedTargets = mergedIds.length
        ? await dbAdmin.getAll(...mergedIds.map(id => dbAdmin.collection('tickets').doc(id)))
        : [];
      // PIN lama dari tiket yang disatukan: tampilkan seluruh kelompok PIN barunya.
      const currentPins = [...new Set(mergedPinSnap.docs.map(d => d.data().trackingPin).filter(Boolean))].slice(0, 10) as string[];
      const currentPinSnap = currentPins.length
        ? await dbAdmin.collection('tickets').where('trackingPin', 'in', currentPins).limit(20).get()
        : null;
      const resolved = new Map([...(currentPinSnap?.docs ?? []).filter(d => !d.data().mergedIntoTicketId), ...snap.docs.filter(d => !d.data().mergedIntoTicketId), ...mergedPinSnap.docs, ...mergedTargets.filter(d => d.exists)].map(d => [d.id, d]));
      const tickets = [...resolved.values()]
        .map(d => ({
          id: d.id,
          productName: d.data()?.productName ?? 'Produk',
          serialNumber: d.data()?.serialNumber ?? null,
          status: d.data()?.status ?? '-',
          createdAt: d.data()?.createdAt?.toMillis?.() ?? 0,
        }))
        .sort((a, b) => a.createdAt - b.createdAt);
      return NextResponse.json({ tickets });
    }

    // ── EMAIL LOOKUP ────────────────────────────────────────────────────────
    if (mode === 'email') {
      const email = cleanValue.toLowerCase();
      const snap = await dbAdmin.collection('tickets')
        .where('userEmail', '==', email)
        .orderBy('createdAt', 'desc')
        .limit(10)
        .get();
      if (snap.empty) {
        return NextResponse.json({ tickets: [] });
      }
      const tickets = snap.docs.map(d => ({
        id: d.id,
        productName: d.data().productName ?? 'Produk',
        serialNumber: d.data().serialNumber ?? null,
        status: d.data().status ?? '-',
      }));
      return NextResponse.json({ tickets });
    }

    // ── NOMOR HP LOOKUP ─────────────────────────────────────────────────────
    // Cuma nemu tiket yang dibuat SETELAH fitur ini aktif — tiket lama nyimpen
    // nomor HP mentah (format macem-macem), belum dinormalisasi kayak yang baru.
    if (mode === 'phone') {
      const phone = normalizePhone(cleanValue);
      const snap = await dbAdmin.collection('tickets')
        .where('phone', '==', phone)
        .orderBy('createdAt', 'desc')
        .limit(10)
        .get();
      if (snap.empty) {
        return NextResponse.json({ tickets: [] });
      }
      const tickets = snap.docs.map(d => ({
        id: d.id,
        productName: d.data().productName ?? 'Produk',
        serialNumber: d.data().serialNumber ?? null,
        status: d.data().status ?? '-',
      }));
      return NextResponse.json({ tickets });
    }

    // ── SERIAL NUMBER LOOKUP ────────────────────────────────────────────────
    // Dua field beda buat SN tergantung jenis tiket: `serialNumber` (tiket
    // customer biasa) vs `snReference.sn` (tiket INTERNAL_STOCK_REPAIR) — cek
    // dua-duanya biar SN apapun ketemu.
    if (mode === 'serial') {
      const sn = cleanValue;
      const [flatSnap, nestedSnap] = await Promise.all([
        dbAdmin.collection('tickets').where('serialNumber', '==', sn).limit(10).get(),
        dbAdmin.collection('tickets').where('snReference.sn', '==', sn).limit(10).get(),
      ]);
      const seen = new Map<string, any>();
      flatSnap.docs.forEach(d => seen.set(d.id, d));
      nestedSnap.docs.forEach(d => seen.set(d.id, d));
      if (seen.size === 0) {
        return NextResponse.json({ tickets: [] });
      }
      const tickets = [...seen.values()]
        .map(d => ({
          id: d.id,
          productName: d.data().productName ?? 'Produk',
          serialNumber: d.data().serialNumber ?? d.data().snReference?.sn ?? null,
          status: d.data().status ?? '-',
          createdAt: d.data().createdAt?.toMillis?.() ?? 0,
        }))
        .sort((a, b) => b.createdAt - a.createdAt);
      return NextResponse.json({ tickets });
    }

    // ── CEK DUPLIKAT (sebelum buat tiket baru) ─────────────────────────────
    if (mode === 'check_duplicate') {
      const email = cleanValue.toLowerCase();
      const snap = await dbAdmin.collection('tickets')
        .where('userEmail', '==', email)
        .get();
      // Dibatasi per merk kalau caller nyebut brand — customer Breville nggak perlu
      // disodorin tiket Bose-nya (dan sebaliknya) pas mau bikin tiket baru.
      const activeTickets = snap.docs
        .filter(d => !['Closed', 'Cancelled'].includes(d.data().status ?? ''))
        .filter(d => !body.brand || ticketBrand(d.data()) === body.brand)
        .sort((a, b) => (b.data().createdAt?.seconds ?? 0) - (a.data().createdAt?.seconds ?? 0));
      if (activeTickets.length === 0) {
        return NextResponse.json({ found: false });
      }
      const top = activeTickets[0];
      return NextResponse.json({
        found: true,
        ticketId: top.id,
        productName: top.data().productName ?? 'Produk',
        status: top.data().status ?? '-',
      });
    }

    // ── KIRIM ULANG PIN KE EMAIL (lupa PIN) ───────────────────────────────
    // Pengganti "cari tiket via email": hasil lookup email nggak bisa dipakai buka
    // ruang chat tanpa PIN (rules nolak), jadi PIN-nya dikirim ke email pemilik tiket.
    // Respons selalu sama ada/nggak ada tiket — biar nggak bisa dipakai ngecek email.
    if (mode === 'resend_pin') {
      const email = cleanValue.toLowerCase();
      const okResponse = NextResponse.json({ ok: true });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith('.local')) return okResponse;

      const last = resendLog.get(email) ?? 0;
      if (Date.now() - last < RESEND_COOLDOWN_MS) return okResponse;
      resendLog.set(email, Date.now());

      const snap = await dbAdmin.collection('tickets').where('userEmail', '==', email).get();
      const tickets = snap.docs
        .filter(d => d.data().trackingPin)
        .filter(d => !body.brand || ticketBrand(d.data()) === body.brand)
        .sort((a, b) => (b.data().createdAt?.seconds ?? 0) - (a.data().createdAt?.seconds ?? 0))
        .slice(0, 10);
      if (tickets.length === 0 || !mailConfigured()) return okResponse;

      const brandName = body.brand === 'Breville' ? 'Breville' : (body.brand === 'Bose' ? 'Bose' : ticketBrand(tickets[0].data()));
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
      const rows = tickets.map(d => {
        const t = d.data();
        const trackPath = ticketBrand(t) === 'Breville' ? '/breville/service' : '/service';
        const isActive = !['Closed', 'Cancelled'].includes(t.status ?? '');
        return details([
          { label: `Tiket #${escapeHtml(d.id)} (${escapeHtml(t.status ?? '-')})`, value: escapeHtml(t.productName ?? 'Produk') },
          { label: 'PIN', value: escapeHtml(t.trackingPin) },
        ]) + (isActive ? `<div style="margin:-8px 0 24px;">${button('Buka tiket', `${siteUrl}${trackPath}?tab=TRACK&pin=${t.trackingPin}`, 'secondary')}</div>` : '');
      }).join('');

      const html = emailLayout({
        siteUrl,
        brand: brandName === 'Breville' ? 'Breville' : 'Bose',
        eyebrow: 'Service Center Indonesia',
        preheader: 'PIN tracking untuk tiket service Anda.',
        title: 'PIN tracking tiket Anda',
        body: [
          p('Berikut PIN untuk tiket service yang terdaftar dengan email ini. Jangan bagikan PIN kepada siapa pun.'),
          rows,
          fine('Tidak merasa meminta PIN? Abaikan email ini.'),
        ].join(''),
        footer: [`${brandName} Indonesia Service Center`, companyOf(brandName)],
      });

      try {
        await createMailTransport().sendMail({
          from: mailFrom(`${brandName} Indonesia Service`),
          replyTo: mailReplyTo(),
          to: email,
          subject: `PIN tracking tiket service ${brandName} Anda`,
          html,
        });
      } catch (mailErr: any) {
        console.error('[/api/service/lookup resend_pin]', mailErr?.message);
      }
      return okResponse;
    }

    return NextResponse.json({ error: 'mode tidak dikenal' }, { status: 400 });

  } catch (err: any) {
    console.error('[/api/service/lookup]', err?.message);
    return NextResponse.json({ error: 'Terjadi kesalahan server' }, { status: 500 });
  }
}
