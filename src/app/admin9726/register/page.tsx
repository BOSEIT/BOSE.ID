"use client";

import { useState, useEffect } from 'react';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { useRouter } from 'next/navigation';
import { auth, db } from '@/lib/firebase';
import { createUserWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth';
import { doc, setDoc, getDocs, collection } from 'firebase/firestore';

export default function AdminRegister() {
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
    storeId: '',
  });
  const [storesList, setStoresList] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const router = useRouter();

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async () => {
      setAuthChecked(true);
      const snap = await getDocs(collection(db, "stores"));
      setStoresList(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, []);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.storeId) {
      PremiumAlert.fire({ title: 'Pilih Penempatan', text: 'Pilih penempatan toko terlebih dahulu!', icon: 'warning' });
      return;
    }
    setLoading(true);
    let uid: string | null = null;
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, formData.email, formData.password);
      uid = userCredential.user.uid;
      const generatedPin = Math.floor(10000 + Math.random() * 90000).toString();
      await setDoc(doc(db, "users", uid), {
        uid,
        fullName: formData.fullName,
        email: formData.email,
        posPin: generatedPin,
        role: 'ADMIN',
        storeId: formData.storeId,
        isApproved: false,
        createdAt: new Date().toISOString(),
      });
      await PremiumAlert.fire({
        title: 'Akun Dibuat!',
        html: `Akun staf berstatus <b>Pending</b> — menunggu persetujuan SUPERADMIN sebelum bisa login.<br><br><b>PIN RETAIL POS: <span style="font-size:1.4em;letter-spacing:0.2em;background:#f4f4f5;padding:2px 8px;border-radius:4px">${generatedPin}</span></b><br><br>Simpan PIN ini sekarang.`,
        icon: 'success',
      });
      // Akun masih PENDING: akhiri sesi dulu, jangan dibawa masuk ke dashboard.
      await signOut(auth);
      router.push('/admin9726/login');
    } catch (error: any) {
      const msg =
        error.code === 'auth/email-already-in-use' ? 'Email ini sudah terdaftar.' :
        error.code === 'auth/weak-password' ? 'Password minimal 6 karakter.' :
        error.code === 'auth/invalid-email' ? 'Format email tidak valid.' :
        'Gagal membuat akun. Coba lagi.';
      PremiumAlert.fire({ title: 'Pendaftaran Gagal', text: msg, icon: 'error' });
    } finally {
      setLoading(false);
    }
  };

  if (!authChecked) return (
    <div className="min-h-screen bg-[#0c0c0e] flex items-center justify-center text-sm font-bold uppercase tracking-[0.2em] text-[#3a3a42] animate-pulse">
      Memuat...
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4 text-[#131317]">
      <div className="bg-white p-8 rounded-xl border border-gray-200 shadow-sm w-full max-w-lg">
        <h1 className="text-2xl font-black uppercase tracking-tight mb-2">Setup Admin Account</h1>
        <p className="text-xs text-gray-400 font-medium mb-8">Pendaftaran staf untuk otoritas operasional cabang.</p>
        
        <form onSubmit={handleRegister} className="space-y-5 text-sm">
          <div className="flex flex-col gap-1.5">
            <label className="font-bold uppercase text-[10px] text-gray-400 tracking-wider">Nama Lengkap Penanggung Jawab</label>
            <input type="text" required className="border p-3 rounded-lg outline-none focus:border-black" placeholder="Misal: Fahrezy" onChange={e => setFormData({...formData, fullName: e.target.value})} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="font-bold uppercase text-[10px] text-gray-400 tracking-wider">Email Akses</label>
              <input type="email" required className="border p-3 rounded-lg outline-none focus:border-black" placeholder="admin@toko.com" onChange={e => setFormData({...formData, email: e.target.value})} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="font-bold uppercase text-[10px] text-gray-400 tracking-wider">Password</label>
              <input type="password" required className="border p-3 rounded-lg outline-none focus:border-black" placeholder="******" onChange={e => setFormData({...formData, password: e.target.value})} />
            </div>
          </div>

          <div className="border-t border-dashed my-6 pt-4">
            <h3 className="font-bold text-xs uppercase tracking-wider text-gray-400 mb-4">Informasi Penempatan</h3>
            
            <div className="flex flex-col gap-1.5 mb-4">
              <label className="font-bold uppercase text-[10px] text-gray-400 tracking-wider">Penempatan Staf (Gudang / Cabang)</label>
              
              <select 
                value={formData.storeId} 
                onChange={(e) => setFormData({...formData, storeId: e.target.value})} 
                required 
                className="w-full border p-3 rounded-lg outline-none focus:border-black bg-white cursor-pointer font-medium text-sm"
              >
                <option value="">-- Pilih Penempatan Operasional --</option>
                
                {/* [+] Opsi Darurat / Bypass: Jika Koleksi 'stores' di Firestore Masih Kosong */}
                {storesList.length === 0 && (
                  <option value="gudang-utama">🏢 Kantor Pusat / Gudang Utama (Sistem Default)</option>
                )}

                {/* [+] Tampilkan semua data toko tanpa filter type yang ketat */}
                {storesList.length > 0 && storesList.map(store => (
                  <option key={store.id} value={store.id}>
                    {store.name || store.id} {store.type ? `[${store.type}]` : ''}
                  </option>
                ))}
              </select>

              {storesList.length === 0 && (
                <p className="text-[9px] text-red-500 font-bold mt-1">
                  *Data toko kosong. Menggunakan penempatan default. Anda bisa menambah data toko nanti di menu Branch Management.
                </p>
              )}
            </div>
          </div>

          <button type="submit" disabled={loading} className="w-full bg-black text-white p-4 rounded-lg font-bold uppercase tracking-widest text-xs hover:bg-gray-800 transition disabled:bg-gray-300">
            {loading ? 'Memproses...' : 'Daftarkan Staf Cabang'}
          </button>
        </form>
      </div>
    </div>
  );
}