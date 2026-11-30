import { billedRepairAmount, isCancelledTicket } from '@/lib/serviceBilling';
import { UNCLAIMED_DAYS, formatDeadlineID, unclaimedDeadline } from '@/lib/unclaimedPolicy';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id';

export function buildTrackUrl(brand?: string, pin?: string): string {
  const b = (brand || '').toLowerCase();
  if (b === 'breville') return `${SITE_URL}/breville/service${pin ? `?pin=${pin}` : ''}`;
  return `${SITE_URL}/service${pin ? `?tab=TRACK&pin=${pin}` : ''}`;
}

function brandTitle(brand?: string): string {
  return (brand || '').toLowerCase() === 'breville' ? 'Breville Service Center' : 'Bose Service Center';
}

function briefText(raw?: string, max = 160): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

const AFTER_SALES_WA_BOSE_DISPLAY = '0851-5686-4781';
const AFTER_SALES_WA_BOSE_LINK = 'https://wa.me/6285156864781';

export function buildWaCreatedText({
  customerName,
  brand,
  trackingPin,
  units,
  origin,
  storeName,
  isAtServiceCenter,
}: {
  customerName?: string;
  brand?: string;
  trackingPin?: string;
  units: { id: string; productName?: string }[];
  origin?: string;
  storeName?: string;
  isAtServiceCenter?: boolean;
}): string {
  const name = customerName || 'Kak';
  const serviceName = brandTitle(brand);
  const trackUrl = buildTrackUrl(brand, trackingPin);
  const isBreville = (brand || '').toLowerCase() === 'breville';

  const unitLines = units.length > 0
    ? units.map((u, i) => `${i + 1}. *${u.productName || 'Perangkat'}* (${u.id})`).join('\n')
    : '-';

  const stageNote = origin === 'walk_in'
    ? (isAtServiceCenter
        ? `Unit sudah kami terima${storeName ? ` di ${storeName}` : ''} dan langsung masuk antrean pengecekan teknisi.`
        : `Unit sudah kami terima di ${storeName || 'cabang toko'} dan dijadwalkan dikirim ke Service Center Pusat untuk pengecekan.`)
    : `Tiket Anda sudah terdaftar. Silakan koordinasi pengiriman / drop-off unit melalui link tracking berikut.`;

  const afterSalesLine = !isBreville
    ? `📞 *WA After Sales (Yosef):* ${AFTER_SALES_WA_BOSE_DISPLAY} (${AFTER_SALES_WA_BOSE_LINK})`
    : '';

  return [
    `Halo *${name}*, terima kasih telah menggunakan layanan *${serviceName}*.`,
    ``,
    `Tiket servis Anda telah berhasil dibuat:`,
    unitLines,
    ``,
    stageNote,
    trackingPin ? `\n🔑 *PIN Pelacakan:* ${trackingPin}` : '',
    `🔗 *Cek Status & Chat Teknisi/Admin:*\n${trackUrl}`,
    afterSalesLine,
    ``,
    `📌 *Ketentuan Pengambilan (3 Bulan / ${UNCLAIMED_DAYS} Hari):*`,
    `Unit yang sudah selesai diperiksa/diperbaiki wajib diambil maksimal *3 bulan (${UNCLAIMED_DAYS} hari)* sejak dinyatakan siap diambil/dikirim. Unit yang tidak diambil melewati batas *3 bulan (${UNCLAIMED_DAYS} hari)* dianggap ditinggalkan dan akan kami *daur ulang / musnahkan*.`,
  ].filter(v => v !== undefined && v !== null && v !== '').join('\n').replace(/\n{3,}/g, '\n\n');
}

export function buildWaFinishedText({
  ticket,
  targetStatus,
  storeName,
}: {
  ticket: {
    id?: string;
    userName?: string;
    guestName?: string;
    brand?: string;
    productName?: string;
    trackingPin?: string;
    noFaultFound?: boolean;
    voidCheck?: boolean;
    partDiscontinued?: boolean;
    partDiscontinuedNote?: string;
    diagnosis?: string;
    techNotes?: string;
    voidReason?: string;
    cancelFee?: number | string;
    isCancelled?: boolean;
    totalCost?: number;
    repairCost?: number;
    cost?: number;
    costDiscount?: number;
    costDetails?: Array<Record<string, unknown>>;
    [key: string]: unknown;
  };
  targetStatus: 'Ready to Pickup' | 'Ready to Ship' | 'Arrived at Store' | string;
  storeName?: string;
}): string {
  const name = ticket?.userName || ticket?.guestName || 'Kak';
  const serviceName = brandTitle(ticket?.brand);
  const trackUrl = buildTrackUrl(ticket?.brand, ticket?.trackingPin);
  const product = ticket?.productName || 'perangkat Anda';
  const isCancel = isCancelledTicket(ticket);
  const isNoFault = !!ticket?.noFaultFound;
  const isVoid = !!(ticket?.voidCheck || ticket?.status === 'Void');
  const isDiscontinued = !!ticket?.partDiscontinued;
  const totalCost = billedRepairAmount(ticket);

  let headline = `🎉 *PERBAIKAN SELESAI — UNIT SIAP DIAMBIL / DIKIRIM*`;
  if (isDiscontinued) {
    headline = `ℹ️ *PEMBERITAHUAN SERVICE — SPAREPART TIDAK TERSEDIA*`;
  } else if (isVoid) {
    headline = `✅ *HASIL PENGECEKAN SELESAI (VOID / TIDAK ADA KERUSAKAN)*`;
  } else if (isNoFault) {
    headline = `✅ *HASIL PENGECEKAN SELESAI — UNIT AMAN / NORMAL*`;
  } else if (isCancel) {
    headline = `ℹ️ *PERBAIKAN DIBATALKAN — UNIT SIAP DIKEMBALIKAN*`;
  }

  let statusLine = `*Status:* Siap diambil di Service Center${storeName ? ` (${storeName})` : ''}`;
  if (targetStatus === 'Arrived at Store') {
    statusLine = `*Status:* Unit sudah tiba di cabang *${storeName || 'Toko'}* dan siap diambil.`;
  } else if (targetStatus === 'Ready to Ship') {
    statusLine = `*Status:* Selesai diproses — unit siap dikirimkan${storeName ? ` ke cabang ${storeName} / alamat Anda` : ''}.`;
  } else if (targetStatus === 'Shipped to Customer') {
    const courier = String(ticket?.shippingCourier || '').trim();
    const resi = String(ticket?.shippingResi || '').trim();
    statusLine = `*Status:* Unit telah dikirim ke alamat Anda${courier ? ` via *${courier.toUpperCase()}*` : ''}${resi ? ` (Resi: *${resi}*)` : ''}.`;
  }

  const noteRaw = isVoid
    ? (ticket?.voidReason || ticket?.diagnosis || ticket?.techNotes)
    : (ticket?.diagnosis || ticket?.techNotes || ticket?.partDiscontinuedNote);
  const noteText = briefText(noteRaw);

  const costLine = isCancel
    ? (Number(ticket?.cancelFee) > 0 ? `*Cancel Fee:* Rp ${Number(ticket.cancelFee).toLocaleString('id-ID')}` : `*Biaya:* Tanpa Biaya`)
    : isVoid || isDiscontinued || totalCost === 0
      ? (isNoFault ? `*Biaya Pengecekan:* Gratis / Tanpa Biaya` : `*Biaya Perbaikan:* Gratis / Tanpa Biaya`)
      : (isNoFault ? `*Biaya Pengecekan:* Rp ${totalCost.toLocaleString('id-ID')}` : `*Total Biaya:* Rp ${totalCost.toLocaleString('id-ID')}`);

  const deadlineDate = formatDeadlineID(unclaimedDeadline(new Date()));

  return [
    headline,
    ``,
    `Halo *${name}*, informasi update untuk unit *${product}* (Tiket *${ticket?.id}*):`,
    statusLine,
    noteText ? `*Catatan Hasil:* ${noteText}` : '',
    costLine,
    ticket?.trackingPin ? `*PIN Pelacakan:* ${ticket.trackingPin}` : '',
    ``,
    `🔗 *Lihat Rincian & Invoice:*\n${trackUrl}`,
    ``,
    `⏰ *Batas Pengambilan (3 Bulan / ${UNCLAIMED_DAYS} Hari):*`,
    `Mohon segera lakukan pengambilan/konfirmasi pengiriman paling lambat *${deadlineDate}* (maksimal *3 bulan / ${UNCLAIMED_DAYS} hari* sejak pemberitahuan ini). Unit yang tidak diambil melewati *3 bulan (${UNCLAIMED_DAYS} hari)* akan kami *daur ulang / musnahkan*.`,
    ``,
    `Terima kasih — *${serviceName}*`,
  ].filter(Boolean).join('\n');
}
