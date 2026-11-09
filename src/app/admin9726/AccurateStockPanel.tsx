"use client";

import { useEffect, useMemo, useState } from 'react';
import { auth } from '@/lib/firebase';
import { RefreshCw, Link2, PackageCheck, AlertTriangle } from 'lucide-react';
import { formatIndoDateTime } from '@/lib/ticketExportHelper';

type Item = { no: string; name: string };
type Unmatched = { productId: string; productName: string; color: string; candidates: Item[] };
type State = {
  variants?: number;
  linked?: number;
  autoLinked?: string[];
  unmatched?: Unmatched[];
  missingInAccurate?: string[];
  stores?: number;
  updatedAt?: string;
  lastError?: string | null;
  lastErrorAt?: string;
};

async function api(body: Record<string, unknown>) {
  const token = await auth.currentUser?.getIdToken();
  const res = await fetch('/api/accurate/sync-stock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!data.ok) throw new Error(data.error || 'Gagal.');
  return data;
}

/** Stok web ← gudang Accurate SIM: status sinkron + varian yang perlu dipasangkan ke kode Accurate. */
export default function AccurateStockPanel() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});

  useEffect(() => {
    api({ action: 'status' }).then((d) => setState(d.state)).catch((e) => setError(e.message));
  }, []);

  const run = async (label: string, body: Record<string, unknown>) => {
    setBusy(label);
    setError('');
    try {
      const d = await api(body);
      setState((s) => ({ ...s, ...d.result, lastError: null }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const loadItems = async () => {
    if (items) return;
    try {
      setItems((await api({ action: 'items' })).items);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const unmatched = state?.unmatched ?? [];
  const itemNames = useMemo(() => new Map((items ?? []).map((i) => [i.no, i.name])), [items]);

  return (
    <div className="bg-white border border-gray-100 rounded-[20px] shadow-sm p-6 mt-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-[13px] font-bold uppercase tracking-widest flex items-center gap-2">
            <PackageCheck size={16} className="text-blue-500" /> Stok dari Accurate
          </h2>
          <p className="text-[11px] text-gray-500 mt-1">
            Stok tiap toko di web diambil dari gudang Accurate SIM (otomatis tiap ±20 menit saat ada pengunjung, plus tiap pagi).
          </p>
        </div>
        <button
          onClick={() => run('sync', { action: 'sync' })}
          disabled={!!busy}
          className="px-4 py-2 text-[11px] font-black uppercase tracking-widest rounded-xl bg-[#131317] text-white hover:opacity-80 transition disabled:opacity-50 flex items-center gap-2"
        >
          <RefreshCw size={13} className={busy === 'sync' ? 'animate-spin' : ''} /> {busy === 'sync' ? 'Menyinkron…' : 'Sinkron sekarang'}
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-gray-100 rounded-2xl overflow-hidden border border-gray-100 mb-4">
        {[
          ['Varian terhubung', state ? `${state.linked ?? 0} / ${state.variants ?? 0}` : '–'],
          ['Perlu dipasangkan', String(unmatched.length)],
          ['Toko / gudang', state?.stores != null ? String(state.stores) : '–'],
          ['Sinkron terakhir', state?.updatedAt ? formatIndoDateTime(state.updatedAt) : 'Belum pernah'],
        ].map(([label, value]) => (
          <div key={label} className="bg-white p-4">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">{label}</p>
            <p className="text-[15px] font-black text-[#131317] mt-1 tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      {(error || state?.lastError) && (
        <div className="p-3 rounded-xl text-[11px] font-bold bg-red-50 text-red-700 mb-4 flex items-start gap-2">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" /> <span>{error || state?.lastError}</span>
        </div>
      )}

      {(state?.missingInAccurate?.length ?? 0) > 0 && (
        <p className="text-[11px] text-amber-700 bg-amber-50 rounded-xl p-3 mb-4">
          Kode berikut sudah dipasang tapi tidak ditemukan di Accurate (mungkin dihapus/diganti): {state!.missingInAccurate!.join(', ')}
        </p>
      )}

      {unmatched.length > 0 && (
        <div>
          <h3 className="text-[11px] font-bold uppercase tracking-widest text-gray-400 mb-2 flex items-center gap-2">
            <Link2 size={13} /> Perlu dipasangkan ke kode Accurate
          </h3>
          <p className="text-[11px] text-gray-500 mb-3">
            Varian baru di web yang tidak bisa dicocokkan otomatis (nama di Accurate beda / ada beberapa kemungkinan). Pilih kodenya sekali, berikutnya otomatis.
          </p>
          <div className="divide-y divide-gray-100 border border-gray-100 rounded-2xl">
            {unmatched.map((u) => {
              const key = `${u.productId}|${u.color}`;
              const pick = picks[key] ?? u.candidates[0]?.no ?? '';
              return (
                <div key={key} className="p-4 flex flex-col lg:flex-row lg:items-center gap-3">
                  <div className="lg:w-64 shrink-0">
                    <p className="text-[13px] font-bold text-[#131317] leading-snug">{u.productName}</p>
                    <p className="text-[11px] text-gray-500">{u.color}</p>
                  </div>
                  <div className="flex-1 min-w-0">
                    <input
                      list={`acc-items-${key}`}
                      value={pick}
                      onFocus={loadItems}
                      onChange={(e) => setPicks((p) => ({ ...p, [key]: e.target.value }))}
                      placeholder="Ketik kode / nama barang di Accurate"
                      className="w-full border border-gray-200 rounded-xl px-3 py-2 text-[13px] font-mono outline-none focus:border-blue-300"
                    />
                    <datalist id={`acc-items-${key}`}>
                      {(u.candidates.length ? u.candidates : []).concat(items ?? []).slice(0, 400).map((i) => (
                        <option key={i.no} value={i.no}>{i.name}</option>
                      ))}
                    </datalist>
                    <p className="text-[11px] text-gray-500 mt-1 truncate">
                      {u.candidates.find((c) => c.no === pick)?.name ?? itemNames.get(pick) ?? (u.candidates.length ? '' : 'Tidak ada yang mirip di Accurate')}
                    </p>
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      onClick={() => run(key, { action: 'link', productId: u.productId, color: u.color, code: pick })}
                      disabled={!!busy || !pick}
                      className="px-3 py-2 text-[11px] font-black uppercase tracking-widest rounded-xl bg-blue-500 text-white hover:bg-blue-600 transition disabled:opacity-50"
                    >
                      {busy === key ? 'Menyimpan…' : 'Pasangkan'}
                    </button>
                    <button
                      onClick={() => run(key, { action: 'link', productId: u.productId, color: u.color, code: null })}
                      disabled={!!busy}
                      title="Varian ini tidak ada di Accurate — stoknya tidak disinkron"
                      className="px-3 py-2 text-[11px] font-black uppercase tracking-widest rounded-xl border border-gray-200 text-gray-500 hover:bg-gray-50 transition disabled:opacity-50"
                    >
                      Lewati
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(state?.autoLinked?.length ?? 0) > 0 && (
        <details className="mt-4">
          <summary className="text-[11px] font-bold text-gray-500 cursor-pointer">Dipasangkan otomatis pada sinkron terakhir ({state!.autoLinked!.length})</summary>
          <ul className="mt-2 text-[11px] text-gray-500 font-mono space-y-0.5">
            {state!.autoLinked!.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
