"use client";

import { useEffect, useRef, useState } from 'react';
import { Download, Printer, RefreshCw } from 'lucide-react';
import { getLabelOffsetMm, getSavedPrinter, listPrinters, MAX_LABEL_OFFSET_MM, printSheets, saveLabelOffsetMm, savePrinter, type PrintKind } from '@/lib/qzPrint';
import ServiceHandoverDocument from '@/components/ServiceHandoverDocument';
import ServiceLabelSheet from '@/components/ServiceLabelSheet';

const SAMPLE_TICKET = {
  id: 'BOSE-TES-CETAK',
  trackingPin: '123456',
  userName: 'Contoh Pelanggan',
  phone: '6281234567890',
  productName: 'Contoh Unit',
  issueSummary: 'Ini halaman tes cetak, bukan tiket asli.',
  kelengkapan: 'Unit saja',
};

const KINDS: { kind: PrintKind; title: string; hint: string }[] = [
  { kind: 'label', title: 'Printer Label', hint: 'Untuk label unit 40 x 30 mm' },
  { kind: 'a4', title: 'Printer A4', hint: 'Untuk surat serah terima' },
];

// Pilihan printer disimpan per komputer, jadi halaman ini dibuka sekali di tiap komputer toko.
export default function PrinterSettingsPage() {
  const [printers, setPrinters] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<Record<PrintKind, string>>({ label: '', a4: '' });
  const [labelOffset, setLabelOffset] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const [testing, setTesting] = useState<PrintKind | null>(null);
  const [testResult, setTestResult] = useState<Partial<Record<PrintKind, string>>>({});
  const labelRef = useRef<HTMLDivElement>(null);
  const a4Ref = useRef<HTMLDivElement>(null);

  const connect = async () => {
    setConnecting(true);
    setConnectError('');
    try {
      setPrinters(await listPrinters());
    } catch (error) {
      console.error('Gagal terhubung ke QZ Tray:', error);
      setPrinters(null);
      const detail = error instanceof Error ? error.message : String(error);
      setConnectError(`Gagal mengambil daftar printer: ${detail}. Pastikan QZ Tray sudah terpasang dan jalan, lalu coba lagi.`);
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    setSelected({ label: getSavedPrinter('label'), a4: getSavedPrinter('a4') });
    setLabelOffset(getLabelOffsetMm());
  }, []);

  const choose = (kind: PrintKind, name: string) => {
    savePrinter(kind, name);
    setSelected(prev => ({ ...prev, [kind]: name }));
    setTestResult(prev => ({ ...prev, [kind]: undefined }));
  };

  const changeLabelOffset = (value: number) => {
    const mm = Math.min(Math.max(value || 0, 0), MAX_LABEL_OFFSET_MM);
    saveLabelOffsetMm(mm);
    setLabelOffset(mm);
    setTestResult(prev => ({ ...prev, label: undefined }));
  };

  const testPrint = async (kind: PrintKind) => {
    const sheet = (kind === 'label' ? labelRef : a4Ref).current?.firstElementChild as HTMLElement | null;
    if (!sheet) return;
    setTesting(kind);
    try {
      await printSheets(kind, selected[kind], [sheet]);
      setTestResult(prev => ({ ...prev, [kind]: `Terkirim ke ${selected[kind]}. Cek hasilnya di printer.` }));
    } catch (error) {
      console.error('Tes cetak gagal:', error);
      setTestResult(prev => ({ ...prev, [kind]: 'Tes cetak gagal. Cek printer dan QZ Tray, lalu coba lagi.' }));
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="max-w-3xl mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-xl font-black text-gray-900">Pengaturan Printer</h1>
        <p className="text-sm text-gray-500 mt-1">Atur sekali di tiap komputer toko supaya label dan surat langsung keluar di printer yang benar.</p>
      </div>

      <section className="bg-white border border-gray-200 rounded-2xl p-5">
        <h2 className="text-sm font-bold text-gray-900">Persiapan komputer ini</h2>
        <ol className="list-decimal pl-5 mt-2 space-y-1.5 text-sm text-gray-600">
          <li>Install QZ Tray dari <a href="https://qz.io/download/" target="_blank" rel="noreferrer" className="font-semibold text-gray-900 underline">qz.io/download</a>.</li>
          <li>Unduh sertifikat di bawah, lalu salin ke <code className="text-xs bg-gray-100 px-1 py-0.5 rounded">C:\Program Files\QZ Tray\</code>.</li>
          <li>Tutup QZ Tray dari ikon di pojok kanan bawah, lalu buka lagi.</li>
          <li>Klik Hubungkan. Kalau Chrome minta izin akses perangkat lokal, pilih <b>Allow</b>. Saat izin QZ muncul, centang <b>Remember this decision</b> lalu klik <b>Allow</b>.</li>
        </ol>
        <div className="flex flex-wrap gap-2 mt-4">
          <a href="/qz/override.crt" download="override.crt" className="bg-white border border-gray-300 text-gray-800 px-4 py-2 rounded-lg font-bold text-xs flex items-center gap-2 hover:bg-gray-50 transition">
            <Download size={14} /> Unduh Sertifikat
          </a>
          <button onClick={connect} disabled={connecting} className="bg-black text-white px-4 py-2 rounded-lg font-bold text-xs flex items-center gap-2 hover:bg-gray-800 transition disabled:opacity-50">
            <RefreshCw size={14} /> {connecting ? 'Menghubungkan...' : printers ? 'Muat Ulang Printer' : 'Hubungkan'}
          </button>
        </div>
        {connectError && <p className="text-sm font-semibold text-red-600 mt-3">{connectError}</p>}
      </section>

      <div className="grid sm:grid-cols-2 gap-4">
        {KINDS.map(({ kind, title, hint }) => {
          const options = printers && selected[kind] && !printers.includes(selected[kind]) ? [selected[kind], ...printers] : printers || (selected[kind] ? [selected[kind]] : []);
          return (
            <section key={kind} className="bg-white border border-gray-200 rounded-2xl p-5">
              <h2 className="text-sm font-bold text-gray-900">{title}</h2>
              <p className="text-xs text-gray-500 mt-0.5">{hint}</p>
              <select
                value={selected[kind]}
                onChange={(e) => choose(kind, e.target.value)}
                disabled={!printers}
                className="w-full mt-3 border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white disabled:bg-gray-50 disabled:text-gray-400"
              >
                <option value="">Tidak ada, pakai dialog cetak</option>
                {options.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
              {kind === 'label' && (
                <label className="flex items-center justify-between gap-3 mt-3 text-xs font-semibold text-gray-700">
                  Geser ke kanan (mm)
                  <input
                    type="number"
                    min={0}
                    max={MAX_LABEL_OFFSET_MM}
                    step={0.5}
                    value={labelOffset}
                    onChange={(e) => changeLabelOffset(Number(e.target.value))}
                    className="w-20 border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-right bg-white"
                  />
                </label>
              )}
              <button
                onClick={() => testPrint(kind)}
                disabled={!printers || !selected[kind] || !!testing}
                className="w-full mt-3 bg-white border border-gray-300 text-gray-800 px-4 py-2 rounded-lg font-bold text-xs flex items-center justify-center gap-2 hover:bg-gray-50 transition disabled:opacity-40"
              >
                <Printer size={14} /> {testing === kind ? 'Mengirim...' : 'Tes Cetak'}
              </button>
              {testResult[kind] && <p className="text-xs text-gray-600 mt-2">{testResult[kind]}</p>}
            </section>
          );
        })}
      </div>

      {/* Contoh yang digambar buat Tes Cetak — harus tetap ke-render, jadi digeser keluar layar. */}
      <div aria-hidden className="fixed -left-[9999px] top-0">
        <div ref={labelRef}><ServiceLabelSheet ticket={SAMPLE_TICKET} storeName="Tes Cetak" /></div>
        <div ref={a4Ref}><ServiceHandoverDocument tickets={[SAMPLE_TICKET]} storeName="Tes Cetak" /></div>
      </div>
    </div>
  );
}
