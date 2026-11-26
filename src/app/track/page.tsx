"use client";

import { useState, useEffect } from 'react';

import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { SupportHero, SupportTabs } from '@/components/SupportChrome';
import TrackingTimeline from '@/components/TrackingTimeline';
import { Search, ShieldCheck, Truck, Package, CheckCircle2, AlertCircle, Store, MapPin } from 'lucide-react';

export default function TrackOrderPage() {
  const [searchInput, setSearchInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [autoRun, setAutoRun] = useState(false);

  // Auto-fill dari URL params (?id=xxx&email=xxx)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    const resi = params.get('resi');
    const email = params.get('email');
    if (id) setSearchInput(id);
    else if (resi) setSearchInput(resi);
    if (email) setEmailInput(email);
    // Tamu yang baru checkout di perangkat ini: data verifikasinya diingat, tidak perlu ketik ulang.
    if (id && !email) {
      try {
        const saved = JSON.parse(localStorage.getItem('bose-last-order') || 'null');
        if (saved?.orderId === id && saved?.email) { setEmailInput(saved.email); setAutoRun(true); }
      } catch { /* abaikan */ }
    }
    // Datang dari tab "Lacak pesanan tamu" di halaman masuk → langsung cari.
    if (params.get('auto') === '1' && (id || resi) && email) setAutoRun(true);
  }, []);

  // Cek status login untuk bypass email verification
  useEffect(() => {
    const { auth } = require('@/lib/firebase');
    const { onAuthStateChanged } = require('firebase/auth');
    return onAuthStateChanged(auth, (user: any) => {
      setIsLoggedIn(!!user && !user.isAnonymous);
    });
  }, []);

  const handleTrack = async () => {
    const input = searchInput.trim();
    if (!input) return;

    // Guest harus memasukkan email untuk verifikasi
    if (!isLoggedIn && !emailInput.trim()) {
      setError('Masukkan email atau nomor WhatsApp yang digunakan saat checkout untuk verifikasi.');
      return;
    }

    setLoading(true);
    setError('');
    setOrder(null);

    try {
      // Coba cari by orderId dulu, fallback ke trackingNumber (resi)
      const verify = emailInput.trim();
      const emailParam = !isLoggedIn ? (verify.includes('@') ? `&email=${encodeURIComponent(verify)}` : `&phone=${encodeURIComponent(verify)}`) : '';
      // Pelanggan yang login dikenali lewat token (pemilik pesanan); tamu lewat email pemesan.
      const headers: Record<string, string> = {};
      if (isLoggedIn) {
        const { auth } = require('@/lib/firebase');
        const token = await auth.currentUser?.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      let res = await fetch(`/api/orders/lookup?orderId=${encodeURIComponent(input)}${emailParam}`, { headers });

      // Kalau tidak ketemu by orderId, coba by resi
      if (res.status === 404) {
        res = await fetch(`/api/orders/lookup?resi=${encodeURIComponent(input)}${emailParam}`, { headers });
      }

      if (res.status === 403) {
        setError('Email atau nomor WhatsApp tidak cocok dengan pesanan ini. Periksa kembali data yang Anda isi saat checkout.');
        return;
      }

      if (!res.ok) {
        setError('Order ID atau nomor resi tidak ditemukan. Periksa kembali kode Anda.');
        return;
      }

      setOrder(await res.json());
    } catch (err) {
      console.error(err);
      setError('Gagal memuat status pelacakan. Hubungi customer support.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!autoRun || !searchInput || !emailInput) return;
    setAutoRun(false);
    handleTrack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, searchInput, emailInput]);

  return (
    <main className="min-h-screen bg-white text-[#131317] font-sans flex flex-col">
      <Header navData={null} />
      <SupportHero subtitle="Lacak pesanan Anda." />
      <div className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px]"><SupportTabs active="/track" /></div>

      
      <div className="flex-grow max-w-[800px] w-full mx-auto px-4 pt-10 md:pt-14 pb-32">
        <div className="text-center mb-10">
          <h1 className="text-[26px] md:text-[36px] leading-[1.3] font-bold">Lacak Pesanan</h1>
          <p className="mt-[16px] text-[14px] md:text-[15px] leading-[1.8] text-[rgba(24,24,24,0.65)]">Pantau status pesanan dan nomor resi kurir logistik Anda.</p>
        </div>

        {/* INPUT BOX SEARCH */}
        <div className="border-t border-b border-[#181818] py-[24px] flex flex-col gap-[12px] mb-12">
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleTrack()}
            placeholder="Nomor Resi atau Order ID (Contoh: BOSE-ORDER-xxx)"
            className="h-[48px] bg-white border border-[#ccc] px-4 outline-none focus:border-[#181818] text-[14px] tracking-wide"
          />
          {!isLoggedIn && (
            <input
              type="text"
              inputMode="email"
              autoComplete="off"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleTrack()}
              placeholder="Email atau No. WhatsApp saat checkout"
              className="h-[48px] bg-white border border-[#ccc] px-4 outline-none focus:border-[#181818] text-[14px]"
            />
          )}
          <button
            onClick={() => handleTrack()}
            disabled={loading}
            className="h-[48px] bg-[#181818] text-white text-[14px] hover:bg-black/80 transition flex items-center justify-center gap-2"
          >
            {loading ? 'Mencari...' : <><Search size={14}/> Lacak</>}
          </button>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 p-4 rounded-xl text-sm font-bold text-red-700 flex items-center gap-3">
            <AlertCircle size={18} /> {error}
          </div>
        )}

        {/* DETAIL HASIL LACAK */}
        {order && (
          <div className="border border-gray-200 rounded-2xl p-6 md:p-8 space-y-8 animate-in fade-in duration-300 shadow-xl shadow-gray-100/50">
            <div className="flex flex-col sm:flex-row justify-between border-b border-gray-100 pb-6 gap-4">
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Order ID</p>
                <h2 className="text-xl font-black">{order.orderId}</h2>
              </div>
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest sm:text-right">Nama Pelanggan</p>
                <p className="font-bold sm:text-right">{order.customerName}</p>
              </div>
            </div>

            {/* TIMELINE STEPPER TRACKING */}
            <div className="py-4 flex flex-col gap-8 relative before:absolute before:left-4.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-gray-200">
              
              {/* STEP 1: ORDER PLACED */}
              <div className="flex gap-4 items-start relative z-10">
                <div className="w-9 h-9 bg-black text-white rounded-full flex items-center justify-center shrink-0 shadow-md">
                  <Package size={16} />
                </div>
                <div>
                  <h4 className="font-bold text-sm">Pesanan Berhasil Dibuat</h4>
                  <p className="text-xs text-gray-500 mt-0.5">Sistem merekam data pembelian produk.</p>
                </div>
              </div>

{/* STEP 2: PAID */}
              <div className="flex gap-4 items-start relative z-10">
                <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border shadow-sm ${
                  ['PAID', 'SHIPPED', 'COMPLETED'].includes(order.status) ? 'bg-black text-white border-black' : 'bg-white text-gray-300 border-gray-200'
                }`}>
                  <ShieldCheck size={16} />
                </div>
                <div>
                  <h4 className={`font-bold text-sm ${['PAID', 'SHIPPED', 'COMPLETED'].includes(order.status) ? 'text-black' : 'text-gray-400'}`}>Pembayaran Terverifikasi</h4>
                  <p className="text-xs text-gray-500 mt-0.5">Dana berhasil diverifikasi otomatis oleh sistem Midtrans.</p>
                </div>
              </div>

              {/* [+] STEP 2.5: PROCESSING / PACKING */}
              {['PAID', 'SHIPPED', 'COMPLETED'].includes(order.status) && (
                <div className="flex gap-4 items-start relative z-10">
                  <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 border shadow-sm bg-black text-white border-black">
                    <Package size={16} />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-black">Sedang Diproses</h4>
                    <p className="text-xs text-gray-500 mt-0.5">Pesanan Anda sedang disiapkan dan dikemas oleh tim kami.</p>
                  </div>
                </div>
              )}

              {/* STEP 3: SHIPPED / READY FOR PICKUP */}
              <div className="flex gap-4 items-start relative z-10">
                <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border shadow-sm transition-colors ${
                  ['SHIPPED', 'COMPLETED'].includes(order.status) ? 'bg-green-600 text-white border-green-600' : 'bg-white text-gray-300 border-gray-200'
                }`}>
                  {order.address?.street === 'AMBIL DI TOKO' ? <Store size={16} /> : <Truck size={16} />}
                </div>
                <div className="flex-1">
                  {order.address?.street === 'AMBIL DI TOKO' ? (
                    /* JIKA KUSTOMER PILIH AMBIL DI TOKO */
                    <>
                      <h4 className={`font-bold text-sm ${['SHIPPED', 'COMPLETED'].includes(order.status) ? 'text-green-700' : 'text-gray-400'}`}>
                        Siap Diambil di Toko
                      </h4>
                      {['SHIPPED', 'COMPLETED'].includes(order.status) ? (
                        <div className="bg-blue-50 border border-blue-200 p-4 rounded-xl mt-2 text-xs text-blue-800 font-medium shadow-sm">
                          <p className="font-bold uppercase tracking-wide text-[13px] mb-2">Silakan Datang ke Toko</p>
                          <p>Lokasi Pengambilan: <strong className="text-black">{order.address?.city}</strong></p>
                          
                          {/* DETAIL ALAMAT TOKO */}
                          {order.address?.storeAddress && <p className="text-[11px] text-gray-600 mt-1 mb-2 leading-relaxed">{order.address.storeAddress}</p>}
                          
                          {/* TOMBOL GOOGLE MAPS BESAR */}
                          {order.address?.mapsUrl && (
                            <a href={order.address.mapsUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-2 bg-[#131317] text-white px-5 py-2.5 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-black transition-colors shadow-md w-max">
                              <MapPin size={14} /> Lihat Arahan Maps
                            </a>
                          )}
                           
                           <p className="mt-4 pt-3 border-t border-blue-200 text-[11px] italic opacity-80">
                             *Harap tunjukkan halaman ini beserta KTP Anda kepada staff toko kami.
                           </p>
                         </div>
                       ) : (
                         <p className="text-xs text-gray-400 mt-0.5">Pesanan Anda sedang disiapkan di gudang toko.</p>
                       )}
                     </>
                  ) : (
                     /* JIKA KUSTOMER PILIH DIKIRIM (DELIVERY NORMAL) */
                     <>
                       <h4 className={`font-bold text-sm ${['SHIPPED', 'COMPLETED'].includes(order.status) ? 'text-green-700' : 'text-gray-400'}`}>
                         {['SHIPPED', 'COMPLETED'].includes(order.status) ? 'Dikirim Oleh Kurir' : 'Dalam Pengiriman Kurir'}
                       </h4>
                       {['SHIPPED', 'COMPLETED'].includes(order.status) && order.trackingNumber ? (
                         <div className="mt-2 space-y-3">
                           <div className="bg-green-50/50 border border-green-200 p-4 rounded-xl text-xs text-gray-700 font-medium shadow-sm">
                             <p className="font-bold text-black uppercase tracking-wide">Ekspedisi: {(order.courier || 'jne').toUpperCase()}</p>
                             <p className="mt-2">
                               Nomor Resi Resmi: <br className="md:hidden" />
                               <span className="font-mono font-bold bg-white border border-gray-300 px-2 py-1 rounded text-black shadow-sm md:ml-1 mt-1 md:mt-0 inline-block">
                                 {order.trackingNumber}
                               </span>
                             </p>
                           </div>
                           <TrackingTimeline waybill={order.trackingNumber} courier={order.courier || 'jne'} />
                         </div>
                       ) : (
                         <p className="text-xs text-gray-400 mt-0.5">Pesanan sedang dikemas di gudang logistik kami.</p>
                       )}
                     </>
                  )}
                </div>
              </div>

              {/* STEP 4: COMPLETED (online delivery) */}
              {order.status === 'COMPLETED' && order.address?.street !== 'AMBIL DI TOKO' && (
                <div className="flex gap-4 items-start relative z-10">
                  <div className="w-9 h-9 bg-emerald-600 text-white rounded-full flex items-center justify-center shrink-0 shadow-md">
                    <CheckCircle2 size={16} />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-emerald-700">Paket Berhasil Diterima</h4>
                    <p className="text-xs text-gray-500 mt-0.5">Pesanan selesai. Garansi 1 tahun sudah aktif di akun kamu.</p>
                  </div>
                </div>
              )}

              {/* SYSTEM IF CANCELLED OR EXPIRED */}
              {(order.status === 'CANCELLED' || order.status === 'EXPIRED') && (
                <div className="flex gap-4 items-start relative z-10 border-t border-dashed border-red-200 pt-6 mt-2">
                  <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${order.status === 'EXPIRED' ? 'bg-gray-100 text-gray-600' : 'bg-red-100 text-red-600'}`}>
                    <AlertCircle size={16} />
                  </div>
                  <div>
                    <h4 className={`font-bold text-sm ${order.status === 'EXPIRED' ? 'text-gray-700' : 'text-red-700'}`}>
                      {order.status === 'EXPIRED' ? 'Pesanan Kedaluwarsa' : 'Pesanan Dibatalkan'}
                    </h4>
                    <p className={`text-xs mt-1 p-2 rounded border font-medium italic ${order.status === 'EXPIRED' ? 'bg-gray-50 border-gray-200 text-gray-700' : 'bg-red-50 border-red-100 text-red-800'}`}>
                      Reason: "{order.cancelReason || (order.status === 'EXPIRED' ? 'Batas waktu pembayaran 2 hari telah berakhir.' : 'Pesanan dibatalkan.')}"
                    </p>
                  </div>
                </div>
              )}
            </div>

          </div>
        )}
      </div>
      
      <Footer />
    </main>
  );
}