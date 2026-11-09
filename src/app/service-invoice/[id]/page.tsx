"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { doc, getDoc, collection, getDocs } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useParams, useSearchParams } from 'next/navigation';
import ServiceInvoiceView from '@/components/ServiceInvoiceView';
import { ensureSession, grantTicketAccess } from '@/lib/ticketAccess';
import { Printer, X } from 'lucide-react';

const STAFF_ROLES = ['SUPERADMIN', 'ADMIN', 'AFTER_SALES', 'TECH'];

export default function ServiceInvoicePage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const [ticket, setTicket] = useState<any>(null);
  const [storeName, setStoreName] = useState<string>('');
  const [invoiceNumber, setInvoiceNumber] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    if (!params?.id) return;
    const pin = searchParams.get('pin');

    const unsubscribe = onAuthStateChanged(auth, async (authUser) => {
      // Tiket bukan dokumen publik lagi — pembuka link ?pin= (biasanya tanpa login)
      // dibikinin sesi anonymous dulu, callback ini kepanggil lagi begitu sesinya siap.
      if (!authUser && pin) {
        ensureSession().catch(() => setLoading(false));
        return;
      }
      try {
        if (pin) await grantTicketAccess([params.id as string], pin);
        const snap = await getDoc(doc(db, "tickets", params.id as string));
        if (!snap.exists()) return;
        const data = { id: snap.id, ...snap.data() as any };

        // Tiga jalur akses: PIN tracking yang bener, pemilik tiket yang login,
        // atau staff. Tanpa salah satu ini, data pelanggan (nama/email/telepon/
        // biaya) nggak boleh kebuka cuma modal nebak ID tiket di URL.
        let ok = !!(pin && data.trackingPin && pin === data.trackingPin);
        if (!ok && authUser && !authUser.isAnonymous) {
          if (authUser.uid === data.userId) {
            ok = true;
          } else {
            const userSnap = await getDoc(doc(db, "users", authUser.uid));
            const role = userSnap.exists() ? userSnap.data().role : null;
            if (role && STAFF_ROLES.includes(role)) ok = true;
          }
        }

        if (ok) {
          setTicket(data);
          setInvoiceNumber(data.invoiceNumber || null);

          // Nomor invoice dibuat server-side (bulan selesai, bukan bulan masuk) —
          // sekali aja, cetak ulang dapat nomor yang sama. Ditunggu dulu sebelum
          // setAuthorized biar dialog print nggak kebuka duluan tanpa nomornya.
          if (!data.invoiceNumber) {
            try {
              const headers: Record<string, string> = { 'Content-Type': 'application/json' };
              if (authUser && !authUser.isAnonymous) headers.Authorization = `Bearer ${await authUser.getIdToken()}`;
              const res = await fetch('/api/service/invoice-number', {
                method: 'POST',
                headers,
                body: JSON.stringify({ ticketId: data.id, ...(pin ? { pin } : {}) }),
              });
              if (res.ok) {
                const json = await res.json();
                setInvoiceNumber(json.numbers?.[data.id] || null);
              }
            } catch (e) {
              console.warn('Gagal membuat nomor invoice:', e);
            }
          }

          setAuthorized(true);

          if (data.location) {
            try {
              const storesSnap = await getDocs(collection(db, 'stores'));
              const store = storesSnap.docs.map(d => ({ id: d.id, ...d.data() as any })).find(s => s.id === data.location);
              setStoreName(store?.name || data.location);
            } catch {
              setStoreName(data.location);
            }
          }
        }
      } catch (error) {
        console.error("Gagal memuat invoice:", error);
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [params?.id]);

  useEffect(() => {
    if (authorized) setTimeout(() => window.print(), 800);
  }, [authorized]);

  if (loading) return <div className="min-h-screen flex items-center justify-center text-xs text-[#86868b] animate-pulse">Memuat invoice…</div>;
  if (!authorized || !ticket) return <div className="min-h-screen flex items-center justify-center p-10 text-center text-sm text-[#86868b]">Akses ditolak — tautan tidak valid atau sudah kedaluwarsa.</div>;

  return (
    <div className="min-h-screen bg-[#f5f5f7] p-4 sm:p-8 flex justify-center print:p-0 print:bg-white font-sans">
      <div className="fixed top-4 right-4 sm:top-6 sm:right-6 flex items-center gap-2 print:hidden z-10">
        <button onClick={() => window.print()} className="bg-[#1d1d1f] text-white hover:bg-black px-4 h-9 rounded-full text-xs font-medium shadow-[0_4px_16px_rgba(0,0,0,0.15)] transition-colors flex items-center gap-1.5">
          <Printer size={14} /> <span className="hidden sm:inline">Print</span>
        </button>
        <button onClick={() => window.close()} aria-label="Tutup" className="bg-white text-[#1d1d1f] hover:bg-[#e8e8ed] w-9 h-9 rounded-full flex items-center justify-center shadow-[0_4px_16px_rgba(0,0,0,0.08)] transition-colors">
          <X size={16} />
        </button>
      </div>

      <ServiceInvoiceView ticket={ticket} storeName={storeName} invoiceNumber={invoiceNumber} />
    </div>
  );
}
