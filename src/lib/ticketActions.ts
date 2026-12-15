import { canRestoreCancel, outstandingCancelFee } from '@/lib/ticketCancel';
import { readyAutoMessage } from '@/lib/ticketReady';
import { isUnpricedTicket } from '@/lib/ticketHandoff';
import { unclaimedPolicyShort } from '@/lib/unclaimedPolicy';

// Daftar aksi Front Desk per kondisi tiket. Kartu Kanban & panel Info & Aksi sama-sama
// baca dari sini, jadi tombol yang muncul dan efeknya selalu sama di semua tempat.
// Sengaja tanpa UI & Firestore: eksekusinya ada di useTicketActions, tes di
// scripts/stress-service-flow.ts.

export type TicketActionIconName =
  | 'check' | 'send' | 'package' | 'dollar' | 'message' | 'ban' | 'archive' | 'undo' | 'pencil' | 'calendar' | 'x';

export type TicketActionEffect =
  | { kind: 'status'; action: string; title: string; message: string; autoMessage: string; silent?: boolean; extraFields?: Record<string, any> }
  | { kind: 'handover' }
  | { kind: 'shipping' }
  | { kind: 'confirmShipment' }
  | { kind: 'cost' }
  | { kind: 'retractCost' }
  | { kind: 'cancel'; fee: string }
  | { kind: 'exchange'; fromCostApproval?: boolean }
  | { kind: 'finishExchange' }
  | { kind: 'void' }
  | { kind: 'restore' }
  | { kind: 'unclaimed' }
  | { kind: 'batchArrival' }
  | { kind: 'chat' };

export interface TicketAction {
  id: string;
  label: string;
  sublabel?: string;
  icon: TicketActionIconName;
  variant?: 'danger' | 'warning' | 'accent';
  effect: TicketActionEffect;
}

export interface TicketFlowActions {
  primary: TicketAction | null;
  secondary: TicketAction[];
}

export interface TicketActionContext {
  storeName?: string;
  // Mode Frontliner di Kanban: cuma alur serah terima & pengiriman di toko.
  readOnly?: boolean;
  // Penerimaan batch cuma ada di Kanban (butuh daftar semua tiket).
  canBatchArrival?: boolean;
  // Tiket berasal dari cabang toko (bukan Service Center): setelah selesai, jalur utamanya
  // dikirim balik ke toko asal, bukan diambil di pusat.
  fromBranch?: boolean;
}

const FRONTLINER_ACTION_IDS = new Set(['handover', 'shipping', 'confirm-shipment', 'arrived-at-store']);

const COST_PENDING = ['Needs Pricing', 'Awaiting Approval', 'Offer Rejected'];
const FINAL_STAGE = ['Cancel Perbaikan', 'Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer'];

export const canExchangeTicket = (t: any): boolean => !!(t?.isWarranty || t?.isPriority || t?.warrantyStatus === 'Approved');

export const isZeroCostTicket = (t: any): boolean =>
  t?.isCancelled ? outstandingCancelFee(t) === 0 : !!(t?.voidCheck || t?.status === 'Void' || t?.partDiscontinued || (!t?.totalCost && !t?.repairCost && !t?.cost));

export const isCostStageTicket = (t: any): boolean =>
  !t?.voidCheck &&
  t?.status !== 'Void' &&
  !t?.partDiscontinued &&
  !FINAL_STAGE.includes(t?.status) &&
  (COST_PENDING.includes(t?.costStatus) || ['Waiting Pricing', 'Waiting Approval'].includes(t?.status));

const handover = (t: any): TicketAction => {
  const fee = outstandingCancelFee(t);
  const paidOnline = !!t?.paymentConfirmed && !isZeroCostTicket(t);
  return {
    id: 'handover', icon: 'check',
    label: isZeroCostTicket(t) ? 'Serah Terima' : paidOnline ? 'Serah Terima (Lunas)' : 'Ambil & Bayar',
    ...(t?.isCancelled && fee > 0 ? { sublabel: `Cancel fee Rp ${fee.toLocaleString('id-ID')}` } : {}),
    ...(paidOnline && !t?.isCancelled ? { sublabel: `Sudah lunas via ${t.paymentMethod || 'DOKU'}` } : {}),
    ...(isUnpricedTicket(t) ? { sublabel: 'Harga servis belum diisi' } : {}),
    effect: { kind: 'handover' },
  };
};
const shipping = (label: string, sublabel: string): TicketAction => ({ id: 'shipping', label, sublabel, icon: 'package', effect: { kind: 'shipping' } });
const costEditor = (label: string, sublabel?: string): TicketAction => ({ id: 'cost', label, sublabel, icon: 'dollar', effect: { kind: 'cost' } });
const openChat = (label: string): TicketAction => ({ id: 'chat', label, icon: 'message', effect: { kind: 'chat' } });
const cancelService = (fee = '0'): TicketAction => ({
  id: 'cancel', label: 'Tarik / Batalkan Servis', sublabel: 'Batalkan dan kembalikan unit', icon: 'ban', variant: 'danger', effect: { kind: 'cancel', fee },
});
const finishExchange: TicketAction = { id: 'finish-exchange', label: 'Selesai (Arsip)', sublabel: 'Unit tukar baru sudah diserahkan', icon: 'package', effect: { kind: 'finishExchange' } };
const exchange: TicketAction = {
  id: 'exchange', label: 'Proses Tukar Baru', sublabel: 'Penggantian unit baru (klaim garansi / prioritas)', icon: 'undo', variant: 'warning', effect: { kind: 'exchange' },
};
const markVoidAction: TicketAction = {
  id: 'mark-void',
  label: 'Tandai Void',
  sublabel: 'Tutup pemeriksaan tanpa perbaikan (pindah ke kolom Void)',
  icon: 'ban',
  variant: 'warning',
  effect: { kind: 'void' },
};
const backToCompleted = (from: string, isVoid?: boolean): TicketAction => ({
  id: 'back-to-completed',
  label: isVoid ? 'Kembali ke Void' : 'Kembali ke Selesai Service',
  sublabel: `Batalkan status ${from}`,
  icon: 'x',
  variant: 'warning',
  effect: {
    kind: 'status',
    action: isVoid ? 'Void' : 'Completed',
    title: 'Batalkan Status',
    message: isVoid
      ? `Batal status ${from}? Tiket kembali ke kolom Void.`
      : `Batal status ${from}? Tiket kembali ke Selesai Service.`,
    autoMessage: '',
  },
});
const toConsultation: TicketAction = {
  id: 'back-to-consultation', label: 'Mundur ke Konsultasi', icon: 'undo', variant: 'warning',
  effect: { kind: 'status', action: 'Consultation', title: 'Mundur ke Konsultasi', message: 'Kembalikan ke tahap Konsultasi?', autoMessage: '⏪ Status dikembalikan ke konsultasi awal.' },
};

function buildActions(t: any, ctx: TicketActionContext): TicketFlowActions {
  const storeName = ctx.storeName || '';
  const isInternal = t?.ticketType === 'INTERNAL_STOCK_REPAIR';
  const secondary: TicketAction[] = [];
  const canCancel = !isInternal && !t?.isCancelled;

  if (['Closed', 'Cancelled'].includes(t?.status)) {
    if (canRestoreCancel(t)) return { primary: { id: 'restore', label: 'Pulihkan Tiket', sublabel: 'Batalkan pembatalan servis', icon: 'undo', effect: { kind: 'restore' } }, secondary };
    // Walk-In / stok internal nggak pernah lewat Konsultasi — unitnya udah di tangan kita.
    const skipConsultation = isInternal || t?.origin === 'walk_in';
    return {
      primary: {
        id: 'reopen', label: 'Buka Kembali Tiket', icon: 'undo',
        effect: {
          kind: 'status', action: skipConsultation ? 'In Queue' : 'Consultation', title: 'Buka Kembali Tiket',
          message: `Tiket ini sudah diarsipkan. Aktifkan kembali ke tahap ${skipConsultation ? 'Antrean Teknisi' : 'Konsultasi'}?`,
          autoMessage: skipConsultation ? '🔄 Tiket ini dibuka kembali dan masuk kembali ke antrean pengecekan teknisi.' : '🔄 Tiket ini dibuka kembali dan akan diproses ulang.',
        },
      },
      secondary,
    };
  }

  if (t?.status === 'Consultation') {
    return {
      primary: {
        id: 'issue-ticket', label: 'Terbitkan Tiket', icon: 'package',
        effect: { kind: 'status', action: 'Awaiting Device', title: 'Terbitkan Tiket', message: 'Terbitkan tiket dan minta pelanggan mengirim perangkat?', autoMessage: '🛎️ Tiket diterbitkan. Silakan bawa perangkat ke Service Center, atau jika dikirim via kurir, tulis ID TIKET INI di luar paket.' },
      },
      secondary: [
        {
          id: 'finish-consultation', label: 'Selesai Konsultasi', sublabel: 'Tiket diarsipkan', icon: 'check',
          effect: { kind: 'status', action: 'Closed', title: 'Selesai Konsultasi', message: 'Tandai konsultasi ini selesai? Tiket akan diarsipkan.', autoMessage: '✅ Sesi konsultasi telah selesai. Terima kasih telah menghubungi kami!' },
        },
        ...(canCancel ? [cancelService()] : []),
      ],
    };
  }

  if (t?.status === 'Awaiting Device') {
    if (t?.origin === 'walk_in') {
      // Walk-in dari cabang wajib dikirim internal dulu biar unitnya tetap ketrack.
      return {
        primary: {
          id: 'send-to-center', label: 'Kirim ke Pusat', icon: 'send',
          effect: { kind: 'status', action: 'In Transit to Center', title: 'Kirim ke Service Center', message: 'Kirim unit ini secara internal ke Service Center Pusat?', autoMessage: '🚚 Perangkat Anda sedang dalam proses pengiriman internal menuju Service Center Pusat kami.' },
        },
        secondary: [
          {
            id: 'receive-direct', label: 'Terima Langsung di Pusat', sublabel: 'Bypass transit jika barang sudah di pusat', icon: 'package',
            effect: { kind: 'status', action: 'In Queue', title: 'Terima Unit', message: 'Konfirmasi unit langsung diterima di Service Center Pusat?', autoMessage: `📦 Perangkat (${t.productName}) sudah berada di Service Center Pusat dan masuk antrean teknisi.` },
          },
          toConsultation,
          ...(canCancel ? [cancelService()] : []),
        ],
      };
    }
    return {
      primary: {
        id: 'receive-unit', label: 'Terima Unit', icon: 'package',
        effect: { kind: 'status', action: 'In Queue', title: 'Terima Unit', message: 'Terima unit & teruskan ke antrean teknisi?', autoMessage: `📦 Halo ${t.userName || 'Pelanggan'}! Perangkat Anda (${t.productName}) telah diterima di Service Center Pusat dan saat ini berada di Area Service (menunggu antrean pengecekan teknisi).` },
      },
      secondary: [toConsultation, ...(canCancel ? [cancelService()] : [])],
    };
  }

  if (t?.status === 'In Transit to Center') {
    return {
      primary: {
        id: 'receive-at-center', label: 'Terima di Pusat', icon: 'package',
        effect: { kind: 'status', action: 'In Queue', title: 'Terima di Service Center', message: 'Konfirmasi unit sudah diterima di Service Center Pusat dan masuk ke antrean teknisi?', autoMessage: `📦 Halo ${t.userName || 'Pelanggan'}! Perangkat Anda (${t.productName}) telah tiba di Service Center Pusat dan saat ini berada di Area Service (menunggu antrean pengecekan teknisi). Kami akan segera mengabarkan perkembangan diagnosanya!` },
      },
      secondary: ctx.canBatchArrival
        ? [{ id: 'batch-arrival', label: 'Penerimaan Batch (Multi-Unit)', sublabel: 'Checklist kedatangan multi paket cabang', icon: 'package', effect: { kind: 'batchArrival' } }]
        : [],
    };
  }

  // Harga lagi jalan: diajukan → ACC / tolak. Berlaku juga buat unit yang udah Completed
  // tapi masih nunggu harga, jadi Set Ready baru muncul setelah harganya beres.
  if (isCostStageTicket(t)) {
    const cancelAction = canCancel ? [cancelService()] : [];
    const exchangeFromCost: TicketAction[] = canExchangeTicket(t) && !t?.isExchange
      ? [{ id: 'exchange-from-cost', label: 'Proses Tukar Baru', sublabel: 'Ganti unit baru (garansi) — penawaran biaya dibatalkan', icon: 'undo', variant: 'warning', effect: { kind: 'exchange', fromCostApproval: true } }]
      : [];
    if (t?.costStatus === 'Offer Rejected') {
      return {
        // Bola ada di tangan kita: pelanggan sudah menolak, jadi langkah berikutnya revisi harga (atau copot part).
        // Chat tetap lewat pill di kartu / panel tiket.
        primary: costEditor('Revisi Harga', 'Buat penawaran diskon / estimasi baru'),
        secondary: [
          openChat('Chat Pelanggan'),
          // Unit normal saat dicek (NO_FAULT) tidak memakai part — jika penawaran biaya cek ditolak, jangan lempar ke teknisi untuk copot part.
          ...(t?.noFaultFound ? [] : [{
            id: 'cancel-to-tech', label: 'Copot Part (Fix Batal)', sublabel: 'Kirim ke teknisi untuk copot komponen baru', icon: 'ban' as const, variant: 'danger' as const,
            effect: {
              kind: 'status' as const, action: 'Cancel Perbaikan', title: 'Lempar ke Teknisi', message: 'Fix batal perbaikan? Tiket dialihkan ke teknisi untuk mencopot sparepart dan mengembalikan unit ke kondisi awal.',
              autoMessage: '⚠️ Penawaran biaya tidak disetujui pelanggan. Tiket dialihkan ke teknisi untuk pembatalan perbaikan & pencopotan sparepart.',
              extraFields: { cancelReason: 'Pelanggan menolak penawaran biaya' },
            },
          }]),
          ...exchangeFromCost,
          ...cancelAction,
        ],
      };
    }
    if (t?.costStatus === 'Awaiting Approval' || t?.status === 'Waiting Approval') {
      return {
        // Menunggu keputusan pelanggan: langkah Front Desk adalah menindaklanjuti lewat chat.
        primary: openChat('Chat Pelanggan'),
        secondary: [
          costEditor('Revisi Penawaran Biaya', 'Ubah biaya perbaikan yang diajukan'),
          { id: 'retract-cost', label: 'Tarik Pengajuan Harga', sublabel: 'Salah harga — ajukan ulang', icon: 'undo', variant: 'warning', effect: { kind: 'retractCost' } },
          ...exchangeFromCost,
          ...cancelAction,
        ],
      };
    }
    return { primary: costEditor('Ajukan Harga'), secondary: [...exchangeFromCost, ...cancelAction] };
  }

  if (t?.status === 'Waiting Sparepart') {
    return {
      primary: {
        id: 'sparepart-arrived', label: 'Sparepart Tiba', icon: 'package',
        effect: { kind: 'status', action: 'Approved - Ready to Repair', title: 'Sparepart Tiba', message: 'Sparepart fisik sudah tiba di service center? Tiket kembali ke antrean perbaikan teknisi.', autoMessage: '📦 Sparepart telah tiba di Service Center. Tiket dialihkan kembali ke antrean perbaikan teknisi.' },
      },
      secondary: [costEditor('Edit Biaya Perbaikan'), ...(canCancel ? [cancelService()] : [])],
    };
  }

  if (t?.status === 'Completed' || t?.status === 'Void') {
    if (t?.isExchange) return { primary: finishExchange, secondary };
    const pickup: TicketAction = {
      id: 'ready-pickup', label: 'Siap Diambil', sublabel: 'Pelanggan ambil di Service Center', icon: 'check',
      effect: { kind: 'status', action: 'Ready to Pickup', title: 'Siap Diambil', message: 'Tandai barang siap diambil?', autoMessage: readyAutoMessage(t, false, storeName) },
    };
    const ship: TicketAction = {
      id: 'ready-ship', label: 'Kirim ke Toko Asal', sublabel: `Kirim unit balik ke cabang ${storeName || 'asal'}`, icon: 'send',
      effect: { kind: 'status', action: 'Ready to Ship', title: 'Kirim ke Toko Asal', message: `Tandai barang siap dikirim ke toko asal${storeName ? ` (${storeName})` : ''}?`, autoMessage: readyAutoMessage(t, true, storeName) },
    };
    return {
      primary: ctx.fromBranch ? ship : pickup,
      secondary: [
        ctx.fromBranch ? pickup : ship,
        ...(canExchangeTicket(t) ? [exchange] : []),
        {
          id: 'archive', label: 'Arsipkan Tiket', sublabel: 'Selesaikan dan simpan ke arsip', icon: 'archive',
          effect: { kind: 'status', action: 'Closed', title: 'Arsipkan Tiket', message: 'Tutup dan arsipkan tiket ini?', autoMessage: '✅ Tiket telah diselesaikan dan diarsipkan.' },
        },
      ],
    };
  }

  if (t?.status === 'Ready to Ship') {
    if (t?.isExchange) return { primary: finishExchange, secondary };
    if (t?.scheduledShipDate) {
      return {
        primary: { id: 'confirm-shipment', label: 'Kirim Sekarang', sublabel: `Ke ${t.scheduledShipStore || storeName || 'cabang tujuan'}`, icon: 'send', effect: { kind: 'confirmShipment' } },
        secondary: [
          { ...shipping('Ubah Jadwal Kirim', 'Pilih tanggal atau kurir lain'), icon: 'calendar' },
          {
            id: 'ship-to-store', label: 'Kirim Langsung ke Toko', icon: 'send',
            effect: { kind: 'status', action: 'Shipped to Store', title: 'Kirim ke Toko Asal', message: 'Konfirmasi kirim unit ini ke toko asal?', autoMessage: '🚚 Perangkat Anda sudah dikirimkan ke toko asal. Silakan ambil sesuai konfirmasi dari toko.' },
          },
          ...(canExchangeTicket(t) ? [exchange] : []),
          ...(!t?.isCancelled ? [backToCompleted('Ready to Ship', Boolean(t?.voidCheck || t?.status === 'Void'))] : []),
        ],
      };
    }
    return {
      primary: {
        id: 'ship-to-store', label: 'Kirim ke Toko', icon: 'send',
        effect: { kind: 'status', action: 'Shipped to Store', title: 'Kirim ke Toko Asal', message: 'Konfirmasi kirim unit ini ke toko asal?', autoMessage: '🚚 Perangkat Anda sudah dikirimkan ke toko asal. Silakan ambil sesuai konfirmasi dari toko.' },
      },
      secondary: [
        shipping('Jadwalkan Kirim / Kurir', 'Jadwal kirim cabang atau resi ekspedisi'),
        ...(canExchangeTicket(t) ? [exchange] : []),
        ...(!t?.isCancelled ? [backToCompleted('Ready to Ship', Boolean(t?.voidCheck || t?.status === 'Void'))] : []),
      ],
    };
  }

  if (t?.status === 'Ready to Pickup') {
    if (t?.isExchange) return { primary: finishExchange, secondary };
    if (t?.unclaimedOverdue) {
      secondary.push({ id: 'unclaimed', label: 'Catat Penyelesaian Unit', sublabel: 'Melewati batas pengambilan', icon: 'archive', variant: 'danger', effect: { kind: 'unclaimed' } });
    }
    if (t?.scheduledShipDate) {
      return {
        primary: { id: 'confirm-shipment', label: 'Kirim Sekarang', sublabel: `Ke ${t.scheduledShipStore || 'cabang tujuan'}`, icon: 'send', effect: { kind: 'confirmShipment' } },
        secondary: [
          { ...shipping('Ubah Jadwal Kirim', 'Pilih tanggal atau kurir lain'), icon: 'calendar' },
          { ...handover(t), label: 'Ambil di Tempat', sublabel: 'Bypass jadwal & serah terima sekarang' },
          ...secondary,
        ],
      };
    }
    return {
      primary: handover(t),
      secondary: [
        shipping('Kirim Kurir / Jadwalkan', 'Kirim ekspedisi ke alamat customer atau jadwal ke toko'),
        {
          id: 'ready-ship', label: 'Kirim ke Toko Asal', sublabel: `Pindah ke kolom Kirim ke Cabang (${storeName || 'asal'})`, icon: 'send',
          effect: {
            kind: 'status', action: 'Ready to Ship', title: 'Kirim ke Toko Asal', message: `Tandai barang siap dikirim ke toko asal${storeName ? ` (${storeName})` : ''}?`,
            autoMessage: t?.isCancelled ? `🚚 Unit Anda sedang dikemas untuk dikirim kembali ke ${storeName || 'toko asal Anda'}.` : readyAutoMessage(t, true, storeName),
          },
        },
        ...(canExchangeTicket(t) ? [exchange] : []),
        ...(!t?.isCancelled ? [backToCompleted('Ready to Pickup', Boolean(t?.voidCheck || t?.status === 'Void'))] : []),
        ...secondary,
      ],
    };
  }

  if (t?.status === 'Shipped to Store') {
    return {
      primary: {
        id: 'arrived-at-store', label: 'Sampai Toko', icon: 'check',
        effect: {
          kind: 'status', action: 'Arrived at Store', title: 'Tiba di Toko', message: 'Konfirmasi perangkat sudah tiba secara fisik di toko?',
          autoMessage: arrivedAtStoreMessage(t),
        },
      },
      secondary: [{ ...handover(t), label: 'Langsung Ambil & Bayar', sublabel: 'Proses pembayaran kasir di toko' }],
    };
  }

  if (t?.status === 'Arrived at Store') {
    return { primary: handover(t), secondary: [shipping('Jadwalkan Kurir', 'Atur pengiriman kurir ke customer')] };
  }

  if (t?.status === 'Shipped to Customer') {
    const needsPayConfirm = !isZeroCostTicket(t) && !t?.paymentConfirmed && t?.paymentStatus !== 'PAID';
    return {
      primary: {
        id: 'close-shipped', label: 'Tutup Tiket', icon: 'archive',
        effect: { kind: 'status', action: 'Closed', title: 'Tutup Tiket', message: 'Tutup tiket pengiriman ini?', autoMessage: '✅ Perbaikan selesai dan tiket pengiriman telah ditutup. Terima kasih!' },
      },
      secondary: [
        ...(needsPayConfirm ? [{ ...handover(t), label: 'Catat Pelunasan & Tutup', sublabel: 'Verifikasi bayar + bukti sebelum arsip' }] : []),
        ...secondary,
      ],
    };
  }

  // Unit lagi di area teknisi (In Queue, On Check, Approved, In Repair) atau statusnya
  // nggak dikenal: Front Desk nggak punya langkah alur, tapi tetap bisa batal & edit biaya.
  if (['In Queue', 'On Check', 'Approved - Ready to Repair', 'In Repair'].includes(t?.status)) {
    secondary.push(costEditor('Edit Biaya Perbaikan'));
  }
  if (canCancel && t?.status !== 'Cancel Perbaikan') secondary.push(cancelService());
  return { primary: null, secondary };
}

/** Pesan chat pelanggan saat unit tiba di toko — dipakai Ticket Manager & Meja Toko. */
export const arrivedAtStoreMessage = (t: Parameters<typeof isZeroCostTicket>[0]) =>
  `${isUnpricedTicket(t) ? '📦 Perangkat Anda sudah tiba di toko. Silakan datang untuk mengambil unit Anda.' : isZeroCostTicket(t) ? '📦 Perangkat Anda sudah tiba di toko. Silakan datang untuk mengambil unit Anda (tidak ada biaya).' : '📦 Perangkat Anda sudah tiba di toko. Silakan datang untuk mengambil & menyelesaikan pembayaran di kasir.'} Ketentuan: ${unclaimedPolicyShort()}`;

export function getTicketFlowActions(t: any, ctx: TicketActionContext = {}): TicketFlowActions {
  const built = buildActions(t, ctx);
  const canVoid =
    !!t &&
    ['In Transit to Center', 'In Queue', 'On Check', 'Waiting Pricing', 'Waiting Sparepart', 'Waiting Approval', 'Approved - Ready to Repair', 'In Repair', 'Cancel Perbaikan', 'Completed'].includes(t.status) &&
    !t.isCancelled &&
    !t.isExchange &&
    !t.voidCheck;
  // Unit udah siap / dikirim tapi harganya kelewat: tetap bisa diisi dari sini.
  const missedPrice = !!t && t.status !== 'Cancel Perbaikan' && FINAL_STAGE.includes(t.status) && isUnpricedTicket(t);
  const withPrice = missedPrice ? [costEditor('Isi Biaya Perbaikan', 'Harga belum diisi'), ...built.secondary] : built.secondary;
  const baseSecondary = canVoid ? [...withPrice, markVoidAction] : withPrice;
  // Tiket batal yang masih proses pengembalian unit: serah terima tetap jalan, pulihkan
  // jadi opsi tambahan (dulu di Chat Room malah nutup semua tombol lain).
  const secondary = t && !['Closed', 'Cancelled'].includes(t.status) && canRestoreCancel(t)
    ? [...baseSecondary, { id: 'restore', label: 'Pulihkan Tiket', sublabel: 'Batalkan pembatalan servis', icon: 'undo' as const, effect: { kind: 'restore' as const } }]
    : baseSecondary;
  if (!ctx.readOnly) return { primary: built.primary, secondary };

  const allowed = (a: TicketAction) => FRONTLINER_ACTION_IDS.has(a.id);
  return {
    primary: built.primary && allowed(built.primary) ? built.primary : null,
    secondary: secondary.filter(allowed),
  };
}
