"use client";

/**
 * Halaman Masuk / Daftar pola bose.co.kr (/login & /site_join_pattern_choice), diukur dari DOM:
 * - Halaman mandiri tanpa header/footer; kolom 380px (HP 350px + gutter 20px) di tengah.
 * - Bar atas: panah kembali kiri, ikon rumah kanan (16px, top 17px). Logo 190×38 (HP 175×35) top 55px.
 * - Judul 23px/700 (HP 22px), deskripsi 15px (HP 14px), tombol login sosial 54px radius 10px.
 *   Kakao di Korea → Google di sini (satu-satunya cara daftar akun baru di Bose Indonesia).
 * - Banner persegi opsional (Sanity: Pengaturan Situs → [V2] Halaman Masuk & Daftar).
 * - Blok bawah: garis #f5f5f5 + padding 34px; tab pil 40px (Member / Lacak pesanan tamu),
 *   input 50px bergaris bawah #e5e5e5, centang bulat 24px, tombol abu #f6f7f9 54px radius 10px.
 * - Varian pesanan (?order=1, dari tombol Pesan): tanpa tab, plus tombol putih "Beli tanpa akun".
 */
import { useEffect, useState } from 'react';
import Link from '@/components/AppLink';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  signInWithPopup, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  setPersistence, browserLocalPersistence, browserSessionPersistence,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, googleProvider, db } from '@/lib/firebase';
import { PremiumAlert } from '@/lib/premiumAlert';
import { safeInternalPath } from '@/lib/authNav';

export type AuthBanner = { url: string; alt?: string; link?: string } | null;

type Props = {
  mode: 'login' | 'join';
  redirect?: string;
  orderFlow?: boolean;
  initialTab?: 'member' | 'guest';
  banner: AuthBanner;
};

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default function KrAuthPage({ mode, redirect, orderFlow = false, initialTab = 'member', banner }: Props) {
  const router = useRouter();
  const target = safeInternalPath(redirect, orderFlow ? '/checkout' : '/account');
  const [tab, setTab] = useState<'member' | 'guest'>(initialTab);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPw, setShowPw] = useState(false);
  const [orderId, setOrderId] = useState('');
  const [orderEmail, setOrderEmail] = useState('');
  const [loading, setLoading] = useState(false);

  // Sudah masuk (akun asli, bukan sesi anonim live chat)? Langsung ke tujuan.
  useEffect(() => {
    let alive = true;
    auth.authStateReady().then(() => {
      const u = auth.currentUser;
      if (alive && u && !u.isAnonymous) router.replace(target);
    }).catch(() => {});
    return () => { alive = false; };
  }, [router, target]);

  // Staf/admin tidak boleh masuk lewat portal pelanggan. Bila baca Firestore gagal,
  // biarkan masuk sebagai pelanggan (login-nya sendiri sudah sukses).
  const isCustomer = async (uid: string) => {
    try {
      const snap = await getDoc(doc(db, 'users', uid));
      const role = snap.exists() ? snap.data().role : null;
      return !['ADMIN', 'SUPERADMIN', 'AFTER_SALES', 'TECH', 'SALES', 'CASHIER'].includes(role);
    } catch (e) {
      console.error('Cek role gagal, dianggap pelanggan:', e);
      return true;
    }
  };

  const finish = async (uid: string) => {
    if (!(await isCustomer(uid))) {
      await signOut(auth);
      PremiumAlert.fire({ title: 'Akses ditolak', text: 'Halaman ini untuk pelanggan. Staf dan admin silakan masuk lewat portal admin.', icon: 'warning' });
      setLoading(false);
      return;
    }
    router.replace(target);
  };

  const handleGoogle = async () => {
    setLoading(true);
    try {
      await setPersistence(auth, browserLocalPersistence);
      const res = await signInWithPopup(auth, googleProvider);
      await finish(res.user.uid);
    } catch (e: any) {
      setLoading(false);
      if (e?.code === 'auth/popup-closed-by-user' || e?.code === 'auth/cancelled-popup-request') return;
      console.error('Login Google gagal:', e);
      PremiumAlert.fire({ title: 'Gagal masuk', text: 'Terjadi kesalahan saat masuk dengan Google. Coba lagi.', icon: 'error' });
    }
  };

  const handleEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return PremiumAlert.fire({ title: 'Data belum lengkap', text: 'Masukkan email dan password.', icon: 'warning' });
    setLoading(true);
    try {
      await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
      const res = await signInWithEmailAndPassword(auth, email, password);
      await finish(res.user.uid);
    } catch (err: any) {
      console.error('Login email gagal:', err);
      const msg =
        err.code === 'auth/invalid-email' ? 'Format email tidak valid.' :
        err.code === 'auth/user-disabled' ? 'Akun ini dinonaktifkan. Hubungi layanan pelanggan kami.' :
        err.code === 'auth/too-many-requests' ? 'Terlalu banyak percobaan gagal. Coba lagi nanti atau reset password.' :
        ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(err.code) ? 'Email atau password salah.' :
        'Terjadi kesalahan. Coba lagi beberapa saat lagi.';
      PremiumAlert.fire({ title: 'Gagal masuk', text: msg, icon: 'error' });
      setLoading(false);
    }
  };

  const handleForgot = async () => {
    if (!email) return PremiumAlert.fire({ title: 'Isi email dulu', text: 'Tulis email akun Anda di kolom Email, lalu klik "Lupa password?" lagi.', icon: 'info' });
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err: any) {
      if (err?.code !== 'auth/user-not-found' && err?.code !== 'auth/invalid-email') {
        console.error('Reset password gagal:', err);
        setLoading(false);
        return PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengirim email reset password. Coba lagi nanti.', icon: 'error' });
      }
    }
    setLoading(false);
    // Pesan sama untuk email terdaftar/tidak — supaya daftar email pelanggan tidak bocor.
    PremiumAlert.fire({ title: 'Cek email Anda', text: `Bila ${email} terdaftar, link reset password sudah dikirim. Periksa juga folder spam.`, icon: 'success' });
  };

  const handleGuestTrack = (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderId.trim() || !orderEmail.trim()) return PremiumAlert.fire({ title: 'Data belum lengkap', text: 'Isi nomor pesanan dan email yang dipakai saat checkout.', icon: 'warning' });
    router.push(`/track?id=${encodeURIComponent(orderId.trim())}&email=${encodeURIComponent(orderEmail.trim())}&auto=1`);
  };

  const goBack = () => {
    if (window.history.length > 1) router.back(); else router.push('/');
  };

  const isJoin = mode === 'join';
  const joinHref = `/join${redirect ? `?redirect=${encodeURIComponent(target)}` : ''}`;
  const loginHref = `/login${redirect ? `?redirect=${encodeURIComponent(target)}` : ''}`;
  const input = 'block w-full h-[50px] bg-white border-0 border-b border-[#e5e5e5] rounded-none px-0 text-[16px] md:text-[14px] text-black placeholder:text-[#999] outline-none focus:border-[#222]';
  const grayBtn = 'w-full h-[54px] rounded-[10px] bg-[#f6f7f9] text-[16px] font-medium text-[#222] disabled:opacity-60';

  return (
    <div className="kr-ui min-h-screen bg-white text-[#222]">
      <div className="mx-auto w-full max-w-[420px] px-[20px] pb-[60px]">
        {/* Bar atas */}
        <div className="relative h-[50px]">
          <button type="button" onClick={goBack} aria-label="Kembali" className="absolute left-0 top-[17px] w-[16px] h-[16px] text-[#222]">
            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M15 8H1.5M7.5 2 1.5 8l6 6" /></svg>
          </button>
          <Link href="/" aria-label="Beranda" className="absolute right-0 top-[17px] w-[16px] h-[16px] text-[#222]">
            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M1.5 7 8 1.5 14.5 7v7.5h-4.2V10H5.7v4.5H1.5z" strokeLinejoin="round" /></svg>
          </Link>
        </div>

        {/* Logo */}
        <Link href="/" className="relative block mx-auto mt-[16px] w-[118px] h-[14px] md:w-[128px] md:h-[16px]" aria-label="Bose — ke beranda">
          <Image src="/bose-logo.png" alt="Bose" fill sizes="128px" className="object-contain brightness-0" priority />
        </Link>

        <h1 className="mt-[49px] md:mt-[50px] text-[22px] md:text-[23px] font-bold leading-[32px] md:leading-[34px]">{isJoin ? 'Daftar' : 'Masuk'}</h1>
        <p className="mt-[5px] text-[14px] md:text-[15px] leading-[1.4]">
          Malas mengisi email dan password?<br />
          {isJoin ? 'Daftar 1 klik dengan akun Google Anda.' : 'Masuk 1 klik dengan akun Google Anda.'}
        </p>

        <button type="button" onClick={handleGoogle} disabled={loading}
          className="relative mt-[15px] w-full h-[54px] rounded-[10px] bg-[#181818] text-white text-[16px] md:text-[17px] font-medium disabled:opacity-60">
          <span className="absolute left-[16px] top-1/2 -translate-y-1/2 w-[28px] h-[28px] rounded-full bg-white flex items-center justify-center"><GoogleMark /></span>
          {isJoin ? 'Daftar dengan Google' : 'Lanjutkan dengan Google'}
        </button>

        {banner?.url && (
          banner.link
            ? <Link href={banner.link} className="block mt-[24px]"><img src={banner.url} alt={banner.alt || ''} className="block w-full aspect-square object-cover" /></Link>
            : <img src={banner.url} alt={banner.alt || ''} className="block mt-[24px] w-full aspect-square object-cover" />
        )}

        <div className="relative mt-[30px] border-t border-[#f5f5f5] pt-[34px]">
          <span className="absolute left-1/2 -translate-x-1/2 -top-[9px] bg-white px-[10px] text-[12px] leading-[18px] text-[#aaa]">atau</span>

          {isJoin ? (
            <Link href={loginHref} className={`${grayBtn} flex items-center justify-center`}>Sudah punya akun? Masuk</Link>
          ) : (
            <>
              {!orderFlow && (
                <ul className="flex h-[40px] p-[3px] rounded-[20px] bg-[#f6f7f9] mb-[15px]" role="tablist">
                  {([['member', 'Sudah punya akun?'], ['guest', 'Lacak pesanan tamu']] as const).map(([k, label]) => (
                    <li key={k} className="flex-1">
                      <button type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                        className={`w-full h-[34px] rounded-[17px] text-[15px] leading-[32px] ${tab === k ? 'bg-[#222] text-white' : 'bg-[#f6f7f9] text-[#888]'}`}>
                        {label}
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {tab === 'member' || orderFlow ? (
                <form onSubmit={handleEmail} noValidate>
                  <input type="email" autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
                  <div className="relative mt-[10px]">
                    <input type={showPw ? 'text' : 'password'} autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${input} pr-[34px]`} />
                    <button type="button" onClick={() => setShowPw((v) => !v)} aria-label={showPw ? 'Sembunyikan password' : 'Tampilkan password'}
                      className="absolute right-0 top-1/2 -translate-y-1/2 w-[30px] h-[30px] flex items-center justify-center text-[#bbb] hover:text-[#222]">
                      {showPw
                        ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
                        : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 10c2.4 3.2 5.8 5 10 5s7.6-1.8 10-5M5 13.2 3.5 15.5M9 14.7l-.6 2.6M15 14.7l.6 2.6M19 13.2l1.5 2.3" /></svg>}
                    </button>
                  </div>
                  <label className="mt-[15px] flex items-center gap-[5px] w-max cursor-pointer select-none text-[14px]">
                    <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="sr-only peer" />
                    <span className="w-[24px] h-[24px] rounded-full flex items-center justify-center bg-[#e5e5e5] peer-checked:bg-[#222] peer-focus-visible:ring-2 peer-focus-visible:ring-[#222]/30">
                      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#fff" strokeWidth="1.6"><path d="M2.5 6.2 5 8.5 9.5 3.5" /></svg>
                    </span>
                    Ingat saya
                  </label>
                  <button type="submit" disabled={loading} className={`${grayBtn} mt-[22px]`}>{loading ? 'Memproses…' : 'Masuk dengan email'}</button>
                  {orderFlow && (
                    <Link href={target} className="mt-[10px] w-full h-[54px] rounded-[10px] bg-white border border-[#e5e5e5] text-[16px] font-medium text-[#222] flex items-center justify-center">
                      Beli tanpa akun
                    </Link>
                  )}
                  <div className="mt-[16px] flex items-center justify-between text-[14px] leading-[20px]">
                    <button type="button" onClick={handleForgot} disabled={loading} className="text-[#888]">Lupa password?</button>
                    <Link href={joinHref} className="text-[#222] pl-[10px]">Daftar</Link>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleGuestTrack} noValidate>
                  <input type="text" placeholder="Nomor pesanan (contoh: BOSE-ORDER-…)" value={orderId} onChange={(e) => setOrderId(e.target.value)} className={input} />
                  <input type="email" autoComplete="email" placeholder="Email yang dipakai saat checkout" value={orderEmail} onChange={(e) => setOrderEmail(e.target.value)} className={input} />
                  <button type="submit" className={`${grayBtn} mt-[10px]`}>Lacak pesanan tamu</button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
