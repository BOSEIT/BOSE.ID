import { NextResponse } from 'next/server';
import { dbAdmin, verifyAdminRequest } from '@/lib/firebaseAdmin';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { randomUUID } from 'crypto';
import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, strong, heading, details, button, actions, esc } from '@/lib/email/layout';

const STAFF_ROLES = ['ADMIN', 'SUPERADMIN', 'AFTER_SALES', 'TECH', 'SALES'];

function randomTempPassword() {
  // Password awal cuma dipakai sekali di tengah; staf selalu set password sendiri lewat link reset.
  return randomUUID().replace(/-/g, '').slice(0, 20) + 'Aa1!';
}

export async function POST(request: Request) {
  try {
    // Hanya SUPERADMIN yang boleh bikin akun staf — satu-satunya jalur sekarang, tidak ada lagi
    // pendaftaran terbuka. Lihat src/app/admin9726/register (sudah dimatikan).
    const staff = await verifyAdminRequest(request);
    if (!staff || staff.role !== 'SUPERADMIN') {
      return NextResponse.json({ error: 'Hanya Superadmin yang bisa membuat akun staf.' }, { status: 403 });
    }

    const body = await request.json();
    const fullName = String(body.fullName || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const role = String(body.role || '');
    const storeId = String(body.storeId || '').trim();
    const isSupervisor = Boolean(body.isSupervisor);
    const division = String(body.division || '').trim().slice(0, 100);
    const permissions = {
      pos: Boolean(body.permissions?.pos),
      viewerOnly: Boolean(body.permissions?.viewerOnly),
    };

    if (!fullName || fullName.length > 150) {
      return NextResponse.json({ error: 'Nama lengkap wajib diisi.' }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Format email tidak valid.' }, { status: 400 });
    }
    if (!STAFF_ROLES.includes(role)) {
      return NextResponse.json({ error: 'Role tidak dikenali.' }, { status: 400 });
    }
    if (!storeId) {
      return NextResponse.json({ error: 'Penempatan toko wajib dipilih.' }, { status: 400 });
    }

    let uid: string;
    try {
      const created = await admin.auth().createUser({
        email,
        password: randomTempPassword(),
        displayName: fullName,
      });
      uid = created.uid;
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/email-already-exists') {
        return NextResponse.json({ error: 'Email ini sudah terdaftar di sistem.' }, { status: 409 });
      }
      if (code === 'auth/invalid-password') {
        return NextResponse.json({ error: 'Gagal membuat akun (password internal ditolak Firebase).' }, { status: 500 });
      }
      throw error;
    }

    await dbAdmin.collection('users').doc(uid).set({
      uid,
      fullName,
      email,
      role,
      storeId,
      isSupervisor,
      division: division || null,
      permissions,
      isApproved: true,
      createdAt: FieldValue.serverTimestamp(),
      createdBy: staff.uid,
    });

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
    let resetLink = '';
    try {
      resetLink = await admin.auth().generatePasswordResetLink(email, { url: `${siteUrl}/admin9726/login` });
    } catch {
      // Tetap lanjut — akun sudah jadi, link bisa digenerate ulang manual lewat "Lupa Password" di halaman login.
    }

    let emailSent = false;
    if (resetLink && mailConfigured()) {
      try {
        const transporter = createMailTransport();
        const html = emailLayout({
          siteUrl,
          brand: 'Bose',
          preheader: 'Aktivasi akun staf Bose Indonesia',
          eyebrow: 'Akun Staf',
          title: `Halo ${esc(fullName)}, akun staf kamu sudah dibuat`,
          body: [
            p(`Akun staf untuk mengakses sistem internal Bose Indonesia sudah dibuatkan oleh Superadmin dengan rincian berikut:`),
            details([
              { label: 'Email', value: esc(email) },
              { label: 'Role', value: strong(esc(role)) },
            ]),
            p(`Klik tombol di bawah untuk mengatur password kamu, lalu login di halaman staf.`),
            actions(button('Atur Password & Aktifkan Akun', resetLink)),
          ].join(''),
          footer: ['PT Prima Audio Indonesia'],
        });
        await transporter.sendMail({
          from: mailFrom('Bose Indonesia — Staf'),
          replyTo: mailReplyTo(),
          to: email,
          subject: 'Aktivasi Akun Staf Bose Indonesia',
          html,
        });
        emailSent = true;
      } catch (error) {
        console.error('[staff/create] Gagal kirim email aktivasi:', error);
      }
    }

    return NextResponse.json({
      success: true,
      uid,
      emailSent,
      // Dikirim balik cuma kalau email gagal/nggak kekonfig, biar Superadmin bisa share manual (WA dll).
      resetLink: emailSent ? undefined : resetLink || undefined,
    });
  } catch (error) {
    console.error('[staff/create] error:', error);
    return NextResponse.json({ error: 'Gagal membuat akun staf.' }, { status: 500 });
  }
}
