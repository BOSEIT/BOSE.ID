"use client";

import { useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Ban, CheckCircle2, FileText, Send, ShieldAlert, ShieldCheck, Wallet, X } from 'lucide-react';
import {
  DIFFICULTY_OPTIONS,
  hasPendingNewParts,
  submitTechOutcome,
  type TechAgentInfo,
  type TechOutcomeType,
  type TechStoreInfo,
  type TechTicketInfo,
} from '@/lib/techOutcome';
import { SparepartTagPicker } from './SparepartTagPicker';
import type { PartTag } from '@/lib/partApproval';
import { BOSE_SYMPTOM_CODES, matchBoseSymptomCode } from '@/lib/boseSymptomCodes';

export type TechModalMode = 'REPAIR' | 'NEEDS_PRICING' | 'CHECK_FIRST' | 'NO_FAULT' | 'UNAVAILABLE' | 'VOID' | 'PART_DISCONTINUED';

interface TechOutcomeModalProps {
  isOpen: boolean;
  ticket: TechTicketInfo | null;
  initialMode: TechModalMode;
  agent: TechAgentInfo | null;
  stores?: TechStoreInfo[];
  spareparts: Array<{ id: string; name: string; partNumber?: string; productId?: string; stock?: number }>;
  allowSnEdit?: boolean;
  onClose: () => void;
}

const emptySubscribe = () => () => {};

function TechOutcomeForm({
  ticket,
  initialMode,
  agent,
  spareparts,
  allowSnEdit,
  onClose,
}: Omit<TechOutcomeModalProps, 'isOpen' | 'stores'> & { ticket: TechTicketInfo }) {
  const initialOutcome: TechOutcomeType = initialMode === 'UNAVAILABLE' ? 'VOID' : initialMode;
  const curSn = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : (ticket.snReference?.sn || '');

  const [outcome, setOutcome] = useState<TechOutcomeType>(initialOutcome);
  const [diagnosisNotes, setDiagnosisNotes] = useState(ticket.techNotes || '');
  const [voidReason, setVoidReason] = useState(initialOutcome === 'VOID' ? (ticket.techNotes || '') : '');
  const [partNote, setPartNote] = useState(ticket.partDiscontinuedNote || '');
  const [chargeCheckFee, setChargeCheckFee] = useState<boolean>(
    initialOutcome === 'NO_FAULT' && ticket.noFaultFound ? ticket.costStatus === 'Needs Pricing' : false
  );
  const [serialNumber, setSerialNumber] = useState(curSn);
  const [parts, setParts] = useState<PartTag[]>(ticket.neededSpareparts || []);
  const [difficulty, setDifficulty] = useState<1 | 2 | 3 | null>(
    initialOutcome === 'VOID' || initialOutcome === 'PART_DISCONTINUED' || initialOutcome === 'NO_FAULT'
      ? 1
      : (ticket.difficulty || null)
  );
  const [symptomOverride, setSymptomOverride] = useState<string | null>(
    typeof ticket.principalSymptomCode === 'string' && ticket.principalSymptomCode ? ticket.principalSymptomCode : null
  );
  const [submitting, setSubmitting] = useState(false);

  const autoSymptom = matchBoseSymptomCode({
    techNotes: outcome === 'VOID' ? voidReason : diagnosisNotes,
    voidReason,
    issueSummary: ticket.issueSummary,
    issue: ticket.issue,
    productName: ticket.productName,
    neededSpareparts: parts,
  });
  const activeSymptomCode = symptomOverride ?? autoSymptom.code;

  const isPricing = outcome === 'NEEDS_PRICING' || outcome === 'CHECK_FIRST';
  const isUnavailableMode = initialMode === 'UNAVAILABLE' || outcome === 'VOID' || outcome === 'PART_DISCONTINUED';
  const hidesDifficulty = outcome === 'VOID' || outcome === 'PART_DISCONTINUED' || outcome === 'NO_FAULT';
  const hasNewUnapprovedParts = outcome === 'REPAIR' && (ticket.partApprovalPending || hasPendingNewParts(ticket, parts));

  const isValid =
    (outcome === 'VOID' && !!voidReason.trim()) ||
    outcome === 'PART_DISCONTINUED' ||
    (outcome === 'NO_FAULT' && !!diagnosisNotes.trim()) ||
    (isPricing && !!diagnosisNotes.trim() && !!difficulty) ||
    (outcome === 'REPAIR' && !!diagnosisNotes.trim() && !!difficulty);

  const selectUnavailableKind = (next: 'VOID' | 'PART_DISCONTINUED') => {
    setOutcome(next);
    setDifficulty(1);
  };

  const handleSubmit = async () => {
    if (!isValid || submitting) return;
    setSubmitting(true);
    const ok = await submitTechOutcome({
      ticket,
      outcome,
      difficulty: hidesDifficulty ? 1 : difficulty,
      diagnosisNotes,
      voidReason,
      partNote,
      chargeCheckFee: outcome === 'NO_FAULT' ? chargeCheckFee : undefined,
      serialNumber: allowSnEdit ? serialNumber : undefined,
      parts: hidesDifficulty ? [] : parts,
      principalSymptomCode: activeSymptomCode,
      agent,
    });
    setSubmitting(false);
    if (ok) onClose();
  };

  return createPortal(
    <div className="svc-mobile fixed inset-0 z-[220] bg-black/60 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
      <div className="bg-white p-6 md:p-7 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] rounded-3xl max-md:rounded-b-none max-md:max-w-none max-h-[92dvh] overflow-y-auto max-w-md w-full shadow-2xl relative">
        <button aria-label="Tutup" onClick={onClose} className="absolute top-5 right-5 text-gray-400 hover:text-black">
          <X size={20} />
        </button>

        <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-3.5 ${
          outcome === 'VOID'
            ? 'bg-slate-100 text-slate-700'
            : outcome === 'PART_DISCONTINUED'
            ? 'bg-orange-50 text-orange-600'
            : outcome === 'NO_FAULT'
            ? 'bg-teal-50 text-teal-600'
            : isPricing
            ? 'bg-blue-50 text-blue-600'
            : 'bg-emerald-50 text-emerald-600'
        }`}>
          {outcome === 'VOID' ? <Ban size={28} /> : outcome === 'PART_DISCONTINUED' ? <ShieldAlert size={28} /> : outcome === 'NO_FAULT' ? <ShieldCheck size={28} /> : isPricing ? <FileText size={28} /> : <CheckCircle2 size={28} />}
        </div>

        <h3 className="text-lg font-extrabold mb-1 text-center text-black">
          {isUnavailableMode
            ? 'Tidak Bisa Diperbaiki'
            : outcome === 'NO_FAULT'
            ? 'Produk Aman Saat Dicek'
            : isPricing
            ? 'Lapor Diagnosa ke After Sales'
            : 'Selesai di Teknisi'}
        </h3>
        <p className="text-xs text-gray-500 text-center mb-4">
          {ticket.productName} · <span className="font-mono">#{ticket.id}</span>
        </p>

        {/* Pilihan Popup Gabungan Void vs Part Discontinued */}
        {isUnavailableMode && (
          <div className="grid grid-cols-2 gap-2.5 mb-4">
            <button
              type="button"
              onClick={() => selectUnavailableKind('VOID')}
              className={`p-3 rounded-2xl border-2 text-left transition ${
                outcome === 'VOID'
                  ? 'border-slate-900 bg-slate-50 shadow-xs'
                  : 'border-gray-200 bg-white hover:border-gray-300'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                <Ban size={14} className="text-slate-700 shrink-0" />
                <span>Void</span>
              </div>
              <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                Unit normal / tidak ada kerusakan komponen
              </p>
            </button>
            <button
              type="button"
              onClick={() => selectUnavailableKind('PART_DISCONTINUED')}
              className={`p-3 rounded-2xl border-2 text-left transition ${
                outcome === 'PART_DISCONTINUED'
                  ? 'border-orange-500 bg-orange-50 shadow-xs'
                  : 'border-gray-200 bg-white hover:border-gray-300'
              }`}
            >
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-orange-800">
                <ShieldAlert size={14} className="text-orange-600 shrink-0" />
                <span>Part Discontinued</span>
              </div>
              <p className="text-[11px] text-orange-700/80 mt-1 leading-snug">
                Sparepart tidak diproduksi / tidak tersedia
              </p>
            </button>
          </div>
        )}

        {outcome === 'VOID' && (
          <div className="space-y-3 mb-4">
            <p className="text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 leading-relaxed">
              Kategori otomatis <b>1 · Gampang</b> &amp; biaya dibersihkan (Rp 0). Tulis temuan asli pemeriksaan untuk invoice &amp; tim After Sales.
            </p>
            <div>
              <label className="text-xs font-bold text-gray-700 mb-1.5 block">Alasan / Hasil Pemeriksaan <span className="text-red-500">*</span></label>
              <textarea
                value={voidReason}
                onChange={e => setVoidReason(e.target.value)}
                rows={3}
                placeholder="Cth: Sudah dicek menyeluruh, konektor kotor dibersihkan, unit normal."
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-xs font-semibold outline-none focus:border-slate-500 resize-none"
              />
            </div>
          </div>
        )}

        {outcome === 'PART_DISCONTINUED' && (
          <div className="space-y-3 mb-4">
            <p className="text-[11px] font-medium text-orange-800 bg-orange-50 border border-orange-200 rounded-xl px-3 py-2 leading-relaxed">
              Kategori otomatis <b>1 · Gampang</b> &amp; tagihan dibersihkan agar unit segera dilempar ke After Sales untuk pengembalian ke pelanggan.
            </p>
            <div>
              <label className="text-xs font-bold text-gray-700 mb-1.5 block">Nama Sparepart yang Kosong / Discontinued (Opsional)</label>
              <input
                type="text"
                value={partNote}
                onChange={e => setPartNote(e.target.value)}
                placeholder="Cth: Driver Unit Kiri / Mainboard Rev A"
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-xs font-semibold outline-none focus:border-orange-400"
              />
            </div>
          </div>
        )}

        {outcome === 'NO_FAULT' && (
          <div className="space-y-3.5 mb-4">
            <p className="text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-xl px-3 py-2 leading-relaxed">
              Unit normal / tidak ditemukan kerusakan. Tiket langsung diteruskan ke After Sales (<b>Completed</b>) dan <b>tidak kembali ke teknisi lagi</b>.
            </p>

            <div>
              <span className="text-xs font-bold text-gray-700 mb-2 block">Apakah ada biaya pengecekan / penanganan? <span className="text-red-500">*</span></span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setChargeCheckFee(false)}
                  className={`p-3 rounded-2xl border-2 text-left transition ${
                    !chargeCheckFee
                      ? 'border-teal-600 bg-teal-50/70 shadow-xs'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-teal-900">
                    <ShieldCheck size={14} className="text-teal-600 shrink-0" />
                    <span>Tanpa Biaya (Rp 0)</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                    Bebas biaya · Admin langsung Siap Ambil / Kirim
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setChargeCheckFee(true)}
                  className={`p-3 rounded-2xl border-2 text-left transition ${
                    chargeCheckFee
                      ? 'border-blue-600 bg-blue-50/70 shadow-xs'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-extrabold text-blue-900">
                    <Wallet size={14} className="text-blue-600 shrink-0" />
                    <span>Ada Biaya Cek</span>
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                    Admin input biaya cek ke pelanggan, tetap selesai di Admin
                  </p>
                </button>
              </div>
            </div>

            {ticket.costStatus === 'Approved' && (
              <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
                Tiket ini sudah memiliki biaya berstatus ACC. Pilih <b>Tanpa Biaya</b> untuk menggratiskan tagihan atau <b>Ada Biaya Cek</b> agar Admin meninjau ulang nominalnya.
              </p>
            )}

            <div>
              <label className="text-xs font-bold text-gray-700 mb-1.5 block">
                Catatan Hasil Pengecekan <span className="text-red-500">*</span>
              </label>
              <textarea
                value={diagnosisNotes}
                onChange={e => setDiagnosisNotes(e.target.value)}
                rows={3}
                placeholder="Cth: Semua fungsi Bluetooth, audio, & pengisian baterai diuji normal — unit aman."
                className="w-full border border-teal-200 rounded-xl px-3 py-2.5 text-xs font-semibold outline-none focus:border-teal-600 resize-none"
              />
            </div>

            {allowSnEdit && (
              <div>
                <label className="text-xs font-bold text-gray-600 mb-1.5 flex items-center justify-between">
                  <span>Serial Number (SN) Unit</span>
                  <span className="text-[10px] text-gray-400 font-medium">Kosongkan jika sudah sesuai</span>
                </label>
                <input
                  type="text"
                  value={serialNumber}
                  onChange={e => setSerialNumber(e.target.value.toUpperCase())}
                  placeholder="Contoh: 086107M..."
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-xs font-mono font-bold uppercase outline-none focus:border-black"
                />
              </div>
            )}
          </div>
        )}

        {(isPricing || outcome === 'REPAIR') && (
          <div className="space-y-3.5 mb-4">
            {isPricing ? (
              <p className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-100 rounded-xl px-3 py-2 leading-relaxed">
                {outcome === 'CHECK_FIRST' ? 'Unit belum diperbaiki. Status jadi Waiting Pricing; setelah pelanggan ACC, tiket kembali ke Anda (Siap Repair).' : 'Unit sudah diperbaiki, tinggal harga. After Sales mengajukan biaya sebelum unit diserahkan.'}
              </p>
            ) : (
              <p className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 leading-relaxed">
                Tulis hasil perbaikan &amp; tindakan teknisi. Setelah konfirmasi, tiket diteruskan ke After Sales.
              </p>
            )}

            <div>
              <label className="text-xs font-bold text-gray-700 mb-1.5 flex items-center justify-between">
                <span>Diagnosa / Tindakan Perbaikan <span className="text-red-500">*</span></span>
              </label>
              <textarea
                value={diagnosisNotes}
                onChange={e => setDiagnosisNotes(e.target.value)}
                rows={3}
                placeholder={isPricing ? (outcome === 'CHECK_FIRST' ? 'Contoh: Baterai kembung, perlu diganti...' : 'Contoh: Baterai kembung, sudah diganti baterai baru...') : 'Tuliskan hasil diagnosa & tindakan perbaikan...'}
                className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-xs font-semibold outline-none focus:border-black resize-none"
              />
            </div>

            {allowSnEdit && (
              <div>
                <label className="text-xs font-bold text-gray-600 mb-1.5 flex items-center justify-between">
                  <span>Serial Number (SN) Unit</span>
                  <span className="text-[10px] text-gray-400 font-medium">Kosongkan jika sudah sesuai</span>
                </label>
                <input
                  type="text"
                  value={serialNumber}
                  onChange={e => setSerialNumber(e.target.value.toUpperCase())}
                  placeholder="Contoh: 086107M..."
                  className="w-full border border-gray-200 rounded-xl px-3 py-2.5 text-xs font-mono font-bold uppercase outline-none focus:border-black"
                />
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-gray-600 mb-1.5 block">Tag Sparepart yang Dipakai (Opsional)</label>
              <SparepartTagPicker
                tags={parts}
                onChange={setParts}
                spareparts={spareparts}
              />
            </div>

            <div>
              <span className="text-xs font-bold text-gray-700 mb-2 block">Kategori Kesulitan <span className="text-red-500">*</span></span>
              <div className="grid grid-cols-3 gap-2">
                {DIFFICULTY_OPTIONS.map(opt => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setDifficulty(opt.value)}
                    className={`py-2.5 rounded-xl text-xs font-bold border-2 transition ${
                      difficulty === opt.value
                        ? 'bg-black text-white border-black'
                        : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'
                    }`}
                  >
                    {opt.value} · {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Auto-Matched Bose Principal Symptom Code */}
        <div className="mb-4 rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-indigo-900">
              Kode Symptom Principal (Otomatis dari catatan)
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                symptomOverride
                  ? 'bg-indigo-600 text-white'
                  : autoSymptom.confidence === 'high'
                  ? 'bg-emerald-100 text-emerald-800'
                  : autoSymptom.confidence === 'medium'
                  ? 'bg-blue-100 text-blue-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {symptomOverride
                ? 'Dipilih Manual'
                : autoSymptom.confidence === 'high'
                ? 'Auto · Akurat'
                : autoSymptom.confidence === 'medium'
                ? 'Auto · Cocok'
                : 'Auto · Default'}
            </span>
          </div>
          <select
            value={activeSymptomCode}
            onChange={e => setSymptomOverride(e.target.value)}
            className="w-full h-9 px-2.5 rounded-lg border border-indigo-200 bg-white text-xs font-semibold text-gray-900 outline-none focus:border-indigo-600"
          >
            {BOSE_SYMPTOM_CODES.map(c => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.labelId}
              </option>
            ))}
          </select>
        </div>

        {!isPricing && outcome !== 'NO_FAULT' && (
          <div className="mb-4 rounded-xl border border-gray-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-gray-600 leading-relaxed">
            {outcome === 'VOID'
              ? 'Setelah di-Void, tiket masuk ke kolom Void (Teknisi & After Sales) untuk proses Siap Diambil / Kirim ke Toko Asal / Arsip & kirim WA pelanggan.'
              : hasNewUnapprovedParts
              ? 'Part baru yang ditag juga dikirim ke Warehouse untuk verifikasi stok. Setelah selesai, tim After Sales memproses Siap Ambil / Kirim Toko / Tukar Baru.'
              : 'Setelah selesai, tiket dilempar ke After Sales (Selesai · Set Ready) untuk proses Siap Diambil / Kirim ke Toko Asal / Tukar Baru & kirim WA pelanggan.'}
          </div>
        )}

        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="flex-1 py-3 bg-gray-100 text-gray-700 text-xs font-bold rounded-xl hover:bg-gray-200 transition"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!isValid || submitting}
            className={`flex-[2] py-3 text-white font-bold text-xs uppercase tracking-wider rounded-xl transition disabled:opacity-40 flex items-center justify-center gap-2 ${
              outcome === 'NO_FAULT'
                ? (chargeCheckFee ? 'bg-blue-600 hover:bg-blue-700' : 'bg-teal-600 hover:bg-teal-700')
                : outcome === 'REPAIR'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-black hover:bg-gray-800'
            }`}
          >
            <Send size={14} />
            {submitting
              ? 'Memproses...'
              : outcome === 'NO_FAULT'
              ? (chargeCheckFee ? 'Kirim Biaya Cek ke Admin' : 'Unit Aman · Lempar Admin')
              : isPricing
              ? 'Kirim ke After Sales'
              : outcome === 'VOID'
              ? 'Tandai Void · Lempar After Sales'
              : 'Selesai · Lempar After Sales'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Modal hasil kerja teknisi: menyatukan "Tidak Bisa Diperbaiki" (Void / Part Discontinued)
 * dan meneruskan unit ke After Sales (`Completed`) agar After Sales menentukan opsi pengiriman/pengambilan & WA.
 */
export default function TechOutcomeModal({
  isOpen,
  ticket,
  initialMode,
  agent,
  spareparts,
  allowSnEdit = false,
  onClose,
}: TechOutcomeModalProps) {
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);
  if (!isOpen || !ticket || !isClient || typeof document === 'undefined') return null;

  return (
    <TechOutcomeForm
      key={`${ticket.id}-${initialMode}`}
      ticket={ticket}
      initialMode={initialMode}
      agent={agent}
      spareparts={spareparts}
      allowSnEdit={allowSnEdit}
      onClose={onClose}
    />
  );
}
