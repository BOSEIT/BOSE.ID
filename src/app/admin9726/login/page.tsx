"use client";

import { useState, useEffect } from 'react';
import { auth, db } from '@/lib/firebase';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { doc, getDoc } from 'firebase/firestore';
import { Lock } from 'lucide-react';

const STAFF_ROLES = ['SUPERADMIN', 'ADMIN', 'AFTER_SALES', 'TECH', 'SALES', 'CASHIER'];

export default function AdminLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  // Pesan bila dilempar balik dari area admin (akses ditolak / gagal verifikasi).
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get('denied');
    if (d === 'error') setError('Gagal memverifikasi akun. Periksa koneksi lalu coba lagi.');
    else if (d) setError('Akun ini tidak punya akses admin, atau belum disetujui Superadmin.');
  }, []);

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const userCred = await signInWithEmailAndPassword(auth, email, password);

      const userDoc = await getDoc(doc(db, "users", userCred.user.uid));
      if (!userDoc.exists()) {
         await signOut(auth);
         setError("Data user tidak ditemukan di database!");
         setLoading(false);
         return;
      }

      const userData = userDoc.data();

      if (!STAFF_ROLES.includes(userData.role)) {
        await signOut(auth);
        setError("Anda tidak memiliki akses admin.");
        setLoading(false);
        return;
      }

      if (userData.isApproved === false) {
        await signOut(auth);
        setError("Akun Anda berstatus PENDING. Menunggu persetujuan Superadmin.");
        setLoading(false);
        return;
      }

      router.push('/admin9726'); // Beranda menyesuaikan menu dengan hak akses
    } catch {
      setError('Akses ditolak. Email atau password salah.');
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f4f4f5] px-4 font-sans text-[#131317] relative overflow-hidden">
      <div className="absolute top-[-10%] left-[-10%] w-96 h-96 bg-gray-300/40 rounded-full blur-3xl pointer-events-none"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-96 h-96 bg-gray-200/40 rounded-full blur-3xl pointer-events-none"></div>

      <div className="w-full max-w-[420px] bg-white/60 backdrop-blur-3xl p-10 shadow-[0_20px_60px_rgba(0,0,0,0.05)] border border-white/50 rounded-[32px] relative z-10">
        <div className="flex justify-center mb-6">
          <div className="w-14 h-14 bg-black text-white rounded-2xl flex items-center justify-center shadow-lg">
            <Lock size={22} strokeWidth={2} />
          </div>
        </div>
        <h1 className="text-2xl font-black text-center uppercase tracking-tighter mb-1.5">System Login</h1>
        <p className="text-center text-[12px] font-bold text-gray-500 uppercase tracking-widest mb-8">Masukkan Kredensial Staf Anda.</p>

        {error && (
          <div className="bg-red-50/80 backdrop-blur-md border border-red-200 p-4 rounded-xl mb-6 text-[12px] font-bold text-red-600 flex items-start gap-2 shadow-sm">
            <span className="mt-0.5">⚠️</span> {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-6">
          <div>
            <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block mb-2">Email Address</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-white/50 border border-white focus:bg-white focus:border-gray-300 rounded-xl px-4 py-3 outline-none transition-all text-sm font-bold shadow-inner"
              placeholder="admin@bose.co.id"
              required
            />
          </div>
          <div>
            <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest block mb-2">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-white/50 border border-white focus:bg-white focus:border-gray-300 rounded-xl px-4 py-3 outline-none transition-all text-sm font-bold shadow-inner"
              placeholder="••••••••"
              required
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-[#131317] text-white py-4 font-bold text-[11px] uppercase tracking-[0.2em] rounded-xl hover:bg-black hover:shadow-lg hover:-translate-y-0.5 transition-all disabled:opacity-50 mt-4"
          >
            {loading ? 'Authenticating...' : 'Sign In to Dashboard'}
          </button>
        </form>
      </div>
    </div>
  );
}
