"use client";

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Header from '../../components/Header';
import Footer from '../../components/Footer';
import Link from '@/components/AppLink';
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

  // Gaya tombol/kotak mengikuti storefront gaya bose.co.kr (kotak siku, tombol 46px, tanpa huruf kapital).
  const btnDark = 'h-[46px] px-[28px] inline-flex items-center justify-center gap-[8px] bg-[#181818] text-white text-[14px] font-semibold hover:bg-black transition-colors';
  const btnLight = 'h-[46px] px-[28px] inline-flex items-center justify-center gap-[8px] border border-[#181818] text-[#181818] text-[14px] font-semibold hover:bg-[#f5f5f5] transition-colors';
  const wrap = 'flex-1 flex flex-col items-center px-[15px] pt-[56px] md:pt-[90px] pb-[70px] md:pb-[110px]';
  const h1 = 'text-[24px] leading-[1.3] md:text-[30px] font-bold text-[#181818] text-center';
  const lead = 'mt-[12px] text-[14px] md:text-[15px] leading-[1.8] text-[#6c737c] text-center max-w-[520px]';

  // ORDER ID BOX — dipakai di semua state
  const orderIdBox = order_id && (
    <div className="mt-[28px] bg-[#f5f5f5] p-[20px] w-full max-w-[460px]">
      <p className="text-[12px] font-semibold text-[#6c737c]">Nomor pesanan</p>
      <div className="mt-[6px] flex items-center gap-[12px]">
        <span className="font-mono font-bold text-[15px] text-[#181818] flex-1 break-all">{order_id}</span>
        <button onClick={handleCopyOrderId} title="Salin nomor pesanan" aria-label="Salin nomor pesanan" className="shrink-0 p-[8px] border border-[#d0d0d0] text-[#555] hover:text-black hover:border-[#181818] transition-colors">
          {copied ? <Check size={15} className="text-green-600" /> : <Copy size={15} />}
        </button>
      </div>
      <p className="mt-[8px] text-[12px] text-[#6c737c]">Simpan nomor ini untuk melacak pesanan kapan saja.</p>
    </div>
  );

  // ── PENDING — popup ditutup / belum bayar ──────────────────────────────────
  if (isPending) {
    return (
      <div className={wrap}>
        <Clock size={56} strokeWidth={1.4} className="text-amber-500 mb-[20px]" />
        <h1 className={h1}>Pembayaran Belum Selesai</h1>
        <p className={lead}>Kamu menutup halaman pembayaran sebelum menyelesaikan transaksi. Pesananmu belum dikonfirmasi.</p>
        {orderIdBox}
        <div className="mt-[20px] border border-[#e8e8e8] p-[20px] w-full max-w-[460px]">
          <h2 className="text-[15px] font-semibold text-[#181818]">Apa yang bisa kamu lakukan?</h2>
          <ul className="mt-[10px] text-[14px] leading-[1.8] text-[#555] space-y-[4px]">
            <li className="flex gap-[8px]"><span>•</span>Kembali ke keranjang dan coba bayar ulang</li>
            <li className="flex gap-[8px]"><span>•</span>Jika sudah transfer tapi belum terkonfirmasi, tunggu beberapa menit</li>
            <li className="flex gap-[8px]"><span>•</span><span>Hubungi kami jika butuh bantuan (<Link href="/contact-us" className="underline">Hubungi Kami</Link>)</span></li>
          </ul>
        </div>
        <div className="mt-[32px] flex flex-col sm:flex-row gap-[10px] justify-center w-full max-w-[460px]">
          <Link href="/cart" className={btnDark}>Kembali ke Keranjang</Link>
          <Link href="/" className={btnLight}>Ke Beranda</Link>
        </div>
      </div>
    );
  }

  // ── FAILED / CANCELLED ────────────────────────────────────────────────────
  if (isFailed) {
    return (
      <div className={wrap}>
        <XCircle size={56} strokeWidth={1.4} className="text-[#d30230] mb-[20px]" />
        <h1 className={h1}>Pembayaran Gagal</h1>
        <p className={lead}>Transaksi dibatalkan atau ditolak. Tidak ada yang dikenakan biaya.</p>
        {orderIdBox}
        <div className="mt-[32px] flex flex-col sm:flex-row gap-[10px] justify-center w-full max-w-[460px]">
          <Link href="/cart" className={btnDark}>Coba Lagi</Link>
          <Link href="/" className={btnLight}>Ke Beranda</Link>
        </div>
      </div>
    );
  }

  // ── SUCCESS (settlement / capture) ────────────────────────────────────────
  return (
    <div className={wrap}>
      <CheckCircle size={56} strokeWidth={1.4} className="text-[#181818] mb-[20px]" />
      <h1 className={h1}>Pesanan Berhasil!</h1>
      <p className={lead}>
        {isUpdating ? 'Sedang memverifikasi status pembayaran...' : 'Pembayaran berhasil dikonfirmasi. Terima kasih sudah berbelanja di Bose Indonesia.'}
      </p>
      {orderIdBox}
      <div className="mt-[20px] border border-[#e8e8e8] p-[20px] w-full max-w-[460px]">
        <h2 className="text-[15px] font-semibold text-[#181818]">Selanjutnya?</h2>
        <ul className="mt-[10px] text-[14px] leading-[1.8] text-[#555] space-y-[4px]">
          <li className="flex gap-[8px]"><span>•</span>Lacak status pesananmu dari halaman Lacak Pesanan menggunakan nomor pesanan di atas.</li>
          <li className="flex gap-[8px]"><span>•</span>Pengiriman standar biasanya 3–5 hari kerja.</li>
          <li className="flex gap-[8px]"><span>•</span>Struk & invoice dikirim ke email kamu.</li>
        </ul>
      </div>
      <div className="mt-[32px] flex flex-col sm:flex-row flex-wrap gap-[10px] justify-center w-full max-w-[640px]">
        {order_id && (
          <button onClick={() => window.open(`/invoice/${order_id}`, '_blank')} className={btnLight}>
            <Printer size={16} /> Cetak Invoice
          </button>
        )}
        {source === 'pos' ? (
          <Link href="/admin9726/pos" className={btnDark}>Kembali ke Kasir (POS)</Link>
        ) : (
          <>
            {order_id && (
              <Link href={`/track?id=${order_id}`} className={btnDark}>
                <MapPin size={16} /> Lacak Pesanan
              </Link>
            )}
            {isLoggedIn === true ? (
              <Link href="/account" className={btnLight}><Package size={16} /> Lihat Pesanan Saya</Link>
            ) : isLoggedIn === false ? (
              <Link href="/login?redirect=/account" className={btnLight}><UserPlus size={16} /> Buat Akun untuk Riwayat Pesanan</Link>
            ) : null}
            <Link href="/" className={btnLight}>Lanjut Belanja</Link>
          </>
        )}
      </div>
    </div>
  );
}

// WAJIB: Di Next.js App Router, komponen yang pakai useSearchParams harus dibungkus Suspense
export default function SuccessPage() {
  return (
    <main className="kr-ui min-h-screen bg-white text-[#181818] flex flex-col">
      <Header navData={null} />
      <Suspense fallback={<div className="flex-1 flex items-center justify-center text-[14px] text-[#6c737c]">Memuat verifikasi pembayaran…</div>}>
        <SuccessContent />
      </Suspense>
      <Footer />
    </main>
  );
}
