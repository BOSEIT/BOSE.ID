import { createMailTransport, mailConfigured, mailFrom, mailReplyTo } from '@/lib/mailer';
import { emailLayout, p, strong, details, itemList, totals, button, actions, esc, rupiah } from '@/lib/email/layout';
import { dbAdmin } from '@/lib/firebaseAdmin';
import { FieldValue } from 'firebase-admin/firestore';
import { buildServiceInvoice, displayInvoiceNumber } from '@/lib/serviceBilling';
import { POST_REPAIR_STATUSES } from '@/lib/ticketCost';

// Kirim invoice ke email tiket + taruh link-nya di chat. Dipakai tombol staf dan bot chat.
// null = tiket tidak ada.
export async function sendRepairInvoice(ticketId: string): Promise<{ emailSent: boolean } | null> {
  const ticketSnap = await dbAdmin.collection('tickets').doc(ticketId).get();
  if (!ticketSnap.exists) return null;
  const ticket = ticketSnap.data()!;

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
  // PIN tracking-nya udah dikasih ke pemilik tiket dari awal — nempelin di link ini
  // (dikirim ke email pemilik & di ruang chat yang udah ter-gate) jadi invoice-nya
  // nggak bisa dibuka orang lain cuma modal nebak ID tiket.
  const invoiceUrl = `${siteUrl}/service-invoice/${ticketId}${ticket.trackingPin ? `?pin=${ticket.trackingPin}` : ''}`;
  // Isi invoice dari lib/serviceBilling — sama persis dengan halaman /service-invoice & XERO.
  const inv = buildServiceInvoice(ticket);
  const isCancelled = inv.kind === 'cancelFee' || inv.kind === 'cancelFree';
  const isCancelInvoice = inv.kind === 'cancelFee';
  const hasCost = inv.kind === 'repair';
  const { total, cancelFee, discount: costDiscount, title: invoiceTitle } = inv;
  // Email tidak menerbitkan nomor: dipakai kalau staf sudah menerbitkannya dari halaman invoice.
  const invoiceNumber = displayInvoiceNumber({ ...ticket, id: ticketId });

  // Tiket Breville — logo & teks brand di email ini harus ngikutin merk
  // tiketnya, bukan hardcode Bose terus (bisnis ini servis dua merk sekaligus).
  const isDone = POST_REPAIR_STATUSES.includes(ticket.status);
  const isBreville = ticket.brand === 'Breville';
  const brandName = isBreville ? 'Breville' : 'Bose';

  let emailSent = false;

  if (mailConfigured() && ticket.userEmail) {
    const transporter = createMailTransport();

    const lines = inv.lines.map((line) => {
      return {
        name: esc(line.name),
        meta: [
          line.qty > 1 && `Qty ${line.qty}${!line.isFree && line.unitPrice > 0 ? ` (@ ${rupiah(line.unitPrice)})` : ''}`,
          line.productId && `No. Part: ${esc(line.productId)}`,
        ],
        amount: line.isFree ? 'Gratis (garansi)' : rupiah(line.lineTotal),
      };
    });

    const noCostText = inv.noCostReason === 'partDiscontinued'
      ? `Sparepart yang dibutuhkan sudah tidak diproduksi atau tidak tersedia, sehingga perbaikan tidak dapat dilakukan. Tidak ada biaya.${ticket.partDiscontinuedNote ? ` (Part: ${esc(ticket.partDiscontinuedNote)})` : ''}`
      : inv.noCostReason === 'void' ? `Hasil pemeriksaan (void): ${esc(ticket.techNotes || 'Servis dibatalkan')}. Bebas biaya perbaikan.`
      : inv.noCostReason === 'noFault' ? `Hasil pengecekan: unit aman atau normal${ticket.techNotes ? ` (${esc(ticket.techNotes)})` : ''}. Bebas biaya.`
      : inv.noCostReason === 'warranty' ? `Tidak ada biaya. Servis gratis, ditanggung garansi ${brandName}.`
      : 'Tidak ada biaya. Servis gratis.';

    const reason = ticket.cancelReason ? ` Alasan: ${esc(ticket.cancelReason)}` : '';

    const costSection = isCancelInvoice ? [
      itemList([{ name: 'Biaya pembatalan / pengecekan unit', amount: rupiah(cancelFee) }]),
      totals([{ label: 'Total', value: rupiah(cancelFee), grand: true }]),
      p(strong(inv.cancelFeePaid ? 'Sudah lunas' : 'Menunggu pembayaran')),
    ].join('') : hasCost ? [
      itemList(lines),
      totals([
        costDiscount > 0 && { label: 'Diskon', value: `- ${rupiah(costDiscount)}` },
        { label: 'Total', value: total === 0 ? 'Gratis' : rupiah(total), grand: true },
      ]),
      inv.isFreeTotal ? p(`Seluruh biaya di atas ditanggung garansi ${brandName}. Anda tidak dikenakan biaya apa pun.`)
        : inv.hasPartialWarranty ? p(`Sebagian item ditanggung garansi ${brandName}. Total di atas hanya mencakup item yang tidak ditanggung.`) : '',
    ].join('') : isCancelled
      ? p(`Tiket dibatalkan tanpa biaya.${reason}`)
      : p(noCostText);

    const mailOptions = {
      from: mailFrom(`${brandName} Indonesia Service Center`),
      replyTo: mailReplyTo(),
      to: ticket.userEmail,
      subject: `${invoiceTitle} - Tiket #${ticketId}${invoiceNumber && invoiceNumber !== ticketId ? ` (${invoiceNumber})` : ''}`,
      html: emailLayout({
        siteUrl,
        brand: isBreville ? 'Breville' : 'Bose',
        eyebrow: esc(invoiceTitle),
        preheader: `${invoiceTitle} untuk tiket #${ticketId}`,
        title: isCancelled ? 'Tiket dibatalkan' : isDone ? 'Perbaikan selesai' : 'Invoice perbaikan',
        body: [
          p(`Halo ${strong(esc(ticket.userName || 'Pelanggan'))}, ${isCancelled
            ? `tiket perbaikan untuk ${strong(esc(ticket.productName || 'perangkat Anda'))} sudah dibatalkan.${reason} Berikut rinciannya.`
            : isDone
            ? `${strong(esc(ticket.productName || 'perangkat Anda'))} sudah selesai kami periksa dan perbaiki. Berikut rincian invoice-nya.`
            : `berikut rincian invoice untuk ${strong(esc(ticket.productName || 'perangkat Anda'))}.`}`),
          details([
            { label: 'Nomor tiket', value: `#${esc(ticketId)}` },
            invoiceNumber && invoiceNumber !== ticketId && { label: 'No. invoice', value: esc(invoiceNumber) },
          ]),
          costSection,
          actions(button('Lihat dan cetak invoice', invoiceUrl)),
        ].join(''),
        footer: [`${brandName} Service Center Indonesia`, ...(isBreville ? [] : ['PT Prima Audio Indonesia'])],
      })
    };

    await transporter.sendMail(mailOptions);
    emailSent = true;
  }

  await dbAdmin.collection('tickets').doc(ticketId).collection('messages').add({
    text: emailSent ? 'Invoice perbaikan sudah dikirim ke email Anda.' : 'Invoice perbaikan sudah tersedia.',
    senderId: 'system',
    senderName: 'System',
    isSystem: true,
    actionUrl: `/service-invoice/${ticketId}${ticket.trackingPin ? `?pin=${ticket.trackingPin}` : ''}`,
    actionLabel: 'Lihat & Print Invoice',
    createdAt: FieldValue.serverTimestamp(),
  });
  await dbAdmin.collection('tickets').doc(ticketId).collection('logs').add({
    text: emailSent ? `Invoice perbaikan dikirim ke ${ticket.userEmail}.` : 'Invoice perbaikan dibuat (email tidak terkirim — tidak ada alamat email pelanggan atau SMTP belum dikonfigurasi).',
    createdAt: FieldValue.serverTimestamp(),
  });

  return { emailSent };
}
