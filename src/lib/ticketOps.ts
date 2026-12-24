import { escapeHtml } from '@/lib/escapeHtml';
import { auth, db } from '@/lib/firebase';
import { addDoc, collection, doc, getDocs, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import toast from 'react-hot-toast';
import { PremiumConfirm } from '@/lib/premiumAlert';
import Swal from 'sweetalert2';
import { cleanSerial, replacementSerialError } from '@/lib/replacement';
import { buildWaitingTimeFields } from '@/lib/ticketTiming';
import { cancelReturnFields, cancelReturnMessage, isOnTechBench, isUnitWithUs, preCancelSnapshot, returnStatusFor } from '@/lib/ticketCancel';
import { buildTransitionFields, resolveTargetStatus, transitionBlockReason, transitionInternalNote } from '@/lib/ticketTransitionFields';
import { buildHandoffSignal, isCostPendingTicket } from '@/lib/ticketHandoff';
import { costRetractFields } from '@/lib/ticketCost';
import { triggerTicketWa } from '@/lib/ticketWaClient';
import { UNCLAIMED_DAYS } from '@/lib/unclaimedPolicy';

// Operasi tiket Front Desk — satu implementasi yang dipakai Kanban, panel tiket, dan Chat Room.

const agentName = (agent: any) => agent?.name || agent?.email?.split('@')[0] || agent?.uid || 'Staff';
const logToTicket = (ticketId: string, text: string) => addDoc(collection(db, `tickets/${ticketId}/logs`), { text, createdAt: serverTimestamp() });
const systemMessage = (ticketId: string, text: string, senderName = 'System Update') =>
  addDoc(collection(db, `tickets/${ticketId}/messages`), { text, senderId: 'system', senderName, isSystem: true, createdAt: serverTimestamp() });
const internalNote = (ticketId: string, text: string, agent: any) =>
  addDoc(collection(db, `tickets/${ticketId}/internalMessages`), {
    text, senderId: auth.currentUser?.uid || agent?.uid || 'staff', senderName: agentName(agent), senderRole: 'CS', isAdmin: true, createdAt: serverTimestamp(),
  });

const hasRealEmail = (email?: string) => !!email && !email.endsWith('.local');

async function postServiceEmail(body: Record<string, any>) {
  await fetch('/api/send-service-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
    body: JSON.stringify(body),
  });
}

// SMTP bisa makan beberapa detik — jalan di background, staff nggak perlu nunggu.
function sendStatusEmails(ticket: any, action: string, fields: Record<string, any>, agent: any, autoMessage: string, stores: any[]) {
  (async () => {
    const storeName = stores.find(s => s.id === ticket.location)?.name || ticket.location || '';
    if (action === 'In Queue') {
      let branchStaffEmail = ticket.createdByEmail || '';
      if (!branchStaffEmail && ticket.location) {
        const staff = await getDocs(query(collection(db, 'users'), where('storeId', '==', ticket.location)));
        branchStaffEmail = staff.docs.map(d => d.data().email).find(Boolean) || '';
      }
      if (hasRealEmail(ticket.userEmail)) {
        await postServiceEmail({
          email: ticket.userEmail, ticketId: ticket.id, action: 'DEVICE_ARRIVED', customerName: ticket.userName, productName: ticket.productName,
          brand: ticket.brand, pin: ticket.trackingPin, storeName, storeStaffEmail: branchStaffEmail || undefined, receivedByName: agentName(agent),
        });
      }
      // DEVICE_ARRIVED di atas udah sekalian ngabarin staf toko (storeStaffEmail).
      else if (branchStaffEmail) {
        await postServiceEmail({
          email: branchStaffEmail, ticketId: ticket.id, action: 'STORE_STAFF_UNIT_ARRIVED', customerName: ticket.userName, productName: ticket.productName,
          brand: ticket.brand, serialNumber: ticket.serialNumber, issue: ticket.issueSummary || ticket.issue, storeName, receivedByName: agentName(agent),
        });
      }
      return;
    }
    if (!hasRealEmail(ticket.userEmail)) return;
    const isCancelReturn = (ticket.isCancelled || fields.isCancelled) && ['Ready to Pickup', 'Ready to Ship'].includes(action);
    await postServiceEmail({
      email: ticket.userEmail, ticketId: ticket.id, status: isCancelReturn ? 'Perbaikan Dibatalkan — Unit Dikembalikan' : action,
      customerName: ticket.userName, productName: ticket.productName, brand: ticket.brand,
      message: autoMessage || 'Status perbaikan perangkat Anda telah diperbarui.',
    });
    // Minta review sekali aja, pas unitnya selesai.
    if (['Completed', 'Ready to Pickup', 'Closed'].includes(action) && !ticket.reviewEmailSent) {
      await postServiceEmail({
        email: ticket.userEmail, ticketId: ticket.id, action: 'REVIEW_REQUEST', customerName: ticket.userName, productName: ticket.productName,
        mapsLink: stores.find(s => s.id === ticket.location)?.mapsLink || '',
      });
      await updateDoc(doc(db, 'tickets', ticket.id), { reviewEmailSent: true });
    }
  })().catch(err => console.warn('Gagal menembak API email notifikasi:', err));
}

export async function transitionTicketStatus({ ticket, action: requestedAction, agent, autoMessage = '', silent = false, quiet = false, extraFields, stores = [] }: {
  ticket: any; action: string; agent: any; autoMessage?: string; silent?: boolean; quiet?: boolean; extraFields?: Record<string, any>; stores?: any[];
}): Promise<boolean> {
  const action = resolveTargetStatus(ticket, requestedAction);
  const blocked = transitionBlockReason(ticket, action);
  if (blocked) { toast.error(quiet ? `${ticket.id}: ${blocked}` : blocked); return false; }

  // quiet: dipakai proses massal yang punya ringkasan sendiri.
  const toastId = quiet ? undefined : toast.loading('Memperbarui status...');
  try {
    const fields = { ...buildTransitionFields(ticket, action, agent, silent ? '' : autoMessage), ...(extraFields || {}) };
    await updateDoc(doc(db, 'tickets', ticket.id), fields);
    if (autoMessage && !silent) await systemMessage(ticket.id, autoMessage);
    await logToTicket(ticket.id, `${agentName(agent)} memindahkan status ke: ${action}`);
    if (extraFields?.unclaimedPolicyAccepted) await logToTicket(ticket.id, `${agentName(agent)} mengonfirmasi pelanggan sudah diinformasikan & setuju ketentuan batas pengambilan unit (versi ${extraFields.unclaimedPolicyVersion}).`);
    const storeName = stores.find(s => s.id === ticket.location)?.name || ticket.location || '';
    const note = transitionInternalNote(ticket, action, agent, storeName);
    if (note) await internalNote(ticket.id, note, agent);
    if (!silent) {
      sendStatusEmails(ticket, action, fields, agent, autoMessage, stores);
      if (['Ready to Pickup', 'Ready to Ship', 'Arrived at Store'].includes(action) && !isCostPendingTicket(ticket) && !ticket?.isExchange) {
        triggerTicketWa({ event: 'TICKET_FINISHED', ticketId: ticket.id, targetStatus: action })
          .catch(err => console.warn('Gagal kirim auto WA selesai:', err));
      }
    }
    if (!quiet) toast.success(action === 'Closed' ? 'Tiket masuk ke Arsip.' : 'Status diperbarui!', { id: toastId });
    return true;
  } catch (e) {
    toast.error('Gagal memperbarui status', { id: toastId });
    return false;
  }
}

// Batal servis: unit belum diterima → langsung tutup; lagi di meja teknisi → copot part
// dulu ('Cancel Perbaikan'); selain itu → masuk proses pengembalian unit.
export async function cancelTicket(ticket: any, feeInput: string, agent: any) {
  const fee = Math.max(0, Number(feeInput) || 0);
  const byName = agent?.name || agent?.email || 'Admin';
  const toastId = toast.loading('Memproses pembatalan...');
  try {
    if (!isUnitWithUs(ticket)) {
      await updateDoc(doc(db, 'tickets', ticket.id), {
        ...preCancelSnapshot(ticket), status: 'Cancelled', isCancelled: true, cancelledAt: serverTimestamp(), cancelledBy: byName,
        closedAt: serverTimestamp(), closedByEmail: agent?.email || agent?.uid || null, closedByName: agentName(agent), updatedAt: serverTimestamp(),
      });
      await systemMessage(ticket.id, 'Tiket dibatalkan dan ditutup tanpa biaya.', 'Sistem');
      await logToTicket(ticket.id, `${byName} membatalkan tiket (unit belum diterima) — langsung ditutup.`);
      toast.success('Tiket dibatalkan.', { id: toastId });
      return;
    }

    if (isOnTechBench(ticket)) {
      const msg = '⚠️ Perbaikan dibatalkan. Teknisi kami sedang mengembalikan perangkat Anda ke kondisi semula, setelah itu kami akan menghubungi Anda untuk koordinasi pengambilan / pengiriman.';
      await updateDoc(doc(db, 'tickets', ticket.id), {
        ...preCancelSnapshot(ticket), status: 'Cancel Perbaikan', cancelFee: fee, cancelReason: 'Dibatalkan oleh admin',
        cancelPerbaikanAt: serverTimestamp(), cancelPerbaikanBy: byName, ...buildWaitingTimeFields(ticket, 'Cancel Perbaikan'),
        ...buildHandoffSignal({ target: 'TECH', byRole: 'ADMIN', byName, note: 'Dibatalkan After Sales · Copot part', timestampValue: serverTimestamp() }),
        updatedAt: serverTimestamp(), unreadCustomer: true, lastMessage: msg,
      });
      await systemMessage(ticket.id, msg);
      await logToTicket(ticket.id, `${byName} membatalkan perbaikan${fee > 0 ? ` (Cancel Fee Rp ${fee.toLocaleString('id-ID')})` : ''} — unit dikembalikan ke teknisi untuk copot part / rakit ulang.`);
      await internalNote(ticket.id, `[CANCEL PERBAIKAN] Tiket dibatalkan oleh ${byName}. Mohon teknisi (${ticket.agentName || 'Teknisi'}) mencopot sparepart yang sudah dipasang / merakit ulang unit ke kondisi semula, lalu klik selesai.`, agent);
      toast.success('Dibatalkan — unit dikembalikan ke teknisi dulu (Cancel Perbaikan).', { id: toastId });
      return;
    }

    const msg = cancelReturnMessage(fee);
    await updateDoc(doc(db, 'tickets', ticket.id), {
      ...cancelReturnFields(ticket, fee, byName), ...buildWaitingTimeFields(ticket, returnStatusFor(ticket)),
      updatedAt: serverTimestamp(), unreadCustomer: true, lastMessage: msg,
    });
    await systemMessage(ticket.id, msg, 'Sistem');
    await logToTicket(ticket.id, fee > 0
      ? `${byName} membatalkan perbaikan dengan Cancel Fee Rp ${fee.toLocaleString('id-ID')} — unit masuk proses pengembalian ke customer.`
      : `${byName} membatalkan perbaikan tanpa biaya — unit masuk proses pengembalian ke customer.`);
    if (hasRealEmail(ticket.userEmail)) {
      postServiceEmail({ email: ticket.userEmail, ticketId: ticket.id, status: 'Perbaikan Dibatalkan — Unit Dikembalikan', brand: ticket.brand, customerName: ticket.userName, productName: ticket.productName, message: msg })
        .catch(err => console.warn('Email error:', err));
    }
    triggerTicketWa({ event: 'TICKET_FINISHED', ticketId: ticket.id, targetStatus: returnStatusFor(ticket) })
      .catch(err => console.warn('Gagal kirim auto WA pembatalan:', err));
    toast.success('Dibatalkan — unit masuk antrean Pickup / Pengiriman.', { id: toastId });
  } catch {
    toast.error('Gagal memproses pembatalan.', { id: toastId });
  }
}

// Kirim ke cabang toko cuma DIJADWALKAN (status tetap, customer belum dikabari) — biar
// nggak ada yang ke-mark "sudah dikirim" padahal fisiknya belum jalan. Eksekusinya lewat
// confirmScheduledShipment pas tanggalnya tiba.
export async function scheduleStoreShipment(ticket: any, storeName: string, scheduledDate: string): Promise<boolean> {
  if (!storeName) { toast.error('Pilih cabang tujuan pengiriman!'); return false; }
  if (!scheduledDate) { toast.error('Pilih tanggal kirim!'); return false; }
  const toastId = toast.loading('Menjadwalkan pengiriman...');
  try {
    const formattedDate = new Date(scheduledDate).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
    await updateDoc(doc(db, 'tickets', ticket.id), { scheduledShipStore: storeName, scheduledShipDate: scheduledDate, updatedAt: serverTimestamp() });
    await logToTicket(ticket.id, `Dijadwalkan kirim ke cabang ${storeName} pada ${formattedDate}.`);
    toast.success(`Pengiriman dijadwalkan ${formattedDate} — muncul di reminder Master Dashboard.`, { id: toastId });
    return true;
  } catch (e: any) {
    toast.error(e.message || 'Gagal menjadwalkan pengiriman.', { id: toastId });
    return false;
  }
}

export async function shipToCustomer(ticket: any, courier: string, trackingNumber: string): Promise<boolean> {
  if (!courier || !trackingNumber) { toast.error('Lengkapi data kurir & nomor resi!'); return false; }
  const toastId = toast.loading('Memproses pengiriman...');
  try {
    const msgText = `🚚 [STATUS PENGIRIMAN]\nPerangkat Anda telah dikirim ke alamat Anda melalui kurir **${courier.toUpperCase()}**.\n\nNomor Resi: **${trackingNumber}**\n\nTerima kasih telah menggunakan layanan Bose Concierge.`;
    await updateDoc(doc(db, 'tickets', ticket.id), {
      status: 'Shipped to Customer', shippingType: 'customer', shippingCourier: courier, shippingResi: trackingNumber,
      ...buildWaitingTimeFields(ticket, 'Shipped to Customer'),
      updatedAt: serverTimestamp(), unreadCustomer: true, lastMessage: 'Informasi Pengiriman Unit',
    });
    await systemMessage(ticket.id, msgText, 'Bagian Pengiriman');
    await logToTicket(ticket.id, `Perangkat dikirim ke alamat kustomer via ${courier.toUpperCase()} (Resi: ${trackingNumber})`);
    if (hasRealEmail(ticket.userEmail)) {
      postServiceEmail({ email: ticket.userEmail, ticketId: ticket.id, status: 'Shipped to Customer', brand: ticket.brand, message: msgText }).catch(err => console.warn('Email error:', err));
    }
    if (ticket?.phone) {
      triggerTicketWa({ event: 'TICKET_FINISHED', ticketId: ticket.id, targetStatus: 'Shipped to Customer', force: true })
        .catch(err => console.warn('Gagal kirim auto WA pengiriman kurir:', err));
    }
    toast.success('Pengiriman berhasil diproses!', { id: toastId });
    return true;
  } catch (e: any) {
    toast.error(e.message || 'Gagal memproses pengiriman.', { id: toastId });
    return false;
  }
}

export async function confirmScheduledShipment(ticket: any, stores: any[] = []) {
  const toastId = toast.loading('Memproses pengiriman...');
  try {
    const storeName = ticket.scheduledShipStore || '';
    const destStore = stores.find(
      s => s.id === storeName || s.name === storeName || (ticket.location && s.id === ticket.location)
    );
    const resolvedName = destStore?.name || storeName || ticket.location || 'Cabang Tujuan';
    const msgText = `🚚 [STATUS PENGIRIMAN]\nPerangkat Anda sedang dalam perjalanan pengiriman internal ke cabang **${resolvedName}**. \n\nKami akan menginformasikan kembali jika perangkat sudah tiba di toko dan siap diambil.`;
    await updateDoc(doc(db, 'tickets', ticket.id), {
      status: 'Shipped to Store',
      shippingType: 'store',
      shippingStore: resolvedName,
      shippedToStoreAt: serverTimestamp(),
      ...(destStore?.id ? { destinationStoreId: destStore.id, destinationStoreName: resolvedName, location: destStore.id } : {}),
      ...buildWaitingTimeFields(ticket, 'Shipped to Store'),
      updatedAt: serverTimestamp(),
      unreadCustomer: true,
      lastMessage: 'Informasi Pengiriman Unit',
    });
    await systemMessage(ticket.id, msgText, 'Bagian Pengiriman');
    await logToTicket(ticket.id, `Perangkat dikirim ke cabang: ${resolvedName}`);
    if (hasRealEmail(ticket.userEmail)) {
      postServiceEmail({ email: ticket.userEmail, ticketId: ticket.id, status: 'Shipped to Store', brand: ticket.brand, message: msgText }).catch(err => console.warn('Email error:', err));
    }
    toast.success('Pengiriman berhasil diproses!', { id: toastId });
  } catch (e: any) {
    toast.error(e.message || 'Gagal memproses pengiriman.', { id: toastId });
  }
}

export async function retractCostProposal(ticket: any) {
  const result = await PremiumConfirm.fire({
    title: 'Tarik Pengajuan Harga?',
    text: 'Penawaran yang sudah dikirim ke pelanggan akan ditarik dan bisa diajukan ulang dengan harga yang benar.',
    icon: 'warning',
    confirmButtonText: 'Ya, Tarik',
  });
  if (!result.isConfirmed) return;
  const toastId = toast.loading('Menarik pengajuan harga...');
  try {
    await updateDoc(doc(db, 'tickets', ticket.id), {
      ...costRetractFields(ticket),
      updatedAt: serverTimestamp(), unreadCustomer: true, lastMessage: 'Pengajuan biaya ditarik oleh admin',
    });
    await systemMessage(ticket.id, '[PENGAJUAN BIAYA DITARIK]\n\nMohon maaf, penawaran biaya perbaikan sebelumnya kami tarik karena ada kekeliruan. Tim kami akan mengirimkan rincian biaya yang benar sesegera mungkin.', 'Sistem Billing');
    await logToTicket(ticket.id, 'Admin menarik kembali pengajuan biaya perbaikan.');
    toast.success('Pengajuan harga ditarik.', { id: toastId });
  } catch {
    toast.error('Gagal menarik pengajuan harga.', { id: toastId });
  }
}

// fromCostApproval: tukar baru langsung dari Konfirmasi Biaya (garansi, unit nggak
// diperbaiki) — penawaran dibersihin & tiket lompat ke Completed biar nggak nyangkut
// nunggu harga/ACC.
export async function markExchange(ticket: any, agent: any, fromCostApproval = false) {
  if (fromCostApproval) {
    const res = await PremiumConfirm.fire({
      title: 'Proses Tukar Baru?',
      text: 'Penawaran biaya akan dibatalkan dan tiket langsung ditandai Selesai sebagai TUKAR BARU. Customer akan dikabari lewat chat.',
      icon: 'question',
      confirmButtonText: 'Ya, Tukar Baru',
    });
    if (!res.isConfirmed) return;
  }
  const toastId = toast.loading('Memproses Tukar Baru...');
  try {
    const autoMsg = '🎉 Kabar baik! Unit Anda memenuhi syarat dan akan ditukar dengan UNIT BARU. Silakan berkoordinasi dengan admin/frontdesk melalui chat ini untuk proses serah terima.';
    await updateDoc(doc(db, 'tickets', ticket.id), {
      isExchange: true,
      ...(fromCostApproval ? {
        status: 'Completed',
        ...(ticket.completedAt ? {} : { completedAt: serverTimestamp() }),
        ...buildWaitingTimeFields(ticket, 'Completed'),
        costStatus: null, costDetails: [], totalCost: 0, repairCost: 0, costDiscount: 0,
      } : {}),
      updatedAt: serverTimestamp(), unreadCustomer: true, lastMessage: autoMsg,
    });
    await systemMessage(ticket.id, autoMsg, 'System');
    await logToTicket(ticket.id, fromCostApproval
      ? `${agentName(agent)} memproses TUKAR BARU (Exchange) dari Konfirmasi Biaya — penawaran biaya dibatalkan, unit tidak diperbaiki.`
      : `${agentName(agent)} memproses TUKAR BARU (Exchange) untuk tiket ini.`);
    toast.success('Berhasil ditandai Tukar Baru!', { id: toastId });
  } catch {
    toast.error('Gagal memproses.', { id: toastId });
  }
}

// Meminta SN unit pengganti. null = batal. Satu SN hanya boleh dipakai satu tiket.
async function askReplacementSerial(ticket: any, confirmButtonText: string): Promise<string | null> {
  const res = await PremiumConfirm.fire({
    title: 'Nomor Seri Unit Pengganti',
    text: `Unit lama: ${ticket.serialNumber || '-'}. Ketik atau scan SN unit baru yang diserahkan.`,
    input: 'text',
    inputAttributes: { autocapitalize: 'characters', autocomplete: 'off', maxlength: '60' },
    confirmButtonText,
    showLoaderOnConfirm: true,
    preConfirm: async (value: string) => {
      const invalid = replacementSerialError(value, ticket.serialNumber);
      if (invalid) { Swal.showValidationMessage(invalid); return false; }
      const serial = cleanSerial(value);
      try {
        const used = await getDocs(query(collection(db, 'tickets'), where('replacementSerial', '==', serial)));
        const other = used.docs.find(d => d.id !== ticket.id);
        if (other) { Swal.showValidationMessage(`SN ini sudah tercatat di tiket ${other.id}.`); return false; }
      } catch {
        Swal.showValidationMessage('Gagal memeriksa SN. Coba lagi.');
        return false;
      }
      return serial;
    },
  });
  return res.isConfirmed && res.value ? String(res.value) : null;
}

// Mengisi SN pengganti tiket tukar baru yang sudah terlanjur diarsipkan.
export async function saveReplacementSerial(ticket: any, agent: any): Promise<string | null> {
  const serial = await askReplacementSerial(ticket, 'Simpan');
  if (!serial) return null;
  try {
    await updateDoc(doc(db, 'tickets', ticket.id), { replacementSerial: serial, updatedAt: serverTimestamp() });
    await logToTicket(ticket.id, `${agentName(agent)} mencatat SN unit pengganti: ${serial}.`);
    toast.success('SN pengganti tersimpan.');
    return serial;
  } catch {
    toast.error('Gagal menyimpan SN pengganti.');
    return null;
  }
}

export async function finishExchange(ticket: any, agent: any) {
  // Klaim lewat alur ganti unit sudah membawa SN dari gudang, tidak perlu ditanya lagi.
  const serial = ticket.replacementSerial || await askReplacementSerial(ticket, 'Selesai & Arsipkan');
  if (!serial) return;
  const toastId = toast.loading('Mengarsipkan tiket...');
  try {
    await updateDoc(doc(db, 'tickets', ticket.id), {
      status: 'Closed', completedAt: serverTimestamp(), updatedAt: serverTimestamp(), replacementSerial: serial,
      closedAt: serverTimestamp(), closedByEmail: agent?.email || agent?.uid || null, closedByName: agentName(agent),
    });
    await logToTicket(ticket.id, `Unit TUKAR BARU (SN ${serial}) telah diambil pelanggan. Tiket selesai dan diarsipkan.`);
    toast.success('Tiket selesai dan diarsipkan!', { id: toastId });
  } catch {
    toast.error('Gagal mengarsipkan.', { id: toastId });
  }
}

export async function markTicketVoid(ticket: any, reason: string, agent: any): Promise<boolean> {
  const cleanReason = reason.trim();
  if (!cleanReason) {
    toast.error('Alasan Void wajib diisi!');
    return false;
  }
  const actor = agentName(agent);
  const toastId = toast.loading('Menandai tiket Void...');
  try {
    await updateDoc(doc(db, 'tickets', ticket.id), {
      status: 'Void',
      voidCheck: true,
      voidReason: cleanReason,
      partDiscontinued: false,
      noFaultFound: false,
      techNotes: cleanReason,
      ...(ticket?.completedAt ? {} : { completedAt: serverTimestamp() }),
      ...(ticket?.checkPhaseEndedAt ? {} : { checkPhaseEndedAt: serverTimestamp() }),
      ...buildWaitingTimeFields(ticket, 'Void'),
      costStatus: null,
      costDetails: [],
      totalCost: 0,
      repairCost: 0,
      costDiscount: 0,
      partApproval: null,
      partApprovalPending: false,
      ...buildHandoffSignal({
        target: 'ADMIN',
        byRole: 'ADMIN',
        byName: actor,
        note: 'Tiket ditandai Void',
        timestampValue: serverTimestamp(),
      }),
      updatedAt: serverTimestamp(),
    });
    await logToTicket(ticket.id, `${actor} menandai tiket VOID — ${cleanReason}`);
    await internalNote(ticket.id, `[VOID] Tiket ditandai Void oleh ${actor}.\nAlasan: ${cleanReason}`, agent);
    toast.success('Tiket dipindah ke kolom Void!', { id: toastId });
    return true;
  } catch (err) {
    console.error('markTicketVoid error:', err);
    toast.error('Gagal menandai tiket Void.', { id: toastId });
    return false;
  }
}

// Unit melewati batas pengambilan (ditandai cron api/cron/unclaimed-units) — keputusan
// akhirnya WAJIB dicatat staf (metode + catatan), bukan dieksekusi otomatis sistem,
// biar ada jejak tertulis kalau suatu saat pelanggan mempersoalkan.
export async function resolveUnclaimedUnit(t: any, agent: any) {
  const result = await PremiumConfirm.fire({
    title: 'Catat Penyelesaian Unit',
    html: `
      <p style="font-size:12px;color:#666;margin-bottom:12px;">Unit ${escapeHtml(t.productName || '')} (${escapeHtml(t.id)}) melewati batas ${UNCLAIMED_DAYS} hari. Tiket akan ditutup dengan catatan ini.</p>
      <select id="unclaimed-method" style="width:100%;border:1px solid #ddd;border-radius:10px;padding:10px;font-size:13px;font-weight:700;margin-bottom:10px;">
        <option value="RECYCLED">Didaur ulang</option>
        <option value="DESTROYED">Dimusnahkan</option>
        <option value="KEPT_STORAGE">Tetap disimpan (gudang)</option>
        <option value="PICKED_UP_LATE">Akhirnya diambil pelanggan</option>
      </select>
      <textarea id="unclaimed-note" rows="3" placeholder="Catatan wajib: mis. sudah dihubungi 3x via WA/telp, tidak ada respon" style="width:100%;border:1px solid #ddd;border-radius:10px;padding:10px;font-size:12px;"></textarea>`,
    showCancelButton: true,
    confirmButtonText: 'Simpan & Tutup Tiket',
    cancelButtonText: 'Batal',
    preConfirm: () => {
      const method = (document.getElementById('unclaimed-method') as HTMLSelectElement)?.value;
      const note = (document.getElementById('unclaimed-note') as HTMLTextAreaElement)?.value.trim();
      if (!note) { PremiumConfirm.showValidationMessage('Catatan wajib diisi.'); return false; }
      return { method, note };
    },
  });
  if (!result.isConfirmed || !result.value) return;
  const { method, note } = result.value as { method: string; note: string };
  const methodLabel: Record<string, string> = { RECYCLED: 'didaur ulang', DESTROYED: 'dimusnahkan', KEPT_STORAGE: 'tetap disimpan di gudang', PICKED_UP_LATE: 'diambil pelanggan (terlambat)' };
  const toastId = toast.loading('Menyimpan penyelesaian unit...');
  try {
    await updateDoc(doc(db, 'tickets', t.id), {
      status: 'Closed',
      unclaimedResolution: { method, note, byName: agent?.name || agent?.email || 'Staff', byEmail: agent?.email || agent?.uid, at: serverTimestamp() },
      updatedAt: serverTimestamp(), closedAt: serverTimestamp(), closedByEmail: agent?.email || agent?.uid || null, closedByName: agentName(agent),
    });
    await logToTicket(t.id, `Penyelesaian unit melewati batas ${UNCLAIMED_DAYS} hari dicatat oleh ${agent?.name || agent?.email}: unit ${methodLabel[method] || method}. Catatan: ${note}`);
    toast.success('Penyelesaian unit tercatat, tiket ditutup.', { id: toastId });
  } catch {
    toast.error('Gagal menyimpan penyelesaian unit.', { id: toastId });
  }
}

// Cuma buat mendahulukan antrean — nominal tagihan tetap dari rincian per item.
// `next` & `extra` dipakai cek garansi Accurate (centang eksplisit + simpan dasar pengecekannya).
export async function togglePriorityWarranty(ticket: any, agent: any, next: boolean = !ticket.isPriority, extra: Record<string, unknown> = {}) {
  try {
    await updateDoc(doc(db, 'tickets', ticket.id), { ...extra, isPriority: next, isWarranty: next, updatedAt: serverTimestamp() });
    await logToTicket(ticket.id, `${agentName(agent)} ${next ? 'menandai' : 'mencabut tanda'} tiket ini sebagai Prioritas/Garansi.`);
    toast.success(next ? 'Tiket ditandai Prioritas & Garansi.' : 'Tanda Prioritas & Garansi dicabut.');
  } catch {
    toast.error('Gagal mengubah status garansi/prioritas.');
  }
}

export async function sendRepairInvoiceEmail(ticket: any) {
  if (!ticket.userEmail) { toast.error('Tiket ini tidak memiliki email pelanggan.'); return; }
  const toastId = toast.loading('Mengirim invoice ke email pelanggan...');
  try {
    const res = await fetch('/api/send-repair-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${await auth.currentUser?.getIdToken() ?? ''}` },
      body: JSON.stringify({ ticketId: ticket.id }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error || 'Gagal mengirim invoice');
    toast.success(data.emailSent ? 'Invoice berhasil dikirim ke email pelanggan!' : 'Invoice dibuat, periksa SMTP bila email belum masuk.', { id: toastId });
  } catch (e: any) {
    toast.error(e.message || 'Gagal mengirim invoice.', { id: toastId });
  }
}
