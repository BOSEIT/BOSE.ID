"use client";

import { useEffect, useRef } from 'react';
import Image from 'next/image';
import { QRCodeSVG } from 'qrcode.react';
import { buildServiceInvoice, invoiceDateOf, invoiceIssuedDateOf } from '@/lib/serviceBilling';
import { getWATrackUrl } from '@/lib/waMessage';
import { SERVICE_PAYMENT_TERM, SERVICE_WARRANTY_TERMS } from '@/lib/serviceTerms';
import { UNCLAIMED_DAYS } from '@/lib/unclaimedPolicy';

// Tampilan invoice servis (halaman /service-invoice/[id]). Dipisah dari page biar
// cuma urusan render — akses, nomor invoice & nama toko diurus page-nya.
// Gaya: minimal ala iOS — tipografi kecil, hairline divider, angka tabular, satu
// aksen warna (hijau garansi). Target: muat 1 halaman A4 buat kasus normal.

const rp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;

// Tinggi 1 halaman A4 (296mm, sisa 1mm buat pembulatan) dalam px CSS (96dpi).
const PAGE_PX = (296 / 25.4) * 96;

export default function ServiceInvoiceView({ ticket, storeName, invoiceNumber }: { ticket: any; storeName: string; invoiceNumber: string | null }) {
  // Isi invoice (judul, baris, total, alasan gratis) dari kondisi tiket saat ini —
  // aturan yang sama dipakai email invoice & export XERO (lib/serviceBilling).
  const inv = buildServiceInvoice(ticket);
  // Tanggal invoice mengikuti tanggal BAYAR atau tanggal AMBIL / SERAH TERIMA.
  // Jika belum ada keduanya dan nomor invoice resmi belum terbit, tampilkan status proforma.
  const issuedDate = invoiceIssuedDateOf(ticket);
  const finishedDate = ticket.invoiceDateManual?.toDate?.() || issuedDate || (invoiceNumber ? invoiceDateOf(ticket) || ticket.costApprovedAt?.toDate?.() || null : null);

  // Tiket Breville — logo & teks "garansi Bose" di seluruh invoice ini harus
  // ngikutin merk tiketnya, bukan hardcode Bose terus (bisnis ini servis dua
  // merk sekaligus). Logo Breville: public/breville-logo.png (wordmark resmi).
  const isBreville = ticket.brand === 'Breville';
  const brandLogo = isBreville ? '/breville-logo.png' : '/bose-logo.png';
  const brandName = isBreville ? 'Breville' : 'Bose';

  const serial = ticket.serialNumber && ticket.serialNumber !== '-' ? ticket.serialNumber : ticket.snReference?.sn;
  const customerName = ticket.userName || ticket.guestName || 'Pelanggan';

  const meta: [string, string][] = [
    ['Tanggal', finishedDate ? finishedDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Menunggu Bayar / Ambil'],
    ...(invoiceNumber ? [['No. Invoice', invoiceNumber] as [string, string]] : []),
    ...(invoiceNumber !== ticket.id ? [['No. Tiket', ticket.id] as [string, string]] : []),
    ['Cabang', storeName || 'Service Center Pusat'],
    // agentName = teknisi yang ambil tiket (TechKanban / AdminChatRoom); kosong kalau belum pernah diambil.
    ...(ticket.agentName ? [['Teknisi', ticket.agentName] as [string, string]] : []),
  ];

  const noCostText = inv.kind === 'cancelFree'
    ? `Tiket dibatalkan tanpa biaya.${ticket.cancelReason ? ` Alasan: ${ticket.cancelReason}` : ''}`
    : inv.noCostReason === 'partDiscontinued' ? 'Sparepart tidak tersedia — servis tidak dapat dilakukan.'
    : inv.noCostReason === 'void' ? 'Pemeriksaan selesai — tiket di-void, bebas biaya perbaikan.'
    : inv.noCostReason === 'noFault' ? 'Pemeriksaan selesai — unit aman / normal, bebas biaya.'
    : inv.noCostReason === 'warranty' ? `Servis ditanggung garansi ${brandName}.`
    : 'Servis gratis.';

  // Pengaman 1 halaman: ukur tinggi invoice di lebar A4, kalau lewat 1 halaman
  // (item banyak / catatan panjang) seluruh kartu di-zoom kecil pas print aja.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fit = () => {
      const el = cardRef.current;
      if (!el) return;
      const prev = el.style.cssText;
      el.style.width = '210mm'; el.style.maxWidth = 'none'; el.style.minHeight = '0'; el.style.flexShrink = '0';
      const h = el.scrollHeight;
      el.style.cssText = prev;
      el.style.setProperty('--fit', String(Math.min(1, PAGE_PX / h)));
    };
    fit();
    window.addEventListener('beforeprint', fit);
    return () => window.removeEventListener('beforeprint', fit);
  }, [ticket, storeName, invoiceNumber]);

  return (
    // @page margin 0 — padding kartu yang jadi margin. Tanpa ini browser nambah margin
    // default (±10mm) di atas tinggi A4 kartu, dan tanda tangan tumpah ke halaman 2.
    // 296mm (bukan 297) nyisain 1mm buat selisih pembulatan browser.
    <div ref={cardRef} className="bg-white w-full max-w-[210mm] print:[zoom:var(--fit,1)] print:min-h-[calc(296mm/var(--fit,1))] rounded-2xl print:rounded-none shadow-[0_1px_3px_rgba(0,0,0,0.06),0_12px_40px_rgba(0,0,0,0.06)] print:shadow-none print:max-w-full flex flex-col text-[13.5px] leading-snug text-[#1d1d1f] tabular-nums">
      <style>{`@media print { @page { size: A4; margin: 0; } }`}</style>
      <div className="px-7 sm:px-10 pt-8 sm:pt-10 pb-6 flex-1 flex flex-col">

        {/* HEADER */}
        <div className="flex justify-between items-start gap-6">
          <div className="min-w-0">
            <Image src={brandLogo} alt={brandName} width={100} height={12} className="object-contain object-left" />
            <p className="text-[10px] text-[#86868b] mt-3 leading-relaxed">
              PT Prima Prestasi Indonesia · NPWP 86.264.523.1-044.000<br />
              Rukan Theme Park Blok E 181, PIK, Jakarta Utara 14470<br />
              021-6918384 · support@bettersound.id
            </p>
          </div>
          <div className="text-right shrink-0">
            <h1 className="text-[22px] font-medium tracking-tight">{invoiceNumber || finishedDate ? 'Invoice' : 'Proforma Invoice'}</h1>
            <p className="text-[10px] text-[#86868b] mt-0.5">
              {inv.title}{!invoiceNumber && !finishedDate ? ' · No. invoice belum diterbitkan' : ''}
            </p>
            {inv.kind === 'cancelFee' && (
              <span className={`inline-block mt-2 px-2 py-0.5 rounded-full text-[10px] font-medium ${inv.cancelFeePaid ? 'bg-[#e8f7ee] text-[#1a7f37]' : 'bg-[#fff4e5] text-[#b25e00]'}`}>
                {inv.cancelFeePaid ? 'Lunas' : 'Menunggu Pembayaran'}
              </span>
            )}
            {inv.kind === 'repair' && !inv.isFreeTotal && ticket.paymentConfirmed && (
              <span className="inline-block mt-2 px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#e8f7ee] text-[#1a7f37]">
                Lunas{ticket.paymentMethod ? ` (${ticket.paymentMethod})` : ''}
              </span>
            )}
          </div>
        </div>

        {/* META */}
        <div className="grid grid-cols-2 sm:grid-flow-col sm:auto-cols-fr gap-x-6 gap-y-3 mt-6 py-3.5 border-y border-[#e5e5ea]">
          {meta.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <p className="text-[11.5px] text-[#86868b]">{k}</p>
              <p className="font-medium mt-0.5 break-words">{v}</p>
            </div>
          ))}
        </div>

        {/* PELANGGAN, UNIT, & QR TIKET */}
        <div className="grid grid-cols-[1fr_1fr_auto] gap-5 mt-5 items-start">
          <div className="min-w-0">
            <p className="text-[11.5px] text-[#86868b] mb-1">Ditagihkan kepada</p>
            <p className="font-medium">{customerName}</p>
            {ticket.phone && <p className="text-[#6e6e73]">{ticket.phone}</p>}
            {ticket.userEmail && !String(ticket.userEmail).endsWith('.local') && (
              <p className="text-[#6e6e73] truncate">{ticket.userEmail}</p>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-[11.5px] text-[#86868b] mb-1">Unit</p>
            <p className="font-medium">{ticket.productName || ticket.brand || '—'}</p>
            {serial && <p className="text-[#6e6e73]">S/N {serial}</p>}
            {ticket.kelengkapan && <p className="text-[#6e6e73]">Kelengkapan: {ticket.kelengkapan}</p>}
          </div>
          <div className="text-center shrink-0">
            <div className="p-1 bg-white border border-[#e5e5ea] rounded-lg inline-block">
              <QRCodeSVG value={ticket.trackingPin ? getWATrackUrl(ticket) : String(ticket.id || '')} size={52} level="M" />
            </div>
            <p className="text-[8.5px] text-[#86868b] mt-1 font-mono">{ticket.id}</p>
          </div>
        </div>

        {/* HASIL PEMERIKSAAN */}
        {(ticket.techNotes || ticket.voidCheck || ticket.partDiscontinued || ticket.noFaultFound) && (
          <div className="mt-5 rounded-xl bg-[#f5f5f7] print:bg-[#f5f5f7] px-4 py-3">
            <p className="text-[11.5px] text-[#86868b] mb-1">
              Hasil pemeriksaan teknisi
              {ticket.voidCheck && <span className="text-[#1d1d1f] font-medium"> · Void (bebas biaya)</span>}
              {ticket.partDiscontinued && <span className="text-[#b25e00] font-medium"> · Sparepart discontinued</span>}
              {ticket.noFaultFound && <span className="text-[#1a7f37] font-medium"> · Unit aman / normal</span>}
            </p>
            {ticket.techNotes && <p className="text-[#3a3a3c] whitespace-pre-line">{ticket.techNotes}</p>}
            {ticket.partDiscontinued && (
              <p className="text-[#3a3a3c] mt-1">
                Sparepart yang dibutuhkan sudah tidak diproduksi/tersedia sehingga perbaikan tidak dapat dilakukan.
                {ticket.partDiscontinuedNote && <> Part: <span className="font-medium">{ticket.partDiscontinuedNote}</span>.</>}
              </p>
            )}
          </div>
        )}

        {/* RINCIAN */}
        {(inv.kind === 'repair' || inv.kind === 'cancelFee') ? (
          <div className="mt-6">
            <div className="flex text-[11.5px] text-[#86868b] pb-2 border-b border-[#e5e5ea]">
              <span className="flex-1">Deskripsi</span>
              <span className="w-10 text-center">Qty</span>
              <span className="w-32 text-right">Jumlah</span>
            </div>
            {inv.lines.map((line, i) => (
              <div key={i} className="flex items-baseline py-2 border-b border-[#f2f2f7]">
                <p className="flex-1 min-w-0 pr-4">
                  {line.name}
                  {(line.productId || (line.qty > 1 && !line.isFree && line.unitPrice > 0)) && (
                    <span className="text-[11.5px] text-[#86868b] ml-2">
                      {[line.productId, line.qty > 1 && !line.isFree && line.unitPrice > 0 ? `@ ${rp(line.unitPrice)}` : ''].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </p>
                <span className="w-10 text-center text-[#6e6e73]">{line.qty}</span>
                <span className={`w-32 text-right ${line.isFree ? 'text-[#1a7f37]' : ''}`}>
                  {line.isFree ? 'Garansi' : rp(line.lineTotal)}
                </span>
              </div>
            ))}

            {inv.kind === 'repair' && ticket.costNotes && (
              <p className="text-[11.5px] text-[#86868b] mt-2">Catatan: <span className="text-[#3a3a3c]">{ticket.costNotes}</span></p>
            )}

            {/* TOTAL — GRATIS cuma kalau total beneran nol; garansi bisa cuma nanggung SEBAGIAN item. */}
            <div className="flex justify-end mt-4">
              <div className="w-full sm:w-[260px] space-y-1">
                {inv.isFreeTotal ? null : (
                  <>
                    {inv.discount > 0 && <Row label="Diskon" value={`− ${rp(inv.discount)}`} />}
                    <Row label="Subtotal" value={rp(inv.subtotalExclPpn)} />
                    <Row label="PPN 11% (termasuk)" value={rp(inv.ppn)} />
                  </>
                )}
                <div className="flex justify-between items-baseline pt-2 mt-1 border-t border-[#e5e5ea]">
                  <span className="font-medium">Total</span>
                  <span className={`text-[18.5px] font-medium tracking-tight ${inv.isFreeTotal ? 'text-[#1a7f37]' : ''}`}>
                    {inv.isFreeTotal ? 'Gratis' : rp(inv.total)}
                  </span>
                </div>
                {(inv.isFreeTotal || inv.hasPartialWarranty) && (
                  <p className="text-[11.5px] text-[#1a7f37] text-right">
                    {inv.isFreeTotal ? `Seluruh biaya ditanggung garansi ${brandName}.` : `Sebagian item ditanggung garansi ${brandName}.`}
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-6 py-5 border-y border-[#e5e5ea] flex justify-between items-baseline gap-6">
            <p className="text-[#3a3a3c]">{noCostText}</p>
            <span className={`text-[18.5px] font-medium shrink-0 ${inv.kind === 'cancelFree' ? 'text-[#1d1d1f]' : 'text-[#1a7f37]'}`}>Rp 0</span>
          </div>
        )}

        {/* SYARAT & TANDA TANGAN — didorong ke bawah halaman. S&K di atas, tanda tangan
            pelanggan di kiri & perusahaan di kanan (ujung ke ujung, bukan berdempetan). */}
        <div className="mt-auto pt-6">
          <div className="pt-3 border-t border-[#f2f2f7]">
            <p className="text-[9px] text-[#86868b] mb-1">Syarat &amp; ketentuan</p>
            <ol className="text-[8.5px] text-[#86868b] leading-[1.45] list-decimal pl-3 sm:columns-2 sm:gap-8">
              {SERVICE_WARRANTY_TERMS.map((term) => <li key={term}>{term}</li>)}
              <li>Unit yang tidak diambil dalam {UNCLAIMED_DAYS} hari sejak dinyatakan siap diambil di luar tanggung jawab kami.</li>
              <li>{SERVICE_PAYMENT_TERM}</li>
            </ol>
          </div>

          <div className="mt-8 flex justify-between gap-10">
            <div className="w-[42%] sm:w-[34%]"><Signature label="Diterima oleh" name={customerName} /></div>
            <div className="w-[42%] sm:w-[34%]"><Signature label="Hormat kami" name="PT Prima Prestasi Indonesia" /></div>
          </div>
        </div>
      </div>

      <div className="px-7 sm:px-10 py-3 border-t border-[#f2f2f7] flex justify-between text-[9px] text-[#aeaeb2]">
        <span>{ticket.brand || brandName} Service Center</span>
        <span className="tracking-[0.2em]">SOUND IS POWER</span>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-[12.5px] text-[#6e6e73]">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function Signature({ label, name }: { label: string; name: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[9px] text-[#86868b]">{label}</p>
      <div className="h-11 border-b border-[#d2d2d7]" />
      <p className="text-[11px] font-medium mt-1.5 truncate">{name}</p>
      <p className="text-[9px] text-[#aeaeb2] mt-0.5">Tanggal&nbsp;&nbsp;____ / ____ / ______</p>
    </div>
  );
}
