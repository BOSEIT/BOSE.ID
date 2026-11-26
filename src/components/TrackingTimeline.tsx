"use client";

import { useState } from 'react';
import { Package, Truck, MapPin, CheckCircle } from 'lucide-react';

const COURIER_TRACK_URL: Record<string, string> = {
  jne: 'https://www.jne.co.id/tracking-package',
  sicepat: 'https://www.sicepat.com/checkAwb',
  jnt: 'https://www.jet.co.id/track',
  anteraja: 'https://anteraja.id/tracking',
  tiki: 'https://tiki.id/id/tracking',
  pos: 'https://www.posindonesia.co.id/id/tracking',
};

export default function TrackingTimeline({ waybill, courier = 'jne' }: { waybill: string, courier?: string }) {
  const [trackingData, setTrackingData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchTracking = async () => {
    setLoading(true);
    setError('');
    
    try {
      const response = await fetch('/api/rajaongkir/waybill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waybill, courier })
      });
      
      const data = await response.json();
      
      if (!response.ok) throw new Error(data.error || 'Gagal melacak resi');
      setTrackingData(data);
    } catch (err: any) {
      // Jangan tampilkan pesan teknis (mis. "Invalid Api Key") ke pelanggan.
      console.error('Lacak resi gagal:', err?.message);
      setError(/belum ditemukan/i.test(err?.message || '')
        ? 'Nomor resi belum ditemukan di sistem kurir. Resi baru biasanya baru terbaca beberapa jam setelah paket diserahkan ke kurir.'
        : 'Riwayat perjalanan paket belum bisa ditampilkan saat ini. Silakan cek nomor resi di situs resmi kurir.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-4 md:p-6 shadow-sm w-full mt-4">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-6">
        <div>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Nomor Resi ({courier.toUpperCase()})</p>
          <p className="font-mono font-black text-lg text-[#131317] tracking-wider mt-1">{waybill}</p>
        </div>
        <button
          onClick={fetchTracking}
          disabled={loading}
          className="bg-black text-white px-4 py-2.5 rounded-md text-[11px] font-bold uppercase tracking-widest hover:bg-gray-800 disabled:bg-gray-300 transition-colors w-full sm:w-auto"
        >
          {loading ? 'Melacak...' : 'Lacak Paket'}
        </button>
      </div>

      {error && (
        <div className="bg-red-50 text-red-600 p-3 rounded-md text-sm font-medium mb-4">
          {error}
          {COURIER_TRACK_URL[courier.toLowerCase()] && (
            <a href={COURIER_TRACK_URL[courier.toLowerCase()]} target="_blank" rel="noopener noreferrer" className="block mt-2 underline font-semibold">Buka situs {courier.toUpperCase()}</a>
          )}
        </div>
      )}

      {/* TAMPILAN TIMELINE MANIFEST */}
      {trackingData && trackingData.manifest && (
        <div className="relative border-l-2 border-gray-200 ml-3 mt-8 space-y-6">
          
          {/* Status Delivery Lengkap */}
          <div className="absolute -top-10 left-0 bg-gray-50 border border-gray-200 px-3 py-1.5 rounded-none text-[11px] font-bold tracking-widest uppercase text-gray-600 -ml-2">
            Status: <span className="text-black">{trackingData.delivery_status.status}</span>
          </div>

          {trackingData.manifest.map((item: any, idx: number) => {
            const isLast = idx === 0; // Karena API RajaOngkir membalik array, index 0 adalah yang paling baru
            
            return (
              <div key={idx} className="relative pl-6">
                {/* Ikon Dinamis */}
                <span className={`absolute -left-[13px] flex items-center justify-center w-6 h-6 rounded-full border-2 bg-white ${isLast ? 'border-black text-black' : 'border-gray-200 text-gray-400'}`}>
                  {item.manifest_code === 'DELIVERED' ? <CheckCircle size={12} /> : 
                   item.manifest_code === 'ON_PROCESS' ? <Truck size={12} /> : 
                   <MapPin size={12} />}
                </span>
                
                {/* Detail Perjalanan */}
                <h3 className={`text-[13px] font-bold uppercase ${isLast ? 'text-black' : 'text-gray-500'}`}>
                  {item.manifest_description}
                </h3>
                <p className="text-[12px] text-gray-500 mt-1 leading-relaxed">
                  {item.city_name}
                </p>
                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-2">
                  {item.manifest_date} • {item.manifest_time}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}