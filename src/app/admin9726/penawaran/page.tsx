"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, Search, Users } from 'lucide-react';
import { auth } from '@/lib/firebase';
import EnterSearchInput from '@/components/admin/EnterSearchInput';

type SalesCandidate = {
  id: string;
  name: string;
  initials: string;
  division: 'CE' | 'PRO';
  storeName: string | null;
  role: string | null;
  companyCode: string;
};

type SessionData = {
  ok: true;
  needsPick: boolean;
  token: string | null;
  rep: SalesCandidate | null;
  candidates: SalesCandidate[];
  canSwitch: boolean;
  embedUrl: string;
  embedOrigin: string;
};

const STORAGE_PREFIX = 'bose.penawaran.repId.';
const PAGE_SIZE = 10;

async function fetchSession(repId?: string): Promise<SessionData> {
  await auth.authStateReady();
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Sesi login tidak ditemukan.');
  const res = await fetch('/api/penawaran', {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(repId ? { repId } : {}),
  });
  const json = await res.json().catch(() => null);
  if (!json?.ok) throw new Error(json?.error || 'Gagal terhubung ke aplikasi Penawaran.');
  return json as SessionData;
}

export default function PenawaranPortalPage() {
  const [session, setSession] = useState<SessionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [frameKey, setFrameKey] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const storageKey = () => {
    const uid = auth.currentUser?.uid;
    return uid ? `${STORAGE_PREFIX}${uid}` : '';
  };

  const load = useCallback(async (explicitRepId?: string) => {
    setLoading(true);
    setError('');
    try {
      await auth.authStateReady();
      let repId = explicitRepId;
      if (repId === undefined) {
        try {
          const key = storageKey();
          repId = (key && localStorage.getItem(key)) || '';
        } catch {
          repId = '';
        }
      }
      const data = await fetchSession(repId || undefined);
      setSession(data);
      setPicking(Boolean(data.needsPick));
      if (data.rep?.id) {
        try {
          const key = storageKey();
          if (key) localStorage.setItem(key, data.rep.id);
        } catch {}
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sendToken = useCallback(() => {
    if (!session?.token || !session.embedOrigin) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: 'bose-penawaran:token', token: session.token }, session.embedOrigin);
  }, [session?.token, session?.embedOrigin]);

  // Kirim token ke iframe saat siap, dan perbarui otomatis bila iframe melapor token habis.
  useEffect(() => {
    if (!session?.embedOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== session.embedOrigin) return;
      const msg = event.data as { type?: string } | null;
      if (!msg?.type) return;
      if (msg.type === 'bose-penawaran:ready') {
        sendToken();
      } else if (msg.type === 'bose-penawaran:expired') {
        void load(session.rep?.id);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [session?.embedOrigin, session?.rep?.id, sendToken, load]);

  // Saat berganti sales (token baru), langsung kirim ke iframe yang sudah terbuka.
  useEffect(() => {
    sendToken();
  }, [sendToken]);

  const filteredCandidates = useMemo(() => {
    const list = session?.candidates ?? [];
    const q = query.trim().toLowerCase();
    return q
      ? list.filter((c) => `${c.name} ${c.storeName ?? ''} ${c.initials} ${c.division} ${c.companyCode}`.toLowerCase().includes(q))
      : list;
  }, [session?.candidates, query]);

  const totalPages = Math.max(1, Math.ceil(filteredCandidates.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  const groupedCandidates = useMemo(() => {
    const paged = filteredCandidates.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
    const map = new Map<string, SalesCandidate[]>();
    for (const c of paged) {
      const group = c.storeName ? `${c.storeName} · ${c.initials}` : `${c.companyCode} · ${c.division}`;
      map.set(group, [...(map.get(group) ?? []), c]);
    }
    return Array.from(map.entries());
  }, [filteredCandidates, currentPage]);

  if (loading && !session) {
    return (
      <div className="mx-auto flex min-h-[55vh] max-w-3xl items-center justify-center px-4 text-sm text-neutral-500">
        Menghubungkan ke aplikasi Penawaran…
      </div>
    );
  }

  if (error && !session) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10 space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Penawaran</h1>
        <p className="text-sm text-red-600">{error}</p>
        <button
          type="button"
          onClick={() => void load('')}
          className="h-10 px-4 bg-black text-white text-sm font-medium"
        >
          Coba lagi
        </button>
      </div>
    );
  }

  if (picking || !session?.rep || !session.token) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-6 pb-28 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Pilih PIC pembuat penawaran</h1>
            <p className="mt-1 text-sm text-neutral-500">
              Akun Bose berlaku per toko, sedangkan penawaran dicatat atas nama masing-masing PIC (nomor dokumen, TTD, dan riwayat). Pilih nama kamu di bawah.
            </p>
          </div>
          {session?.rep && (
            <button
              type="button"
              onClick={() => setPicking(false)}
              className="h-10 px-4 border border-neutral-300 text-sm hover:border-black"
            >
              Batal
            </button>
          )}
        </div>

        {(session?.candidates.length ?? 0) > PAGE_SIZE && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
            <EnterSearchInput
              value={query}
              onSearch={(term) => {
                setQuery(term);
                setPage(1);
              }}
              placeholder="Cari nama sales atau toko (tekan Enter)…"
              className="h-11 w-full border border-neutral-300 bg-white pl-9 pr-3 text-sm outline-none focus:border-black"
            />
          </div>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        {groupedCandidates.length === 0 ? (
          <p className="text-sm text-neutral-500">Tidak ada nama sales yang cocok.</p>
        ) : (
          <div className="space-y-5">
            {groupedCandidates.map(([group, list]) => (
              <section key={group} className="space-y-1.5">
                <h2 className="text-xs font-medium uppercase tracking-wider text-neutral-500">{group}</h2>
                <div className="border-t border-neutral-200">
                  {list.map((c) => {
                    const active = session?.rep?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={loading}
                        onClick={() => void load(c.id)}
                        className={`flex w-full items-center justify-between gap-3 border-b border-neutral-200 px-3 py-3 text-left transition-colors hover:bg-neutral-50 disabled:opacity-50 ${
                          active ? 'bg-neutral-50 font-semibold' : ''
                        }`}
                      >
                        <span className="text-sm text-black">{c.name}</span>
                        <span className="text-xs text-neutral-500">
                          {[c.role, c.initials].filter(Boolean).join(' · ')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-neutral-200 pt-4 text-xs text-neutral-600">
                <span>
                  Halaman {currentPage} dari {totalPages} ({filteredCandidates.length} PIC)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex h-9 items-center gap-1 border border-neutral-300 px-3 hover:border-black disabled:opacity-30"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" /> Sebelumnya
                  </button>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex h-9 items-center gap-1 border border-neutral-300 px-3 hover:border-black disabled:opacity-30"
                  >
                    Berikutnya <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100dvh-132px-env(safe-area-inset-bottom))] md:h-[calc(100dvh-56px)] bg-[#f7f7f5]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-white px-4 py-2 text-xs">
        <div className="min-w-0 flex items-center gap-2">
          <span className="text-neutral-500 shrink-0">PIC:</span>
          <span className="font-semibold text-black truncate">{session.rep.name}</span>
          <span className="text-neutral-400">·</span>
          <span className="text-neutral-600 truncate">
            {session.rep.storeName ? `${session.rep.storeName} (${session.rep.initials})` : `${session.rep.companyCode} · ${session.rep.division}`}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {session.canSwitch && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setPage(1);
                setPicking(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-800 hover:border-black"
            >
              <Users className="h-3.5 w-3.5" />
              Ganti PIC
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setFrameKey((k) => k + 1);
              void load(session.rep?.id);
            }}
            className="inline-flex h-8 items-center gap-1.5 border border-neutral-300 bg-white px-2.5 text-xs font-medium text-neutral-700 hover:border-black"
            title="Muat ulang sesi"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Muat ulang</span>
          </button>
        </div>
      </div>

      <iframe
        key={frameKey}
        ref={iframeRef}
        src={session.embedUrl}
        title="Penawaran Harga"
        onLoad={sendToken}
        allow="clipboard-read; clipboard-write; web-share"
        className="w-full flex-1 border-0 bg-[#f7f7f5]"
      />
    </div>
  );
}
