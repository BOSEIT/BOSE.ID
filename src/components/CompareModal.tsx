"use client";

/**
 * Modal "Bandingkan Produk" (maks. 3): ringkasan (harga, ketersediaan, warna, kategori), seluruh spesifikasi teknis
 * dari Sanity yang disatukan namanya & dikelompokkan, fitur unggulan, dan isi kemasan. Ada tombol
 * "Hanya perbedaan". Nilai hanya dari data produk — tidak ada angka karangan.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from '@/components/AppLink';
import { X, Check, Minus } from 'lucide-react';
import { useCompareStore, type CompareProduct } from '@/store/compare';
import { buildSpecRows, SPEC_GROUPS, type CompareApiProduct } from '@/lib/compareSpecs';

const rp = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;
const slugOf = (p: CompareProduct) => (typeof p.slug === 'object' ? (p.slug as any)?.current : p.slug) as string;
const statusLabel = (s?: string) => (s === 'out-of-stock' ? 'Stok habis' : s === 'preorder' ? 'Pre-order' : s ? 'Tersedia' : '');

type Col = { slug: string; name: string; img?: string; api: CompareApiProduct | null; item: CompareProduct };

export default function CompareModal({ items, onClose }: { items: CompareProduct[]; onClose: () => void }) {
  const removeItem = useCompareStore((s) => s.removeItem);
  const [data, setData] = useState<CompareApiProduct[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [onlyDiff, setOnlyDiff] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  const slugsKey = items.map(slugOf).join(',');
  useEffect(() => {
    let alive = true;
    setData(null); setFailed(false);
    fetch(`/api/compare?slugs=${encodeURIComponent(slugsKey)}`)
      .then((r) => r.json()).then((d) => { if (alive) setData(d.products || []); })
      .catch(() => { if (alive) { setFailed(true); setData([]); } });
    return () => { alive = false; };
  }, [slugsKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  // kurang dari 2 produk → tutup otomatis
  useEffect(() => { if (items.length < 2) onClose(); }, [items.length, onClose]);

  const cols: Col[] = useMemo(() => items.map((it) => {
    const slug = slugOf(it);
    const api = (data || []).find((p) => p.slug === slug) || null;
    return { slug, name: api?.name || it.name, img: api?.img ? `${api.img}?w=400&auto=format` : it.image, api, item: it };
  }), [items, data]);

  const apis = cols.map((c) => c.api).filter(Boolean) as CompareApiProduct[];
  const loading = data === null;
  const specRows = useMemo(() => (apis.length ? buildSpecRows(cols.map((c) => c.api || ({ slug: c.slug, name: c.name, price: c.item.price } as CompareApiProduct))) : []), [cols, apis.length]);
  const diffCount = specRows.filter((r) => r.differs).length;
  const n = cols.length;

  const prices = cols.map((c) => c.api?.price ?? c.item.price);
  const minPrice = Math.min(...prices);
  const cheapestUnique = prices.filter((p) => p === minPrice).length === 1;

  const miniTitles = useMemo(() => [...new Set(cols.flatMap((c) => (c.api?.mini || []).map((m) => m.title || '').filter(Boolean)))], [cols]);
  const featureTitles = useMemo(() => [...new Set(cols.flatMap((c) => (c.api?.features || c.item.filterFeatures?.map((f) => f.title) || [])))], [cols]);
  const hasBox = cols.some((c) => (c.api?.box || []).length);

  const labelCell = 'sticky left-0 z-[5] bg-white w-[104px] min-w-[104px] md:w-[200px] md:min-w-[200px] align-top px-[12px] md:px-[20px] py-[14px] text-[12px] md:text-[13px] text-[#6c737c] border-b border-[#eee]';
  const valCell = 'align-top px-[12px] md:px-[16px] py-[14px] text-[13px] md:text-[14px] leading-[1.6] text-[#181818] border-b border-[#eee] min-w-[148px] md:min-w-[210px] break-words';
  const dash = <span className="text-[#bbb]">—</span>;

  const sectionRow = (title: string) => (
    <tr key={'sec-' + title}>
      <td colSpan={n + 1} className="sticky left-0 bg-[#f5f5f5] px-[12px] md:px-[20px] py-[10px] text-[13px] md:text-[14px] font-semibold text-[#181818]">{title}</td>
    </tr>
  );

  return (
    <div className="kr-ui fixed inset-0 z-[120] bg-black/60 flex items-center justify-center p-0 md:p-[24px]" role="dialog" aria-modal="true" aria-label="Bandingkan produk"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white w-full max-w-[1100px] h-full md:h-auto md:max-h-[calc(100dvh-48px)] flex flex-col md:rounded-[4px] shadow-[0_5px_15px_rgba(0,0,0,0.2)]">
        <div className="shrink-0 flex items-center justify-between gap-[12px] px-[16px] md:px-[24px] py-[14px] border-b border-[#e8e8e8]">
          <div className="min-w-0">
            <h2 className="font-poppins text-[16px] md:text-[18px] font-medium text-[#181818] whitespace-nowrap">Bandingkan Produk</h2>
            {!loading && specRows.length > 0 && <p className="text-[12px] text-[#6c737c] mt-[2px]">{diffCount} dari {specRows.length} spesifikasi berbeda</p>}
          </div>
          <div className="flex items-center gap-[14px]">
            <label className="flex items-center gap-[6px] text-[12px] md:text-[13px] text-[#181818] cursor-pointer select-none whitespace-nowrap">
              <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} className="w-[16px] h-[16px] accent-[#181818]" />
              Hanya perbedaan
            </label>
            <button ref={closeRef} type="button" onClick={onClose} aria-label="Tutup" className="p-[6px] text-[#181818] hover:opacity-60"><X size={22} strokeWidth={1.4} /></button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto">
          <table className="border-separate border-spacing-0 w-full">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-20 bg-white w-[104px] md:w-[200px] border-b border-[#e8e8e8]" />
                {cols.map((c) => {
                  const price = c.api?.price ?? c.item.price;
                  const orig = c.api?.originalPrice ?? c.item.originalPrice;
                  const pct = orig && orig > price ? Math.round((1 - price / orig) * 100) : 0;
                  return (
                    <th key={c.slug} className="sticky top-0 z-10 bg-white align-top px-[12px] md:px-[16px] py-[16px] text-left font-normal border-b border-[#e8e8e8]">
                      <div className="w-[88px] h-[88px] md:w-[120px] md:h-[120px] bg-[#f4f4f4] flex items-center justify-center overflow-hidden">
                        {c.img && <img src={c.img} alt="" className="w-full h-full object-contain p-[6px] mix-blend-multiply" />}
                      </div>
                      <p className="mt-[10px] text-[13px] md:text-[15px] font-semibold leading-[1.35] text-[#181818] line-clamp-3">{c.name}</p>
                      <div className="mt-[6px]">
                        {pct > 0 && <p className="text-[12px] text-[#525961] line-through">{rp(orig as number)}</p>}
                        <p className="text-[14px] md:text-[16px] font-medium text-black">{pct > 0 && <span className="text-[#d30230] mr-[6px]">{pct}%</span>}{rp(price)}</p>
                      </div>
                      <div className="mt-[10px] flex flex-wrap items-center gap-x-[12px] gap-y-[6px]">
                        <Link href={`/product/${c.slug}`} onClick={onClose} className="h-[34px] px-[14px] inline-flex items-center bg-[#181818] text-white text-[12px] font-semibold hover:bg-black">Lihat produk</Link>
                        <button type="button" onClick={() => removeItem(c.item.id)} className="text-[12px] text-[#6c737c] underline underline-offset-2 hover:text-black">Hapus</button>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={n + 1} className="px-[20px] py-[40px] text-center text-[14px] text-[#6c737c]">Memuat perbandingan…</td></tr>
              )}

              {!loading && (<>
                {sectionRow('Ringkasan')}
                <tr>
                  <td className={labelCell}>Harga</td>
                  {cols.map((c, i) => (
                    <td key={c.slug} className={valCell}>
                      <span className="font-semibold">{rp(prices[i])}</span>
                      {cheapestUnique && prices[i] === minPrice && <span className="ml-[8px] text-[11px] px-[8px] py-[2px] bg-[#181818] text-white rounded-[10px] align-middle">Termurah</span>}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className={labelCell}>Ketersediaan</td>
                  {cols.map((c) => <td key={c.slug} className={valCell}>{statusLabel(c.api?.status) || dash}</td>)}
                </tr>
                <tr>
                  <td className={labelCell}>Pilihan warna</td>
                  {cols.map((c) => (
                    <td key={c.slug} className={valCell}>
                      {(c.api?.variants || []).length ? (
                        <div className="flex flex-col gap-[6px]">
                          <div className="flex gap-[6px] flex-wrap">
                            {(c.api?.variants || []).map((v, k) => <span key={k} title={v.colorName} className="w-[18px] h-[18px] rounded-full border border-[#d0d0d0]" style={{ background: v.colorHex || '#ddd' }} />)}
                          </div>
                          <span className="text-[12px] text-[#6c737c]">{(c.api?.variants || []).map((v) => v.colorName).filter(Boolean).join(', ')}</span>
                        </div>
                      ) : dash}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className={labelCell}>Kategori</td>
                  {cols.map((c) => <td key={c.slug} className={valCell}>{(c.api?.categories || []).filter(Boolean).slice(0, 3).join(' · ') || dash}</td>)}
                </tr>
                {cols.some((c) => c.api?.tagline) && (
                  <tr>
                    <td className={labelCell}>Deskripsi</td>
                    {cols.map((c) => <td key={c.slug} className={valCell}><p className="line-clamp-5 text-[12px] md:text-[13px] text-[#555]" title={c.api?.tagline}>{c.api?.tagline || dash}</p></td>)}
                  </tr>
                )}

                {SPEC_GROUPS.filter((g) => g !== 'Ringkasan').map((g) => {
                  const rows = specRows.filter((r) => r.group === g && (!onlyDiff || r.differs));
                  if (!rows.length) return null;
                  return [
                    sectionRow(g),
                    ...rows.map((r) => (
                      <tr key={r.key}>
                        <td className={`${labelCell} ${r.differs ? 'border-l-2 border-l-[#181818]' : ''}`}>{r.label}</td>
                        {r.values.map((v, i) => <td key={i} className={`${valCell} ${r.differs && v ? 'font-medium' : ''}`}>{v || dash}</td>)}
                      </tr>
                    )),
                  ];
                })}
                {specRows.filter((r) => r.group === 'Ringkasan' && (!onlyDiff || r.differs)).map((r) => (
                  <tr key={r.key}>
                    <td className={`${labelCell} ${r.differs ? 'border-l-2 border-l-[#181818]' : ''}`}>{r.label}</td>
                    {r.values.map((v, i) => <td key={i} className={valCell}>{v || dash}</td>)}
                  </tr>
                ))}

                {(miniTitles.length > 0 || featureTitles.length > 0) && (() => {
                  const miniRows = miniTitles.map((t) => ({ t, vals: cols.map((c) => (c.api?.mini || []).find((m) => m.title === t)) }))
                    .filter((r) => !onlyDiff || r.vals.some((v) => !v) || new Set(r.vals.map((v) => v?.subtitle || '✓')).size > 1);
                  const featRows = featureTitles.map((t) => ({ t, has: cols.map((c) => (c.api?.features || c.item.filterFeatures?.map((f) => f.title) || []).includes(t)) }))
                    .filter((r) => !onlyDiff || new Set(r.has).size > 1);
                  if (!miniRows.length && !featRows.length) return null;
                  return [
                    sectionRow('Fitur unggulan'),
                    ...miniRows.map((r) => (
                      <tr key={'m-' + r.t}>
                        <td className={labelCell}>{r.t}</td>
                        {r.vals.map((v, i) => <td key={i} className={valCell}>{v ? (v.subtitle || <Check size={16} className="text-[#181818]" strokeWidth={2.2} />) : <Minus size={16} className="text-[#ccc]" />}</td>)}
                      </tr>
                    )),
                    ...featRows.map((r) => (
                      <tr key={'f-' + r.t}>
                        <td className={labelCell}>{r.t}</td>
                        {r.has.map((h, i) => <td key={i} className={valCell}>{h ? <Check size={16} className="text-[#181818]" strokeWidth={2.2} /> : <Minus size={16} className="text-[#ccc]" />}</td>)}
                      </tr>
                    )),
                  ];
                })()}

                {hasBox && (!onlyDiff || true) && [
                  sectionRow('Isi kemasan'),
                  <tr key="box">
                    <td className={labelCell}>Dalam kotak</td>
                    {cols.map((c) => (
                      <td key={c.slug} className={valCell}>
                        {(c.api?.box || []).length ? <ul className="list-disc pl-[16px] space-y-[2px]">{(c.api?.box || []).map((b, k) => <li key={k}>{b}</li>)}</ul> : dash}
                      </td>
                    ))}
                  </tr>,
                ]}

                {failed && <tr><td colSpan={n + 1} className="px-[20px] py-[16px] text-[13px] text-[#d30230]">Data lengkap belum bisa dimuat. Menampilkan ringkasan saja.</td></tr>}
                {!failed && specRows.length === 0 && <tr><td colSpan={n + 1} className="px-[20px] py-[24px] text-[13px] text-[#6c737c]">Belum ada spesifikasi teknis untuk produk-produk ini.</td></tr>}
              </>)}
            </tbody>
          </table>
        </div>

        <div className="shrink-0 px-[16px] md:px-[24px] py-[10px] border-t border-[#e8e8e8] text-[12px] text-[#6c737c]">
          Garis hitam di sebelah kiri nama spesifikasi menandakan ada perbedaan antar produk. Data dari informasi produk resmi.
        </div>
      </div>
    </div>
  );
}
