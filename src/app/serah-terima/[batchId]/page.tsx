"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, query, where, getDocs, doc, getDoc } from 'firebase/firestore';
import { useParams } from 'next/navigation';
import { CheckCircle2, Printer } from 'lucide-react';
import ServiceHandoverDocument, { type HandoverDocumentTicket } from '@/components/ServiceHandoverDocument';
import { markHandoverPrinted, PRINT_ROOT_CLASS, printOnlyRootCss } from '@/lib/serviceHandover';
import { printPage } from '@/lib/qzPrint';

// Surat serah terima A4 — 1 lembar, ditandatangani lalu dibawa customer. Dibuka dari tombol
// Cetak Surat, terpisah dari label unit biar staf sadar milih printer A4.
export default function ServiceHandoverPage() {
  const params = useParams();
  const [tickets, setTickets] = useState<HandoverDocumentTicket[]>([]);
  const [storeName, setStoreName] = useState('');
  const [loading, setLoading] = useState(true);
  const [askConfirm, setAskConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [printNote, setPrintNote] = useState('');
  const [docMode, setDocMode] = useState<'in' | 'out'>('in');
  const printedOnce = useRef(false);

  useEffect(() => {
    const isOut = new URLSearchParams(window.location.search).get('mode') === 'keluar';
    if (isOut) queueMicrotask(() => setDocMode('out'));
  }, []);

  useEffect(() => {
    if (!params?.batchId) return;

    const fetchData = async () => {
      try {
        const q = query(collection(db, "tickets"), where("batchId", "==", params.batchId as string));
        const snap = await getDocs(q);
        let data: HandoverDocumentTicket[] = snap.docs.map(d => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
        // Tiket tanpa batchId — param-nya ID tiket langsung.
        if (data.length === 0) {
          const single = await getDoc(doc(db, "tickets", params.batchId as string));
          if (single.exists()) data = [{ id: single.id, ...(single.data() as Record<string, unknown>) }];
        }
        data.sort((a, b) => a.id.localeCompare(b.id));
        setTickets(data);
        if (data[0]?.location) {
          const storeSnap = await getDoc(doc(db, "stores", data[0].location));
          setStoreName(storeSnap.exists() ? String((storeSnap.data() as { name?: string }).name || data[0].location) : data[0].location);
        }
        setConfirmed(data.length > 0 && data.every(t => Boolean(t.handoverPrintedAt)));
      } catch (error) {
        console.error("Gagal memuat surat serah terima:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [params?.batchId]);

  useEffect(() => {
    const onAfterPrint = () => setAskConfirm(true);
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, []);

  const runPrint = useCallback(async () => {
    const result = await printPage('a4');
    setPrintNote(result.direct ? `Terkirim ke ${result.printer}.` : result.error || '');
    if (!result.direct) return;
    // Cetak ulang surat yang sudah dikonfirmasi: nggak ada yang perlu ditanya lagi.
    if (confirmed || docMode === 'out') setTimeout(() => window.close(), 800);
    // Dialog cetak punya event afterprint; cetak langsung nggak, jadi tanya dari sini.
    else setAskConfirm(true);
  }, [confirmed, docMode]);

  useEffect(() => {
    if (loading || tickets.length === 0 || printedOnce.current) return;
    printedOnce.current = true;
    const timer = setTimeout(() => { void runPrint(); }, 700);
    return () => clearTimeout(timer);
  }, [loading, tickets.length, runPrint]);

  const handleConfirm = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const by = auth.currentUser?.displayName || auth.currentUser?.email || 'Staf';
      await markHandoverPrinted(tickets.map(t => t.id), by);
      setConfirmed(true);
      setAskConfirm(false);
      window.close();
    } catch (error) {
      console.error("Gagal mencatat cetak surat:", error);
      setSaveError('Gagal menyimpan. Periksa koneksi lalu coba lagi.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="p-6 font-mono text-[10px] uppercase animate-pulse text-gray-500 text-center min-h-screen">Memuat Surat...</div>;
  if (tickets.length === 0) return <div className="p-6 font-mono font-bold text-red-500 text-center text-xs">TIKET TIDAK DITEMUKAN</div>;

  return (
    <div className="min-h-screen print:min-h-0 bg-gray-100 print:bg-white">
      <style>{`@media print { @page { size: A4; margin: 0; } ${printOnlyRootCss} }`}</style>

      <div className="sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-3 print:hidden">
        <div className="max-w-[210mm] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {docMode === 'out' ? (
              <p className="text-sm font-bold text-gray-900">Bukti Serah Terima Keluar · 1 lembar A4</p>
            ) : confirmed ? (
              <p className="text-sm font-bold text-emerald-700 flex items-center gap-1.5"><CheckCircle2 size={15} /> Sudah ditandai tercetak</p>
            ) : (
              <p className="text-sm font-bold text-gray-900">Surat Serah Terima · 1 lembar A4</p>
            )}
            <p className="text-xs text-gray-500 mt-0.5">{printNote || 'Pastikan printer tujuannya printer A4, bukan printer label.'}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={runPrint} className="bg-white border border-gray-300 text-gray-800 px-4 py-2 rounded-lg font-bold text-xs flex items-center gap-2 hover:bg-gray-50 transition">
              <Printer size={14} /> {docMode === 'out' || askConfirm || confirmed ? 'Cetak Ulang' : 'Cetak'}
            </button>
            {docMode === 'in' && !confirmed && (
              <button onClick={handleConfirm} disabled={saving} className="bg-black text-white px-4 py-2 rounded-lg font-bold text-xs hover:bg-gray-800 transition disabled:opacity-50">
                {saving ? 'Menyimpan...' : 'Sudah Tercetak'}
              </button>
            )}
          </div>
        </div>
      </div>

      {docMode === 'in' && askConfirm && !confirmed && (
        <div className="fixed inset-0 z-20 bg-black/50 flex items-center justify-center p-4 print:hidden">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
            <p className="text-base font-bold text-gray-900">Suratnya sudah keluar dari printer?</p>
            <p className="text-sm text-gray-500 mt-1">{saveError || printNote || 'Cek dulu hasil cetaknya di printer A4.'}</p>
            <div className="flex gap-2 mt-5">
              <button onClick={runPrint} disabled={saving} className="flex-1 bg-white border border-gray-300 text-gray-800 px-4 py-2.5 rounded-lg font-bold text-xs flex items-center justify-center gap-2 hover:bg-gray-50 transition disabled:opacity-50">
                <Printer size={14} /> Cetak Ulang
              </button>
              <button onClick={handleConfirm} disabled={saving} className="flex-1 bg-black text-white px-4 py-2.5 rounded-lg font-bold text-xs hover:bg-gray-800 transition disabled:opacity-50">
                {saving ? 'Menyimpan...' : 'Sudah Tercetak'}
              </button>
            </div>
            <button onClick={() => setAskConfirm(false)} disabled={saving} className="w-full mt-3 text-xs font-semibold text-gray-500 hover:text-gray-800 transition">Nanti saja</button>
          </div>
        </div>
      )}

      <div className={`${PRINT_ROOT_CLASS} flex flex-col items-center gap-6 py-8 print:block print:py-0`}>
        <ServiceHandoverDocument tickets={tickets} storeName={storeName} mode={docMode} />
      </div>
    </div>
  );
}
