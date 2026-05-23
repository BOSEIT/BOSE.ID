"use client";

import { useState, useEffect } from 'react';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs } from 'firebase/firestore';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { Search, ShieldCheck, Truck, Package, CheckCircle2, AlertCircle } from 'lucide-react';

export default function TrackOrderPage() {
  const [orderIdInput, setOrderIdInput] = useState('');
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Auto-track jika ada parameter ?id=... di URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id');
    if (id) {
      setOrderIdInput(id);
      handleTrack(id);
    }
  }, []);

  const handleTrack = async (targetId?: string) => {
    const idToSearch = targetId || orderIdInput;
    if (!idToSearch.trim()) return;

    setLoading(true);
    setError('');
    setOrder(null);

    try {
      const q = query(collection(db, "orders"), where("orderId", "==", idToSearch.trim()));
      const snapshot = await getDocs(q);

      if (!snapshot.empty) {
        setOrder(snapshot.docs[0].data());
      } else {
        setError('Order ID tidak ditemukan. Periksa kembali kombinasi kode Anda.');
      }
    } catch (err) {
      setError('Gagal memuat status pelacakan. Hubungi customer support.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-white text-[#131317] font-sans flex flex-col">
      <Header navData={null} />
      
      <div className="flex-grow max-w-[800px] w-full mx-auto px-4 pt-28 pb-32">
        <div className="text-center mb-12">
          <h1 className="text-3xl md:text-5xl font-black uppercase tracking-tight mb-3">Track Your Order</h1>
          <p className="text-sm text-gray-500 font-medium">Pantau status pesanan dan nomor resi kurir logistik Anda.</p>
        </div>

        {/* INPUT BOX SEARCH */}
        <div className="bg-gray-50 border border-gray-200 p-6 rounded-2xl flex gap-3 mb-12 shadow-sm">
          <input 
            type="text"
            value={orderIdInput}
            onChange={(e) => setOrderIdInput(e.target.value)}
            placeholder="Masukkan Order ID (Contoh: PAI-ORDER-1716...)"
            className="flex-1 bg-white border border-gray-300 px-4 py-3.5 rounded-xl outline-none focus:border-black text-sm font-bold uppercase tracking-wide"
          />
          <button 
            onClick={() => handleTrack()}
            disabled={loading}
            className="bg-black text-white px-8 rounded-xl font-bold uppercase tracking-widest text-xs hover:bg-gray-800 transition flex items-center gap-2"
          >
            {loading ? 'Searching...' : <><Search size={14}/> Track</>}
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
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest sm:text-right">Customer Name</p>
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
                  (order.status === 'PAID' || order.status === 'SHIPPED') ? 'bg-black text-white border-black' : 'bg-white text-gray-300 border-gray-200'
                }`}>
                  <ShieldCheck size={16} />
                </div>
                <div>
                  <h4 className={`font-bold text-sm ${(order.status === 'PAID' || order.status === 'SHIPPED') ? 'text-black' : 'text-gray-400'}`}>Pembayaran Terverifikasi</h4>
                  <p className="text-xs text-gray-500 mt-0.5">Dana berhasil diverifikasi otomatis oleh sistem Midtrans.</p>
                </div>
              </div>

              {/* STEP 3: SHIPPED */}
              <div className="flex gap-4 items-start relative z-10">
                <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border shadow-sm ${
                  order.status === 'SHIPPED' ? 'bg-green-600 text-white border-green-600' : 'bg-white text-gray-300 border-gray-200'
                }`}>
                  <Truck size={16} />
                </div>
                <div className="flex-1">
                  <h4 className={`font-bold text-sm ${order.status === 'SHIPPED' ? 'text-green-700' : 'text-gray-400'}`}>Dalam Pengiriman Kurir</h4>
                  {order.status === 'SHIPPED' ? (
                    <div className="bg-green-50/50 border border-green-200 p-3 rounded-xl mt-2 text-xs text-gray-700 font-medium">
                      <p className="font-bold text-black uppercase tracking-wide">Ekspedisi: JNE Reguler</p>
                      <p className="mt-1">Nomor Resi Resmi: <span className="font-mono font-bold bg-white border px-1.5 py-0.5 rounded text-black shadow-sm">{order.trackingNumber}</span></p>
                    </div>
                  ) : (
                    <p className="text-xs text-gray-400 mt-0.5">Pesanan sedang disiapkan di gudang logistik kami.</p>
                  )}
                </div>
              </div>

              {/* SYSTEM IF CANCELLED */}
              {order.status === 'CANCELLED' && (
                <div className="flex gap-4 items-start relative z-10 border-t border-dashed border-red-200 pt-6 mt-2">
                  <div className="w-9 h-9 bg-red-100 text-red-600 rounded-full flex items-center justify-center shrink-0">
                    <AlertCircle size={16} />
                  </div>
                  <div>
                    <h4 className="font-bold text-sm text-red-700">Pesanan Dibatalkan</h4>
                    <p className="text-xs text-red-800 mt-1 bg-red-50 p-2 rounded border border-red-100 font-medium italic">Reason: "{order.cancelReason}"</p>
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