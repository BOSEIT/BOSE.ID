"use client";

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';

// Pendaftaran admin terbuka (siapa saja bisa bikin akun ADMIN pending) sudah dimatikan —
// ini bekas celah yang diprobe (HBTEST, 24-25 Des 2026). Akun staf sekarang CUMA dibuat
// Superadmin dari halaman Staff ("Tambah Staf Baru"), lewat /api/admin/staff/create.
export default function AdminRegisterRetired() {
  const router = useRouter();

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        router.replace('/admin9726/login');
        return;
      }
      const snap = await getDoc(doc(db, 'users', user.uid));
      const role = snap.data()?.role;
      router.replace(role === 'SUPERADMIN' ? '/admin9726/customers' : '/admin9726');
    });
    return () => unsub();
  }, [router]);

  return (
    <div className="min-h-screen bg-[#0c0c0e] flex items-center justify-center text-sm font-bold uppercase tracking-[0.2em] text-[#3a3a42]">
      Mengalihkan...
    </div>
  );
}
