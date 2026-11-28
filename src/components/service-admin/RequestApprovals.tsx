"use client";

import { useState, useEffect } from 'react';
import { db, auth } from "@/lib/firebase";
import { collection, query, onSnapshot, where, doc, updateDoc, addDoc, serverTimestamp, runTransaction } from 'firebase/firestore';
import { ClipboardCheck, Check, X, Clock } from 'lucide-react';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import { clearHandoffUnreadFor } from '@/lib/ticketHandoff';

interface RequestApprovalsProps {
  agent: any;
}

// Daftar terpusat semua "Request Ambil Duluan" yang lagi nunggu ACC. Approve langsung
// menyerahkan tiket ke teknisi yang request (status On Check); reject balikin ke antrean.
export default function RequestApprovals({ agent }: RequestApprovalsProps) {
  const [tickets, setTickets] = useState<any[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const q = query(collection(db, 'tickets'), where('requestTakeStatus', '==', 'Pending'));
    const unsub = onSnapshot(q, snap => {
      const rows = snap.docs.map(d => ({ id: d.id, ...d.data() as any }));
      rows.sort((a, b) => (a.createdAt?.toMillis() || 0) - (b.createdAt?.toMillis() || 0));
      setTickets(rows);
    }, (err) => console.warn("Supressed request-approvals sync:", err.message));
    return () => unsub();
  }, []);

  const formatIntakeDate = (ticket: any) => {
    const ts = ticket.createdAt;
    if (!ts) return '-';
    const date = ts.toDate ? ts.toDate() : new Date(ts);
    return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  };

  const getWaitingSince = (ticket: any) => {
    const ts = ticket.updatedAt || ticket.createdAt;
    if (!ts) return '';
    const ms = ts.toDate ? ts.toDate().getTime() : new Date(ts).getTime();
    const diffMins = Math.floor((Date.now() - ms) / 60000);
    if (diffMins < 60) return `${diffMins} mnt lalu`;
    const diffHrs = Math.floor(diffMins / 60);
    if (diffHrs < 24) return `${diffHrs} jam lalu`;
    return `${Math.floor(diffHrs / 24)} hari lalu`;
  };

  // ACC = tiket langsung dipegang teknisi yang request & masuk "Sedang Dicek". Dulu cuma
  // nandain requestTakeStatus 'Approved' dan tiketnya tetap nganggur di Antrean Masuk,
  // jadi teknisi lain (yang pegang tiket terlama) masih bisa nyerobot duluan.
  const handleApprove = async (ticket: any) => {
    setBusyId(ticket.id);
    const techName = ticket.requestTakeName || ticket.requestTakeBy;
    const autoMessage = '⚙️ Teknisi mengambil tiket ini dan langsung mulai melakukan pengecekan menyeluruh pada perangkat Anda.';
    const ticketRef = doc(db, 'tickets', ticket.id);
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ticketRef);
        if (!snap.exists()) throw new Error('NOT_FOUND');
        const data = snap.data();
        if (data.requestTakeStatus !== 'Pending' || !data.requestTakeBy) throw new Error('NO_REQUEST');
        if (data.agentEmail && data.agentEmail !== data.requestTakeBy) throw new Error('ALREADY_TAKEN');
        tx.update(ticketRef, {
          agentEmail: data.requestTakeBy,
          agentName: data.requestTakeName || String(data.requestTakeBy).split('@')[0],
          // Request-nya udah terpenuhi (tiket udah dipegang) — dibersihin biar kalau tiket
          // nanti dilepas lagi ke antrean, nggak nyangkut "ke-reserve" buat teknisi ini.
          requestTakeBy: null,
          requestTakeName: null,
          requestTakeStatus: null,
          ...(data.status === 'In Queue' ? {
            status: 'On Check',
            firstQueuedAt: data.firstQueuedAt || data.techQueuedAt || data.deviceArrivedAt || data.inQueueAt || serverTimestamp(),
            techQueuedAt: data.techQueuedAt || serverTimestamp(),
            assignedAt: serverTimestamp(),
            ...clearHandoffUnreadFor('TECH'),
            unreadCustomer: true,
            lastMessage: autoMessage,
          } : {}),
          updatedAt: serverTimestamp(),
        });
      });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Admin ${agent.name || agent.email} menyetujui request ambil duluan dari Teknisi ${techName}. Tiket langsung dipegang ${techName} dan masuk pengecekan.`,
        createdAt: serverTimestamp()
      });
      if (ticket.status === 'In Queue') {
        await addDoc(collection(db, `tickets/${ticket.id}/messages`), {
          text: autoMessage, senderId: 'system', senderName: 'System', isSystem: true, createdAt: serverTimestamp()
        });
        if (ticket.userEmail) {
          fetch('/api/send-service-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
            body: JSON.stringify({ email: ticket.userEmail, ticketId: ticket.id, status: 'On Check', brand: ticket.brand, customerName: ticket.userName, productName: ticket.productName, message: autoMessage })
          }).catch(err => console.warn('Gagal menembak API email notifikasi:', err));
        }
      }
      toast.success(`Disetujui — tiket masuk "Sedang Dicek" atas nama ${techName}.`);
    } catch (e: any) {
      if (e?.message === 'ALREADY_TAKEN') toast.error('Gagal — tiket ini sudah dipegang teknisi lain.');
      else if (e?.message === 'NO_REQUEST') toast.error('Request ini sudah tidak aktif.');
      else toast.error('Gagal menyetujui request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (ticket: any) => {
    const ok = await PremiumConfirm.fire({
      title: 'Tolak request ini?',
      text: `Tiket ${ticket.id} kembali ke antrean umum dan request ${ticket.requestTakeName || ticket.requestTakeBy} dihapus.`,
      icon: 'warning',
      confirmButtonText: 'Ya, tolak',
    });
    if (!ok.isConfirmed) return;
    setBusyId(ticket.id);
    try {
      const rejectedName = ticket.requestTakeName || ticket.requestTakeBy;
      await updateDoc(doc(db, 'tickets', ticket.id), { requestTakeBy: null, requestTakeName: null, requestTakeStatus: null });
      await addDoc(collection(db, `tickets/${ticket.id}/logs`), {
        text: `Admin ${agent.name || agent.email} menolak request ambil duluan dari Teknisi ${rejectedName}. Tiket kembali ke antrean umum.`,
        createdAt: serverTimestamp()
      });
      toast.success('Request ditolak, tiket kembali ke antrean umum.');
    } catch {
      toast.error('Gagal menolak request.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[#F8FAFC] overflow-y-auto custom-scrollbar">
      <div className="px-4 md:px-8 pt-5 md:pt-8 pb-4 md:pb-6 shrink-0">
        <h1 className="text-xl font-bold text-black flex items-center gap-3">
          <ClipboardCheck className="text-cyan-600" size={24}/> Approval Ambil Tiket
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Request "Ambil Duluan" dari teknisi yang menunggu persetujuan
        </p>
      </div>

      <div className="px-4 md:px-8 pb-6 md:pb-8">
        {tickets.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-100 p-16 text-center shadow-sm">
            <ClipboardCheck size={40} className="text-gray-200 mx-auto mb-4"/>
            <p className="text-sm font-bold text-gray-400 uppercase tracking-widest">Tidak ada request menunggu</p>
          </div>
        ) : (
          <div className="space-y-3">
            {tickets.map(ticket => (
              <div key={ticket.id} className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm flex flex-col md:flex-row md:items-center gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className="text-xs font-bold text-gray-500 font-mono">{ticket.id}</span>
                    <span className="text-xs font-medium text-gray-400 flex items-center gap-1"><Clock size={10}/> {getWaitingSince(ticket)}</span>
                  </div>
                  <p className="font-extrabold text-black text-sm">{ticket.productName}</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Pelanggan <span className="font-bold text-black">{ticket.userName || ticket.guestName || 'Pelanggan'}</span>
                    <span className="text-gray-300 mx-1.5">•</span>
                    Masuk <span className="font-bold text-gray-700">{formatIntakeDate(ticket)}</span>
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Diminta oleh <span className="font-bold text-cyan-700">{ticket.requestTakeName || ticket.requestTakeBy}</span>
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 max-md:w-full">
                  <button
                    onClick={() => handleReject(ticket)}
                    disabled={busyId === ticket.id}
                    className="flex-1 md:flex-none justify-center flex items-center gap-1.5 bg-white border border-red-200 text-red-600 hover:bg-red-50 px-4 h-11 md:h-10 rounded-xl text-sm font-semibold transition disabled:opacity-50"
                  >
                    <X size={14}/> Tolak
                  </button>
                  <button
                    onClick={() => handleApprove(ticket)}
                    disabled={busyId === ticket.id}
                    className="flex-[2] md:flex-none justify-center flex items-center gap-1.5 bg-black text-white hover:bg-gray-800 px-4 h-11 md:h-10 rounded-xl text-sm font-semibold transition disabled:opacity-50"
                  >
                    <Check size={14}/> Setujui &amp; Mulai Cek
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
