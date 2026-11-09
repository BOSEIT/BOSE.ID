// Tiket dobel: customer bikin tiket online, sampai di toko resepsionis bikin lagi — chat ada
// di tiket lama, pengerjaan di tiket baru. Dipakai bareng oleh client & API gabung tiket.

// Tiket yang digabung (sumber) harus masih di tahap awal, belum ada pengerjaan yang bisa hilang.
const EARLY_STATUSES = ['Consultation', 'Awaiting Device', 'In Transit to Center', 'In Queue'];

// Masih menunggu unit — bisa langsung dipakai resepsionis tanpa bikin tiket baru.
export const AWAITING_UNIT_STATUSES = ['Consultation', 'Awaiting Device'];

const INACTIVE_STATUSES = ['Closed', 'Cancelled'];

/** Modul Front Desk & CS boleh menggabungkan; Frontliner (mode lihat saja) nggak. */
export function canMergeTickets(staff: { role?: string; permissions?: any } | null | undefined): boolean {
  if (!staff || staff.permissions?.frontliner) return false;
  if (staff.role === 'SUPERADMIN') return true;
  if (typeof staff.permissions?.frontdesk === 'boolean') return staff.permissions.frontdesk;
  return staff.role === 'ADMIN' || staff.role === 'AFTER_SALES';
}

const realEmailOf = (t: any): string => {
  const email = String(t?.userEmail || '').trim().toLowerCase();
  return email && !email.endsWith('.local') ? email : '';
};

const phoneOf = (t: any): string => String(t?.phone || '').replace(/\D/g, '');

const serialOf = (t: any): string => {
  const serial = String(t?.serialNumber || '').trim().toLowerCase();
  return serial === '-' ? '' : serial;
};

const productOf = (t: any): string => String(t?.productName || '').trim().toLowerCase();

export function sameCustomer(a: any, b: any): boolean {
  const phone = phoneOf(a);
  const email = realEmailOf(a);
  return (!!phone && phone === phoneOf(b)) || (!!email && email === realEmailOf(b));
}

export function sameUnit(a: any, b: any): boolean {
  const serial = serialOf(a);
  if (serial && serial === serialOf(b)) return true;
  return !!productOf(a) && productOf(a) === productOf(b);
}

/** Alasan tiket `source` nggak boleh digabung ke `target`. Kosong = boleh. */
export function mergeBlockers(source: any, target: any): string[] {
  const reasons: string[] = [];
  if (source?.id === target?.id) reasons.push('Tiket sumber dan tujuan sama.');
  if (source?.mergedIntoTicketId) reasons.push(`Tiket ${source.id} sudah digabung sebelumnya.`);
  if (target?.mergedIntoTicketId) reasons.push(`Tiket ${target.id} sudah digabung ke tiket lain.`);
  if (INACTIVE_STATUSES.includes(target?.status)) reasons.push(`Tiket tujuan ${target.id} sudah selesai atau dibatalkan.`);
  if (!sameCustomer(source, target)) reasons.push('Nomor WhatsApp dan email kedua tiket berbeda.');
  if (!EARLY_STATUSES.includes(source?.status)) reasons.push(`Tiket ${source?.id} sudah masuk pengerjaan (${source?.status}).`);
  if (source?.costStatus || source?.costDetails?.length) reasons.push(`Tiket ${source?.id} sudah punya penawaran biaya.`);
  if (source?.invoiceNumber) reasons.push(`Tiket ${source?.id} sudah punya invoice.`);
  if (source?.parts?.length || source?.sparepartApproval) reasons.push(`Tiket ${source?.id} sudah memakai sparepart.`);
  if (source?.isExchange) reasons.push(`Tiket ${source?.id} sedang proses tukar baru.`);
  return reasons;
}

/** Alasan dua tiket nggak bisa disatukan di bawah 1 PIN. Kosong = boleh. */
export function linkBlockers(a: any, b: any): string[] {
  const reasons: string[] = [];
  if (a?.id === b?.id) reasons.push('Tiketnya sama.');
  if (a?.mergedIntoTicketId || b?.mergedIntoTicketId) reasons.push('Salah satu tiket sudah digabung.');
  if (INACTIVE_STATUSES.includes(a?.status) || INACTIVE_STATUSES.includes(b?.status)) reasons.push('Salah satu tiket sudah selesai atau dibatalkan.');
  if (!sameCustomer(a, b)) reasons.push('Nomor WhatsApp dan email kedua tiket berbeda.');
  if (!a?.trackingPin || !b?.trackingPin) reasons.push('Salah satu tiket belum punya PIN.');
  else if (a.trackingPin === b.trackingPin) reasons.push('Kedua tiket sudah memakai PIN yang sama.');
  return reasons;
}

/** Boleh digabung, tapi staf perlu yakin dulu. */
export function mergeWarnings(source: any, target: any): string[] {
  const warnings: string[] = [];
  if (!sameUnit(source, target)) warnings.push(`Unitnya berbeda: ${source?.productName || '-'} dan ${target?.productName || '-'}.`);
  if (source?.handoverPrintedAt) warnings.push(`Surat serah terima ${source?.id} sudah tercetak, jadi nomor tiket di surat itu berbeda.`);
  return warnings;
}

export type DuplicatePair = { source: any; target: any; strong: boolean };

const stageRank = (t: any) => {
  const index = EARLY_STATUSES.indexOf(t?.status);
  return index === -1 ? EARLY_STATUSES.length : index;
};

const createdMillis = (t: any): number => t?.createdAt?.toMillis?.() ?? (t?.createdAt?.seconds ?? 0) * 1000;

// Yang sudah lebih jauh diproses dijadikan tujuan; kalau setara, yang terbaru.
function orderPair(a: any, b: any): { source: any; target: any } {
  const rank = stageRank(a) - stageRank(b);
  const aIsTarget = rank !== 0 ? rank > 0 : createdMillis(a) >= createdMillis(b);
  return aIsTarget ? { source: b, target: a } : { source: a, target: b };
}

/** Pasangan tiket aktif milik customer yang sama. `strong` = unitnya juga sama. */
export function findDuplicatePairs(tickets: any[]): DuplicatePair[] {
  const active = tickets.filter(t => !INACTIVE_STATUSES.includes(t.status) && !t.mergedIntoTicketId);
  const pairs: DuplicatePair[] = [];
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      if (!sameCustomer(a, b)) continue;
      // Satu pengajuan / satu PIN banyak unit memang sengaja jadi beberapa tiket.
      if (a.batchId && a.batchId === b.batchId) continue;
      if (a.trackingPin && a.trackingPin === b.trackingPin) continue;
      if (a.notDuplicateOf?.includes(b.id) || b.notDuplicateOf?.includes(a.id)) continue;
      pairs.push({ ...orderPair(a, b), strong: sameUnit(a, b) });
    }
  }
  return pairs.sort((x, y) => Number(y.strong) - Number(x.strong));
}

/** PIN yang dipakai tiket baru customer ini: PIN tiket aktif terbarunya, biar satu customer satu PIN. */
export function sharedPinFor(activeTickets: any[]): string | null {
  const latest = activeTickets.filter(t => t.trackingPin).sort((a, b) => createdMillis(b) - createdMillis(a))[0];
  return latest?.trackingPin ?? null;
}

/** Tiket aktif customer yang lagi diinput di form Walk-In. */
export function findActiveTicketsForCustomer(tickets: any[], phone: string, email: string): any[] {
  const probe = { phone, userEmail: email };
  if (phoneOf(probe).length < 9 && !realEmailOf(probe)) return [];
  return tickets.filter(t => !INACTIVE_STATUSES.includes(t.status) && !t.mergedIntoTicketId && sameCustomer(probe, t));
}
