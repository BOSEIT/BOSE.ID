// Draft pesan WhatsApp yang nyesuain status tiket servis — dipakai di CS
// Dashboard (Antrean Front Desk) dan di panel Info & Aksi (AdminChatRoom).
// Staff tinggal klik tombol, WA kebuka dengan pesan udah siap, tinggal ditekan
// Send dari WA staff sendiri — bukan dikirim otomatis sama sistem, jadi nggak
// butuh API WA berbayar sama sekali.
import { UNCLAIMED_DAYS, isReadyForPickup, unclaimedPolicyHandover, unclaimedPolicyShort } from '@/lib/unclaimedPolicy';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose.id';

// Link tracking pakai format yang sama kayak email (`/service` atau
// `/breville/service` + ?tab=TRACK&pin=...) biar PIN keisi otomatis, customer
// nggak perlu ngetik ulang.
export function getWATrackUrl(t: any): string {
  const base = t.brand === 'Breville' ? `${SITE_URL}/breville/service` : `${SITE_URL}/service`;
  return t.trackingPin ? `${base}?tab=TRACK&pin=${t.trackingPin}` : base;
}

const formatRupiah = (n: number) => `Rp ${Number(n || 0).toLocaleString('id-ID')}`;

// Rincian per part + total. PENTING: total yang beneran ditagih itu disimpen di
// `repairCost` selama status masih Waiting Approval — `totalCost` baru keisi
// SETELAH customer approve (lihat CostApprovalPopup.tsx), jadi masih 0/kosong
// waktu pesan ini dikirim. Sama field-fallback-nya kayak yang dipakai di popup
// approval customer (`repairCost || cost`), biar dua tempat itu selalu senada.
// Dan per-item GRATIS itu ngikut `item.isFree` masing-masing (BUKAN `t.isWarranty`
// disamain semua gratis) — garansi bisa nanggung SEBAGIAN item doang.
function costBreakdownText(t: any): string {
  if (!t.costDetails || t.costDetails.length === 0) return '';
  const lines = t.costDetails.map((item: any) => {
    const qty = Number(item.quantity || item.qty || 1);
    const lineTotal = item.isFree ? 0 : Number(item.price || 0) * qty;
    const qtyStr = qty > 1 ? ` (${qty}x @ ${formatRupiah(item.price)})` : '';
    const priceLabel = item.isFree ? 'GRATIS' : formatRupiah(lineTotal);
    return `- ${item.name}${qtyStr}: ${priceLabel}`;
  }).join('\n');
  const chargeable = Number(t.repairCost ?? t.totalCost ?? t.cost ?? 0);
  const totalLabel = chargeable === 0 ? 'GRATIS (Ditanggung Garansi)' : formatRupiah(chargeable);
  return `\n\nRincian biaya:\n${lines}\nTotal: ${totalLabel}`;
}

// Draft konfirmasi Walk-In — beda dari getWAReminderMessage (yang jalan
// berdasar status tiket), ini buat momen PERTAMA KALI tiket dibuat: sambutan +
// daftar unit + PIN + cara cek tracking + penegasan kalau approval biaya nanti
// juga lewat website (bukan verbal/WA), konsisten sama alur approval yang udah
// ada di kasus Waiting Approval. Dipakai bareng modal sukses Walk-In di
// TicketManagement.tsx, melengkapi slip kertas yang dicetak — bukan gantiin.
// Ringkasan Inggris SINGKAT (1-2 baris, bukan terjemahan penuh) ditempel di
// bawah tiap pesan — buat jaga-jaga customernya kebetulan orang asing, tanpa
// bikin pesannya jadi 2x lebih panjang kalau diterjemahin utuh.
// Label teks biasa: emoji bendera bisa rusak jadi karakter � saat lewat tautan wa.me.
function withEnglishSummary(idBody: string, enSummary: string, footer: string): string {
  return `${idBody}${footer}\n\n*English*\n${enSummary}`;
}

// Ketentuan 90 hari untuk pesan saat unit diterima — sama persis dengan surat serah terima.
const pickupPolicyId = () => `\n\n*Batas Pengambilan Unit 3 Bulan (${UNCLAIMED_DAYS} Hari)*\n${unclaimedPolicyHandover().id}`;
const pickupPolicyEn = () => `\n\n*3-Month (${UNCLAIMED_DAYS}-Day) Pickup Deadline*\n${unclaimedPolicyHandover().en}`;

export function getWAWalkInCreatedMessage(name: string, brand: string, pin: string, units: { productName: string }[]): string {
  const trackUrl = brand === 'Breville'
    ? `${SITE_URL}/breville/service${pin ? `?pin=${pin}` : ''}`
    : `${SITE_URL}/service${pin ? `?tab=TRACK&pin=${pin}` : ''}`;
  const unitsList = units.length > 0
    ? `\n\nUnit yang diterima:\n${units.map((u, i) => `${i + 1}. ${u.productName || 'Perangkat'}`).join('\n')}`
    : '';
  const afterSalesInfo = brand === 'Breville'
    ? ''
    : `\nWA After Sales (Yosef): 0851-5686-4781 (https://wa.me/6285156864781)`;
  const idBody = `Halo ${name}, terima kasih telah mempercayakan perangkat Anda ke ${brand === 'Breville' ? 'Breville' : 'Bose'} Service Center.${unitsList}\n\nPIN Tracking: *${pin}*\nCek status dan konfirmasi biaya perbaikan di:\n${trackUrl}${afterSalesInfo}${pickupPolicyId()}`;
  const enSummary = `Your tracking PIN is ${pin}. Track status and confirm any repair cost at the link above.${pickupPolicyEn()}`;
  return `${idBody}\n\n*English*\n${enSummary}`;
}

export function getWAReminderMessage(t: any): string {
  const name = t.userName || t.guestName || 'Kak';
  const product = t.productName || 'perangkat kamu';
  const trackUrl = getWATrackUrl(t);
  const footer = `\n\nNo. Tiket: ${t.id}${t.trackingPin ? ` | PIN: ${t.trackingPin}` : ''}`;
  const pickupWindowEn = `Please pick up within ${UNCLAIMED_DAYS} days (unclaimed units will be processed for recycling).`;

  // Teknisi sekarang bisa langsung tandai "Completed" pas lapor diagnosa (unitnya
  // udah dibenerin di tempat) — tapi kalau biayanya belum diajukan/di-ACC, JANGAN
  // kirim pesan "udah selesai, ambil aja" (nyesatin, kesannya siap diambil padahal
  // masih nunggu harga). costStatus 'Awaiting Approval' udah ada rincian harga
  // beneran (perlakukan kayak Waiting Approval); 'Needs Pricing' belum ada harga
  // sama sekali (kasus tersendiri, jangan dipaksa nyantumin rincian kosong).
  const isFastPathPendingCost = t.status === 'Completed' && (t.costStatus === 'Needs Pricing' || t.costStatus === 'Awaiting Approval');
  const effectiveStatus = isFastPathPendingCost && t.costStatus === 'Awaiting Approval' ? 'Waiting Approval' : t.status;

  if (isFastPathPendingCost && t.costStatus === 'Needs Pricing') {
    return withEnglishSummary(
      `Halo ${name}, unit ${product} kamu sudah selesai diperbaiki teknisi kami. Kami sedang menghitung estimasi biayanya dan akan segera kami kirim ke kamu untuk konfirmasi.`,
      `Repair completed — we're calculating the cost estimate and will send it to you shortly.`,
      footer
    );
  }

  // Tiket batal yang unitnya lagi dibalikin — jangan pakai template "siap diambil"
  // servis biasa, kabari batalnya + cancel fee yang ditagih pas serah terima.
  if (t.isCancelled && ['Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store'].includes(t.status)) {
    const fee = t.cancelFeePaid ? 0 : Number(t.cancelFee) || 0;
    const feeText = fee > 0 ? ` Biaya pengecekan Rp ${fee.toLocaleString('id-ID')} dibayarkan saat serah terima unit.` : ' Tidak ada biaya yang perlu dibayar.';
    const canPickUp = isReadyForPickup(t);
    const where = canPickUp ? 'sudah bisa diambil di toko kami' : t.status === 'Shipped to Store' ? 'sedang dalam perjalanan ke toko' : 'sedang kami siapkan untuk dikirim balik ke toko';
    const policy = canPickUp ? `\n\n_Ketentuan: ${unclaimedPolicyShort()}_` : '';
    return withEnglishSummary(
      `Halo ${name}, perbaikan ${product} kamu dibatalkan dan unit ${where}.${feeText} Mohon info kapan bisa diambil ya.${policy}`,
      `Your repair was cancelled — your device is being returned to you.${fee > 0 ? ` An inspection fee of Rp ${fee.toLocaleString('id-ID')} is payable at handover.` : ''}${canPickUp ? ` ${pickupWindowEn}` : ''}`,
      footer
    );
  }

  // Masih Ready to Pickup tapi udah dijadwalkan kirim ke cabang — jangan dibilang siap diambil.
  if (t.status === 'Ready to Pickup' && !isReadyForPickup(t)) {
    return withEnglishSummary(
      `Halo ${name}, unit ${product} sedang kami siapkan untuk dikirim ke ${t.scheduledShipStore || 'toko tujuan'}. Kami kabari begitu sudah sampai dan bisa diambil ya.`,
      `Your device is being prepared for transfer to the store — we'll notify you once it's ready for pickup.`,
      footer
    );
  }

  switch (effectiveStatus) {
    case 'Consultation':
      return withEnglishSummary(
        `Halo ${name}, terima kasih sudah menghubungi ${t.brand === 'Breville' ? 'Breville' : 'Bose'} Service Center untuk konsultasi ${product}. Mohon info detail kendala unit-nya ya, tim kami bantu proses selanjutnya.`,
        `Thanks for contacting us — please share more details about the issue so we can assist further.`,
        footer
      );
    case 'Awaiting Device':
      return withEnglishSummary(
        `Halo ${name}, unit ${product} kamu berstatus menunggu pengiriman/pengantaran ke service center kami. Mohon segera dikirim/diantar ya biar langsung kami proses.`,
        `Please send/bring your device to our service center so we can start processing it.`,
        footer
      );
    case 'In Transit to Center':
      return withEnglishSummary(
        `Halo ${name}, unit ${product} kamu tercatat sedang dalam perjalanan menuju service center kami. Kami akan info begitu unit sudah diterima.${pickupPolicyId()}`,
        `Your device is on its way to our service center — we'll notify you once it arrives.${pickupPolicyEn()}`,
        footer
      );
    case 'In Queue':
      return withEnglishSummary(
        `Halo ${name}, unit ${product} kamu sudah kami terima dan sedang menunggu antrean pengecekan oleh teknisi.${pickupPolicyId()}`,
        `We've received your device — it's now in queue for technician inspection.${pickupPolicyEn()}`,
        footer
      );
    // Yang paling penting — approve/reject biaya HARUS lewat halaman tracking
    // (bukan cuma bilang "iya" di WA), biar kecatat sistem sebagai persetujuan
    // resmi, bukan verbal doang. Sekalian dilampirin detail keluhan, diagnosis
    // teknisi, dan rincian biaya per part + total biar customer nggak perlu
    // nanya balik / buka aplikasi lain buat liat rincian.
    case 'Waiting Approval': {
      const problem = t.issueSummary ? `\n\nKeluhan awal: "${t.issueSummary}"` : '';
      const diagnosis = t.techNotes ? `\nDiagnosis teknisi: "${t.techNotes}"` : '';
      const breakdown = costBreakdownText(t);
      const notes = t.costNotes ? `\nCatatan spesialis: "${t.costNotes}"` : '';
      return withEnglishSummary(
        `Halo ${name}, hasil pengecekan ${product} kamu sudah selesai.${problem}${diagnosis}${breakdown}${notes}\n\nMohon konfirmasi SETUJU atau TOLAK langsung lewat halaman tracking resmi kami (bukan lewat chat ini ya), supaya tercatat otomatis di sistem kami:\n${trackUrl}`,
        `Repair estimate ready — please approve or reject it on our tracking page (not via this chat) using the link above.`,
        footer
      );
    }
    case 'Waiting Cancel':
      return withEnglishSummary(
        `Halo ${name}, kami catat perbaikan ${product} tidak dilanjutkan. Mohon info untuk pengambilan unit ya.`,
        `Repair cancelled as requested — please arrange pickup of your device.`,
        footer
      );
    case 'Void':
      return withEnglishSummary(
        `Halo ${name}, pengecekan unit ${product} kamu sudah selesai (status Void / tidak dilakukan perbaikan tanpa biaya). Silakan cek info pengambilan/pengiriman di halaman tracking:\n${trackUrl}\n\n_Catatan: Unit yang sudah siap wajib diambil maksimal 3 bulan (${UNCLAIMED_DAYS} hari) atau akan didaur ulang._`,
        `Device check completed (Void / no repair performed, no charge) — check pickup/shipping info at the link above. Unclaimed devices after 3 months (${UNCLAIMED_DAYS} days) will be recycled.`,
        footer
      );
    case 'Completed':
      return withEnglishSummary(
        `Halo ${name}, kabar baik! Perbaikan ${product} sudah selesai. Silakan cek halaman tracking untuk info pengambilan/pengiriman:\n${trackUrl}\n\n_Catatan: Unit yang sudah siap wajib diambil maksimal 3 bulan (${UNCLAIMED_DAYS} hari) atau akan didaur ulang._`,
        `Repair completed — check pickup/shipping info at the link above. Unclaimed devices after 3 months (${UNCLAIMED_DAYS} days) will be recycled.`,
        footer
      );
    case 'Ready to Pickup':
      return withEnglishSummary(
        `Halo ${name}, unit ${product} sudah siap diambil di toko kami. Ditunggu kedatangannya ya!\n\n_Ketentuan 3 bulan (${UNCLAIMED_DAYS} hari): ${unclaimedPolicyShort()}_`,
        `Your device is ready for pickup at our store. ${pickupWindowEn}`,
        footer
      );
    case 'Ready to Ship':
      return withEnglishSummary(
        `Halo ${name}, unit ${product} sedang kami siapkan untuk pengiriman balik ke kamu. Akan segera kami kirim.\n\n_Ketentuan: Unit yang tidak diambil/konfirmasi pengiriman lewat 3 bulan (${UNCLAIMED_DAYS} hari) akan didaur ulang._`,
        `Your device is being prepared for return shipping. Unclaimed devices after 3 months (${UNCLAIMED_DAYS} days) will be recycled.`,
        footer
      );
    case 'Shipped to Store':
      return withEnglishSummary(
        `Halo ${name}, unit ${product} sedang dalam perjalanan ke toko. Kami kabari begitu sudah sampai dan bisa diambil ya.`,
        `Your device is on its way to the store — we'll notify you once it's ready for pickup.`,
        footer
      );
    case 'Arrived at Store':
      return withEnglishSummary(
        `Halo ${name}, unit ${product} sudah sampai di toko dan siap diambil. Ditunggu kedatangannya ya!\n\n_Ketentuan 3 bulan (${UNCLAIMED_DAYS} hari): ${unclaimedPolicyShort()}_`,
        `Your device has arrived at the store and is ready for pickup. ${pickupWindowEn}`,
        footer
      );
    case 'Shipped to Customer':
      return withEnglishSummary(
        `Halo ${name}, unit ${product} sudah kami kirimkan. Silakan cek info resi di halaman tracking:\n${trackUrl}`,
        `Your device has been shipped — check tracking details at the link above.`,
        footer
      );
    default:
      return withEnglishSummary(
        `Halo ${name}, update status perbaikan ${product} kamu: ${t.status}. Cek detailnya di:\n${trackUrl}`,
        `Status update — check details at the link above.`,
        footer
      );
  }
}
