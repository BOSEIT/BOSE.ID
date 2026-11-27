"use client";

import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useEffect, useRef, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import {
  collection, getDocs, doc, deleteDoc, query, orderBy, limit,
  addDoc, onSnapshot, updateDoc, serverTimestamp,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { Star, Trash2, Search, Package, MessageCircle, Send, CheckCheck, Users } from 'lucide-react';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { createClient } from 'next-sanity';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

/* ─── Types ─── */
interface ChatSession {
  id: string;
  customerName: string;
  status: 'OPEN' | 'CLOSED';
  lastMessage: string;
  lastMessageAt: any;
  unreadAdmin: number;
  createdAt: any;
}
interface ChatMessage {
  id: string;
  text: string;
  sender: 'customer' | 'agent';
  senderName: string;
  createdAt: any;
}

export default function CustomerOrganizationPage() {
  const [tab, setTab] = useState<'REVIEWS' | 'CHAT'>('REVIEWS');
  const router = useRouter();
  const [agentName, setAgentName] = useState('Sales Team');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin9726/login');
      if (user?.displayName) setAgentName(user.displayName);
    });
    return () => unsub();
  }, []);

  return (
    <div className="pb-20">
      {/* Page Header */}
      <div className="flex items-center gap-4 mb-6">
        <Users size={24} />
        <div>
          <h1 className="text-2xl font-black uppercase tracking-tight">Customer Organization</h1>
          <p className="text-[13px] text-gray-500 mt-0.5">Kelola ulasan produk dan konsultasi pra-pembelian dari pelanggan.</p>
        </div>
      </div>

      {/* Tab switcher */}
      <div className="flex gap-2 mb-8 border-b border-gray-100 pb-0">
        {([
          { key: 'REVIEWS', label: 'Customer Reviews', icon: Star },
          { key: 'CHAT',    label: 'Live Consultation', icon: MessageCircle },
        ] as const).map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex items-center gap-2 px-5 py-3 text-[13px] font-black uppercase tracking-widest border-b-2 transition-all -mb-px ${
              tab === t.key ? 'border-[#131317] text-[#131317]' : 'border-transparent text-gray-400 hover:text-black'
            }`}
          >
            <t.icon size={15} /> {t.label}
          </button>
        ))}
      </div>

      {tab === 'REVIEWS' && <ReviewsTab />}
      {tab === 'CHAT' && <ChatTab agentName={agentName} />}
    </div>
  );
}

/* ═══════════════════════════════════════════════
   REVIEWS TAB
═══════════════════════════════════════════════ */
function ReviewsTab() {
  const [reviews, setReviews] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  const fetchData = async () => {
    setLoading(true);
    try {
      const sanityProducts = await sanityClient.fetch(`*[_type == "product"] { _id, name, "imageUrl": images[0].asset->url }`);
      setProducts(sanityProducts);
      const q = query(collection(db, 'reviews'), orderBy('createdAt', 'desc'));
      const snapshot = await getDocs(q);
      setReviews(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (error) {
      console.error('Gagal menarik data ulasan:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchData(); }, []);

  const handleDeleteReview = async (id: string) => {
    const result = await PremiumConfirm.fire({ title: 'Hapus Ulasan?', text: 'Hapus ulasan ini secara permanen?', icon: 'warning', confirmButtonText: 'Ya, Hapus' });
    if (result.isConfirmed) {
      try {
        await deleteDoc(doc(db, 'reviews', id));
        PremiumAlert.fire({ title: 'Terhapus', text: 'Ulasan berhasil dihapus.', icon: 'success' });
        fetchData();
      } catch {
        PremiumAlert.fire({ title: 'Error', text: 'Gagal menghapus ulasan.', icon: 'error' });
      }
    }
  };

  const getProductInfo = (productId: string) => products.find(p => p._id === productId) || { name: 'Unknown Product', imageUrl: null };
  const filtered = reviews.filter(r => r.comment?.toLowerCase().includes(searchTerm.toLowerCase()) || r.userName?.toLowerCase().includes(searchTerm.toLowerCase()));
  const avgGlobal = reviews.length > 0 ? (reviews.reduce((s, r) => s + r.rating, 0) / reviews.length).toFixed(1) : '0.0';

  if (loading) return <div className="p-10 font-bold animate-pulse text-gray-500">Memuat ulasan...</div>;

  return (
    <div>
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-6 gap-4">
        <div className="relative w-full md:w-80">
          <Search className="absolute left-3 top-3 text-gray-400" size={16} />
          <EnterSearchInput placeholder="Cari ulasan atau nama kustomer ↵" value={searchTerm} onSearch={(term) => setSearchTerm(term)}
            className="w-full pl-9 pr-4 py-2.5 border border-gray-300 rounded-lg text-sm font-medium outline-none focus:border-black transition-all shadow-sm" />
        </div>
        <div className="bg-white px-6 py-3 rounded-lg border border-gray-200 shadow-sm flex items-center gap-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Global Rating</p>
            <p className="text-xl font-black">{avgGlobal} <span className="text-sm text-gray-400">/ 5.0</span></p>
          </div>
          <Star size={24} className="fill-yellow-400 text-yellow-400" />
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-x-auto w-full">
        <table className="w-full text-left border-collapse min-w-[800px]">
          <thead>
            <tr className="bg-gray-50 border-b border-gray-200 text-[11px] uppercase tracking-widest text-gray-500">
              <th className="p-4 font-bold w-1/4">Product</th>
              <th className="p-4 font-bold w-1/4">Customer</th>
              <th className="p-4 font-bold w-2/5">Review</th>
              <th className="p-4 font-bold text-center">Action</th>
            </tr>
          </thead>
          <tbody className="text-sm">
            {filtered.length === 0 ? (
              <tr><td colSpan={4} className="text-center p-8 text-gray-400">Belum ada ulasan yang sesuai.</td></tr>
            ) : filtered.map(rev => {
              const prod = getProductInfo(rev.productId);
              return (
                <tr key={rev.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                  <td className="p-4 align-top">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 bg-gray-50 border border-gray-100 rounded-lg p-1 shrink-0">
                        {prod.imageUrl ? <img src={prod.imageUrl} alt="product" className="w-full h-full object-contain mix-blend-multiply" /> : <Package size={20} className="text-gray-300 m-auto mt-1" />}
                      </div>
                      <p className="font-bold text-[#131317] text-xs line-clamp-2">{prod.name}</p>
                    </div>
                  </td>
                  <td className="p-4 align-top">
                    <p className="font-bold text-sm text-[#131317] uppercase tracking-wide">{rev.userName}</p>
                    <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-1">
                      {rev.createdAt?.toDate ? rev.createdAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                    </p>
                  </td>
                  <td className="p-4 align-top">
                    <div className="flex gap-0.5 mb-2">{[1,2,3,4,5].map(i => <Star key={i} size={14} className={i <= rev.rating ? 'fill-yellow-500 text-yellow-500' : 'fill-gray-200 text-gray-200'} />)}</div>
                    <p className="text-gray-600 text-[13px] leading-relaxed italic border-l-2 border-gray-200 pl-3">"{rev.comment}"</p>
                  </td>
                  <td className="p-4 align-top text-center">
                    <button onClick={() => handleDeleteReview(rev.id)} className="text-gray-400 hover:text-red-500 hover:bg-red-50 p-2 rounded-lg transition" title="Hapus Ulasan">
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Render product mentions in admin chat bubbles
function renderAdminMsg(text: string, dark: boolean) {
  const parts = text.split(/(%%PRODUCT:[^%]+%%)/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/%%PRODUCT:([^:]+):([^%]+)%%/);
        if (m) {
          const [, name, slug] = m;
          return (
            <a key={i} href={`/product/${slug}`} target="_blank" rel="noopener noreferrer"
              className={`flex items-center gap-1.5 mt-1.5 px-3 py-2 rounded-xl text-[11px] font-black transition-colors w-max max-w-full ${
                dark ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-black/5 hover:bg-black/10 text-[#131317]'
              }`}>
              🔗 {name}
            </a>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

/* ═══════════════════════════════════════════════
   CHAT TAB (Live Consultation)
═══════════════════════════════════════════════ */
function ChatTab({ agentName }: { agentName: string }) {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [selectedSession, setSelectedSession] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const q = query(collection(db, 'chat_sessions'), orderBy('lastMessageAt', 'desc'), limit(100));
    return onSnapshot(q, snap => setSessions(snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })) as ChatSession[]));
  }, []);

  useEffect(() => {
    if (!selectedSession) { setMessages([]); return; }
    const q = query(collection(db, 'chat_sessions', selectedSession.id, 'messages'), orderBy('createdAt', 'asc'));
    const unsub = onSnapshot(q, snap => {
      setMessages(snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })) as ChatMessage[]);
      updateDoc(doc(db, 'chat_sessions', selectedSession.id), { unreadAdmin: 0 }).catch(() => {});
    });
    return () => unsub();
  }, [selectedSession?.id]);

  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const sendReply = async () => {
    if (!inputText.trim() || !selectedSession || sending) return;
    const text = inputText.trim();
    setInputText('');
    setSending(true);
    try {
      await addDoc(collection(db, 'chat_sessions', selectedSession.id, 'messages'), {
        text, sender: 'agent', senderName: agentName, createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'chat_sessions', selectedSession.id), { lastMessage: text, lastMessageAt: serverTimestamp() });
    } catch (err) {
      console.error('Gagal mengirim pesan:', err);
      setInputText(text); // restore message so agent doesn't lose their reply
    } finally {
      setSending(false);
    }
  };

  const closeSession = async (id: string) => {
    await updateDoc(doc(db, 'chat_sessions', id), { status: 'CLOSED' });
    if (selectedSession?.id === id) setSelectedSession(null);
  };

  const formatTime = (ts: any) => {
    if (!ts?.toDate) return '';
    const d = ts.toDate();
    const isToday = d.toDateString() === new Date().toDateString();
    return isToday
      ? d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  };

  // Sort: unread first, then by lastMessageAt
  const openSessions = sessions
    .filter(s => s.status === 'OPEN')
    .sort((a, b) => (b.unreadAdmin || 0) - (a.unreadAdmin || 0));
  const closedSessions = sessions.filter(s => s.status === 'CLOSED');
  const totalUnread = openSessions.reduce((s, sess) => s + (sess.unreadAdmin || 0), 0);

  return (
    <div className="flex gap-6 min-h-[600px]">
      {/* Session list */}
      <div className="w-[280px] shrink-0 flex flex-col gap-1.5 overflow-y-auto pr-1">
        {sessions.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <MessageCircle size={32} className="text-gray-300 mb-3" />
            <p className="text-[13px] text-gray-400 font-medium">Belum ada chat masuk</p>
          </div>
        )}
        {openSessions.length > 0 && <>
          <div className="flex items-center gap-2 px-1 mb-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">Aktif ({openSessions.length})</p>
            {totalUnread > 0 && (
              <span className="px-1.5 py-0.5 bg-red-500 text-white text-[9px] font-black rounded-full">{totalUnread} belum dibaca</span>
            )}
          </div>
          {openSessions.map(s => (
            <SessionItem key={s.id} session={s} isSelected={selectedSession?.id === s.id}
              onSelect={() => setSelectedSession(s)} onClose={() => closeSession(s.id)} formatTime={formatTime} />
          ))}
        </>}
        {closedSessions.length > 0 && <>
          <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 px-1 mb-1 mt-4">Selesai ({closedSessions.length})</p>
          {closedSessions.map(s => (
            <SessionItem key={s.id} session={s} isSelected={selectedSession?.id === s.id}
              onSelect={() => setSelectedSession(s)} onClose={() => {}} formatTime={formatTime} />
          ))}
        </>}
      </div>

      {/* Chat panel */}
      <div className="flex-1 bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col overflow-hidden">
        {!selectedSession ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <MessageCircle size={40} className="text-gray-200 mb-4" />
            <p className="text-[14px] font-bold text-gray-400 uppercase tracking-widest">Pilih sesi chat</p>
            <p className="text-[12px] text-gray-300 mt-1">Klik nama customer di sebelah kiri</p>
          </div>
        ) : (
          <>
            <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
              <div>
                <p className="font-black text-[15px]">{selectedSession.customerName}</p>
                <p className="text-[11px] mt-0.5">
                  {selectedSession.status === 'OPEN'
                    ? <span className="text-green-500 font-bold">● Aktif</span>
                    : <span className="text-gray-400 font-bold">● Selesai</span>}
                </p>
              </div>
              {selectedSession.status === 'OPEN' && (
                <button onClick={() => closeSession(selectedSession.id)}
                  className="flex items-center gap-2 px-4 py-2 border border-gray-200 rounded-xl text-[12px] font-bold text-gray-500 hover:bg-gray-50 hover:text-black transition-colors">
                  <CheckCheck size={14} /> Tutup Sesi
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-3">
              {messages.map(msg => (
                <div key={msg.id} className={`flex flex-col ${msg.sender === 'agent' ? 'items-end' : 'items-start'}`}>
                  <span className="text-[10px] text-gray-400 mb-1 px-1">{msg.senderName}</span>
                  <div className={`max-w-[65%] px-4 py-3 rounded-2xl text-[13px] leading-relaxed ${
                    msg.sender === 'agent' ? 'bg-[#131317] text-white rounded-br-sm' : 'bg-gray-100 text-[#131317] rounded-bl-sm'
                  }`}>
                    {renderAdminMsg(msg.text, msg.sender === 'agent')}
                  </div>
                  <span className="text-[10px] text-gray-400 mt-1 px-1">{formatTime(msg.createdAt)}</span>
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>
            {selectedSession.status === 'OPEN' && (
              <div className="border-t border-gray-100 p-4 flex gap-3 shrink-0">
                <input className="flex-1 border border-gray-200 rounded-xl px-4 py-3 text-[13px] outline-none focus:border-black transition-colors"
                  placeholder="Ketik balasan..." value={inputText} onChange={e => setInputText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(); } }} />
                <button onClick={sendReply} disabled={!inputText.trim() || sending}
                  className="w-12 h-12 bg-[#131317] text-white rounded-xl flex items-center justify-center disabled:opacity-40 hover:bg-black/80 transition-colors shrink-0">
                  <Send size={16} />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function SessionItem({ session, isSelected, onSelect, onClose, formatTime }: {
  session: ChatSession; isSelected: boolean;
  onSelect: () => void; onClose: () => void;
  formatTime: (ts: any) => string;
}) {
  const hasUnread = (session.unreadAdmin || 0) > 0;
  return (
    <div onClick={onSelect} className={`relative flex items-start gap-3 p-3 rounded-xl cursor-pointer transition-all border ${
      isSelected
        ? 'bg-[#131317] text-white border-transparent'
        : hasUnread
          ? 'bg-blue-50 border-blue-200 hover:bg-blue-100'
          : 'bg-white border-gray-100 hover:bg-gray-50'
    }`}>
      <div className={`w-9 h-9 rounded-full flex items-center justify-center font-black text-[13px] shrink-0 ${isSelected ? 'bg-white/20' : hasUnread ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-600'}`}>
        {session.customerName[0]?.toUpperCase() || '?'}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-1">
          <p className={`text-[13px] font-black truncate ${isSelected ? 'text-white' : 'text-[#131317]'}`}>{session.customerName}</p>
          <span className={`text-[10px] shrink-0 ${isSelected ? 'text-gray-300' : 'text-gray-400'}`}>{formatTime(session.lastMessageAt)}</span>
        </div>
        <p className={`text-[11px] truncate mt-0.5 ${isSelected ? 'text-gray-300' : 'text-gray-400'}`}>{session.lastMessage || '—'}</p>
      </div>
      <div className="flex flex-col items-end gap-1 shrink-0">
        {session.unreadAdmin > 0 && !isSelected && (
          <span className="w-4 h-4 bg-red-500 text-white text-[9px] font-black rounded-full flex items-center justify-center">{session.unreadAdmin}</span>
        )}
        {session.status === 'OPEN' && !isSelected && (
          <button onClick={e => { e.stopPropagation(); onClose(); }}
            className="text-[10px] text-gray-300 hover:text-red-400 transition-colors font-bold leading-none"
            title="Tutup sesi">✕</button>
        )}
      </div>
    </div>
  );
}
