"use client";

import { useState } from 'react';
import { auth, googleProvider, db } from '@/lib/firebase';
import { signInWithPopup, signInWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { useRouter } from 'next/navigation';
import { PremiumAlert } from '@/lib/premiumAlert';
import Header from '@/components/Header';
import Footer from '@/components/Footer';

export default function LoginPage() {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const getSafeRedirect = () => {
    const raw = new URLSearchParams(window.location.search).get('redirect');
    return raw?.startsWith('/') ? raw : '/account';
  };

  // Blocks staff/admin accounts from the customer portal. Auth itself already
  // succeeded by the time this runs, so a Firestore read failure here (rules,
  // network) must not be reported back to the user as "wrong password" —
  // fail open and let them in as a customer instead.
  const verifyCustomerRole = async (uid: string) => {
    try {
      const userDoc = await getDoc(doc(db, "users", uid));
      if (userDoc.exists()) {
        const role = userDoc.data().role;
        if (role === 'ADMIN' || role === 'SUPERADMIN') return false;
      }
      return true;
    } catch (error) {
      console.error("Role check failed, defaulting to customer access:", error);
      return true;
    }
  };

  const handleGoogleLogin = async () => {
    setLoading(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const isCustomer = await verifyCustomerRole(result.user.uid);
      if (!isCustomer) {
        await signOut(auth);
        PremiumAlert.fire({ title: 'Akses Ditolak', text: 'Ini adalah portal login untuk Kustomer. Staf dan Admin silakan login melalui portal /admin/login.', icon: 'warning' });
        setLoading(false);
        return;
      }
      router.push(getSafeRedirect());
    } catch (error) {
      console.error("Login Error:", error);
      PremiumAlert.fire({ title: 'Gagal Login', text: 'Terjadi kesalahan saat login menggunakan Google.', icon: 'error' });
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email) return PremiumAlert.fire({ title: 'Email Diperlukan', text: 'Masukkan email kamu di kolom di atas dulu, lalu klik "Lupa Password?" lagi.', icon: 'warning' });
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, email);
      PremiumAlert.fire({ title: 'Terkirim', text: `Link reset password sudah dikirim ke ${email}. Cek folder inbox/spam.`, icon: 'success' });
    } catch (error: any) {
      // auth/user-not-found deliberately shows the same message as success —
      // avoids leaking which emails are registered.
      if (error.code === 'auth/user-not-found' || error.code === 'auth/invalid-email') {
        PremiumAlert.fire({ title: 'Terkirim', text: `Kalau ${email} terdaftar, link reset password sudah dikirim. Cek folder inbox/spam.`, icon: 'success' });
      } else {
        console.error("Reset Password Error:", error);
        PremiumAlert.fire({ title: 'Gagal', text: 'Gagal mengirim email reset password. Coba lagi beberapa saat lagi.', icon: 'error' });
      }
    } finally {
      setLoading(false);
    }
  };

  // Daftar akun baru sekarang cuma lewat Google (handleGoogleLogin) — form ini
  // cuma buat Sign In akun lama yang emang udah punya email/password.
  const handleEmailSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!email || !password) return PremiumAlert.fire({ title: 'Input Kosong', text: 'Masukkan email dan password!', icon: 'warning' });

    setLoading(true);
    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      const isCustomer = await verifyCustomerRole(result.user.uid);
      if (!isCustomer) {
        await signOut(auth);
        PremiumAlert.fire({ title: 'Akses Ditolak', text: 'Ini adalah portal login untuk Kustomer. Staf silakan login melalui portal /admin/login.', icon: 'warning' });
        setLoading(false);
        return;
      }
      router.push(getSafeRedirect());
    } catch (error: any) {
      console.error("Auth Error:", error);
      const msg =
        error.code === 'auth/invalid-email' ? 'Format email tidak valid.' :
        error.code === 'auth/user-not-found' ? 'Akun dengan email ini tidak ditemukan.' :
        error.code === 'auth/wrong-password' ? 'Password salah. Lupa password? Klik link di bawah.' :
        error.code === 'auth/invalid-credential' ? 'Email atau password salah. Lupa password? Klik link di bawah.' :
        error.code === 'auth/user-disabled' ? 'Akun ini dinonaktifkan. Hubungi customer service kami.' :
        error.code === 'auth/too-many-requests' ? 'Terlalu banyak percobaan gagal. Coba lagi beberapa saat lagi, atau reset password kamu.' :
        'Terjadi kesalahan. Coba lagi beberapa saat lagi.';
      PremiumAlert.fire({ title: 'Gagal Login', text: msg, icon: 'error' });
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col font-sans">
      <Header navData={null} />

      <main className="flex-grow flex items-center justify-center py-20 px-6">
        <div className="w-full max-w-[420px] text-[#131317]">
          
          <h1 className="text-[48px] font-black tracking-tighter uppercase leading-[0.9] mb-4">
            {isLogin ? "Sign In" : "Join Us"}
          </h1>
          <p className="text-[15px] font-medium text-gray-500 mb-12">
            {isLogin ? "Welcome back to the world of sound." : "Experience sound like never before with My Bose."}
          </p>

          <button
            onClick={handleGoogleLogin}
            disabled={loading}
            className="w-full flex items-center justify-center gap-4 border-2 border-gray-100 py-4 px-6 hover:border-black transition-all duration-300 font-bold text-[13px] tracking-widest uppercase mb-8 disabled:opacity-50"
          >
            <img src="https://www.google.com/favicon.ico" className="w-4 h-4" alt="G" />
            Continue with Google
          </button>

          {isLogin ? (
            <>
              <div className="relative flex items-center justify-center mb-10">
                <div className="w-full border-t border-gray-100"></div>
                <span className="absolute bg-white px-4 text-[11px] font-bold text-gray-400 uppercase tracking-[0.2em]">or</span>
              </div>

              <form className="space-y-6" onSubmit={handleEmailSubmit}>
                <div className="group">
                  <label className="text-[11px] font-bold uppercase tracking-widest text-gray-400 group-focus-within:text-black transition-colors">Email Address</label>
                  <input
                    type="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    className="w-full border-b-2 border-gray-100 py-3 focus:border-black outline-none transition-colors text-[16px] font-medium"
                  />
                </div>
                <div className="group">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold uppercase tracking-widest text-gray-400 group-focus-within:text-black transition-colors">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      disabled={loading}
                      className="text-[11px] font-bold text-gray-400 hover:text-black underline underline-offset-2 transition-colors disabled:opacity-50"
                    >
                      Lupa Password?
                    </button>
                  </div>
                  <input
                    type="password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    className="w-full border-b-2 border-gray-100 py-3 focus:border-black outline-none transition-colors text-[16px] font-medium"
                  />
                </div>

                <button disabled={loading} className="w-full bg-[#131317] text-white py-4 font-bold text-[13px] tracking-[0.3em] uppercase hover:bg-black transition-all active:scale-[0.98] shadow-xl disabled:opacity-50">
                  {loading ? "Processing..." : "Sign In"}
                </button>
              </form>
            </>
          ) : (
            <p className="text-center text-[13px] text-gray-400 font-medium leading-relaxed px-4">
              Daftar akun baru cukup satu klik pakai akun Google kamu — nggak perlu bikin password baru.
            </p>
          )}

          <div className="mt-12 text-center border-t border-gray-100 pt-8">
            <p className="text-[14px] text-gray-500 font-medium">
              {isLogin ? "New to Bose?" : "Already have an account?"}
              <button
                onClick={() => { setIsLogin(!isLogin); setEmail(''); setPassword(''); }}
                className="ml-2 text-black font-bold underline underline-offset-4 hover:text-gray-500 transition-colors"
              >
                {isLogin ? "Create an Account" : "Sign In Now"}
              </button>
            </p>
          </div>

        </div>
      </main>

      <Footer />
    </div>
  );
}