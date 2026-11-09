"use client";

import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import {
  collection, getDocs, query, orderBy, where,
  writeBatch, doc, deleteDoc,
} from 'firebase/firestore';
import { Bell, Send, Trash2, ChevronDown, ChevronUp, CheckCircle, RefreshCw } from 'lucide-react';

interface AlertDoc {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  color: string;
  email: string;
  notified: boolean;
  createdAt: any;
}

interface AlertGroup {
  key: string;
  productId: string;
  productName: string;
  productSlug: string;
  color: string;
  alerts: AlertDoc[];
  notifiedCount: number;
}

export default function StockAlertsPage() {
  const [groups, setGroups] = useState<AlertGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [blasting, setBlasting] = useState<Record<string, boolean>>({});
  const [blastResults, setBlastResults] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<'all' | 'pending' | 'notified'>('all');

  const fetchAlerts = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(query(collection(db, 'stock_alerts'), orderBy('createdAt', 'desc')));
      const docs: AlertDoc[] = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }));

      const map: Record<string, AlertGroup> = {};
      docs.forEach(d => {
        const key = `${d.productId}__${d.color || 'Standard'}`;
        if (!map[key]) {
          map[key] = {
            key,
            productId: d.productId,
            productName: d.productName,
            productSlug: d.productSlug || '',
            color: d.color || 'Standard',
            alerts: [],
            notifiedCount: 0,
          };
        }
        map[key].alerts.push(d);
        if (d.notified) map[key].notifiedCount++;
      });

      setGroups(Object.values(map).sort((a, b) => b.alerts.length - a.alerts.length));
    } catch (e) {
      console.error('Gagal load stock alerts:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchAlerts(); }, []);

  const handleBlast = async (group: AlertGroup) => {
    const pendingAlerts = group.alerts.filter(a => !a.notified);
    if (!pendingAlerts.length) return;

    setBlasting(prev => ({ ...prev, [group.key]: true }));
    setBlastResults(prev => ({ ...prev, [group.key]: '' }));

    try {
      const emails = pendingAlerts.map(a => a.email);
      const res = await fetch('/api/send-stock-alert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}`,
        },
        body: JSON.stringify({
          emails,
          productName: group.productName,
          productSlug: group.productSlug,
          color: group.color,
        }),
      });
      const data = await res.json();

      if (res.ok) {
        // Mark alerts as notified in Firestore
        const batch = writeBatch(db);
        pendingAlerts.forEach(a => {
          batch.update(doc(db, 'stock_alerts', a.id), { notified: true });
        });
        await batch.commit();

        setBlastResults(prev => ({
          ...prev,
          [group.key]: `✅ Terkirim ke ${data.sent} email${data.failed ? `, ${data.failed} gagal` : ''}`,
        }));
        await fetchAlerts();
      } else {
        setBlastResults(prev => ({ ...prev, [group.key]: '❌ Gagal kirim email' }));
      }
    } catch {
      setBlastResults(prev => ({ ...prev, [group.key]: '❌ Error koneksi' }));
    } finally {
      setBlasting(prev => ({ ...prev, [group.key]: false }));
    }
  };

  const handleDeleteGroup = async (group: AlertGroup) => {
    if (!confirm(`Hapus semua ${group.alerts.length} alert untuk ${group.productName} (${group.color})?`)) return;
    const batch = writeBatch(db);
    group.alerts.forEach(a => batch.delete(doc(db, 'stock_alerts', a.id)));
    await batch.commit();
    await fetchAlerts();
  };

  const handleDeleteOne = async (alertId: string) => {
    await deleteDoc(doc(db, 'stock_alerts', alertId));
    await fetchAlerts();
  };

  const filteredGroups = groups.filter(g => {
    const pendingCount = g.alerts.length - g.notifiedCount;
    if (filter === 'pending') return pendingCount > 0;
    if (filter === 'notified') return g.notifiedCount > 0 && pendingCount === 0;
    return true;
  });

  const totalSubscribers = groups.reduce((s, g) => s + g.alerts.length, 0);
  const totalPending = groups.reduce((s, g) => s + (g.alerts.length - g.notifiedCount), 0);

  return (
    <div className="max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-black uppercase tracking-tight">Stock Alerts</h1>
          <p className="text-sm text-gray-500 mt-1">Pelanggan yang ingin dinotifikasi saat stok tersedia</p>
        </div>
        <button onClick={fetchAlerts} className="flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 rounded-xl text-sm font-bold hover:border-gray-400 transition-colors">
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-3 gap-4 mb-8">
        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Total Produk Dipantau</p>
          <p className="text-3xl font-black">{groups.length}</p>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-gray-100 shadow-sm">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Total Subscriber</p>
          <p className="text-3xl font-black">{totalSubscribers}</p>
        </div>
        <div className={`rounded-2xl p-5 border shadow-sm ${totalPending > 0 ? 'bg-amber-50 border-amber-200' : 'bg-white border-gray-100'}`}>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">Belum Dinotifikasi</p>
          <p className={`text-3xl font-black ${totalPending > 0 ? 'text-amber-600' : ''}`}>{totalPending}</p>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex gap-2 mb-6">
        {(['all', 'pending', 'notified'] as const).map(f => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`px-4 py-2 rounded-xl text-[11px] font-black uppercase tracking-widest transition-colors ${filter === f ? 'bg-[#131317] text-white' : 'bg-white border border-gray-200 text-gray-500 hover:border-gray-400'}`}
          >
            {f === 'all' ? 'Semua' : f === 'pending' ? 'Belum Notif' : 'Sudah Notif'}
          </button>
        ))}
      </div>

      {/* Alert Groups */}
      {loading ? (
        <div className="text-center py-20 text-gray-400 font-bold">Loading...</div>
      ) : filteredGroups.length === 0 ? (
        <div className="text-center py-20">
          <Bell size={40} className="text-gray-200 mx-auto mb-4" />
          <p className="text-gray-400 font-bold">Tidak ada stock alert</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredGroups.map(group => {
            const pendingCount = group.alerts.length - group.notifiedCount;
            const isExpanded = expanded[group.key];

            return (
              <div key={group.key} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                {/* Group Header */}
                <div className="p-5 flex items-center gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-black text-[15px]">{group.productName}</p>
                      {group.color !== 'Standard' && (
                        <span className="px-2 py-0.5 bg-gray-100 text-[10px] font-bold text-gray-500 rounded-full">{group.color}</span>
                      )}
                      {pendingCount === 0 && (
                        <span className="px-2 py-0.5 bg-green-50 text-green-600 text-[10px] font-bold rounded-full flex items-center gap-1">
                          <CheckCircle size={10} /> Semua sudah notif
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-4 mt-1">
                      <span className="text-[12px] text-gray-500">{group.alerts.length} subscriber</span>
                      {pendingCount > 0 && (
                        <span className="text-[12px] text-amber-600 font-bold">{pendingCount} belum dinotifikasi</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {pendingCount > 0 && (
                      <button
                        onClick={() => handleBlast(group)}
                        disabled={blasting[group.key]}
                        className="flex items-center gap-2 px-4 py-2 bg-[#131317] text-white rounded-xl text-[11px] font-black uppercase tracking-widest hover:bg-black transition-colors disabled:opacity-50"
                      >
                        {blasting[group.key] ? (
                          <RefreshCw size={13} className="animate-spin" />
                        ) : (
                          <Send size={13} />
                        )}
                        Blast Notifikasi ({pendingCount})
                      </button>
                    )}
                    <button
                      onClick={() => handleDeleteGroup(group)}
                      className="p-2 text-gray-300 hover:text-red-500 transition-colors rounded-xl hover:bg-red-50"
                    >
                      <Trash2 size={16} />
                    </button>
                    <button
                      onClick={() => setExpanded(prev => ({ ...prev, [group.key]: !isExpanded }))}
                      className="p-2 text-gray-400 hover:text-black transition-colors rounded-xl hover:bg-gray-50"
                    >
                      {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </button>
                  </div>
                </div>

                {/* Blast result feedback */}
                {blastResults[group.key] && (
                  <div className="mx-5 mb-4 px-4 py-2 bg-gray-50 border border-gray-200 rounded-xl text-[12px] font-bold text-gray-700">
                    {blastResults[group.key]}
                  </div>
                )}

                {/* Email List (expanded) */}
                {isExpanded && (
                  <div className="border-t border-gray-100">
                    <div className="px-5 py-3 bg-gray-50 grid grid-cols-3 gap-4 text-[10px] font-black uppercase tracking-widest text-gray-400">
                      <span>Email</span>
                      <span>Tanggal Daftar</span>
                      <span>Status</span>
                    </div>
                    {group.alerts.map(alert => (
                      <div key={alert.id} className="px-5 py-3 grid grid-cols-3 gap-4 border-t border-gray-50 items-center">
                        <span className="text-[13px] font-medium text-gray-700 truncate">{alert.email}</span>
                        <span className="text-[12px] text-gray-400">
                          {alert.createdAt?.toDate
                            ? alert.createdAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
                            : '—'}
                        </span>
                        <div className="flex items-center gap-2">
                          {alert.notified ? (
                            <span className="px-2 py-0.5 bg-green-50 text-green-600 text-[10px] font-bold rounded-full">Terkirim</span>
                          ) : (
                            <span className="px-2 py-0.5 bg-amber-50 text-amber-600 text-[10px] font-bold rounded-full">Pending</span>
                          )}
                          <button
                            onClick={() => handleDeleteOne(alert.id)}
                            className="text-gray-200 hover:text-red-400 transition-colors"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
