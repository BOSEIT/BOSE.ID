// Aturan "Ball in Court" & pemicu sinkronisasi antara Ticket Manager (Admin / Front Desk)
// dan Papan Kerja Teknisi. Dipusatkan di sini supaya filter focus, warna aksen kartu,
// dan banner di modal "Proses" selalu konsisten dan tidak saling bertentangan.

export type BallHolder = 'ADMIN' | 'TECH' | 'CUSTOMER' | 'WAREHOUSE' | 'BRANCH' | 'DONE';
export type HandoffTarget = 'ADMIN' | 'TECH';
export type HandoffActorRole = 'TECH' | 'ADMIN' | 'CUSTOMER' | 'WAREHOUSE';

export type HandoffTone = 'violet' | 'emerald' | 'rose' | 'amber' | 'sky' | 'teal' | 'orange' | 'neutral';

export interface HandoffInfo {
  owner: BallHolder;
  actionNeeded: boolean;
  justUpdatedFromOther: boolean;
  badgeLabel: string;
  badgeTone: HandoffTone;
  accentBorder: string;
  actionHint: string;
}

export interface HandoffTicketInput {
  id?: string;
  status?: string;
  costStatus?: string | null;
  noFaultFound?: boolean;
  partApprovedItems?: unknown[];
  voidCheck?: boolean;
  partDiscontinued?: boolean;
  partApprovalPending?: boolean;
  partApproval?: { status?: string } | null;
  manualPendingPart?: boolean;
  manualPendingPartNote?: string | null;
  isCancelled?: boolean;
  isExchange?: boolean;
  agentEmail?: string | null;
  lastHandoffTarget?: HandoffTarget | null;
  lastHandoffByRole?: HandoffActorRole | null;
  lastHandoffByName?: string | null;
  lastHandoffNote?: string | null;
  lastHandoffAt?: unknown;
  handoffUnreadForAdmin?: boolean;
  handoffUnreadForTech?: boolean;
  [key: string]: unknown;
}

const ARCHIVED = ['Closed', 'Cancelled'];
const COST_PENDING = ['Needs Pricing', 'Awaiting Approval', 'Offer Rejected', 'Rejected'];
const TECH_BENCH_ACTIVE = ['In Queue', 'On Check', 'Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan'];

export const isNoRepairOutcome = (t?: HandoffTicketInput | null): boolean =>
  !!(t?.voidCheck || t?.status === 'Void' || t?.partDiscontinued);

// Harga belum beres di status apa pun yang masih jalan (termasuk yang udah siap diambil /
// dikirim) — dipakai buat nahan jalur pintas & memperingatkan sebelum serah terima.
export const isUnpricedTicket = (t?: (HandoffTicketInput & { isCancelled?: boolean; isExchange?: boolean }) | null): boolean =>
  !!t && !t.isCancelled && !t.isExchange && !ARCHIVED.includes(t.status || '') && !isNoRepairOutcome(t)
  && !!t.costStatus && COST_PENDING.includes(t.costStatus);

export const isCostPendingTicket = (t?: HandoffTicketInput | null): boolean => {
  if (!t || ARCHIVED.includes(t.status || '') || isNoRepairOutcome(t)) return false;
  if (['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'].includes(t.status || '')) return true;
  if (t.costStatus && COST_PENDING.includes(t.costStatus)) {
    if (['Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'].includes(t.status || '')) {
      return false;
    }
    return true;
  }
  return false;
};

export const isCostApprovedTicket = (t?: HandoffTicketInput | null): boolean =>
  !!t && t.costStatus === 'Approved' && !t.isCancelled && !isNoRepairOutcome(t) && !ARCHIVED.includes(t.status || '');

export const isTechReadyForRepair = (t?: HandoffTicketInput | null): boolean => {
  if (!t || ARCHIVED.includes(t.status || '') || t.isCancelled) return false;
  if (t.status === 'Approved - Ready to Repair' || t.status === 'In Repair') return true;
  // Biaya ACC aja belum cukup: part-nya harus udah di-ACC gudang (atau "Sparepart Tiba").
  return t.status === 'Waiting Sparepart' && t.costStatus === 'Approved' && !t.partApprovalPending && !!t.partApprovedItems?.length;
};

export const isAdminCompletedReadyTicket = (t?: HandoffTicketInput | null): boolean =>
  t?.status === 'Completed' && !t?.voidCheck && !isCostPendingTicket(t);

export const isTechWaitingAdminTicket = (t?: HandoffTicketInput | null): boolean => {
  if (!t || ARCHIVED.includes(t.status || '')) return false;
  if (['Waiting Pricing', 'Waiting Approval', 'Waiting Cancel'].includes(t.status || '')) return true;
  return t.status === 'Completed' && isCostPendingTicket(t);
};

// Pilihan customer fulfillment (Ready to Pickup / Ready to Ship / Tukar Baru / Arsip & WA Selesai)
// dikelola sepenuhnya oleh After Sales setelah teknisi menyerahkan hasil ke Completed.
export const canTechDirectFinalize = (
  ticket?: HandoffTicketInput | null,
  outcome?: 'REPAIR' | 'NEEDS_PRICING' | 'VOID' | 'PART_DISCONTINUED'
): boolean => {
  void ticket;
  void outcome;
  return false;
};

// Pemicu untuk Ticket Manager (Admin / Front Desk).
export function getAdminHandoff(t?: HandoffTicketInput | null): HandoffInfo {
  const s = t?.status || '';

  if (ARCHIVED.includes(s)) {
    return {
      owner: 'DONE',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: s === 'Cancelled' ? 'Dibatalkan' : 'Diarsipkan',
      badgeTone: 'neutral',
      accentBorder: 'border-l-slate-200',
      actionHint: 'Tiket sudah selesai & masuk arsip.',
    };
  }

  if (t?.isExchange && (s === 'Completed' || s === 'Void')) {
    return {
      owner: 'ADMIN',
      actionNeeded: true,
      justUpdatedFromOther: false,
      badgeLabel: 'Tukar Baru · Serahkan Unit',
      badgeTone: 'emerald',
      accentBorder: 'border-l-emerald-500',
      actionHint: 'Proses serah terima unit pengganti lalu tutup tiket.',
    };
  }

  if (t?.costStatus === 'Offer Rejected' || t?.costStatus === 'Rejected') {
    if (s === 'Cancel Perbaikan') {
      return {
        owner: 'TECH',
        actionNeeded: false,
        justUpdatedFromOther: false,
        badgeLabel: 'Teknisi Copot Part',
        badgeTone: 'amber',
        accentBorder: 'border-l-amber-400',
        actionHint: 'Menunggu teknisi mencopot komponen lalu mengembalikan unit.',
      };
    }
    return {
      owner: 'ADMIN',
      actionNeeded: true,
      justUpdatedFromOther: true,
      badgeLabel: 'Harga Ditolak · Revisi / Batal',
      badgeTone: 'rose',
      accentBorder: 'border-l-rose-500',
      actionHint: 'Pelanggan menolak biaya — negosiasi, ajukan harga baru, atau teruskan Copot Part.',
    };
  }

  if (s === 'Waiting Pricing' || (s === 'Completed' && t?.costStatus === 'Needs Pricing') || (s === 'Waiting Sparepart' && t?.costStatus === 'Needs Pricing')) {
    return {
      owner: 'ADMIN',
      actionNeeded: true,
      justUpdatedFromOther: true,
      badgeLabel: s === 'Waiting Sparepart' ? 'Dari Teknisi · Part & Harga' : 'Dari Teknisi · Ajukan Harga',
      badgeTone: 'violet',
      accentBorder: 'border-l-violet-500',
      actionHint: 'Teknisi sudah kirim diagnosa/kebutuhan part — segera buat penawaran biaya ke pelanggan.',
    };
  }

  if (s === 'Waiting Approval' || (s === 'Completed' && t?.costStatus === 'Awaiting Approval') || (s === 'Waiting Sparepart' && t?.costStatus === 'Awaiting Approval')) {
    return {
      owner: 'CUSTOMER',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Tunggu ACC Pelanggan',
      badgeTone: 'neutral',
      accentBorder: 'border-l-purple-300',
      actionHint: 'Penawaran harga sudah dikirim. Menunggu persetujuan pelanggan di link tracking.',
    };
  }

  if (s === 'Waiting Cancel') {
    return {
      owner: 'ADMIN',
      actionNeeded: true,
      justUpdatedFromOther: false,
      badgeLabel: 'Konfirmasi Pembatalan',
      badgeTone: 'rose',
      accentBorder: 'border-l-rose-400',
      actionHint: 'Tindak lanjuti permintaan pembatalan pelanggan.',
    };
  }

  if (s === 'Void' || (s === 'Completed' && t?.voidCheck)) {
    return {
      owner: 'ADMIN',
      actionNeeded: true,
      justUpdatedFromOther: true,
      badgeLabel: 'Void · Set Ready',
      badgeTone: 'teal',
      accentBorder: 'border-l-slate-400',
      actionHint: 'Pemeriksaan Void tanpa biaya — set Siap Ambil/Kirim dan kabari pelanggan.',
    };
  }

  if (s === 'Void' || (s === 'Completed' && t?.voidCheck)) {
    return {
      owner: 'ADMIN',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Void · Di After Sales',
      badgeTone: 'neutral',
      accentBorder: 'border-l-slate-400',
      actionHint: 'Ditandai Void & diteruskan ke After Sales (Siap Ambil / Kirim / Arsip).',
    };
  }

  if (s === 'Completed') {
    if (t?.partDiscontinued) {
      return {
        owner: 'ADMIN',
        actionNeeded: true,
        justUpdatedFromOther: true,
        badgeLabel: 'Part Discont. · Set Ready',
        badgeTone: 'rose',
        accentBorder: 'border-l-rose-400',
        actionHint: 'Sparepart tidak tersedia — set Siap Ambil/Kirim untuk pengembalian unit.',
      };
    }
    return {
      owner: 'ADMIN',
      actionNeeded: true,
      justUpdatedFromOther: true,
      badgeLabel: t?.costStatus === 'Approved'
        ? (t?.noFaultFound ? 'Unit Aman & ACC · Set Ready' : 'Selesai & ACC · Set Ready')
        : (t?.noFaultFound ? 'Unit Aman · Set Ready' : 'Teknisi Selesai · Set Ready'),
      badgeTone: 'emerald',
      accentBorder: 'border-l-emerald-500',
      actionHint: 'Perbaikan selesai di meja teknisi — set Siap Ambil/Kirim agar WA otomatis terkirim.',
    };
  }

  if (s === 'In Transit to Center') {
    return {
      owner: 'ADMIN',
      actionNeeded: true,
      justUpdatedFromOther: true,
      badgeLabel: 'Dari Cabang · Terima di Pusat',
      badgeTone: 'orange',
      accentBorder: 'border-l-orange-500',
      actionHint: 'Unit sedang dikirim dari cabang — klik Terima di Pusat saat fisik tiba.',
    };
  }

  if (s === 'Ready to Pickup' || s === 'Ready to Ship' || s === 'Cancelled - Pending Payment') {
    return {
      owner: 'ADMIN',
      actionNeeded: true,
      justUpdatedFromOther: false,
      badgeLabel: s === 'Ready to Ship' ? 'Siap Kirim Cabang / Kurir' : 'Siap Ambil di Pusat',
      badgeTone: 'teal',
      accentBorder: 'border-l-teal-500',
      actionHint: s === 'Ready to Ship'
        ? 'Jadwalkan pengiriman ke cabang atau kirim resi kurir ke pelanggan.'
        : 'Tunggu pelanggan ambil & selesaikan pembayaran di kasir.',
    };
  }

  if (s === 'Arrived at Store') {
    return {
      owner: 'BRANCH',
      actionNeeded: true,
      justUpdatedFromOther: false,
      badgeLabel: 'Sudah di Toko · Serah Terima',
      badgeTone: 'teal',
      accentBorder: 'border-l-teal-500',
      actionHint: 'Unit sudah di cabang — proses serah terima & pembayaran saat pelanggan datang.',
    };
  }

  if (s === 'Shipped to Store') {
    return {
      owner: 'BRANCH',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Dalam Kiriman ke Toko',
      badgeTone: 'sky',
      accentBorder: 'border-l-sky-400',
      actionHint: 'Konfirmasi "Sampai Toko" begitu barang tiba di cabang.',
    };
  }

  if (s === 'Shipped to Customer') {
    return {
      owner: 'ADMIN',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Dikirim Kurir · Tutup Tiket',
      badgeTone: 'neutral',
      accentBorder: 'border-l-slate-300',
      actionHint: 'Paket dalam perjalanan ke pelanggan — tutup tiket setelah diterima.',
    };
  }

  if (t?.partApprovalPending && !t?.isCancelled) {
    return {
      owner: 'WAREHOUSE',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: t?.partApproval?.status === 'OUT_OF_STOCK' ? 'Part Stok Kosong (Gudang)' : 'Tunggu ACC Gudang',
      badgeTone: 'amber',
      accentBorder: 'border-l-amber-400',
      actionHint: 'Sparepart yang ditag teknisi menunggu konfirmasi stok dari gudang.',
    };
  }

  if (s === 'Waiting Sparepart' && t?.costStatus === 'Approved' && !t?.partApprovalPending && !isTechReadyForRepair(t)) {
    return {
      owner: 'ADMIN',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Biaya ACC · Tunggu Sparepart',
      badgeTone: 'amber',
      accentBorder: 'border-l-amber-400',
      actionHint: 'Pelanggan sudah setuju biaya. Menunggu sparepart datang, lalu klik "Sparepart Tiba".',
    };
  }

  if ((s === 'Approved - Ready to Repair' || (s === 'Waiting Sparepart' && t?.costStatus === 'Approved')) && !t?.partApprovalPending) {
    return {
      owner: 'TECH',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Biaya ACC · Tunggu Teknisi',
      badgeTone: 'emerald',
      accentBorder: 'border-l-emerald-300',
      actionHint: 'Pelanggan sudah setuju biaya. Bola ada di teknisi untuk mulai/selesaikan perbaikan.',
    };
  }

  if (s === 'Cancel Perbaikan') {
    return {
      owner: 'TECH',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Teknisi Copot Part',
      badgeTone: 'amber',
      accentBorder: 'border-l-amber-400',
      actionHint: 'Menunggu teknisi mengembalikan unit ke kondisi semula.',
    };
  }

  if (['In Queue', 'On Check', 'In Repair', 'Waiting Sparepart'].includes(s)) {
    return {
      owner: 'TECH',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: s === 'In Queue' ? 'Antrean Teknisi' : s === 'On Check' ? 'Dicek Teknisi' : s === 'In Repair' ? 'Dikerjakan Teknisi' : 'Menunggu Part',
      badgeTone: 'sky',
      accentBorder: 'border-l-sky-300',
      actionHint: 'Sedang dalam penanganan tim teknisi.',
    };
  }

  if (s === 'Consultation' || s === 'Awaiting Device') {
    return {
      owner: 'CUSTOMER',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: s === 'Consultation' ? 'Konsultasi Online' : 'Tunggu Unit Masuk',
      badgeTone: 'neutral',
      accentBorder: 'border-l-blue-300',
      actionHint: s === 'Consultation' ? 'Balas chat atau tunggu konfirmasi pengiriman unit.' : 'Klik Terima Unit saat barang sampai di Service Center.',
    };
  }

  return {
    owner: 'ADMIN',
    actionNeeded: false,
    justUpdatedFromOther: false,
    badgeLabel: s || 'Aktif',
    badgeTone: 'neutral',
    accentBorder: 'border-l-slate-200',
    actionHint: 'Buka panel untuk meninjau status terbaru.',
  };
}

// Pemicu untuk Papan Kerja Teknisi.
export function getTechHandoff(t?: HandoffTicketInput | null, myEmail?: string): HandoffInfo {
  const s = t?.status || '';
  const isMine = !!myEmail && t?.agentEmail === myEmail;

  if (ARCHIVED.includes(s)) {
    return {
      owner: 'DONE',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: s === 'Cancelled' ? 'Dibatalkan' : 'Diarsipkan',
      badgeTone: 'neutral',
      accentBorder: 'border-l-slate-200',
      actionHint: 'Tiket sudah ditutup.',
    };
  }

  if (s === 'Cancel Perbaikan') {
    return {
      owner: 'TECH',
      actionNeeded: true,
      justUpdatedFromOther: true,
      badgeLabel: 'Dari Admin · Copot Part',
      badgeTone: 'rose',
      accentBorder: 'border-l-rose-500',
      actionHint: 'Admin/pelanggan membatalkan perbaikan — copot part lalu selesaikan pengembalian unit.',
    };
  }

  if (s === 'Waiting Sparepart' && t?.costStatus === 'Approved' && !t?.partApprovalPending && !isTechReadyForRepair(t)) {
    return {
      owner: 'ADMIN',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Biaya ACC · Tunggu Sparepart',
      badgeTone: 'amber',
      accentBorder: 'border-l-amber-400',
      actionHint: 'Pelanggan sudah setuju biaya. Menunggu sparepart datang, lalu klik "Sparepart Tiba".',
    };
  }

  if (s === 'Approved - Ready to Repair' || (s === 'Waiting Sparepart' && t?.costStatus === 'Approved' && !t?.partApprovalPending)) {
    return {
      owner: 'TECH',
      actionNeeded: true,
      justUpdatedFromOther: true,
      badgeLabel: t?.partApprovalPending
        ? (t?.partApproval?.status === 'OUT_OF_STOCK' ? 'Biaya ACC · Part Kosong' : 'Biaya ACC · Tunggu Gudang')
        : 'Biaya ACC · Siap Repair!',
      badgeTone: t?.partApprovalPending ? 'amber' : 'emerald',
      accentBorder: t?.partApprovalPending ? 'border-l-amber-500' : 'border-l-emerald-500',
      actionHint: t?.partApprovalPending
        ? 'Pelanggan sudah menyetujui biaya — menunggu ACC sparepart dari gudang sebelum Mulai Perbaikan.'
        : 'Pelanggan sudah menyetujui biaya — klik "Proses" lalu Mulai Perbaikan.',
    };
  }

  if (s === 'In Repair') {
    return {
      owner: 'TECH',
      actionNeeded: isMine,
      justUpdatedFromOther: false,
      badgeLabel: isMine ? 'Sedang Anda Kerjakan' : 'Sedang Diperbaiki',
      badgeTone: 'violet',
      accentBorder: 'border-l-violet-500',
      actionHint: 'Jika selesai & lulus QC, klik "Proses" → Selesai untuk lempar ke After Sales.',
    };
  }

  if (s === 'On Check') {
    return {
      owner: 'TECH',
      actionNeeded: isMine,
      justUpdatedFromOther: false,
      badgeLabel: isMine ? 'Sedang Anda Cek' : 'Sedang Dicek',
      badgeTone: 'amber',
      accentBorder: 'border-l-amber-400',
      actionHint: 'Tentukan hasil pengecekan via tombol "Proses" (Lapor Diagnosa / Perbaiki / Part / Tidak Bisa Diperbaiki).',
    };
  }

  if (s === 'In Queue') {
    return {
      owner: 'TECH',
      actionNeeded: true,
      justUpdatedFromOther: false,
      badgeLabel: isMine ? 'Unit Anda · Mulai Cek' : 'Antrean Masuk',
      badgeTone: 'sky',
      accentBorder: 'border-l-sky-500',
      actionHint: isMine ? 'Klik "Proses" untuk memulai pengecekan.' : 'Ambil unit sesuai urutan antrean (FIFO) / prioritas.',
    };
  }

  if (t?.partApprovalPending && !t?.isCancelled) {
    return {
      owner: 'WAREHOUSE',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: t?.partApproval?.status === 'OUT_OF_STOCK' ? 'Part Kosong (Gudang)' : 'Tunggu ACC Gudang',
      badgeTone: 'amber',
      accentBorder: 'border-l-amber-300',
      actionHint: 'Menunggu konfirmasi ketersediaan sparepart dari Warehouse.',
    };
  }

  if (t?.costStatus === 'Offer Rejected' || t?.costStatus === 'Rejected') {
    return {
      owner: 'ADMIN',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Ditolak · Diperiksa Admin',
      badgeTone: 'rose',
      accentBorder: 'border-l-rose-300',
      actionHint: 'Admin sedang menegosiasi harga ulang dengan pelanggan.',
    };
  }

  if (s === 'Waiting Pricing' || (s === 'Completed' && t?.costStatus === 'Needs Pricing') || (s === 'Waiting Sparepart' && t?.costStatus === 'Needs Pricing')) {
    return {
      owner: 'ADMIN',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Dioper Admin · Tunggu Harga',
      badgeTone: 'neutral',
      accentBorder: 'border-l-slate-300',
      actionHint: 'Menunggu Admin mengajukan estimasi harga ke pelanggan.',
    };
  }

  if (s === 'Waiting Approval' || (s === 'Completed' && t?.costStatus === 'Awaiting Approval') || (s === 'Waiting Sparepart' && t?.costStatus === 'Awaiting Approval')) {
    return {
      owner: 'CUSTOMER',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Tunggu ACC Pelanggan',
      badgeTone: 'neutral',
      accentBorder: 'border-l-slate-300',
      actionHint: 'Penawaran sudah dikirim Admin — menunggu persetujuan pelanggan.',
    };
  }

  if (s === 'Void' || (s === 'Completed' && t?.voidCheck)) {
    return {
      owner: 'ADMIN',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: 'Void · Di After Sales',
      badgeTone: 'neutral',
      accentBorder: 'border-l-slate-400',
      actionHint: 'Ditandai Void & diteruskan ke After Sales (Siap Ambil / Kirim / Arsip).',
    };
  }

  if (s === 'Completed') {
    return {
      owner: 'ADMIN',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: isNoRepairOutcome(t) ? 'Selesai (Void/Discont.) · Di After Sales' : 'Selesai Bench · Di After Sales',
      badgeTone: 'teal',
      accentBorder: 'border-l-teal-400',
      actionHint: 'Sudah selesai di teknisi & dilempar ke After Sales (Siap Ambil / Kirim / Arsip).',
    };
  }

  if (s === 'Ready to Pickup' || s === 'Ready to Ship') {
    return {
      owner: 'CUSTOMER',
      actionNeeded: false,
      justUpdatedFromOther: false,
      badgeLabel: s === 'Ready to Ship' ? 'Final · Siap Dikirim' : 'Final · Siap Diambil',
      badgeTone: 'emerald',
      accentBorder: 'border-l-emerald-400',
      actionHint: 'Tiket sudah masuk antrean pickup/kirim pelanggan.',
    };
  }

  return {
    owner: 'TECH',
    actionNeeded: TECH_BENCH_ACTIVE.includes(s) && isMine,
    justUpdatedFromOther: false,
    badgeLabel: s || 'Aktif',
    badgeTone: 'neutral',
    accentBorder: 'border-l-slate-200',
    actionHint: 'Buka "Proses" untuk melihat rincian tiket.',
  };
}

/**
 * Field notifikasi lintas-tim ("baru dioper oleh Teknisi / After Sales / Pelanggan / Gudang")
 * sehingga tim penerima langsung tahu tiket mana yang baru berubah.
 */
export function buildHandoffSignal(params: {
  target: HandoffTarget;
  byRole: HandoffActorRole;
  byName: string;
  note: string;
  timestampValue: unknown;
}): Record<string, unknown> {
  return {
    lastHandoffTarget: params.target,
    lastHandoffByRole: params.byRole,
    lastHandoffByName: params.byName || 'Sistem',
    lastHandoffNote: params.note,
    lastHandoffAt: params.timestampValue,
    handoffUnreadForAdmin: params.target === 'ADMIN',
    handoffUnreadForTech: params.target === 'TECH',
  };
}

export function clearHandoffUnreadFor(role: HandoffTarget): Record<string, boolean> {
  return role === 'ADMIN' ? { handoffUnreadForAdmin: false } : { handoffUnreadForTech: false };
}

export function isUnreadHandoffFor(t: HandoffTicketInput | null | undefined, audience: HandoffTarget): boolean {
  if (!t || ARCHIVED.includes(t.status || '')) return false;
  return audience === 'ADMIN' ? !!t.handoffUnreadForAdmin : !!t.handoffUnreadForTech;
}

export function handoffTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().getTime();
  }
  const d = new Date(ts as string | number | Date);
  const ms = d.getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

export function formatHandoffAgo(ts: unknown): string {
  const ms = handoffTimestampMs(ts);
  if (!ms) return '';
  const diffMins = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (diffMins < 1) return 'Baru saja';
  if (diffMins < 60) return `${diffMins} mnt lalu`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs} jam lalu`;
  return `${Math.floor(diffHrs / 24)} hari lalu`;
}

export function handoffToneClass(tone: HandoffTone): string {
  return tone === 'violet' ? 'bg-violet-100 text-violet-800'
    : tone === 'emerald' ? 'bg-emerald-100 text-emerald-800'
    : tone === 'rose' ? 'bg-rose-100 text-rose-800'
    : tone === 'amber' ? 'bg-amber-100 text-amber-800'
    : tone === 'teal' ? 'bg-teal-100 text-teal-800'
    : tone === 'orange' ? 'bg-orange-100 text-orange-800'
    : tone === 'sky' ? 'bg-sky-100 text-sky-800'
    : 'bg-gray-100 text-gray-700';
}

export function handoffPillOutlineClass(tone: HandoffTone): string {
  return tone === 'violet' ? 'bg-violet-50 text-violet-800 border-violet-200'
    : tone === 'emerald' ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
    : tone === 'rose' ? 'bg-rose-50 text-rose-700 border-rose-200'
    : tone === 'teal' ? 'bg-teal-50 text-teal-800 border-teal-200'
    : tone === 'orange' ? 'bg-orange-50 text-orange-800 border-orange-200'
    : tone === 'amber' ? 'bg-amber-50 text-amber-800 border-amber-200'
    : tone === 'sky' ? 'bg-sky-50 text-sky-700 border-sky-200'
    : 'bg-gray-100 text-gray-600 border-gray-200';
}
