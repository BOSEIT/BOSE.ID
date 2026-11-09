"use client";

import { useState, useEffect, useRef } from 'react';
import { db, auth } from '@/lib/firebase';
import {
  collection, query, orderBy, onSnapshot,
  addDoc, updateDoc, doc, serverTimestamp,
} from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { Send, MessageCircle, CheckCheck, X } from 'lucide-react';

interface Session {
  id: string;
  customerName: string;
  status: 'OPEN' | 'CLOSED';
  lastMessage: string;
  lastMessageAt: any;
  unreadAdmin: number;
  createdAt: any;
}

interface Message {
  id: string;
  text: string;
  sender: 'customer' | 'agent';
  senderName: string;
  createdAt: any;
}

export default function AdminChatPage() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedSession, setSelectedSession] = useState<Session | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [agentName, setAgentName] = useState('Sales Team');
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Get current user display name
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (user?.displayName) setAgentName(user.displayName);
    });
    return () => unsub();
  }, []);

  // Subscribe to all chat sessions
  useEffect(() => {
    const q = query(collection(db, 'chat_sessions'), orderBy('lastMessageAt', 'desc'));
    return onSnapshot(q, (snap) => {
      setSessions(snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })) as Session[]);
    });
  }, []);

  // Subscribe to messages of selected session
  useEffect(() => {
    if (!selectedSession) { setMessages([]); return; }
    const q = query(collection(db, 'chat_sessions', selectedSession.id, 'messages'), orderBy('createdAt', 'asc'));
    return onSnapshot(q, (snap) => {
      setMessages(snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })) as Message[]);
      // Reset unread counter for admin when they open the session
      updateDoc(doc(db, 'chat_sessions', selectedSession.id), { unreadAdmin: 0 }).catch(() => {});
    });
  }, [selectedSession?.id]);

  // Auto-scroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendReply = async () => {
    if (!inputText.trim() || !selectedSession || sending) return;
    const text = inputText.trim();
    setInputText('');
    setSending(true);
    try {
      await addDoc(collection(db, 'chat_sessions', selectedSession.id, 'messages'), {
        text,
        sender: 'agent',
        senderName: agentName,
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'chat_sessions', selectedSession.id), {
        lastMessage: text,
        lastMessageAt: serverTimestamp(),
      });
    } finally {
      setSending(false);
    }
  };

  const closeSession = async (sessionId: string) => {
    await updateDoc(doc(db, 'chat_sessions', sessionId), { status: 'CLOSED' });
    if (selectedSession?.id === sessionId) setSelectedSession(null);
  };

  const formatTime = (ts: any) => {
    if (!ts?.toDate) return '';
    const d = ts.toDate();
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    return isToday
      ? d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
  };

  const openSessions = sessions.filter(s => s.status === 'OPEN');
  const closedSessions = sessions.filter(s => s.status === 'CLOSED');

  return (
    <div className="h-[calc(100vh-64px)] flex flex-col">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black uppercase tracking-tight">Live Chat</h1>
          <p className="text-[13px] text-gray-500 mt-1">
            {openSessions.length} sesi aktif · {closedSessions.length} selesai
          </p>
        </div>
      </div>

      <div className="flex flex-1 gap-6 min-h-0">
        {/* Session list */}
        <div className="w-[280px] shrink-0 flex flex-col gap-2 overflow-y-auto pr-2">
          {sessions.length === 0 && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <MessageCircle size={32} className="text-gray-300 mb-3" />
              <p className="text-[13px] text-gray-400 font-medium">Belum ada chat masuk</p>
            </div>
          )}

          {openSessions.length > 0 && (
            <>
              <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 px-1 mb-1">Aktif</p>
              {openSessions.map(session => (
                <SessionCard
                  key={session.id}
                  session={session}
                  isSelected={selectedSession?.id === session.id}
                  onSelect={() => setSelectedSession(session)}
                  onClose={() => closeSession(session.id)}
                  formatTime={formatTime}
                />
              ))}
            </>
          )}

          {closedSessions.length > 0 && (
            <>
              <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 px-1 mb-1 mt-4">Selesai</p>
              {closedSessions.map(session => (
                <SessionCard
                  key={session.id}
                  session={session}
                  isSelected={selectedSession?.id === session.id}
                  onSelect={() => setSelectedSession(session)}
                  onClose={() => {}}
                  formatTime={formatTime}
                />
              ))}
            </>
          )}
        </div>

        {/* Chat panel */}
        <div className="flex-1 bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col min-h-0 overflow-hidden">
          {!selectedSession ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
              <MessageCircle size={40} className="text-gray-200 mb-4" />
              <p className="text-[14px] font-bold text-gray-400 uppercase tracking-widest">Pilih sesi chat</p>
            </div>
          ) : (
            <>
              {/* Chat header */}
              <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
                <div>
                  <p className="font-black text-[15px]">{selectedSession.customerName}</p>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {selectedSession.status === 'OPEN'
                      ? <span className="text-green-500 font-bold">● Aktif</span>
                      : <span className="text-gray-400 font-bold">● Selesai</span>}
                  </p>
                </div>
                {selectedSession.status === 'OPEN' && (
                  <button
                    onClick={() => closeSession(selectedSession.id)}
                    className="flex items-center gap-2 px-4 py-2 border border-gray-200 rounded-xl text-[12px] font-bold text-gray-500 hover:bg-gray-50 hover:text-black transition-colors"
                  >
                    <CheckCheck size={14} /> Tutup Sesi
                  </button>
                )}
              </div>

              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-3">
                {messages.map((msg) => (
                  <div key={msg.id} className={`flex flex-col ${msg.sender === 'agent' ? 'items-end' : 'items-start'}`}>
                    <span className="text-[10px] text-gray-400 mb-1 px-1">{msg.senderName}</span>
                    <div className={`max-w-[65%] px-4 py-3 rounded-2xl text-[13px] leading-relaxed ${
                      msg.sender === 'agent'
                        ? 'bg-[#131317] text-white rounded-br-sm'
                        : 'bg-gray-100 text-[#131317] rounded-bl-sm'
                    }`}>
                      {msg.text}
                    </div>
                    <span className="text-[10px] text-gray-400 mt-1 px-1">{formatTime(msg.createdAt)}</span>
                  </div>
                ))}
                <div ref={messagesEndRef} />
              </div>

              {/* Reply input */}
              {selectedSession.status === 'OPEN' && (
                <div className="border-t border-gray-100 p-4 flex gap-3 shrink-0">
                  <input
                    className="flex-1 border border-gray-200 rounded-xl px-4 py-3 text-[13px] outline-none focus:border-black transition-colors"
                    placeholder="Ketik balasan..."
                    value={inputText}
                    onChange={e => setInputText(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(); } }}
                  />
                  <button
                    onClick={sendReply}
                    disabled={!inputText.trim() || sending}
                    className="w-12 h-12 bg-[#131317] text-white rounded-xl flex items-center justify-center disabled:opacity-40 hover:bg-black/80 transition-colors shrink-0"
                  >
                    <Send size={16} />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function SessionCard({ session, isSelected, onSelect, onClose, formatTime }: {
  session: Session;
  isSelected: boolean;
  onSelect: () => void;
  onClose: () => void;
  formatTime: (ts: any) => string;
}) {
  return (
    <div
      onClick={onSelect}
      className={`relative flex items-start gap-3 p-3 rounded-xl cursor-pointer transition-all border ${
        isSelected ? 'bg-[#131317] text-white border-transparent' : 'bg-white border-gray-100 hover:bg-gray-50'
      }`}
    >
      <div className={`w-9 h-9 rounded-full flex items-center justify-center font-black text-[13px] shrink-0 ${isSelected ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-600'}`}>
        {session.customerName[0]?.toUpperCase() || '?'}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-1">
          <p className={`text-[13px] font-black truncate ${isSelected ? 'text-white' : 'text-[#131317]'}`}>{session.customerName}</p>
          <span className={`text-[10px] shrink-0 ${isSelected ? 'text-gray-300' : 'text-gray-400'}`}>{formatTime(session.lastMessageAt)}</span>
        </div>
        <p className={`text-[11px] truncate mt-0.5 ${isSelected ? 'text-gray-300' : 'text-gray-400'}`}>{session.lastMessage || '—'}</p>
      </div>
      {session.unreadAdmin > 0 && !isSelected && (
        <span className="absolute top-2 right-2 w-4 h-4 bg-red-500 text-white text-[9px] font-black rounded-full flex items-center justify-center">
          {session.unreadAdmin}
        </span>
      )}
      {session.status === 'OPEN' && !isSelected && (
        <button
          onClick={e => { e.stopPropagation(); onClose(); }}
          className="absolute bottom-2 right-2 text-gray-300 hover:text-gray-600 transition-colors opacity-0 group-hover:opacity-100"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}
