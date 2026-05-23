"use client";

import { useEffect, useState, useMemo } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, query, orderBy, getDocs, doc, updateDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { Search, Truck, CheckCircle, Clock, XCircle, PackageCheck, Filter } from 'lucide-react';

export default function AdminOrders() {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  
  // States Modal Action
  const [trackingNumber, setTrackingNumber] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  
  // States Filter & Search
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const router = useRouter();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin/login');
      else fetchOrders();
    });
    return () => unsubscribe();
  }, []);

  const fetchOrders = async () => {
    setLoading(true);
    try {
      const q = query(collection(db, "orders"), orderBy("createdAt", "desc"));
      const querySnapshot = await getDocs(q);
      const data = querySnapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      setOrders(data);
    } catch (error) {
      console.error("Gagal mengambil data pesanan:", error);
    } finally {
      setLoading(false);
    }
  };

  // LOGIC FILTERING MENGGUNAKAN USEMEMO
  const filteredOrders = useMemo(() => {
    return orders.filter(o => {
      // Filter Status
      const matchStatus = statusFilter === 'ALL' || o.status === statusFilter;
      
      // Filter Search (ID & Nama)
      const lowerSearch = searchTerm.toLowerCase();
      const matchSearch = o.orderId?.toLowerCase().includes(lowerSearch) || 
                          o.customerName?.toLowerCase().includes(lowerSearch);
      
      // Filter Tanggal
      const orderDate = new Date(o.createdAt).toISOString().split('T')[0]; // Format YYYY-MM-DD
      const matchDateFrom = dateFrom ? orderDate >= dateFrom : true;
      const matchDateTo = dateTo ? orderDate <= dateTo : true;
      
      return matchStatus && matchSearch && matchDateFrom && matchDateTo;
    });
  }, [orders, statusFilter, searchTerm, dateFrom, dateTo]);

  const updateOrderStatus = async (orderId: string, newStatus: string) => {
    try {
      const updateData: any = { status: newStatus };
      
      if (newStatus === 'SHIPPED') {
        if (!trackingNumber.trim()) return alert('Mohon masukkan nomor resi!');
        updateData.trackingNumber = trackingNumber;
      }
      if (newStatus === 'CANCELLED') {
        if (!cancelReason.trim()) return alert('Mohon isi alasan pembatalan!');
        updateData.cancelReason = cancelReason;
      }

      await updateDoc(doc(db, "orders", orderId), updateData);
      
      // Hit API Email Webhook kalau dibatalkan
      if (newStatus === 'CANCELLED') {
        await fetch('/api/webhook/midtrans', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: selectedOrder.orderId, reason: cancelReason })
        });
      }

      setSelectedOrder(null);
      setTrackingNumber('');
      setCancelReason('');
      fetchOrders();
    } catch (error) {
      alert("Gagal memperbarui status order.");
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'PAID': return <span className="bg-blue-100 text-blue-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><CheckCircle size={12}/> PAID</span>;
      case 'SHIPPED': return <span className="bg-indigo-100 text-indigo-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><Truck size={12}/> SHIPPED</span>;
      case 'COMPLETED': return <span className="bg-green-100 text-green-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><PackageCheck size={12}/> DELIVERED</span>;
      case 'PENDING': return <span className="bg-yellow-100 text-yellow-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><Clock size={12}/> PENDING</span>;
      case 'CANCELLED': return <span className="bg-red-100 text-red-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider flex items-center gap-1 w-max"><XCircle size={12}/> CANCELLED</span>;
      default: return <span className="bg-gray-100 text-gray-800 px-3 py-1 rounded-full text-[11px] font-bold tracking-wider w-max">{status}</span>;
    }
  };

  if (loading) return <div className="p-10 text-sm font-bold animate-pulse text-gray-500">Memuat data operasional...</div>;

  return (
    <div>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-6 gap-4">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-tighter">Order Management</h1>
          <p className="text-sm text-gray-500 font-medium mt-1">Kelola pesanan masuk, logistik, dan analitik data.</p>
        </div>
      </div>

      {/* --- FILTER SECTION --- */}
      <div className="bg-white border border-gray-200 p-4 rounded-lg shadow-sm mb-6 flex flex-col lg:flex-row gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 text-gray-400" size={16} />
          <input 
            type="text" 
            placeholder="Search Order ID / Customer Name..." 
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9 pr-4 py-2 w-full border border-gray-300 rounded-md text-[13px] font-medium outline-none focus:border-black transition-colors"
          />
        </div>
        
        <div className="flex gap-4 w-full lg:w-auto overflow-x-auto">
          <div className="flex flex-col gap-1 min-w-[140px]">
            <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="border border-gray-300 rounded-md px-3 py-2 text-[13px] font-medium outline-none focus:border-black cursor-pointer">
              <option value="ALL">All Status</option>
              <option value="PENDING">Pending</option>
              <option value="PAID">Paid</option>
              <option value="SHIPPED">Shipped</option>
              <option value="COMPLETED">Delivered</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
          
          <div className="flex flex-col gap-1 min-w-[140px]">
            <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Date From</label>
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="border border-gray-300 rounded-md px-3 py-1.5 text-[13px] font-medium outline-none focus:border-black cursor-pointer" />
          </div>

          <div className="flex flex-col gap-1 min-w-[140px]">
            <label className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Date To</label>
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="border border-gray-300 rounded-md px-3 py-1.5 text-[13px] font-medium outline-none focus:border-black cursor-pointer" />
          </div>
        </div>
      </div>

      {/* --- TABLE SECTION --- */}
      <div className="bg-white border border-gray-200 rounded-lg shadow-sm overflow-hidden">
        <div className="flex items-center gap-2 p-4 bg-gray-50 border-b border-gray-200 text-xs font-bold text-gray-600">
          <Filter size={14} /> Showing {filteredOrders.length} Orders
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200 text-[11px] uppercase tracking-widest text-gray-500">
              <th className="p-4 font-bold">Order Info</th>
              <th className="p-4 font-bold">Destination</th>
              <th className="p-4 font-bold">Products</th>
              <th className="p-4 font-bold">Total & Courier</th>
              <th className="p-4 font-bold">Status</th>
              <th className="p-4 font-bold text-right">Action</th>
            </tr>
          </thead>
          <tbody className="text-sm">
            {filteredOrders.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-12 text-center text-gray-400 font-medium">Tidak ada transaksi yang sesuai dengan filter.</td>
              </tr>
            ) : (
              filteredOrders.map((order) => (
                <tr key={order.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                  <td className="p-4">
                    <p className="font-bold text-[#131317]">{order.orderId}</p>
                    <p className="text-[11px] text-gray-500 mt-1 uppercase tracking-widest">
                      {new Date(order.createdAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </p>
                  </td>
                  <td className="p-4 max-w-[250px]">
                    <p className="font-bold text-[#131317] leading-tight">{order.customerName || 'Guest'}</p>
                    <p className="text-xs text-gray-500 mb-2">{order.customerEmail || 'No Email'} • {order.address?.phone || ''}</p>
                    {order.address && (
                      <div className="bg-gray-50 p-2 border border-gray-200 rounded-md text-[11px] text-gray-600 leading-relaxed">
                        {order.address.street}<br/>{order.address.city}, {order.address.zip}
                      </div>
                    )}
                  </td>
                  <td className="p-4 max-w-[200px]">
                    <div className="flex flex-col gap-1.5">
                      {order.items?.map((item: any, i: number) => (
                        <p key={i} className="text-xs text-gray-600 truncate" title={`${item.name} - ${item.color}`}>
                          <span className="font-bold text-black">{item.quantity}x</span> {item.name}
                          <br/><span className="text-[10px] text-gray-400 font-bold tracking-wider uppercase ml-4 border-l-2 border-gray-300 pl-2">{item.color || 'Standard'}</span>
                        </p>
                      ))}
                    </div>
                  </td>
                  <td className="p-4">
                    <p className="font-black whitespace-nowrap mb-1">Rp {order.totalAmount?.toLocaleString('id-ID')}</p>
                    <p className="font-bold text-gray-600 uppercase text-[10px] tracking-wider">JNE REG</p>
                  </td>
                  <td className="p-4">{getStatusBadge(order.status)}</td>
                  <td className="p-4 text-right">
                    <button 
                      onClick={() => setSelectedOrder(order)} 
                      className={`font-bold text-[11px] uppercase tracking-widest border px-4 py-2 rounded-md transition-all shadow-sm ${
                        ['PAID', 'PENDING', 'SHIPPED'].includes(order.status)
                          ? 'bg-black text-white border-black hover:bg-gray-800' 
                          : 'bg-white text-black border-gray-300 hover:bg-gray-50'
                      }`}
                    >
                      {['PAID', 'PENDING', 'SHIPPED'].includes(order.status) ? 'Manage' : 'View'}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* --- MODAL POP-UP (OPERATIONS PANEL & REJECT SYSTEM) --- */}
      {selectedOrder && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
          <div className="bg-white w-full max-w-2xl rounded-xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <div>
                <h2 className="text-xl font-black uppercase tracking-tighter">Order Details</h2>
                <p className="text-xs text-gray-500 font-mono mt-1">{selectedOrder.orderId}</p>
              </div>
              <button onClick={() => { setSelectedOrder(null); setCancelReason(''); setTrackingNumber(''); }} className="w-8 h-8 rounded-full bg-white border border-gray-200 flex items-center justify-center text-gray-400 hover:text-black hover:border-black transition-colors">✕</button>
            </div>
            
            <div className="p-6 overflow-y-auto flex-1 grid grid-cols-1 md:grid-cols-2 gap-8">
              
              {/* KOLOM KIRI: Info & Item */}
              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-3 border-b border-gray-100 pb-2">Destination</h3>
                <p className="font-bold text-[13px]">{selectedOrder.customerName}</p>
                <p className="text-[13px] text-gray-600 mt-1 leading-relaxed">
                  {selectedOrder.address?.street}<br />
                  {selectedOrder.address?.city}, {selectedOrder.address?.zip}<br/>
                  Phone: {selectedOrder.address?.phone}
                </p>

                <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-3 border-b border-gray-100 pb-2 mt-8">Items Purchased</h3>
                <div className="space-y-4">
                  {selectedOrder.items?.map((item: any, idx: number) => (
                    <div key={idx} className="flex gap-3">
                      <div className="w-12 h-12 bg-gray-50 border border-gray-100 rounded-md p-1 shrink-0"><img src={item.image} className="w-full h-full object-contain mix-blend-multiply"/></div>
                      <div className="flex-1">
                        <p className="font-bold text-[13px] line-clamp-2 leading-snug">{item.name}</p>
                        <div className="flex justify-between items-center mt-1">
                          <p className="text-gray-500 text-[11px] font-medium uppercase">Color: {item.color || 'Standard'}</p>
                          <p className="font-black text-[12px]">{item.quantity}x</p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* KOLOM KANAN: Action Panel */}
              <div className="bg-gray-50/50 p-6 rounded-xl border border-gray-200 flex flex-col gap-6">
                <div>
                  <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-3">Current Status</h3>
                  {getStatusBadge(selectedOrder.status)}
                </div>

                {/* LOGIC SHIPPED: Jika status PAID, admin bisa input resi dan kirim */}
                {selectedOrder.status === 'PAID' && (
                  <div className="flex flex-col gap-2">
                    <label className="text-[11px] font-bold uppercase tracking-widest">Input AWB / Resi Logistik</label>
                    <input type="text" value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} placeholder="Misal: JNE12345678" className="border border-gray-300 px-3 py-2.5 rounded-lg outline-none focus:border-black text-[13px] font-medium bg-white" />
                    <button onClick={() => updateOrderStatus(selectedOrder.id, 'SHIPPED')} className="bg-black text-white py-3 rounded-lg font-bold text-[11px] uppercase tracking-widest hover:bg-gray-800 transition-colors w-full flex items-center justify-center gap-2 mt-1">
                      <Truck size={16} /> Mark as Shipped
                    </button>
                  </div>
                )}

                {/* LOGIC COMPLETED: Jika status SHIPPED, admin bisa klik pesanan diterima */}
                {selectedOrder.status === 'SHIPPED' && (
                  <div className="flex flex-col gap-3">
                    <div className="bg-indigo-50 border border-indigo-100 p-3 rounded-lg">
                      <p className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest">Nomor Resi</p>
                      <p className="font-mono font-bold text-indigo-900 mt-0.5">{selectedOrder.trackingNumber}</p>
                    </div>
                    <button onClick={() => updateOrderStatus(selectedOrder.id, 'COMPLETED')} className="bg-green-600 text-white py-3 rounded-lg font-bold text-[11px] uppercase tracking-widest hover:bg-green-700 transition-colors w-full flex items-center justify-center gap-2">
                      <PackageCheck size={16} /> Mark as Delivered
                    </button>
                  </div>
                )}

                {/* LOGIC REJECT: Muncul di PENDING atau PAID */}
                {(selectedOrder.status === 'PAID' || selectedOrder.status === 'PENDING') && (
                  <div className="border-t border-gray-200 pt-5 flex flex-col gap-2 mt-2">
                    <label className="text-[11px] font-bold text-red-600 uppercase tracking-widest">Cancel Transaction</label>
                    <input type="text" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Alasan (Stok Habis, Fraud, dll)" className="border border-red-200 px-3 py-2.5 rounded-lg outline-none focus:border-red-500 text-[13px] font-medium bg-white placeholder:text-red-200" />
                    <button onClick={() => updateOrderStatus(selectedOrder.id, 'CANCELLED')} className="bg-white border border-red-200 text-red-600 py-2.5 rounded-lg font-bold text-[11px] uppercase tracking-widest hover:bg-red-50 hover:border-red-300 transition-colors w-full flex items-center justify-center gap-2 mt-1">
                      <XCircle size={16} /> Reject Order
                    </button>
                  </div>
                )}

                {/* TAMPILAN JIKA SUDAH FINAL */}
                {selectedOrder.status === 'COMPLETED' && (
                  <div className="text-center py-6 bg-green-50 rounded-xl border border-green-100 text-green-800">
                    <CheckCircle className="w-8 h-8 mx-auto mb-2 text-green-600" />
                    <p className="font-bold text-sm uppercase tracking-widest">Order Completed</p>
                    <p className="text-[12px] text-green-600 mt-1 font-medium">Barang telah diterima oleh kustomer.</p>
                  </div>
                )}

                {selectedOrder.status === 'CANCELLED' && (
                  <div className="text-center py-6 bg-red-50 rounded-xl border border-red-100 text-red-800">
                    <XCircle className="w-8 h-8 mx-auto mb-2 text-red-600" />
                    <p className="font-bold text-sm uppercase tracking-widest">Order Rejected</p>
                    <p className="text-[12px] text-red-600 mt-1 italic font-medium">"{selectedOrder.cancelReason}"</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}