'use client';

import { CheckCircle2, PackageCheck, Search, Truck, UserCheck } from 'lucide-react';
import type { ReceptionTicket } from './ReceptionDesk';

type Tab = 'incoming' | 'ready';

/** Daftar dibuat ringkas; sisanya dibuka lewat kolom pencarian di atas. */
const MAX_VISIBLE = 5;

interface Props {
  /** Meja Service Center: hanya daftar unit yang menunggu diambil customer. */
  pickupOnly?: boolean;
  incoming: ReceptionTicket[];
  ready: ReceptionTicket[];
  stores: Array<{ id: string; name?: string }>;
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  /** Membuka layar verifikasi: terima di toko (incoming) atau serah ke customer (ready). */
  onSelect: (ticket: ReceptionTicket) => void;
  /** Pindah ke kolom pencarian di bagian atas meja. */
  onSearch: () => void;
}

/** Daftar kiriman ke toko & unit siap diserahkan, supaya staf meja tidak perlu mencari tiket. */
export default function StoreDeliveries({ pickupOnly = false, incoming, ready, stores, tab: chosenTab, onTabChange, onSelect, onSearch }: Props) {
  const tab: Tab = pickupOnly ? 'ready' : chosenTab;
  const list = tab === 'incoming' ? incoming : ready;
  const tabs = [
    { id: 'incoming' as const, label: 'Dalam Perjalanan', count: incoming.length, Icon: Truck },
    { id: 'ready' as const, label: 'Siap Diserahkan', count: ready.length, Icon: PackageCheck },
  ];

  return (
    <section className="space-y-3">
      {pickupOnly ? (
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm sm:text-base font-bold text-[#111113]">Siap Diserahkan ke Customer</h2>
          <span className="px-2.5 py-1 rounded-full bg-white border border-black/8 text-[11px] font-bold">{ready.length} unit</span>
        </div>
      ) : (
      <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/5">
        {tabs.map(({ id, label, count, Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() => onTabChange(id)}
            className={`h-10 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition ${
              tab === id ? 'bg-white text-[#111113] shadow-2xs' : 'text-gray-500'
            }`}
          >
            <Icon size={14} className="hidden sm:block" />
            {label}
            <span className="tabular-nums text-[11px] px-1.5 rounded-full bg-black/5">{count}</span>
          </button>
        ))}
      </div>
      )}

      {list.length === 0 ? (
        <div className="bg-white rounded-2xl border border-black/8 p-6 text-center">
          <p className="text-xs text-gray-500">
            {tab === 'incoming'
              ? 'Tidak ada barang yang sedang dikirim ke toko.'
              : 'Tidak ada barang yang menunggu diambil customer.'}
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {list.slice(0, MAX_VISIBLE).map((t) => {
            const storeId = String(t.destinationStoreId || t.location || '');
            const storeName = stores.find((s) => s.id === storeId)?.name;
            return (
              <li
                key={t.id}
                className="bg-white rounded-2xl border border-black/8 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-gray-500">{t.id}</span>
                    {t.trackingPin ? (
                      <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">
                        PIN {String(t.trackingPin)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[15px] font-bold text-[#111113] truncate">
                    {t.productName || '-'} · <span className="font-medium text-gray-600">{t.userName || t.guestName || 'Tamu'}</span>
                  </p>
                  {storeName && <p className="text-[11px] text-gray-500 truncate">{storeName}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => onSelect(t)}
                  className={`h-10 px-4 rounded-xl text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition ${
                    tab === 'incoming' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-[#111113] hover:bg-black'
                  }`}
                >
                  {tab === 'incoming' ? <CheckCircle2 size={14} /> : <UserCheck size={14} />}
                  {tab === 'incoming' ? 'Barang Sudah Datang' : 'Serahkan ke Customer'}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {list.length > MAX_VISIBLE && (
        <button
          type="button"
          onClick={onSearch}
          className="w-full h-11 rounded-2xl bg-white border border-black/8 hover:border-black text-xs font-bold text-[#111113] inline-flex items-center justify-center gap-1.5 transition"
        >
          <Search size={14} />
          Tampil {MAX_VISIBLE} dari {list.length} · Cari yang lain
        </button>
      )}
    </section>
  );
}
