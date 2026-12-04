'use client';

import { useCallback, useEffect, useState } from 'react';
import { auth } from '@/lib/firebase';
import type { KpiGroup } from '@/lib/serviceKpiTemplate';
import ServiceFeedbackList, { type Feedback } from './ServiceFeedbackList';

type Entry = { a: number[]; extra: number; note?: string };
type Suggestion = { score: number | null; evidence: string };
type Values = Record<string, Record<string, Entry>>;

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const rp = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

export default function ServiceKpiView() {
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [month, setMonth] = useState(() => new Date().getMonth() + 1);
  const [data, setData] = useState<{ groups: KpiGroup[]; values: Values; suggestions: Record<string, Suggestion>; feedback: Feedback[]; canEdit: boolean } | null>(null);
  const [draft, setDraft] = useState<Record<string, { a: string[]; extra: string; note: string }>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState('');

  const call = useCallback(async (url: string, init?: RequestInit) => {
    const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser?.getIdToken()}` } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Gagal memuat KPI.');
    return json;
  }, []);

  useEffect(() => {
    let live = true;
    call(`/api/service/kpi?year=${year}&month=${month}`)
      .then(j => { if (live) { setData(j); setDraft({}); setError(''); } })
      .catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [year, month, call]);

  if (error && !data) return <p className="text-sm text-rose-600 p-4">{error}</p>;
  if (!data) return <p className="text-sm text-gray-500 p-4">Memuat KPI...</p>;

  const rows = data.groups.flatMap(group => group.people.map(person => {
    const key = `${group.id}__${person}`;
    const saved = data.values[key]?.[month];
    const edit = draft[`${key}__${month}`];
    const a = edit?.a ?? group.items.map((_, i) => (saved ? String(saved.a[i] ?? 0) : ''));
    const extra = edit?.extra ?? (saved?.extra ? String(saved.extra) : '');
    const note = edit?.note ?? saved?.note ?? '';
    const filled = a.some(v => v !== '');
    const score = a.reduce((s, v, i) => s + Math.min(group.items[i].weight, Number(v) || 0), 0);
    return { group, person, key, a, extra, note, filled, score, amount: filled ? (score / 100) * group.pool + (Number(extra) || 0) : 0, dirty: !!edit };
  }));

  const change = (r: (typeof rows)[number], patch: Partial<{ a: string[]; extra: string; note: string }>) =>
    setDraft(d => ({ ...d, [`${r.key}__${month}`]: { a: r.a, extra: r.extra, note: r.note, ...patch } }));

  const save = async (r: (typeof rows)[number]) => {
    setSaving(r.key);
    setError('');
    try {
      const out = await call('/api/service/kpi', { method: 'POST', body: JSON.stringify({ year, month, groupId: r.group.id, person: r.person, scores: r.a.map(Number), extra: Number(r.extra) || 0, note: r.note }) });
      setData(d => d && ({ ...d, values: { ...d.values, [r.key]: { ...d.values[r.key], [month]: { a: out.scores, extra: Number(r.extra) || 0, note: r.note } } } }));
      setDraft(d => { const next = { ...d }; delete next[`${r.key}__${month}`]; return next; });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan.');
    } finally {
      setSaving('');
    }
  };

  const select = 'h-10 px-3 rounded-xl border border-gray-200 bg-white text-sm font-semibold';
  const input = 'w-20 h-9 px-2 rounded-xl border border-gray-200 bg-white text-sm text-right tabular-nums disabled:bg-gray-50';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select value={month} onChange={e => setMonth(Number(e.target.value))} className={select} aria-label="Bulan">
          {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
        <select value={year} onChange={e => setYear(Number(e.target.value))} className={select} aria-label="Tahun">
          {[year - 1, year, year + 1].map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <p className="ml-auto text-sm text-gray-600">Total KPI {MONTHS[month - 1]}: <b className="text-black tabular-nums">{rp(rows.reduce((s, r) => s + r.amount, 0))}</b></p>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}

      <ServiceFeedbackList items={data.feedback} canEdit={data.canEdit} onChange={(id, state) => setData(d => d && ({ ...d, feedback: d.feedback.map(x => (x.id === id ? { ...x, state } : x)) }))} />

      <div className="grid gap-4 xl:grid-cols-2">
        {rows.map(r => (
          <div key={r.key} className="bg-white border border-gray-200 rounded-2xl p-4">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <p className="text-sm font-semibold text-black">{r.person}</p>
                <p className="text-xs text-gray-500">{r.group.title} · maksimal {rp(r.group.pool)}</p>
              </div>
              <div className="text-right tabular-nums">
                <p className={`text-xl font-semibold ${!r.filled ? 'text-gray-300' : r.score >= 90 ? 'text-emerald-700' : r.score >= 70 ? 'text-amber-700' : 'text-rose-700'}`}>{r.filled ? `${r.score}%` : 'Belum diisi'}</p>
                {r.filled && <p className="text-xs text-gray-600">{rp(r.amount)}</p>}
              </div>
            </div>
            <div className="space-y-2">
              {r.group.items.map((item, i) => {
                const s = data.suggestions[`${r.group.id === 'admin_breville' ? 'admin_bose' : r.group.id}:${i}`];
                return (
                <label key={item.label} className="flex items-center gap-3">
                  <span className="flex-1 text-xs text-gray-700 leading-snug">{item.label}
                    {s && <span className="block text-[11px] text-blue-700">Sistem: {s.evidence}
                      {data.canEdit && s.score !== null && <button type="button" onClick={e => { e.preventDefault(); change(r, { a: r.a.map((v, j) => (j === i ? String(s.score) : v)) }); }} className="ml-1 underline font-semibold">pakai {s.score}</button>}
                    </span>}
                  </span>
                  <span className="text-xs text-gray-400 tabular-nums">/ {item.weight}</span>
                  <input type="number" min={0} max={item.weight} value={r.a[i]} disabled={!data.canEdit} onChange={e => change(r, { a: r.a.map((v, j) => (j === i ? e.target.value : v)) })} className={input} />
                </label>
                );
              })}
              <input type="text" value={r.note} disabled={!data.canEdit} onChange={e => change(r, { note: e.target.value })} placeholder="Catatan / bukti (training, opname, tanggal lapor)" className="w-full h-9 px-3 rounded-xl border border-gray-200 bg-white text-xs disabled:bg-gray-50" />
              <label className="flex items-center gap-3 pt-2 border-t border-gray-100">
                <span className="flex-1 text-xs text-gray-700">Tambahan / komisi lain (Rp)</span>
                <input type="number" min={0} value={r.extra} disabled={!data.canEdit} onChange={e => change(r, { extra: e.target.value })} className={`${input} !w-32`} />
              </label>
            </div>
            {data.canEdit && (
              <div className="flex gap-2 justify-end mt-3">
                <button type="button" onClick={() => change(r, { a: r.group.items.map(it => String(it.weight)) })} className="h-9 px-4 rounded-full border border-gray-200 bg-white text-xs font-semibold">Isi penuh</button>
                <button type="button" onClick={() => save(r)} disabled={!r.dirty || saving === r.key} className="h-9 px-4 rounded-full bg-black text-white text-xs font-semibold disabled:opacity-40">{saving === r.key ? 'Menyimpan...' : 'Simpan'}</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
