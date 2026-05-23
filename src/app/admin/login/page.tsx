"use client";

import { useState } from 'react';
import { auth } from '@/lib/firebase';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { Lock } from 'lucide-react';

export default function AdminLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      await signInWithEmailAndPassword(auth, email, password);
      // Opsional: Cek role user disini (misal apakah dia benar-benar admin)
      router.push('/admin/orders'); 
    } catch (err: any) {
      setError('Akses ditolak. Email atau password salah.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f4f4f5] px-4">
      <div className="w-full max-w-[400px] bg-white p-10 shadow-xl border border-gray-100 rounded-lg">
        <div className="flex justify-center mb-6">
          <div className="w-12 h-12 bg-black text-white rounded-full flex items-center justify-center">
            <Lock size={20} />
          </div>
        </div>
        <h1 className="text-2xl font-black text-center uppercase tracking-tighter mb-2">System Login</h1>
        <p className="text-center text-sm text-gray-500 font-medium mb-8">Masukkan kredensial staf Anda.</p>

        {error && (
          <div className="bg-red-50 border-l-4 border-red-500 p-4 mb-6 text-sm font-bold text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-6">
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-gray-500">Email Admin</label>
            <input 
              type="email" 
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full mt-2 border-b-2 border-gray-200 py-2 focus:border-black outline-none transition-colors text-sm font-medium" 
              required
            />
          </div>
          <div>
            <label className="text-[11px] font-bold uppercase tracking-widest text-gray-500">Password</label>
            <input 
              type="password" 
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full mt-2 border-b-2 border-gray-200 py-2 focus:border-black outline-none transition-colors text-sm font-medium" 
              required
            />
          </div>
          <button 
            type="submit" 
            disabled={loading}
            className="w-full bg-[#131317] text-white py-4 font-bold text-[12px] tracking-[0.2em] uppercase hover:bg-black transition-all shadow-md disabled:opacity-50 mt-4 rounded-md"
          >
            {loading ? 'Authenticating...' : 'Sign In to Dashboard'}
          </button>
        </form>
      </div>
    </div>
  );
}