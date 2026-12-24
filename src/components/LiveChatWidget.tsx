"use client";

import { useState, useEffect, useRef, useCallback } from 'react';
import { MessageCircle, X, Send, ChevronLeft, Search, Wrench, CheckCircle2, ArrowRight } from 'lucide-react';
import { db, auth } from '@/lib/firebase';
import {
  collection, addDoc, onSnapshot, orderBy,
  query, serverTimestamp, doc, updateDoc, setDoc, getDocs, getDoc, where,
} from 'firebase/firestore';
import { signInAnonymously, onAuthStateChanged, updateProfile } from 'firebase/auth';
import { useChatFocusStore } from '@/store/chatFocus';
import { usePathname, useRouter } from 'next/navigation';
import { DEFAULT_QUICK, type BotReply } from '@/lib/bot/engine';
import { getProductServiceNotice, SERVICE_CENTER_ADDRESS } from '@/lib/bot/consultationEngine';
import { FormattedChatText } from '@/components/FormattedChatText';
import { ensureSession } from '@/lib/ticketAccess';
import { normalizePhone } from '@/lib/phone';
import { UNCLAIMED_POLICY_VERSION, unclaimedPolicyShort } from '@/lib/unclaimedPolicy';

type ExtendedBotReply = BotReply & { openService?: boolean };
type BotMsg = { from: 'bot' | 'user'; text: string; reply?: ExtendedBotReply };
const BOT_KEY = 'bose_bot_msgs';
const BOT_HELLO: BotMsg = { from: 'bot', text: 'Halo! 👋 Saya Asisten Bose. Tanyakan harga, warna, stok, promo, garansi, atau pengiriman — atau pilih topik di bawah.', reply: { text: '', quick: DEFAULT_QUICK } };

const WA_NUMBER = '628118009910'; // WhatsApp resmi (sama dengan footer & halaman layanan)
const GREET_KEY = 'bose_chat_greet_closed';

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

function WaIcon({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2zm5.8 14.03c-.24.68-1.42 1.3-1.95 1.34-.5.05-.97.23-3.27-.68-2.77-1.09-4.52-3.92-4.66-4.1-.13-.18-1.11-1.48-1.11-2.82 0-1.34.7-2 .95-2.27.24-.27.53-.34.71-.34l.51.01c.16 0 .39-.06.6.46.24.56.79 1.92.86 2.06.07.14.11.3.02.48-.09.18-.14.3-.27.46-.14.16-.29.36-.41.48-.14.13-.28.28-.12.55.16.27.7 1.16 1.51 1.88 1.04.92 1.91 1.21 2.18 1.35.27.13.43.11.59-.07.16-.18.68-.79.86-1.07.18-.27.36-.22.61-.13.25.09 1.59.75 1.86.89.27.13.45.2.52.31.07.11.07.66-.17 1.33z" />
    </svg>
  );
}

// Cache nama produk di sessionStorage; kegagalan penyimpanan diabaikan.
async function cachedNames(key: string, load: () => Promise<string[]>): Promise<string[]> {
  try {
    const hit = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (hit && Date.now() - hit.at < 3_600_000) return hit.names;
  } catch { /* cache rusak → muat ulang */ }
  const names = await load();
  try { if (names.length) sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), names })); } catch { /* penuh */ }
  return names;
}

export default function LiveChatWidget() {
  const isChatFocused = useChatFocusStore((s) => s.isChatFocused);
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const [showGreet, setShowGreet] = useState(false);
  const [view, setView] = useState<'home' | 'chat' | 'bot' | 'service'>('home');
  const [botMsgs, setBotMsgs] = useState<BotMsg[]>([BOT_HELLO]);
  const [botInput, setBotInput] = useState('');
  const [botBusy, setBotBusy] = useState(false);
  const botEndRef = useRef<HTMLDivElement>(null);

  // State form Ajukan Service langsung di dalam bubble Asisten Bose (triage dulu agar tidak spam tiket)
  const [srvStep, setSrvStep] = useState<'triage' | 'bot_answer' | 'form'>('triage');
  const [srvMode, setSrvMode] = useState<'consultation' | 'direct_send'>('consultation');
  const [srvDelivery, setSrvDelivery] = useState<'courier_pik' | 'dropoff_pik' | 'dropoff_store'>('courier_pik');
  const [srvBrand, setSrvBrand] = useState<'Bose' | 'Breville'>('Bose');
  const [srvName, setSrvName] = useState('');
  const [srvEmail, setSrvEmail] = useState('');
  const [srvPhone, setSrvPhone] = useState('');
  const [srvProduct, setSrvProduct] = useState('');
  const [srvIssue, setSrvIssue] = useState('');
  const [srvOrigin, setSrvOrigin] = useState<'DN' | 'LN'>('DN');
  const [srvPolicy, setSrvPolicy] = useState(false);
  const [srvBusy, setSrvBusy] = useState(false);
  const [srvError, setSrvError] = useState<string | null>(null);
  const [srvProducts, setSrvProducts] = useState<string[]>([]);
  const [srvChat, setSrvChat] = useState<Array<{ from: 'bot' | 'user'; text: string }>>([]);
  const [srvFollowInput, setSrvFollowInput] = useState('');
  const [srvPreviewNotice, setSrvPreviewNotice] = useState<{ tone: 'amber' | 'rose'; title: string; message: string } | null>(null);
  const [srvPreviewBusy, setSrvPreviewBusy] = useState(false);
  const [srvDone, setSrvDone] = useState<{ ticketId: string; pin: string; brand: 'Bose' | 'Breville'; productName: string; mode: 'consultation' | 'direct_send' } | null>(null);
  // Pengaturan widget (Sanity: Pengaturan Situs → [V2] Widget Live Chat). Live chat dengan staf default MATI → semua ke WhatsApp.
  const [cfg, setCfg] = useState<{ hero?: string; title?: string; welcome?: string; greeting?: string; liveChatEnabled?: boolean }>({});
  const liveOn = cfg.liveChatEnabled === true;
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

  useEffect(() => {
    if (!SANITY_PROJECT) return;
    const q = `*[_type == "siteSettings"][0].chatWidget{ "hero": heroImage.asset->url, title, welcome, greeting, liveChatEnabled }`;
    fetch(`https://${SANITY_PROJECT}.apicdn.sanity.io/v2024-01-01/data/query/${SANITY_DATASET}?query=${encodeURIComponent(q)}`)
      .then((r) => r.json()).then((d) => d?.result && setCfg(d.result)).catch(() => {});
  }, []);

  // Auth setup — hanya bila live chat staf aktif (sesi anonim tidak dibuat di setiap halaman kalau chat mati)
  useEffect(() => {
    if (!liveOn) return;
    return onAuthStateChanged(auth, async (user) => {
      if (!user) {
        await signInAnonymously(auth).catch(() => {});
      } else if (!user.isAnonymous) {
        const name = user.displayName || user.email?.split('@')[0] || 'Customer';
        setLoggedInName(name);
      }
    });
  }, [liveOn]);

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
      userId: auth.currentUser?.uid ?? null,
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

  // Riwayat Asisten Bose per sesi browser
  useEffect(() => {
    try { const raw = sessionStorage.getItem(BOT_KEY); if (raw) setBotMsgs(JSON.parse(raw)); } catch { /* abaikan */ }
  }, []);
  useEffect(() => {
    try { sessionStorage.setItem(BOT_KEY, JSON.stringify(botMsgs.slice(-40))); } catch { /* abaikan */ }
    botEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [botMsgs, view]);
  const askBot = async (q: string) => {
    const text = q.trim();
    if (!text || botBusy) return;
    if (/^chat dengan tim kami$/i.test(text)) { window.open(waHref(), '_blank', 'noopener'); return; }
    setBotInput('');
    setBotMsgs((m) => [...m, { from: 'user', text }]);
    setBotBusy(true);
    try {
      const r = await fetch('/api/bot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text }) });
      const reply: ExtendedBotReply = await r.json();
      setBotMsgs((m) => [...m, { from: 'bot', text: reply.text, reply }]);
    } catch {
      setBotMsgs((m) => [...m, { from: 'bot', text: 'Maaf, koneksi bermasalah. Coba lagi, atau hubungi tim kami via WhatsApp.', reply: { text: '', wa: true } }]);
    } finally {
      setBotBusy(false);
    }
  };

  // Prefill data user login & daftar produk saat tab Ajukan Service di widget dibuka
  useEffect(() => {
    if (view !== 'service') return;
    const u = auth.currentUser;
    if (u && !u.isAnonymous) {
      if (!srvName && u.displayName) setSrvName(u.displayName);
      if (!srvEmail && u.email) setSrvEmail(u.email);
      if (!srvPhone) {
        getDoc(doc(db, 'users', u.uid)).then(s => {
          if (s.exists() && s.data()?.mobile) setSrvPhone(String(s.data().mobile));
        }).catch(() => {});
      }
    }
    if (srvProducts.length === 0) {
      Promise.all([
        SANITY_PROJECT
          ? fetch(`https://${SANITY_PROJECT}.apicdn.sanity.io/v2024-01-01/data/query/${SANITY_DATASET}?query=${encodeURIComponent('*[_type == "product"]{ name }')}`)
              .then(r => r.json()).then(d => (d?.result || []).map((p: any) => String(p.name || '').trim())).catch(() => [])
          : Promise.resolve([]),
        // Nama produk servis jarang berubah: disimpan 1 jam di tab ini supaya tidak membaca ±300 dokumen tiap dibuka.
        cachedNames(`bose-srv-products-${srvBrand}`, () => getDocs(query(collection(db, 'service_products'), where('brand', '==', srvBrand)))
          .then(snap => snap.docs.filter(d => !d.data().isPartBom).map(d => String(d.data().name || '').trim()))).catch(() => [] as string[]),
      ]).then(([sanityNames, fbNames]) => {
        const merged = Array.from(new Set([...sanityNames, ...fbNames].filter(Boolean))).sort((a, b) => a.localeCompare(b));
        setSrvProducts(merged);
      }).catch(() => {});
    }
  }, [view, srvBrand]);

  const openWidgetService = (prefillIssue?: string) => {
    if (prefillIssue && !srvIssue) setSrvIssue(prefillIssue);
    setSrvStep('triage');
    setSrvMode('consultation');
    setSrvChat([]);
    setSrvFollowInput('');
    setSrvPreviewNotice(null);
    setSrvDone(null);
    setSrvError(null);
    setView('service');
  };

  const runBotTriagePreview = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (srvPreviewBusy) return;
    if (!srvProduct.trim() || !srvIssue.trim()) {
      setSrvError('Isi nama perangkat dan keluhan terlebih dahulu.');
      return;
    }
    setSrvError(null);
    setSrvPreviewBusy(true);
    try {
      const res = await fetch('/api/service/bot-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'initial',
          brand: srvBrand,
          productName: srvProduct.trim(),
          issueSummary: srvIssue.trim(),
          unitOrigin: srvBrand === 'Bose' ? srvOrigin : 'DN',
          userName: srvName.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Gagal memproses panduan');
      setSrvChat([
        { from: 'user', text: `${srvProduct.trim()} — ${srvIssue.trim()}` },
        { from: 'bot', text: data.text },
      ]);
      setSrvPreviewNotice(data.notice || null);
      setSrvStep('bot_answer');
    } catch (err: any) {
      setSrvError(err?.message || 'Gagal memuat panduan asisten.');
    } finally {
      setSrvPreviewBusy(false);
    }
  };

  const sendTriageFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = srvFollowInput.trim();
    if (!q || srvPreviewBusy) return;
    setSrvFollowInput('');
    setSrvChat(prev => [...prev, { from: 'user', text: q }]);
    setSrvPreviewBusy(true);
    try {
      const res = await fetch('/api/service/bot-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'reply',
          brand: srvBrand,
          productName: srvProduct.trim(),
          issueSummary: srvIssue.trim(),
          message: q,
          unitOrigin: srvBrand === 'Bose' ? srvOrigin : 'DN',
          userName: srvName.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.text) {
        setSrvChat(prev => [...prev, { from: 'bot', text: data.text }]);
      }
    } finally {
      setSrvPreviewBusy(false);
    }
  };

  const goDirectSendFromTriage = () => {
    setSrvError(null);
    setSrvMode('direct_send');
    setSrvPreviewNotice(getProductServiceNotice(srvProduct.trim(), srvBrand));
    setSrvStep('form');
  };

  const submitWidgetService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (srvBusy) return;
    if (!srvName.trim() || !srvEmail.trim() || !srvPhone.trim() || !srvProduct.trim() || !srvIssue.trim()) {
      setSrvError('Lengkapi nama, email, no. WhatsApp, perangkat, dan keluhan terlebih dahulu.');
      return;
    }
    if (!srvPolicy) {
      setSrvError('Centang persetujuan ketentuan pengambilan unit terlebih dahulu.');
      return;
    }
    setSrvError(null);
    setSrvBusy(true);
    try {
      const currentUser = await ensureSession();
      if (!currentUser.displayName && srvName.trim()) {
        await updateProfile(currentUser, { displayName: srvName.trim() }).catch(() => {});
      }

      const resId = await fetch('/api/service/reserve-ticket-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand: srvBrand, count: 1 }),
      });
      if (!resId.ok) throw new Error('Gagal membuat nomor tiket');
      const { ids } = await resId.json();
      const ticketId = ids[0] as string;
      const pin = Math.floor(100000 + Math.random() * 900000).toString();
      const conciergeName = srvBrand === 'Breville' ? 'Breville Care' : 'Bose Concierge';
      const isDirectSend = srvMode === 'direct_send';
      const deliveryLabel =
        srvDelivery === 'dropoff_pik'
          ? 'Antar Langsung ke Service Center PIK'
          : srvDelivery === 'dropoff_store'
            ? 'Titip di Store Resmi Bose'
            : 'Kirim via Kurir ke Service Center PIK';

      await setDoc(doc(db, 'tickets', ticketId), {
        userId: currentUser.uid,
        userName: srvName.trim(),
        userEmail: srvEmail.trim().toLowerCase(),
        phone: normalizePhone(srvPhone.trim()),
        productName: srvProduct.trim(),
        serialNumber: '-',
        issueSummary: srvIssue.trim(),
        kelengkapan: '',
        unitOrigin: srvBrand === 'Bose' ? srvOrigin : 'DN',
        brand: srvBrand,
        origin: 'widget_bot',
        unclaimedPolicyAccepted: true,
        unclaimedPolicyVersion: UNCLAIMED_POLICY_VERSION,
        unclaimedPolicyAcceptedVia: 'online_form',
        trackingPin: pin,
        status: isDirectSend ? 'Awaiting Device' : 'Consultation',
        ...(isDirectSend ? { deliveryMethod: srvDelivery } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        totalCost: 0,
        unreadAdmin: true,
        unreadCustomer: true,
        lastMessage: isDirectSend
          ? `Langsung Kirim Unit (${deliveryLabel}) via Asisten Bose`
          : 'Pendaftaran Konsultasi via Asisten Bose',
      });

      if (isDirectSend) {
        await addDoc(collection(db, `tickets/${ticketId}/messages`), {
          text: `📦 Pendaftaran Kirim Unit Tanpa Konsultasi untuk ${srvProduct.trim()} telah dibuat.\n\nMetode Pengiriman: ${deliveryLabel}\n\n📍 Alamat Service Center Resmi:\n${SERVICE_CENTER_ADDRESS}\n\nMohon cantumkan ID Tiket ${ticketId} di paket/catatan pengiriman, lalu klik tombol "Upload Resi" di ruang tiket setelah unit dikirim.\n\nKetentuan: ${unclaimedPolicyShort()}`,
          senderId: 'system',
          senderName: conciergeName,
          isSystem: true,
          createdAt: serverTimestamp(),
        });
      } else {
        await addDoc(collection(db, `tickets/${ticketId}/messages`), {
          text: `✨ Halo ${srvName.trim()}! Laporan untuk perangkat ${srvProduct.trim()} Anda telah kami terima.\n\nSaat ini tiket Anda berada di tahap "Konsultasi". Tim kami siap membantu keluhan Anda.\n\nJika Anda ingin mengirimkan unit fisik, gunakan tombol "Kirim Unit" di ruang konsultasi.\n\nKetentuan: ${unclaimedPolicyShort()}`,
          senderId: 'system',
          senderName: conciergeName,
          isSystem: true,
          createdAt: serverTimestamp(),
        });

        if (srvChat.length > 0) {
          for (const msg of srvChat) {
            await addDoc(collection(db, `tickets/${ticketId}/messages`), {
              text: msg.text,
              senderId: msg.from === 'bot' ? 'system-bot' : currentUser.uid,
              senderName: msg.from === 'bot' ? 'Asisten Service (Otomatis)' : srvName.trim(),
              isAdmin: msg.from === 'bot',
              ...(msg.from === 'bot' ? { isBot: true } : {}),
              createdAt: serverTimestamp(),
            });
          }
        } else {
          await fetch('/api/service/consultation-bot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ticketId, pin, mode: 'initial' }),
          }).catch(() => {});
        }
      }

      fetch('/api/send-service-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: srvEmail.trim().toLowerCase(), ticketId, action: 'TICKET_CREATED', pin }),
      }).catch(() => {});

      fetch('/api/service/send-wa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await currentUser.getIdToken().catch(() => '')}` },
        body: JSON.stringify({ event: 'TICKET_CREATED', ticketId, ticketIds: [ticketId], pin }),
      }).catch(() => {});

      localStorage.setItem('saved_pin_bose', pin);
      setSrvDone({ ticketId, pin, brand: srvBrand, productName: srvProduct.trim(), mode: srvMode });
    } catch (err: any) {
      setSrvError(err?.message || 'Gagal mengajukan service. Silakan coba lagi.');
    } finally {
      setSrvBusy(false);
    }
  };

  // Kartu sapaan seperti widget chat bose.co.kr — hanya di beranda, sekali per sesi
  useEffect(() => {
    if (pathname !== '/') return;
    let closed = false;
    try { closed = sessionStorage.getItem(GREET_KEY) === '1'; } catch { /* storage diblokir */ }
    if (closed) return;
    const t = setTimeout(() => setShowGreet(true), 1500);
    return () => clearTimeout(t);
  }, [pathname]);
  const closeGreet = () => {
    setShowGreet(false);
    try { sessionStorage.setItem(GREET_KEY, '1'); } catch { /* abaikan */ }
  };
  const waHref = () => {
    const page = typeof window !== 'undefined' ? window.location.href : '';
    return `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(`Halo Bose Indonesia, saya ingin bertanya.${page ? `\n(Halaman: ${page})` : ''}`)}`;
  };

  if (isChatFocused) return null;

  return (
    <div className="kr-ui">
      {/* Kartu sapaan — pola bose.co.kr (HP: x16–374, 16px dari bawah, tinggi 67, radius 20) */}
      {showGreet && pathname === '/' && !isOpen && (
        <div className="livechat-greet fixed z-50 left-[16px] right-[16px] bottom-[16px] md:left-auto md:right-[24px] md:bottom-[96px] md:w-[358px]">
          <button type="button" onClick={() => { closeGreet(); setView('home'); setIsOpen(true); }}
            className="w-full h-[67px] flex items-center gap-[11px] pl-[14px] pr-[36px] bg-white rounded-[20px] shadow-[0_4px_18px_rgba(0,0,0,0.16)] text-left">
            <span className="shrink-0 w-[42px] h-[42px] rounded-[14px] bg-[#222] flex items-center justify-center">
              <img src="/bose-logo.png" alt="" className="w-[30px] brightness-0 invert" />
            </span>
            <span className="min-w-0">
              <span className="block text-[16px] font-bold leading-[22px] text-[#181818] truncate">{cfg.greeting || 'Ada pertanyaan? Chat kami!'}</span>
              <span className="flex items-center gap-[4px] text-[14px] leading-[20px] text-[#9a9a9a]">
                <MessageCircle size={13} fill="#b5b5b5" strokeWidth={0} /> Mulai percakapan
              </span>
            </span>
          </button>
          <button type="button" aria-label="Tutup sapaan" onClick={closeGreet}
            className="absolute -top-[12px] right-[-6px] w-[30px] h-[30px] rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,0.18)] flex items-center justify-center text-[#8a8a8a]">
            <X size={15} strokeWidth={2.4} />
          </button>
        </div>
      )}

      {/* Tombol peluncur — kotak-bulat hitam berlogo Bose (HP 44px, 14px dari tepi) seperti bose.co.kr */}
      {!(showGreet && pathname === '/' && !isOpen) && (
        <button
          onClick={() => { closeGreet(); if (!isOpen) setView(liveOn && sessionId && unreadCount > 0 ? 'chat' : 'home'); setIsOpen(o => !o); }}
          className={`livechat-fab fixed bottom-[14px] right-[14px] md:bottom-6 md:right-6 z-50 w-[44px] h-[44px] md:w-[56px] md:h-[56px] rounded-[14px] md:rounded-full border shadow-[0_4px_14px_rgba(0,0,0,0.22)] flex items-center justify-center hover:scale-105 transition-transform ${isOpen ? 'bg-white text-[#222] border-black/5' : 'bg-[#222] text-white border-white/15'}`}
          aria-label={isOpen ? 'Tutup live chat' : 'Buka live chat'}
        >
          {isOpen ? <X size={24} strokeWidth={2.2} /> : <img src="/bose-logo.png" alt="" className="w-[36px] md:w-[44px] brightness-0 invert" />}
          {!isOpen && unreadCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 text-white text-[10px] font-black rounded-full flex items-center justify-center">
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>
      )}

      {/* Chat panel */}
      {isOpen && (
        <div className="livechat-panel fixed z-50 left-[16px] right-[16px] top-[72px] bottom-[70px] md:left-auto md:top-auto md:right-[24px] md:bottom-[91px] md:w-[430px] md:h-[min(729px,calc(100vh-120px))] flex flex-col bg-[#f6f6f8] rounded-[24px] md:rounded-[28px] shadow-[0_8px_40px_rgba(0,0,0,0.2)] overflow-hidden">
          {view === 'home' ? (
            /* Tab Beranda — pola panel chat bose.co.kr: foto header memudar, judul, kartu sambutan + tombol biru */
            <div className="flex-1 overflow-y-auto">
              <div className="relative h-[200px] md:h-[230px]">
                {cfg.hero
                  ? <img src={`${cfg.hero}?w=900&h=520&fit=crop&auto=format`} alt="" className="absolute inset-0 w-full h-full object-cover" />
                  : <div className="absolute inset-0 bg-[#2a3a55]" />}
                <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-black/10 to-[#f6f6f8]" />
                <p className="absolute left-[26px] bottom-[44px] text-[26px] font-bold text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.35)]">{cfg.title || 'BOSE'}</p>
              </div>
              <div className="relative mx-[16px] -mt-[28px] bg-white rounded-[20px] p-[14px] shadow-[0_2px_10px_rgba(0,0,0,0.06)]">
                <div className="flex gap-[10px]">
                  <span className="shrink-0 w-[40px] h-[40px] rounded-full bg-[#181818] flex items-center justify-center">
                    <img src="/bose-logo.png" alt="" className="w-[28px] brightness-0 invert" />
                  </span>
                  <div className="min-w-0 pt-[2px]">
                    <p className="text-[13px] font-bold leading-[18px] text-[#181818]">BOSE</p>
                    <p className="text-[15px] md:text-[16px] leading-[1.45] text-[#181818] whitespace-pre-line">
                      {cfg.welcome || 'Selamat datang di Bose Indonesia 😊\nAda yang bisa kami bantu?'}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={() => setView('bot')}
                  className="mt-[16px] w-full h-[52px] rounded-[26px] bg-gradient-to-r from-[#7fd6f8] to-[#8fb8f8] text-[16px] font-semibold text-[#181818] flex items-center justify-center gap-[8px]">
                  Tanya Asisten Bose <Send size={16} className="-rotate-12" />
                </button>
                <button type="button" onClick={() => openWidgetService()}
                  className="mt-[8px] w-full h-[46px] rounded-[23px] bg-[#181818] text-white text-[14px] font-semibold flex items-center justify-center gap-[8px] hover:bg-black/85 transition-colors">
                  <Wrench size={15} /> Konsultasi &amp; Ajukan Service
                </button>
                {liveOn && (
                  <button type="button" onClick={() => setView('chat')}
                    className="mt-[8px] w-full h-[46px] rounded-[23px] border border-[#e3e3e8] text-[14px] font-semibold text-[#181818] flex items-center justify-center gap-[8px]">
                    <MessageCircle size={16} /> Chat dengan staf
                  </button>
                )}
                <a href={waHref()} target="_blank" rel="noopener noreferrer"
                  className="mt-[8px] w-full h-[46px] rounded-[23px] border border-[#e3e3e8] text-[14px] font-semibold text-[#181818] flex items-center justify-center gap-[8px]">
                  <WaIcon size={16} className="text-[#25D366]" /> Chat via WhatsApp
                </a>
              </div>
              <p className="mt-[14px] mb-[18px] px-[20px] text-center text-[12px] text-[#9a9aa3]">Asisten Bose menjawab otomatis dari data toko. Untuk bantuan langsung, hubungi kami lewat WhatsApp resmi.</p>
            </div>
          ) : view === 'bot' ? (
            /* Asisten Bose — jawaban dari data Sanity (harga, warna, stok, promo) + tanya-jawab kebijakan */
            <>
              <div className="shrink-0 h-[60px] px-[14px] flex items-center gap-[10px] bg-white border-b border-[#ececf0]">
                <button type="button" onClick={() => setView('home')} aria-label="Kembali" className="w-[30px] h-[30px] flex items-center justify-center text-[#555]"><ChevronLeft size={22} /></button>
                <span className="w-[34px] h-[34px] rounded-full bg-[#181818] flex items-center justify-center"><img src="/bose-logo.png" alt="" className="w-[24px] brightness-0 invert" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold leading-[18px] text-[#181818]">Asisten Bose</p>
                  <p className="text-[11px] leading-[15px] text-[#9a9aa3]">Jawaban otomatis · data toko terbaru</p>
                </div>
                <a href={waHref()} target="_blank" rel="noopener noreferrer" aria-label="Chat via WhatsApp" className="w-[34px] h-[34px] rounded-full bg-[#25D366] text-white flex items-center justify-center"><WaIcon size={18} /></a>
              </div>
              <div className="flex-1 overflow-y-auto px-[14px] py-[14px] flex flex-col gap-[10px]">
                {botMsgs.map((m, i) => (
                  <div key={i} className={`flex flex-col ${m.from === 'user' ? 'items-end' : 'items-start'}`}>
                    {m.text && (
                      <div className={`max-w-[85%] px-[14px] py-[10px] text-[14px] leading-[1.45] whitespace-pre-line ${m.from === 'user' ? 'bg-[#181818] text-white rounded-[18px] rounded-br-[4px]' : 'bg-white text-[#181818] rounded-[18px] rounded-bl-[4px] shadow-[0_1px_3px_rgba(0,0,0,0.06)]'}`}>
                        <FormattedChatText text={m.text} />
                      </div>
                    )}
                    {m.reply?.cards && m.reply.cards.length > 0 && (
                      <div className="mt-[6px] w-full flex flex-col gap-[6px]">
                        {m.reply.cards.map((c) => (
                          <a key={c.slug} href={`/product/${c.slug}`} className="flex items-center gap-[10px] bg-white rounded-[14px] p-[8px] pr-[12px] shadow-[0_1px_3px_rgba(0,0,0,0.06)] hover:shadow-md transition-shadow">
                            <span className="shrink-0 w-[56px] h-[56px] rounded-[10px] bg-[#f4f4f4] flex items-center justify-center overflow-hidden">
                              {c.image && <img src={`${c.image}?w=120&auto=format`} alt="" className="w-full h-full object-contain mix-blend-multiply" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[13px] font-semibold leading-[17px] text-[#181818] line-clamp-2">{c.name}</span>
                              <span className="block mt-[2px] text-[13px] leading-[17px]">
                                {c.pct ? <><span className="font-bold text-[#d70902]">{c.pct}%</span> </> : null}
                                <span className="font-bold text-[#181818]">Rp {c.price.toLocaleString('id-ID')}</span>
                                {c.originalPrice ? <span className="ml-[4px] text-[11px] text-[#999] line-through">Rp {c.originalPrice.toLocaleString('id-ID')}</span> : null}
                              </span>
                              {c.colors && c.colors.length > 1 && <span className="block text-[11px] text-[#888] truncate">{c.colors.length} warna</span>}
                            </span>
                          </a>
                        ))}
                      </div>
                    )}
                    {(m.reply?.links?.length || m.reply?.wa || m.reply?.openService) ? (
                      <div className="mt-[6px] flex flex-wrap gap-[6px]">
                        {m.reply?.openService && (
                          <button
                            type="button"
                            onClick={() => {
                              const prevUser = [...botMsgs].reverse().find(x => x.from === 'user');
                              const prefill = prevUser?.text && !/^ajukan service$/i.test(prevUser.text) ? prevUser.text : undefined;
                              openWidgetService(prefill);
                            }}
                            className="h-[32px] px-[12px] rounded-[16px] bg-[#181818] text-[12px] font-semibold text-white flex items-center gap-[6px]"
                          >
                            <Wrench size={13} /> Ajukan Service Sekarang ›
                          </button>
                        )}
                        {m.reply?.links?.map((l) => (
                          <a key={l.href} href={l.href} className="h-[32px] px-[12px] rounded-[16px] bg-white border border-[#e3e3e8] text-[12px] font-semibold text-[#181818] flex items-center">{l.label} ›</a>
                        ))}
                        {m.reply?.wa && (
                          <a href={waHref()} target="_blank" rel="noopener noreferrer" className="h-[32px] px-[12px] rounded-[16px] bg-[#25D366] text-[12px] font-semibold text-white flex items-center gap-[6px]"><WaIcon size={14} /> Chat via WhatsApp</a>
                        )}
                      </div>
                    ) : null}
                  </div>
                ))}
                {botBusy && <div className="self-start px-[14px] py-[10px] bg-white rounded-[18px] text-[14px] text-[#999] animate-pulse">Mengetik…</div>}
                <div ref={botEndRef} />
              </div>
              {(() => { const last = [...botMsgs].reverse().find((m) => m.from === 'bot'); const q = last?.reply?.quick; return q && q.length ? (
                <div className="shrink-0 px-[14px] pb-[8px] flex gap-[6px] overflow-x-auto hide-scrollbar">
                  {q.map((x) => <button key={x} type="button" onClick={() => askBot(x)} className="shrink-0 h-[32px] px-[12px] rounded-[16px] bg-white border border-[#d9d9e0] text-[12px] text-[#181818]">{x}</button>)}
                </div>) : null; })()}
              <form onSubmit={(e) => { e.preventDefault(); askBot(botInput); }} className="shrink-0 px-[12px] pb-[12px] pt-[4px] flex gap-[8px]">
                <input value={botInput} onChange={(e) => setBotInput(e.target.value)} maxLength={300} placeholder="Tulis pertanyaan…"
                  className="flex-1 h-[44px] rounded-[22px] bg-white border border-[#e3e3e8] px-[16px] text-[16px] md:text-[14px] outline-none focus:border-[#181818]" />
                <button type="submit" disabled={!botInput.trim() || botBusy} aria-label="Kirim"
                  className="w-[44px] h-[44px] rounded-full bg-[#181818] text-white flex items-center justify-center disabled:opacity-40"><Send size={16} /></button>
              </form>
            </>
          ) : view === 'service' ? (
            /* Triage Asisten Gratis dulu -> baru pilih buat tiket Konsultasi atau Langsung Kirim Unit */
            <>
              <div className="shrink-0 h-[60px] px-[14px] flex items-center gap-[10px] bg-white border-b border-[#ececf0]">
                <button
                  type="button"
                  onClick={() => {
                    if (srvDone) { setView('home'); return; }
                    if (srvStep === 'form') { setSrvStep(srvChat.length > 0 ? 'bot_answer' : 'triage'); return; }
                    if (srvStep === 'bot_answer') { setSrvStep('triage'); return; }
                    setView('home');
                  }}
                  aria-label="Kembali"
                  className="w-[30px] h-[30px] flex items-center justify-center text-[#555]"
                >
                  <ChevronLeft size={22} />
                </button>
                <span className="w-[34px] h-[34px] rounded-full bg-[#181818] text-white flex items-center justify-center"><Wrench size={16} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold leading-[18px] text-[#181818]">
                    {srvStep === 'bot_answer'
                      ? 'Asisten Service Center'
                      : srvStep === 'form'
                        ? (srvMode === 'direct_send' ? 'Langsung Kirim Unit' : 'Konfirmasi Tiket Konsultasi')
                        : 'Layanan Service'}
                  </p>
                  <p className="text-[11px] leading-[15px] text-[#9a9aa3]">
                    {srvStep === 'bot_answer'
                      ? 'Panduan otomatis · belum membuat tiket'
                      : srvStep === 'form'
                        ? (srvMode === 'direct_send' ? 'Status awal: Menunggu Unit' : 'Terhubung ke tim Service Center')
                        : 'Konsultasi keluhan atau langsung kirim unit'}
                  </p>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-[14px]">
                {srvDone ? (
                  <div className="bg-white rounded-[20px] p-5 shadow-[0_2px_10px_rgba(0,0,0,0.06)] space-y-4 text-center">
                    <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                      <CheckCircle2 size={24} />
                    </div>
                    <div>
                      <p className="text-[16px] font-bold text-[#181818]">
                        {srvDone.mode === 'direct_send' ? 'Tiket Kirim Unit Terbuat!' : 'Tiket Konsultasi Terbuat!'}
                      </p>
                      <p className="text-[12px] text-[#777] mt-1">{srvDone.productName}</p>
                    </div>
                    <div className="bg-[#f6f6f8] rounded-[14px] p-3.5 border border-[#e3e3e8] space-y-1">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-[#888]">ID Tiket &amp; PIN Tracking</p>
                      <p className="text-[13px] font-mono font-bold text-[#181818]">{srvDone.ticketId}</p>
                      <p className="text-[22px] font-mono font-black tracking-[0.25em] text-[#181818]">{srvDone.pin}</p>
                    </div>
                    <p className="text-[12px] text-[#666] leading-relaxed">
                      {srvDone.mode === 'direct_send'
                        ? 'Cantumkan ID Tiket pada paket Anda. Setelah unit dikirim, upload resi pengiriman lewat halaman tiket.'
                        : 'Tiket sudah masuk ke antrean Service Center beserta panduan dari asisten. Buka ruang konsultasi untuk lanjut chat.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        router.push(`${srvDone.brand === 'Breville' ? '/breville/service' : '/service'}/${srvDone.ticketId}`);
                      }}
                      className="w-full h-[46px] rounded-[23px] bg-[#181818] text-white text-[13px] font-bold flex items-center justify-center gap-2 hover:bg-black"
                    >
                      {srvDone.mode === 'direct_send' ? 'Buka Halaman Tiket & Upload Resi' : 'Buka Ruang Konsultasi'} <ArrowRight size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSrvDone(null);
                        setSrvStep('triage');
                        setSrvChat([]);
                        setSrvPreviewNotice(null);
                        setSrvProduct('');
                        setSrvIssue('');
                      }}
                      className="w-full h-[38px] rounded-[19px] border border-[#e3e3e8] text-[12px] font-semibold text-[#555] hover:text-[#181818]"
                    >
                      Ajukan Unit Lain
                    </button>
                  </div>
                ) : srvStep === 'triage' ? (
                  <form onSubmit={runBotTriagePreview} className="bg-white rounded-[20px] p-[16px] shadow-[0_2px_10px_rgba(0,0,0,0.06)] space-y-3">
                    <div className="grid grid-cols-2 gap-1.5 bg-[#f6f6f8] p-1 rounded-[12px]">
                      {(['Bose', 'Breville'] as const).map(b => (
                        <button
                          key={b}
                          type="button"
                          onClick={() => { setSrvBrand(b); setSrvProducts([]); }}
                          className={`py-1.5 rounded-[9px] text-[12px] font-bold transition ${srvBrand === b ? 'bg-[#181818] text-white' : 'text-[#666]'}`}
                        >
                          {b}
                        </button>
                      ))}
                    </div>

                    <div>
                      <input
                        type="text"
                        required
                        list="widget-srv-products"
                        value={srvProduct}
                        onChange={e => setSrvProduct(e.target.value)}
                        placeholder={`Nama produk ${srvBrand} (cth: ${srvBrand === 'Bose' ? 'SoundLink Flex' : 'Barista Express'})`}
                        className="w-full h-[42px] rounded-[12px] border border-[#e3e3e8] px-3 text-[13px] outline-none focus:border-[#181818]"
                      />
                      <datalist id="widget-srv-products">
                        {srvProducts.map(p => <option key={p} value={p} />)}
                      </datalist>
                    </div>

                    <textarea
                      required
                      rows={3}
                      value={srvIssue}
                      onChange={e => setSrvIssue(e.target.value)}
                      placeholder="Ceritakan keluhan perangkat (cth: tidak mau ngecas, lampu merah kedip, no power)..."
                      className="w-full rounded-[12px] border border-[#e3e3e8] p-3 text-[13px] outline-none focus:border-[#181818] resize-none"
                    />

                    {srvBrand === 'Bose' && (
                      <div className="grid grid-cols-2 gap-1.5 bg-[#f6f6f8] p-1 rounded-[12px]">
                        <button type="button" onClick={() => setSrvOrigin('DN')}
                          className={`py-1.5 rounded-[9px] text-[11px] font-bold ${srvOrigin === 'DN' ? 'bg-[#181818] text-white' : 'text-[#666]'}`}>
                          Beli Dalam Negeri
                        </button>
                        <button type="button" onClick={() => setSrvOrigin('LN')}
                          className={`py-1.5 rounded-[9px] text-[11px] font-bold ${srvOrigin === 'LN' ? 'bg-[#181818] text-white' : 'text-[#666]'}`}>
                          Beli Luar Negeri
                        </button>
                      </div>
                    )}

                    {srvError && <p className="text-[11px] font-semibold text-rose-600">{srvError}</p>}

                    <button
                      type="submit"
                      disabled={srvPreviewBusy}
                      className="w-full h-[44px] rounded-[22px] bg-[#181818] text-white text-[13px] font-bold hover:bg-black disabled:opacity-50"
                    >
                      {srvPreviewBusy ? 'Memeriksa Keluhan...' : 'Konsultasi'}
                    </button>

                    <button
                      type="button"
                      onClick={goDirectSendFromTriage}
                      className="w-full h-[40px] rounded-[20px] border border-[#d9d9e0] bg-[#f6f6f8] text-[#181818] text-[12px] font-bold hover:bg-[#ececf0] transition-colors"
                    >
                      Langsung Kirim Unit
                    </button>
                  </form>
                ) : srvStep === 'bot_answer' ? (
                  <div className="flex flex-col gap-3">
                    {srvPreviewNotice && (
                      <div className={`rounded-[14px] p-3 border text-[11px] leading-snug ${
                        srvPreviewNotice.tone === 'rose'
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}>
                        <p className="font-bold mb-0.5">{srvPreviewNotice.title}</p>
                        <p>{srvPreviewNotice.message}</p>
                      </div>
                    )}

                    <div className="flex flex-col gap-2.5">
                      {srvChat.map((m, idx) => (
                        <div key={idx} className={`flex flex-col ${m.from === 'user' ? 'items-end' : 'items-start'}`}>
                          <div className={`max-w-[90%] px-[14px] py-[10px] text-[13px] leading-[1.45] whitespace-pre-line ${
                            m.from === 'user'
                              ? 'bg-[#181818] text-white rounded-[18px] rounded-br-[4px]'
                              : 'bg-white text-[#181818] rounded-[18px] rounded-bl-[4px] shadow-[0_1px_3px_rgba(0,0,0,0.06)]'
                          }`}>
                            <FormattedChatText text={m.text} />
                          </div>
                        </div>
                      ))}
                    </div>

                    <form onSubmit={sendTriageFollowUp} className="flex gap-2">
                      <input
                        value={srvFollowInput}
                        onChange={e => setSrvFollowInput(e.target.value)}
                        placeholder="Tanya estimasi biaya / alamat / garansi..."
                        className="flex-1 h-[40px] rounded-[20px] bg-white border border-[#e3e3e8] px-3.5 text-[12px] outline-none focus:border-[#181818]"
                      />
                      <button
                        type="submit"
                        disabled={!srvFollowInput.trim() || srvPreviewBusy}
                        aria-label="Kirim pertanyaan"
                        className="w-[40px] h-[40px] rounded-full bg-[#181818] text-white flex items-center justify-center disabled:opacity-40 shrink-0"
                      >
                        <Send size={14} />
                      </button>
                    </form>

                    <div className="bg-white rounded-[18px] p-3.5 shadow-[0_2px_10px_rgba(0,0,0,0.05)] space-y-2">
                      <p className="text-[11px] text-[#666] text-center">Masih butuh bantuan teknisi atau siap kirim unit?</p>
                      <button
                        type="button"
                        onClick={() => { setSrvMode('consultation'); setSrvError(null); setSrvStep('form'); }}
                        className="w-full h-[40px] rounded-[20px] bg-[#181818] text-white text-[12px] font-bold hover:bg-black"
                      >
                        Lanjut Konsultasi ke Service Center ›
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSrvMode('direct_send'); setSrvError(null); setSrvStep('form'); }}
                        className="w-full h-[38px] rounded-[19px] border border-[#d9d9e0] text-[12px] font-bold text-[#181818] hover:bg-[#f6f6f8]"
                      >
                        Kirim Unit Sekarang ›
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={submitWidgetService} className="bg-white rounded-[20px] p-[16px] shadow-[0_2px_10px_rgba(0,0,0,0.06)] space-y-3">
                    {srvPreviewNotice && (
                      <div className={`rounded-[12px] p-3 border text-[11px] leading-snug ${
                        srvPreviewNotice.tone === 'rose'
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}>
                        <p className="font-bold mb-0.5">{srvPreviewNotice.title}</p>
                        <p>{srvPreviewNotice.message}</p>
                      </div>
                    )}

                    <div className="bg-[#f6f6f8] rounded-[12px] px-3 py-2 text-[11px] text-[#555] flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-[#181818]">{srvBrand} · {srvProduct || 'Produk'}</span>
                      <button type="button" onClick={() => setSrvStep('triage')} className="shrink-0 font-bold text-[#181818] underline">Ubah</button>
                    </div>

                    {srvMode === 'direct_send' && (
                      <div className="space-y-2">
                        <p className="text-[11px] font-bold text-[#181818]">Metode Kirim Unit</p>
                        <div className="grid grid-cols-3 gap-1.5">
                          {([
                            { id: 'courier_pik', label: 'Kurir ke PIK' },
                            { id: 'dropoff_pik', label: 'Antar ke PIK' },
                            { id: 'dropoff_store', label: 'Titip Store' },
                          ] as const).map(opt => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setSrvDelivery(opt.id)}
                              className={`py-2 px-1.5 rounded-[10px] text-[11px] font-bold border transition ${
                                srvDelivery === opt.id
                                  ? 'bg-[#181818] text-white border-[#181818]'
                                  : 'bg-[#f6f6f8] text-[#555] border-[#e3e3e8]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <div className="bg-[#f6f6f8] rounded-[12px] p-2.5 text-[10px] text-[#555] whitespace-pre-line leading-relaxed border border-[#e3e3e8]">
                          <span className="font-bold text-[#181818] block mb-0.5">Alamat Service Center PIK:</span>
                          {SERVICE_CENTER_ADDRESS}
                        </div>
                      </div>
                    )}

                    <input
                      type="text"
                      required
                      value={srvName}
                      onChange={e => setSrvName(e.target.value)}
                      placeholder="Nama lengkap"
                      className="w-full h-[40px] rounded-[12px] border border-[#e3e3e8] px-3 text-[13px] outline-none focus:border-[#181818]"
                    />
                    <input
                      type="email"
                      required
                      value={srvEmail}
                      onChange={e => setSrvEmail(e.target.value)}
                      placeholder="Email aktif (untuk kirim PIN)"
                      className="w-full h-[40px] rounded-[12px] border border-[#e3e3e8] px-3 text-[13px] outline-none focus:border-[#181818]"
                    />
                    <input
                      type="text"
                      required
                      value={srvPhone}
                      onChange={e => setSrvPhone(e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="No. WhatsApp (cth: 0812xxx)"
                      className="w-full h-[40px] rounded-[12px] border border-[#e3e3e8] px-3 text-[13px] outline-none focus:border-[#181818]"
                    />

                    {!srvProduct.trim() && (
                      <input
                        type="text"
                        required
                        list="widget-srv-products"
                        value={srvProduct}
                        onChange={e => setSrvProduct(e.target.value)}
                        placeholder={`Nama produk ${srvBrand}`}
                        className="w-full h-[40px] rounded-[12px] border border-[#e3e3e8] px-3 text-[13px] outline-none focus:border-[#181818]"
                      />
                    )}
                    {!srvIssue.trim() && (
                      <textarea
                        required
                        rows={2}
                        value={srvIssue}
                        onChange={e => setSrvIssue(e.target.value)}
                        placeholder="Jelaskan keluhan / kendala perangkat..."
                        className="w-full rounded-[12px] border border-[#e3e3e8] p-3 text-[13px] outline-none focus:border-[#181818] resize-none"
                      />
                    )}

                    <label className="flex items-start gap-2 bg-[#f6f6f8] p-2.5 rounded-[12px] cursor-pointer">
                      <input type="checkbox" checked={srvPolicy} onChange={e => setSrvPolicy(e.target.checked)} className="mt-0.5 accent-[#181818] shrink-0" />
                      <span className="text-[11px] text-[#555] leading-snug">
                        Saya setuju ketentuan: {unclaimedPolicyShort()}
                      </span>
                    </label>

                    {srvError && <p className="text-[11px] font-semibold text-rose-600">{srvError}</p>}

                    <button
                      type="submit"
                      disabled={srvBusy}
                      className="w-full h-[44px] rounded-[22px] bg-[#181818] text-white text-[13px] font-bold hover:bg-black disabled:opacity-50"
                    >
                      {srvBusy
                        ? 'Memproses...'
                        : srvMode === 'direct_send'
                          ? 'Buat Tiket Kirim Unit'
                          : 'Kirim ke Service Center'}
                    </button>
                  </form>
                )}
              </div>
            </>
          ) : (
          <>
          {/* Header */}
          <div className="bg-[#131317] text-white px-5 py-4 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setView('home')} aria-label="Kembali" className="text-gray-400 hover:text-white -ml-1"><ChevronLeft size={20} /></button>
              <div>
              <p className="font-black text-sm uppercase tracking-widest">Live Chat</p>
              <p className="text-[10px] text-gray-400 mt-0.5">Bose Indonesia — Sales Team</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <a href={waHref()} target="_blank" rel="noopener noreferrer" aria-label="Tanya via WhatsApp" title="Tanya via WhatsApp"
                className="text-gray-400 hover:text-[#25D366] transition-colors"><WaIcon size={18} /></a>
              <button onClick={() => setIsOpen(false)} className="text-gray-400 hover:text-white transition-colors" aria-label="Tutup">
                <X size={18} />
              </button>
            </div>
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
                  <div className="flex items-center gap-3 text-[11px] text-gray-400"><span className="flex-1 h-px bg-gray-200" />atau<span className="flex-1 h-px bg-gray-200" /></div>
                  <a href={waHref()} target="_blank" rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 border border-gray-300 py-3 rounded-lg text-[12px] font-black uppercase tracking-widest text-[#131317] hover:border-[#25D366] transition-colors">
                    <WaIcon size={16} className="text-[#25D366]" /> Chat via WhatsApp
                  </a>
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
                  <div className="flex items-center gap-3 text-[11px] text-gray-400"><span className="flex-1 h-px bg-gray-200" />atau<span className="flex-1 h-px bg-gray-200" /></div>
                  <a href={waHref()} target="_blank" rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 border border-gray-300 py-3 rounded-lg text-[12px] font-black uppercase tracking-widest text-[#131317] hover:border-[#25D366] transition-colors">
                    <WaIcon size={16} className="text-[#25D366]" /> Chat via WhatsApp
                  </a>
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
          </>
          )}
        </div>
      )}
    </div>
  );
}
