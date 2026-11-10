"use client";

import { useState, useEffect, useRef, useCallback } from 'react';
import { MessageCircle, X, Send, ChevronDown, Search } from 'lucide-react';
import { db, auth } from '@/lib/firebase';
import {
  collection, addDoc, onSnapshot, orderBy,
  query, serverTimestamp, doc, updateDoc,
} from 'firebase/firestore';
import { signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { useChatFocusStore } from '@/store/chatFocus';

interface Message {
  id: string;
  text: string;
  sender: 'customer' | 'agent';
  senderName: string;
  createdAt: any;
}

interface SearchProduct {
  _id: string;
  name: string;
  slug: string;
  imageUrl?: string;
  price?: number;
}

const SESSION_KEY = 'bose_chat_session';
const READ_COUNT_KEY = 'bose_chat_read_count';
const SANITY_PROJECT = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
const SANITY_DATASET = process.env.NEXT_PUBLIC_SANITY_DATASET || 'production';

// Parse %%PRODUCT:name:slug%% in message text
function renderMessageText(text: string, bubbleDark: boolean) {
  const parts = text.split(/(%%PRODUCT:[^%]+%%)/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/%%PRODUCT:([^:]+):([^%]+)%%/);
        if (m) {
          const [, name, slug] = m;
          return (
            <a key={i} href={`/product/${slug}`} target="_blank" rel="noopener noreferrer"
              className={`flex items-center gap-2 mt-1.5 px-3 py-2 rounded-xl text-[11px] font-black transition-colors w-max max-w-full ${
                bubbleDark ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-black/5 hover:bg-black/10 text-[#131317]'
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

export default function LiveChatWidget() {
  const isChatFocused = useChatFocusStore((s) => s.isChatFocused);
  const [isOpen, setIsOpen] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [isSessionClosed, setIsSessionClosed] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [sending, setSending] = useState(false);
  const [loggedInName, setLoggedInName] = useState<string | null>(null);

  // @ product search
  const [showProductSearch, setShowProductSearch] = useState(false);
  const [productQuery, setProductQuery] = useState('');
  const [productResults, setProductResults] = useState<SearchProduct[]>([]);
  const [mentionStart, setMentionStart] = useState(0);
  const [searchLoading, setSearchLoading] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastReadAgentCountRef = useRef(0);

  // Auth setup
  useEffect(() => {
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        await signInAnonymously(auth).catch(() => {});
      } else if (!user.isAnonymous) {
        const name = user.displayName || user.email?.split('@')[0] || 'Customer';
        setLoggedInName(name);
      }
    });
  }, []);

  // Restore session + last-read count from localStorage
  useEffect(() => {
    const saved = localStorage.getItem(SESSION_KEY);
    if (saved) {
      try {
        const { id, name } = JSON.parse(saved);
        setSessionId(id);
        setCustomerName(name);
      } catch {
        localStorage.removeItem(SESSION_KEY);
      }
    }
    const savedCount = localStorage.getItem(READ_COUNT_KEY);
    if (savedCount) lastReadAgentCountRef.current = parseInt(savedCount, 10) || 0;
  }, []);

  // Subscribe to messages + session status
  useEffect(() => {
    if (!sessionId) return;
    const noop = () => {};
    const unsubMsg = onSnapshot(
      query(collection(db, 'chat_sessions', sessionId, 'messages'), orderBy('createdAt', 'asc')),
      (snap) => {
        const msgs = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })) as Message[];
        setMessages(msgs);
      },
      noop
    );
    const unsubSession = onSnapshot(
      doc(db, 'chat_sessions', sessionId),
      (snap) => { if (snap.exists()) setIsSessionClosed(snap.data().status === 'CLOSED'); },
      noop
    );
    return () => { unsubMsg(); unsubSession(); };
  }, [sessionId]);

  // Unread count — only count NEW agent messages since last time chat was open
  useEffect(() => {
    const agentCount = messages.filter(m => m.sender === 'agent').length;
    if (isOpen) {
      lastReadAgentCountRef.current = agentCount;
      localStorage.setItem(READ_COUNT_KEY, String(agentCount));
      setUnreadCount(0);
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else {
      setUnreadCount(Math.max(0, agentCount - lastReadAgentCountRef.current));
    }
  }, [messages, isOpen]);

  // Product search via Sanity CDN
  const searchProducts = useCallback(async (term: string) => {
    if (!SANITY_PROJECT) return;
    setSearchLoading(true);
    try {
      const q = term.length > 0
        ? `*[_type == "product" && name match "${term}*"][0..5]{ _id, name, "slug": slug.current, "imageUrl": images[0].asset->url, price }`
        : `*[_type == "product"][0..5]{ _id, name, "slug": slug.current, "imageUrl": images[0].asset->url, price }`;
      const res = await fetch(
        `https://${SANITY_PROJECT}.api.sanity.io/v2024-01-01/data/query/${SANITY_DATASET}?query=${encodeURIComponent(q)}`
      );
      const data = await res.json();
      setProductResults(data.result || []);
    } catch {
      setProductResults([]);
    } finally {
      setSearchLoading(false);
    }
  }, []);

  // Detect @ in input
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setInputText(value);

    const lastAt = value.lastIndexOf('@');
    if (lastAt !== -1) {
      const afterAt = value.slice(lastAt + 1);
      if (!afterAt.includes(' ')) {
        setMentionStart(lastAt);
        setProductQuery(afterAt);
        setShowProductSearch(true);
        searchProducts(afterAt);
        return;
      }
    }
    setShowProductSearch(false);
  };

  const selectProduct = (product: SearchProduct) => {
    const before = inputText.slice(0, mentionStart);
    const after = inputText.slice(mentionStart + 1 + productQuery.length);
    setInputText(`${before}%%PRODUCT:${product.name}:${product.slug}%%${after}`);
    setShowProductSearch(false);
    setProductResults([]);
  };

  const startSession = async (nameOverride?: string) => {
    const name = (nameOverride ?? nameInput).trim();
    if (!name) return;
    if (!auth.currentUser) await signInAnonymously(auth).catch(() => {});
    const sessionRef = await addDoc(collection(db, 'chat_sessions'), {
      customerName: name,
      status: 'OPEN',
      createdAt: serverTimestamp(),
      lastMessage: '',
      lastMessageAt: serverTimestamp(),
      unreadAdmin: 0,
    });
    localStorage.setItem(SESSION_KEY, JSON.stringify({ id: sessionRef.id, name }));
    setSessionId(sessionRef.id);
    setCustomerName(name);
    await addDoc(collection(db, 'chat_sessions', sessionRef.id, 'messages'), {
      text: 'Halo! Ada yang bisa kami bantu?',
      sender: 'agent',
      senderName: 'Bose Indonesia',
      createdAt: serverTimestamp(),
    });
  };

  const sendMessage = async () => {
    if (!inputText.trim() || !sessionId || sending) return;
    const text = inputText.trim();
    setInputText('');
    setSending(true);
    try {
      await addDoc(collection(db, 'chat_sessions', sessionId, 'messages'), {
        text, sender: 'customer', senderName: customerName, createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'chat_sessions', sessionId), {
        lastMessage: text,
        lastMessageAt: serverTimestamp(),
        unreadAdmin: messages.filter(m => m.sender === 'customer').length + 1,
      });
    } finally {
      setSending(false);
    }
  };

  const resetChat = () => {
    localStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(READ_COUNT_KEY);
    lastReadAgentCountRef.current = 0;
    setSessionId(null);
    setCustomerName('');
    setNameInput('');
    setMessages([]);
    setIsSessionClosed(false);
    lastReadAgentCountRef.current = 0;
  };

  const formatTime = (ts: any) => {
    if (!ts?.toDate) return '';
    return ts.toDate().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  };

  if (isChatFocused) return null;

  return (
    <>
      {/* Floating button */}
      <button
        onClick={() => setIsOpen(o => !o)}
        className="livechat-fab fixed bottom-6 right-6 z-50 w-14 h-14 bg-[#131317] text-white rounded-full shadow-2xl flex items-center justify-center hover:scale-110 transition-transform"
        aria-label="Live Chat"
      >
        {isOpen ? <ChevronDown size={22} /> : <MessageCircle size={22} />}
        {!isOpen && unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-[10px] font-black rounded-full flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Chat panel */}
      {isOpen && (
        <div className="livechat-panel fixed bottom-24 right-6 z-50 w-[calc(100vw-2.5rem)] max-w-[340px] max-h-[520px] flex flex-col bg-white border border-gray-200 rounded-2xl shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="bg-[#131317] text-white px-5 py-4 flex items-center justify-between shrink-0">
            <div>
              <p className="font-black text-sm uppercase tracking-widest">Live Chat</p>
              <p className="text-[10px] text-gray-400 mt-0.5">Bose Indonesia — Sales Team</p>
            </div>
            <button onClick={() => setIsOpen(false)} className="text-gray-400 hover:text-white transition-colors">
              <X size={18} />
            </button>
          </div>

          {!sessionId ? (
            <div className="flex flex-col gap-4 p-6 flex-1">
              {loggedInName ? (
                <>
                  <p className="text-[13px] text-gray-600 leading-relaxed">
                    Halo, <span className="font-black text-[#131317]">{loggedInName}</span>! Tim sales kami siap membantu Anda.
                  </p>
                  <button onClick={() => startSession(loggedInName)}
                    className="bg-[#131317] text-white py-3 rounded-lg text-[12px] font-black uppercase tracking-widest hover:bg-black/80 transition-colors">
                    Mulai Chat
                  </button>
                </>
              ) : (
                <>
                  <p className="text-[13px] text-gray-600 leading-relaxed">
                    Halo! Tim sales kami siap membantu Anda sebelum membeli.
                  </p>
                  <input
                    className="border border-gray-300 rounded-lg px-4 py-3 text-[13px] outline-none focus:border-black transition-colors"
                    placeholder="Nama Anda"
                    value={nameInput}
                    onChange={e => setNameInput(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && startSession()}
                  />
                  <button onClick={() => startSession()}
                    className="bg-[#131317] text-white py-3 rounded-lg text-[12px] font-black uppercase tracking-widest hover:bg-black/80 transition-colors">
                    Mulai Chat
                  </button>
                </>
              )}
            </div>
          ) : (
            <>
              {/* Messages */}
              <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 min-h-0">
                {messages.map((msg) => (
                  <div key={msg.id} className={`flex flex-col ${msg.sender === 'customer' ? 'items-end' : 'items-start'}`}>
                    <div className={`max-w-[82%] px-4 py-2.5 rounded-2xl text-[13px] leading-relaxed ${
                      msg.sender === 'customer'
                        ? 'bg-[#131317] text-white rounded-br-sm'
                        : 'bg-gray-100 text-[#131317] rounded-bl-sm'
                    }`}>
                      {renderMessageText(msg.text, msg.sender === 'customer')}
                    </div>
                    <span className="text-[10px] text-gray-400 mt-1 px-1">{formatTime(msg.createdAt)}</span>
                  </div>
                ))}
                {isSessionClosed && (
                  <div className="text-center text-[11px] text-gray-400 py-2 border-t border-gray-100 mt-2">
                    Sesi chat telah ditutup.{' '}
                    <button onClick={resetChat} className="underline text-black font-bold">Mulai baru</button>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* @ Product search dropdown */}
              {showProductSearch && (
                <div className="mx-3 mb-1 bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
                  <div className="px-3 py-2 border-b border-gray-100 flex items-center gap-2 text-[10px] font-black text-gray-400 uppercase tracking-widest">
                    <Search size={10} /> Pilih produk
                  </div>
                  {searchLoading ? (
                    <p className="px-4 py-3 text-[12px] text-gray-400 animate-pulse">Mencari...</p>
                  ) : productResults.length === 0 ? (
                    <p className="px-4 py-3 text-[12px] text-gray-400">Produk tidak ditemukan</p>
                  ) : (
                    productResults.map(p => (
                      <button key={p._id} onClick={() => selectProduct(p)}
                        className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-gray-50 transition-colors text-left">
                        {p.imageUrl && (
                          <img src={`${p.imageUrl}?w=48&q=80`} alt={p.name} className="w-8 h-8 object-contain rounded" />
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-[12px] font-black text-[#131317] truncate">{p.name}</p>
                          {p.price && <p className="text-[10px] text-gray-400">Rp {p.price.toLocaleString('id-ID')}</p>}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* Input */}
              {!isSessionClosed && (
                <div className="border-t border-gray-100 px-3 py-2.5 flex flex-col gap-1.5 shrink-0">
                  <p className="text-[10px] text-gray-400 px-1">
                    Ketik <span className="font-black text-gray-600">@</span> untuk mention produk yang ingin ditanyakan
                  </p>
                  <div className="flex gap-2">
                    <input
                      className="flex-1 border border-gray-200 rounded-xl px-4 py-2.5 text-[13px] outline-none focus:border-black transition-colors"
                      placeholder="Ketik pesan atau @ untuk produk..."
                      value={inputText}
                      onChange={handleInputChange}
                      onKeyDown={e => {
                        if (e.key === 'Escape') setShowProductSearch(false);
                        if (e.key === 'Enter' && !e.shiftKey && !showProductSearch) {
                          e.preventDefault();
                          sendMessage();
                        }
                      }}
                    />
                    <button onClick={sendMessage} disabled={!inputText.trim() || sending}
                      className="w-10 h-10 bg-[#131317] text-white rounded-xl flex items-center justify-center disabled:opacity-40 hover:bg-black/80 transition-colors shrink-0">
                      <Send size={15} />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
