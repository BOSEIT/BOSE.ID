"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, query, orderBy } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { DollarSign, ShoppingBag, Truck, Clock, TrendingUp } from 'lucide-react';
// TAMBAHAN: Import library grafik
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar } from 'recharts';

export default function AdminDashboard() {
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({ totalRevenue: 0, totalOrders: 0, pendingOrders: 0, shippedOrders: 0 });
  const [recentOrders, setRecentOrders] = useState<any[]>([]);
  const [chartData, setChartData] = useState<any[]>([]); // TAMBAHAN: State untuk data grafik
  const router = useRouter();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin/login');
      else fetchDashboardData();
    });
    return () => unsubscribe();
  }, []);

  const fetchDashboardData = async () => {
    try {
      const q = query(collection(db, "orders"), orderBy("createdAt", "asc")); // Urutkan asc untuk grafik
      const snapshot = await getDocs(q);
      
      let revenue = 0, pending = 0, shipped = 0;
      const ordersData: any[] = [];
      
      // Objek penampung untuk menghitung pendapatan per hari
      const revenueByDate: Record<string, number> = {};

      snapshot.forEach((doc) => {
        const data = doc.data();
        ordersData.push({ id: doc.id, ...data });
        
        // Cek pendapatan
        if (data.status === 'PAID' || data.status === 'SHIPPED') {
          revenue += data.totalAmount || 0;
          
          // Format tanggal (misal: "12 May") untuk sumbu X grafik
          const dateStr = new Date(data.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
          revenueByDate[dateStr] = (revenueByDate[dateStr] || 0) + (data.totalAmount || 0);
        }

        if (data.status === 'PENDING' || data.status === 'PAID') pending++;
        if (data.status === 'SHIPPED') shipped++;
      });

      // Ubah objek revenueByDate menjadi array untuk Recharts
      const formattedChartData = Object.keys(revenueByDate).map(date => ({
        name: date,
        Revenue: revenueByDate[date]
      }));

      // Jika data grafik kosong (belum ada order lunas), kasih data dummy agar grafik tetap terlihat keren
      const finalChartData = formattedChartData.length > 0 ? formattedChartData : [
        { name: 'Mon', Revenue: 0 }, { name: 'Tue', Revenue: 0 }, { name: 'Wed', Revenue: 0 }
      ];

      setStats({ totalRevenue: revenue, totalOrders: snapshot.size, pendingOrders: pending, shippedOrders: shipped });
      setRecentOrders(ordersData.reverse().slice(0, 5)); // Reverse agar yang terbaru di atas untuk tabel
      setChartData(finalChartData);
      
    } catch (error) {
      console.error("Gagal memuat dashboard:", error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <div className="p-10 font-bold animate-pulse text-gray-500">Menyiapkan Dashboard Analitik...</div>;

  return (
    <div className="pb-20">
      <div className="mb-8">
        <h1 className="text-3xl font-black uppercase tracking-tighter">Overview</h1>
        <p className="text-sm text-gray-500 font-medium mt-1">Performa penjualan dan analitik sistem.</p>
      </div>
      
      {/* STATISTIC CARDS */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        <div className="bg-white p-6 rounded-[16px] border border-gray-100 shadow-sm flex flex-col gap-4">
          <div className="w-10 h-10 bg-black text-white rounded-full flex items-center justify-center"><DollarSign size={20} /></div>
          <div>
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Total Revenue</p>
            <p className="text-2xl font-black mt-1">Rp {stats.totalRevenue.toLocaleString('id-ID')}</p>
          </div>
        </div>
        <div className="bg-white p-6 rounded-[16px] border border-gray-100 shadow-sm flex flex-col gap-4">
          <div className="w-10 h-10 bg-gray-100 text-black rounded-full flex items-center justify-center"><ShoppingBag size={20} /></div>
          <div>
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Total Orders</p>
            <p className="text-2xl font-black mt-1">{stats.totalOrders}</p>
          </div>
        </div>
        <div className="bg-white p-6 rounded-[16px] border border-gray-100 shadow-sm flex flex-col gap-4">
          <div className="w-10 h-10 bg-yellow-50 text-yellow-600 rounded-full flex items-center justify-center"><Clock size={20} /></div>
          <div>
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Action Required</p>
            <p className="text-2xl font-black mt-1">{stats.pendingOrders}</p>
          </div>
        </div>
        <div className="bg-white p-6 rounded-[16px] border border-gray-100 shadow-sm flex flex-col gap-4">
          <div className="w-10 h-10 bg-green-50 text-green-600 rounded-full flex items-center justify-center"><Truck size={20} /></div>
          <div>
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest">Shipped</p>
            <p className="text-2xl font-black mt-1">{stats.shippedOrders}</p>
          </div>
        </div>
      </div>

      {/* CHARTS SECTION */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
        <div className="lg:col-span-2 bg-white p-6 rounded-[16px] border border-gray-100 shadow-sm">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-[13px] font-bold uppercase tracking-widest">Revenue Growth</h2>
            <span className="flex items-center gap-1 text-[11px] font-bold text-green-600 bg-green-50 px-2 py-1 rounded-full"><TrendingUp size={12}/> Live</span>
          </div>
            <div className="flex-1 w-full">
            <ResponsiveContainer width="100%" height="100%">
               {/* BarChart */}
              <AreaChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorRev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#000000" stopOpacity={0.3}/>
                    <stop offset="95%" stopColor="#000000" stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#888' }} dy={10} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#888' }} dx={-10} tickFormatter={(val) => `Rp ${val/1000}k`} />
                <Tooltip cursor={{ stroke: '#ccc', strokeWidth: 1, strokeDasharray: '3 3' }} contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 20px rgba(0,0,0,0.1)' }} />
                <Area type="monotone" dataKey="Revenue" stroke="#000000" strokeWidth={3} fillOpacity={1} fill="url(#colorRev)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white p-6 rounded-[16px] border border-gray-100 shadow-sm flex flex-col">
          <h2 className="text-[13px] font-bold uppercase tracking-widest mb-6">Order Distribution</h2>
            <div style={{ width: '100%', height: 300 }}>
            <ResponsiveContainer width="100%" height="100%">
               {/* BarChart tetap sama */}
              <BarChart data={[
                  { name: 'Pending', count: stats.pendingOrders, fill: '#eab308' },
                  { name: 'Shipped', count: stats.shippedOrders, fill: '#22c55e' }
                ]} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#888' }} dy={10} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#888' }} allowDecimals={false} />
                <Tooltip cursor={{fill: '#f9f9f9'}} contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 20px rgba(0,0,0,0.1)' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]} barSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* RECENT ORDERS TABLE */}
      <h2 className="text-[13px] font-bold uppercase tracking-widest mb-4 mt-10">Recent Transactions</h2>
      <div className="bg-white border border-gray-100 rounded-[16px] shadow-sm overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#fcfcfc] border-b border-gray-100 text-[11px] uppercase tracking-widest text-gray-500">
              <th className="p-5 font-bold">Order ID</th>
              <th className="p-5 font-bold">Customer</th>
              <th className="p-5 font-bold">Total</th>
              <th className="p-5 font-bold text-right">Status</th>
            </tr>
          </thead>
          <tbody className="text-sm">
            {recentOrders.map((order) => (
              <tr key={order.id} className="border-b border-gray-50 hover:bg-[#fafafa] transition-colors">
                <td className="p-5 font-black text-[#131317]">{order.orderId}</td>
                <td className="p-5 font-medium">{order.customerName}</td>
                <td className="p-5 font-bold text-gray-600">Rp {order.totalAmount?.toLocaleString('id-ID')}</td>
                <td className="p-5 text-right">
                  <span className={`px-3 py-1 text-[10px] font-black uppercase tracking-widest rounded-full ${order.status === 'SHIPPED' ? 'bg-green-100 text-green-700' : order.status === 'PAID' ? 'bg-blue-100 text-blue-700' : 'bg-yellow-100 text-yellow-700'}`}>
                    {order.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}