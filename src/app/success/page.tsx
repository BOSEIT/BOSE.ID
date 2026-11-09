"use client";

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Header from '../../components/Header';
import Link from 'next/link';
import { CheckCircle, Clock, XCircle, Printer, Copy, Check, Package, UserPlus, MapPin } from 'lucide-react';
import { db, auth } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, query, where, getDocs } from 'firebase/firestore';

function SuccessContent() {
  const searchParams = useSearchParams();
  const order_id = searchParams.get('order_id');
  const transaction_status = searchParams.get('transaction_status');
  const source = searchParams.get('source'); // Deteksi jika dari POS Admin

  const [isUpdating, setIsUpdating] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState<boolean | null>(null); // null = belum tahu
  const [copied, setCopied] = useState(false);

  // Deteksi login state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setIsLoggedIn(!!user);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    // FAIL-SAFE: Jika webhook Midtrans gagal, halaman ini akan MEMAKSA update Firebase ke PAID
    if (order_id && (transaction_status === 'settlement' || transaction_status === 'capture')) {
      forceUpdatePaid(order_id);
    } else {
      setIsUpdating(false);
    }
  }, [order_id, transaction_status]);

  const forceUpdatePaid = async (orderId: string) => {
    try {
      const res = await fetch('/api/verify-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId }),
      });
      const data = await res.json();

      if (data.isPaid) {
        // GA4 purchase event
        try {
          const q = query(collection(db, "orders"), where("orderId", "==", orderId));
          const snapshot = await getDocs(q);
          if (!snapshot.empty) {
            const orderSnap = snapshot.docs[0].data() as any;
            if (typeof window !== 'undefined' && (window as any).gtag) {
              (window as any).gtag('event', 'purchase', {
                transaction_id: orderId,
                currency: 'IDR',
                value: orderSnap.totalAmount || 0,
                shipping: orderSnap.shippingCost || 0,
                tax: orderSnap.taxAmount || 0,
                coupon: orderSnap.promoCode || undefined,
                items: (orderSnap.items || []).map((item: any, idx: number) => ({
                  item_id: item.id,
                  item_name: item.name,
                  item_variant: item.color || undefined,
                  price: item.price,
                  quantity: item.quantity,
                  index: idx,
                })),
              });
            }
          }
        } catch {}
      }
    } catch (error) {
      console.error("Gagal verifikasi pembayaran", error);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleCopyOrderId = () => {
    if (!order_id) return;
    navigator.clipboard.writeText(order_id).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const isPending = transaction_status === 'pending';
  const isFailed  = transaction_status === 'cancel' || transaction_status === 'deny' || transaction_status === 'failure' || transaction_status === 'expire';

  // ORDER ID BOX — dipakai di semua state
  const orderIdBox = order_id && (
    <div className="bg-gray-50 border border-gray-200 rounded-2xl p-5 w-full max-w-md mb-6">
      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Order ID</p>
      <div className="flex items-center gap-3">
        <span className="font-mono font-black text-base text-[#131317] tracking-wider flex-1 break-all">{order_id}</span>
        <button onClick={handleCopyOrderId} title="Salin Order ID" className="shrink-0 p-2 rounded-lg border border-gray-300 hover:bg-gray-100 transition-colors text-gray-600 hover:text-black">
          {copied ? <Check size={15} className="text-green-600" /> : <Copy size={15} />}
        </button>
      </div>
      <p className="text-[11px] text-gray-500 mt-2">Simpan kode ini untuk melacak pesanan kapan saja.</p>
    </div>
  );

  // ── PENDING — popup ditutup / belum bayar ──────────────────────────────────
  if (isPending) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-4 pt-[120px] pb-20 animate-in fade-in duration-500">
        <Clock size={80} className="text-amber-500 mb-8" />
        <h1 className="text-4xl md:text-5xl font-black tracking-tight mb-4 text-center">Pembayaran Belum Selesai</h1>
        <p className="text-lg text-gray-600 mb-8 text-center max-w-lg">
          Kamu menutup halaman pembayaran sebelum menyelesaikan transaksi. Pesananmu belum dikonfirmasi.
        </p>
        {orderIdBox}
        <div className="bg-amber-50 border border-amber-200 p-6 rounded-2xl w-full max-w-md mb-10">
          <h2 className="text-base font-bold mb-3 text-amber-800">Apa yang bisa kamu lakukan?</h2>
          <ul className="text-amber-700 space-y-2 text-[14px]">
            <li className="flex gap-2"><span>•</span>Kembali ke keranjang dan coba bayar ulang</li>
            <li className="flex gap-2"><span>•</span>Jika sudah transfer tapi belum terkonfirmasi, tunggu beberapa menit</li>
            <li className="flex gap-2"><span>•</span>Hubungi kami jika butuh bantuan</li>
          </ul>
        </div>
        <div className="flex flex-col sm:flex-row gap-4 justify-center w-full max-w-xl">
          <Link href="/cart" className="bg-[#191919] text-white py-4 px-8 rounded-none font-bold hover:bg-black transition-all text-sm uppercase tracking-widest text-center">
            Kembali ke Keranjang
          </Link>
          <Link href="/" className="bg-white border border-gray-300 text-black py-4 px-8 rounded-none font-bold hover:bg-gray-50 transition-all text-sm uppercase tracking-widest text-center">
            Ke Beranda
          </Link>
        </div>
      </div>
    );
  }

  // ── FAILED / CANCELLED ────────────────────────────────────────────────────
  if (isFailed) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center px-4 pt-[120px] pb-20 animate-in fade-in duration-500">
        <XCircle size={80} className="text-red-500 mb-8" />
        <h1 className="text-4xl md:text-5xl font-black tracking-tight mb-4 text-center">Pembayaran Gagal</h1>
        <p className="text-lg text-gray-600 mb-8 text-center max-w-lg">
          Transaksi dibatalkan atau ditolak. Tidak ada yang dikenakan biaya.
        </p>
        {orderIdBox}
        <div className="flex flex-col sm:flex-row gap-4 justify-center w-full max-w-xl">
          <Link href="/cart" className="bg-[#191919] text-white py-4 px-8 rounded-none font-bold hover:bg-black transition-all text-sm uppercase tracking-widest text-center">
            Coba Lagi
          </Link>
          <Link href="/" className="bg-white border border-gray-300 text-black py-4 px-8 rounded-none font-bold hover:bg-gray-50 transition-all text-sm uppercase tracking-widest text-center">
            Ke Beranda
          </Link>
        </div>
      </div>
    );
  }

  // ── SUCCESS (settlement / capture) ────────────────────────────────────────
  return (
    <div className="flex-1 flex flex-col items-center justify-center px-4 pt-[120px] pb-20 animate-in fade-in duration-500">
      <CheckCircle size={80} className="text-green-600 mb-8" />
      <h1 className="text-4xl md:text-5xl font-black tracking-tight mb-4 text-center">Pesanan Berhasil!</h1>
      <p className="text-lg text-gray-600 mb-8 text-center max-w-lg">
        {isUpdating ? "Sedang memverifikasi status pembayaran..." : "Pembayaran berhasil dikonfirmasi. Terima kasih sudah berbelanja di Bose Indonesia."}
      </p>
      {orderIdBox}
      <div className="bg-[#f3f3f3] p-8 rounded-2xl w-full max-w-md mb-10">
        <h2 className="text-xl font-bold mb-4">Selanjutnya?</h2>
        <ul className="text-gray-700 space-y-3 text-[15px]">
          <li className="flex gap-3"><span className="font-bold">•</span>Lacak status pesananmu dari halaman Track Order menggunakan Order ID di atas.</li>
          <li className="flex gap-3"><span className="font-bold">•</span>Pengiriman standar biasanya 3–5 hari kerja.</li>
          <li className="flex gap-3"><span className="font-bold">•</span>Struk & invoice dikirim ke email kamu.</li>
        </ul>
      </div>
      <div className="flex flex-col sm:flex-row gap-4 justify-center w-full max-w-3xl">
        {order_id && (
          <button onClick={() => window.open(`/invoice/${order_id}`, '_blank')} className="bg-white border border-gray-300 text-black py-4 px-8 rounded-none font-bold hover:bg-gray-50 transition-all text-sm uppercase tracking-widest flex items-center justify-center gap-2">
            <Printer size={18} /> Print Invoice
          </button>
        )}
        {source === 'pos' ? (
          <Link href="/admin/pos" className="bg-[#191919] text-white py-4 px-8 rounded-none font-bold hover:bg-black transition-all text-sm uppercase tracking-widest text-center">
            Kembali ke Kasir (POS)
          </Link>
        ) : (
          <>
            {order_id && (
              <Link href={`/track?id=${order_id}`} className="bg-[#191919] text-white py-4 px-8 rounded-none font-bold hover:bg-black transition-all text-sm uppercase tracking-widest text-center flex items-center justify-center gap-2">
                <MapPin size={16} /> Lacak Pesanan
              </Link>
            )}
            {isLoggedIn === true ? (
              <Link href="/account" className="bg-white border border-gray-300 text-black py-4 px-8 rounded-none font-bold hover:bg-gray-50 transition-all text-sm uppercase tracking-widest text-center flex items-center justify-center gap-2">
                <Package size={16} /> Lihat Pesanan Saya
              </Link>
            ) : isLoggedIn === false ? (
              <Link href="/login?redirect=/account" className="bg-white border border-gray-300 text-black py-4 px-8 rounded-none font-bold hover:bg-gray-50 transition-all text-sm uppercase tracking-widest text-center flex items-center justify-center gap-2">
                <UserPlus size={16} /> Buat Akun untuk Riwayat Pesanan
              </Link>
            ) : null}
            <Link href="/" className="bg-white border border-gray-300 text-black py-4 px-8 rounded-none font-bold hover:bg-gray-50 transition-all text-sm uppercase tracking-widest text-center">
              Lanjut Belanja
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

// WAJIB: Di Next.js App Router, komponen yang pakai useSearchParams harus dibungkus Suspense
export default function SuccessPage() {
  return (
    <main className="min-h-screen bg-white text-[#191919] font-sans flex flex-col">
      <Header navData={null} />
      <Suspense fallback={<div className="flex-1 flex items-center justify-center font-bold">Loading payment verification...</div>}>
        <SuccessContent />
      </Suspense>
    </main>
  );
}
