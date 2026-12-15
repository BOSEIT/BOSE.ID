/**
 * Stress test alur tiket servis: batal, tolak harga, deal, garansi on/off, pulihkan,
 * serah terima — dalam urutan acak. Yang dites adalah FUNGSI ASLI yang dipakai UI
 * (lib/ticketCost, lib/ticketCancel, lib/serviceBilling), bukan salinan.
 *
 *   npx tsx scripts/stress-service-flow.ts            (default 20.000 skenario acak)
 *   npx tsx scripts/stress-service-flow.ts 100000
 *
 * Tiap langkah dicek: invoice konsisten (jumlah baris - diskon = total), invoice ngikutin
 * kondisi TERAKHIR (bukan riwayat batal), nominal tersimpan = nominal invoice, garansi
 * sinkron sama item gratis, status nggak mundur, dan pulihkan balik ke status asal.
 */
import { buildServiceInvoice, billedRepairAmount, isCancelledTicket } from '../src/lib/serviceBilling';
import { costProposalFields, costDirectSaveFields, costRetractFields, customerDecisionFields, POST_REPAIR_STATUSES } from '../src/lib/ticketCost';
import { transitionBlockReason } from '../src/lib/ticketTransitionFields';
import { getTicketFlowActions } from '../src/lib/ticketActions';
import { isTechReadyForRepair } from '../src/lib/ticketHandoff';
import {
  cancelReturnFields, cancelFlagsForTransition, preCancelSnapshot, restoreFields, returnStatusFor,
  isUnitWithUs, isOnTechBench, outstandingCancelFee, type RestoreTarget,
} from '../src/lib/ticketCancel';

// ─── Simulasi Firestore updateDoc ─────────────────────────────────────────────────
const NOW = { toDate: () => new Date('2026-09-25T10:00:00Z') };
function applyUpdate(t: any, fields: Record<string, any>) {
  for (const [k, v] of Object.entries(fields)) {
    const method = v && typeof v === 'object' ? (v as any)._methodName : undefined;
    if (method === 'serverTimestamp') t[k] = NOW;
    else if (method === 'increment') t[k] = (Number(t[k]) || 0) + Number((v as any)._operand ?? 0);
    else t[k] = v;
  }
}

// ─── RNG deterministik (biar kegagalan bisa diulang pakai seed yang sama) ──────────
let seed = 1;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];

const CATALOG = [
  { name: 'PCB ASSY MAIN, 8CH, SVCE', price: 7000000, productId: '797349-001S', coaCode: '1.04.06' },
  { name: 'Service Charge', price: 500000, productId: '', coaCode: '4.01.02' },
  { name: 'Speaker Driver', price: '350000', productId: 'SPK-01', coaCode: '1.04.06' }, // harga string (pengajuan harga nyimpen string)
  { name: 'Jasa Cek', price: 0, productId: '', coaCode: '4.01.02' },
];
function randomItems(): any[] {
  const n = 1 + Math.floor(rand() * 3);
  const items: any[] = [];
  for (let i = 0; i < n; i++) {
    const c = pick(CATALOG);
    const isFree = Number(c.price) === 0 ? true : rand() < 0.35;
    items.push({ ...c, quantity: pick([1, 1, 2, '3']), isFree, isApproved: false });
  }
  return items;
}
const randomDiscount = () => pick([0, 0, 0, 100000, 250000, 99999999]);

// Oracle independen — dihitung sendiri, BUKAN pakai computeCharges.
function expectedTotal(items: any[], discount: any) {
  let sum = 0;
  for (const it of items) if (!it.isFree) sum += (Number(it.price) || 0) * Math.max(1, parseInt(String(it.quantity ?? 1), 10) || 1);
  const d = Math.min(Math.max(0, Number(discount) || 0), sum);
  return sum - d;
}

// ─── Aksi — tiap aksi = field yang ditulis handler UI aslinya ──────────────────────
type Ctx = { t: any; shadow: Shadow; log: string[] };
type Shadow = { statusBeforeCancel: string | null; agreed: number | null; repaired: boolean };
type Action = { name: string; when: (t: any) => boolean; run: (c: Ctx) => void };

const notCancelled = (t: any) => !isCancelledTicket(t);
const open = (t: any) => !['Closed', 'Cancelled'].includes(t.status);
const BENCH = ['In Queue', 'On Check', 'Approved - Ready to Repair', 'In Repair'];

function recordCancel(c: Ctx) {
  if (notCancelled(c.t)) c.shadow.statusBeforeCancel = c.t.status;
}

const ACTIONS: Action[] = [
  { name: 'terima unit → antrean', when: t => ['Consultation', 'Awaiting Device'].includes(t.status),
    run: c => applyUpdate(c.t, { status: 'In Queue', techQueuedAt: NOW }) },
  { name: 'teknisi selesai perbaikan', when: t => BENCH.includes(t.status) && notCancelled(t),
    run: c => { applyUpdate(c.t, { status: 'Completed', completedAt: NOW }); c.shadow.repaired = true; } },
  { name: 'tandai Void', when: t => BENCH.includes(t.status) && notCancelled(t),
    run: c => {
      applyUpdate(c.t, {
        status: 'Void', voidCheck: true, partDiscontinued: false, noFaultFound: false,
        costDetails: [], costDiscount: 0, totalCost: 0, repairCost: 0, costStatus: null, completedAt: NOW,
      });
      c.shadow.agreed = 0;
    } },
  { name: 'teknisi minta harga', when: t => ['In Queue', 'On Check'].includes(t.status),
    run: c => applyUpdate(c.t, { status: 'Waiting Pricing', costStatus: 'Needs Pricing' }) },
  { name: 'admin ajukan harga', when: t => notCancelled(t) && open(t),
    run: c => { const items = randomItems(); applyUpdate(c.t, costProposalFields(c.t, items, randomDiscount())); } },
  { name: 'admin simpan biaya langsung', when: () => true,
    run: c => {
      const items = randomItems();
      applyUpdate(c.t, costDirectSaveFields(c.t, items, randomDiscount()));
      c.shadow.agreed = billedRepairAmount({ ...c.t, isCancelled: false, status: 'Completed' });
    } },
  { name: 'edit biaya (detail tiket)', when: t => (t.costDetails || []).length > 0,
    run: c => {
      const items = c.t.costDetails.map((i: any) => ({ ...i, isFree: rand() < 0.5 }));
      applyUpdate(c.t, costDirectSaveFields(c.t, items, c.t.costDiscount));
      c.shadow.agreed = billedRepairAmount({ ...c.t, isCancelled: false, status: 'Completed' });
    } },
  { name: 'pelanggan SETUJU harga', when: t => t.costStatus === 'Awaiting Approval' && notCancelled(t),
    run: c => { applyUpdate(c.t, customerDecisionFields(c.t, true)); c.shadow.agreed = billedRepairAmount(c.t); } },
  { name: 'pelanggan TOLAK harga', when: t => t.costStatus === 'Awaiting Approval' && notCancelled(t),
    run: c => applyUpdate(c.t, { ...customerDecisionFields(c.t, false), customerRejectedCostAt: NOW }) },
  // Toggle Prioritas/Garansi cuma buat mendahulukan antrean — nggak boleh nyentuh biaya.
  { name: 'toggle garansi', when: () => true,
    run: c => { const next = !c.t.isPriority; applyUpdate(c.t, { isPriority: next, isWarranty: next }); c.log.push(`   (prioritas/garansi → ${next ? 'ON' : 'OFF'})`); } },
  { name: 'klaim garansi ditolak', when: t => open(t),
    run: c => applyUpdate(c.t, { isWarranty: false, warrantyStatus: 'Rejected' }) },
  { name: 'harga ditolak → Cancel Perbaikan', when: t => t.costStatus === 'Offer Rejected' && notCancelled(t) && open(t),
    run: c => { recordCancel(c); applyUpdate(c.t, { ...preCancelSnapshot(c.t), status: 'Cancel Perbaikan', cancelReason: 'Pelanggan menolak penawaran biaya', cancelPerbaikanAt: NOW }); } },
  { name: 'admin proses batal', when: t => notCancelled(t) && open(t),
    run: c => {
      const fee = pick([0, 150000]);
      recordCancel(c);
      if (!isUnitWithUs(c.t)) applyUpdate(c.t, { ...preCancelSnapshot(c.t), status: 'Cancelled', isCancelled: true, cancelledAt: NOW, closedAt: NOW });
      else if (isOnTechBench(c.t)) applyUpdate(c.t, { ...preCancelSnapshot(c.t), status: 'Cancel Perbaikan', cancelFee: fee, cancelReason: 'Dibatalkan oleh admin' });
      else applyUpdate(c.t, cancelReturnFields(c.t, fee, 'Admin'));
      c.log.push(`   (fee ${fee})`);
    } },
  { name: 'cancel dari konsultasi', when: t => t.status === 'Consultation',
    run: c => { recordCancel(c); applyUpdate(c.t, { status: 'Cancelled', ...cancelFlagsForTransition(c.t, 'Cancelled', 'Admin'), closedAt: NOW }); } },
  { name: 'teknisi selesai Cancel Perbaikan', when: t => t.status === 'Cancel Perbaikan',
    run: c => applyUpdate(c.t, { status: 'Ready to Pickup', ...cancelFlagsForTransition(c.t, 'Ready to Pickup', 'Teknisi') }) },
  { name: 'front desk set ready', when: t => ['Completed', 'Void'].includes(t.status) && notCancelled(t) && ['Approved', undefined, null].includes(t.costStatus),
    run: c => applyUpdate(c.t, { status: returnStatusFor(c.t) }) },
  { name: 'serah terima unit', when: t => ['Ready to Pickup', 'Ready to Ship'].includes(t.status),
    run: c => {
      const amount = c.t.isCancelled ? outstandingCancelFee(c.t) : billedRepairAmount(c.t);
      applyUpdate(c.t, {
        status: c.t.isCancelled ? 'Cancelled' : 'Closed',
        ...(c.t.isCancelled && amount > 0 ? { cancelFeePaid: true } : {}),
        paymentConfirmed: true, paymentConfirmedAmount: amount, closedAt: NOW,
      });
    } },
  { name: 'PULIHKAN (kondisi sebelum batal)', when: t => isCancelledTicket(t),
    run: c => restore(c, 'previous') },
  { name: 'PULIHKAN (kerjakan ulang)', when: t => isCancelledTicket(t),
    run: c => restore(c, 'queue') },
];

function restore(c: Ctx, target: RestoreTarget) {
  const before = { ...c.t };
  applyUpdate(c.t, restoreFields(c.t, target));
  // I9 — pulihkan balik ke status asal (snapshot), atau lanjut sesudah ACC.
  if (target === 'previous' && before.preCancel) {
    const exp = c.shadow.statusBeforeCancel;
    const ok = c.t.status === exp || (exp === 'Waiting Approval' && c.t.costStatus === 'Approved' && c.t.status === 'Approved - Ready to Repair');
    check(ok, `pulihkan harus balik ke "${exp}", dapat "${c.t.status}"`);
  }
  c.shadow.statusBeforeCancel = null;
}

// ─── Invariant ─────────────────────────────────────────────────────────────────────
class Violation extends Error {}
function check(cond: any, msg: string) { if (!cond) throw new Violation(msg); }

function checkInvariants(c: Ctx, prev: any, actionName: string) {
  const t = c.t;
  const inv = buildServiceInvoice(t);
  const cancelled = isCancelledTicket(t);
  const items: any[] = t.costDetails || [];

  // I1 — invoice ngikutin kondisi terakhir: batal ⇔ invoice pembatalan.
  check(cancelled === (inv.kind === 'cancelFee' || inv.kind === 'cancelFree'), `status batal=${cancelled} tapi invoice kind=${inv.kind}`);
  check(cancelled === (inv.title === 'Invoice Pembatalan'), `judul invoice "${inv.title}" padahal batal=${cancelled}`);
  if (cancelled) check(inv.total === (Number(t.cancelFee) || 0), `invoice batal harus = cancel fee`);

  if (!cancelled && items.length > 0) {
    // I2 — nominal invoice = hitungan independen.
    const exp = expectedTotal(items, t.costDiscount);
    check(inv.kind === 'repair', `ada rincian biaya tapi invoice kind=${inv.kind}`);
    check(inv.total === exp, `total invoice ${inv.total} ≠ hitungan ${exp}`);
    // I3 — jumlah baris - diskon = total.
    const sumLines = inv.lines.reduce((s, l) => s + l.lineTotal, 0);
    check(sumLines - inv.discount === inv.total, `jumlah baris ${sumLines} - diskon ${inv.discount} ≠ total ${inv.total}`);
    check(inv.lines.length === items.length, `jumlah baris invoice ≠ jumlah item`);
    check(inv.lines.every((l, i) => l.name === items[i].name), `nama sparepart di invoice nggak sesuai`);
    check(inv.isFreeTotal === (inv.total === 0), `label GRATIS nggak sesuai total`);
    // I4 — nominal tersimpan (dipakai serah terima, dashboard, popup pelanggan) = invoice.
    check(Number(t.repairCost) === inv.total && Number(t.totalCost) === inv.total,
      `repairCost/totalCost tersimpan (${t.repairCost}/${t.totalCost}) ≠ invoice ${inv.total}`);
  }

  // I5 — toggle Prioritas/Garansi & tolak klaim garansi nggak ngubah biaya / invoice.
  if (actionName === 'toggle garansi' || actionName === 'klaim garansi ditolak') {
    const before = buildServiceInvoice(prev);
    check(JSON.stringify(before.lines) === JSON.stringify(inv.lines) && before.total === inv.total && prev.costStatus === t.costStatus,
      `toggle garansi ngubah rincian/total/status biaya`);
  }

  // I7 — "Approved" nggak boleh nagih lebih dari yang pernah disetujui.
  if (!cancelled && t.costStatus === 'Approved' && items.length > 0) {
    // Rp 0 (garansi penuh) nggak butuh persetujuan pelanggan.
    check(inv.total === 0 || (c.shadow.agreed !== null && inv.total <= c.shadow.agreed), `biaya Approved Rp ${inv.total} padahal yang disetujui Rp ${c.shadow.agreed}`);
  }

  // I8 — aksi biaya nggak boleh mundurin status unit yang udah selesai.
  if (POST_REPAIR_STATUSES.includes(prev.status) && !cancelled) {
    check(!['Waiting Approval', 'Approved - Ready to Repair'].includes(t.status) || actionName.startsWith('PULIHKAN'),
      `status mundur dari ${prev.status} ke ${t.status}`);
  }

  // I10 — tiket aktif nggak bawa sisa penanda batal.
  if (!cancelled) {
    check(!t.isCancelled && !t.cancelFee && !t.preCancel || !actionName.startsWith('PULIHKAN'), `sisa penanda batal setelah pulihkan`);
    check(t.costStatus !== 'Cancelled Free', `costStatus 'Cancelled Free' di tiket aktif`);
  }

  // I11 — snapshot sebelum batal awet sepanjang alur batal multi-langkah.
  if (cancelled && t.preCancel && c.shadow.statusBeforeCancel) {
    check(t.preCancel.status === c.shadow.statusBeforeCancel, `snapshot batal berubah jadi ${t.preCancel.status}`);
  }
}

function newTicket(): any {
  return pick([
    { id: 'WALKIN', origin: 'walk_in', status: 'Awaiting Device', pickupMethod: 'SHIP_TO_STORE', isWarranty: false, isPriority: false },
    { id: 'ONLINE', origin: 'online', status: 'Consultation', pickupMethod: 'PICKUP', isWarranty: false, isPriority: false },
    { id: 'QUEUE', origin: 'walk_in', status: 'In Queue', techQueuedAt: NOW, pickupMethod: 'PICKUP', isWarranty: false, isPriority: false },
  ]);
}

// ─── Skenario terarah (dicetak buat audit) ─────────────────────────────────────────
function describe(t: any) {
  const inv = buildServiceInvoice(t);
  const rows = inv.lines.map(l => `      - ${l.name} x${l.qty}: ${l.isFree ? 'GRATIS (Garansi)' : `Rp ${l.lineTotal.toLocaleString('id-ID')}`}`);
  const totalStr = inv.kind === 'cancelFree' ? 'TIKET DIBATALKAN TANPA BIAYA'
    : inv.kind === 'noCost' ? `TIDAK ADA BIAYA (${inv.noCostReason})`
    : inv.isFreeTotal ? 'GRATIS' : `Rp ${inv.total.toLocaleString('id-ID')}`;
  return [
    `    status: ${t.status} | biaya: ${t.costStatus ?? '-'} | garansi: ${t.isWarranty ? 'ya' : 'tidak'}`,
    `    INVOICE: ${inv.title}`,
    ...rows,
    ...(inv.discount ? [`      Diskon: -Rp ${inv.discount.toLocaleString('id-ID')}`] : []),
    `      TOTAL: ${totalStr}${inv.hasPartialWarranty ? ' (sebagian ditanggung garansi)' : ''}`,
  ].join('\n');
}

const PCB = { ...CATALOG[0], quantity: 1, isFree: false };
const SVC = { ...CATALOG[1], quantity: 1, isFree: false };

type Step = [string, (c: Ctx) => void];
const run = (name: string) => (c: Ctx) => ACTIONS.find(a => a.name === name)!.run(c);
const propose = (items: any[], disc = 0) => (c: Ctx) => applyUpdate(c.t, costProposalFields(c.t, items, disc));
const directSave = (items: any[]) => (c: Ctx) => { applyUpdate(c.t, costDirectSaveFields(c.t, items, 0)); c.shadow.agreed = billedRepairAmount(c.t); };
const priority = (on: boolean) => (c: Ctx) => applyUpdate(c.t, { isPriority: on, isWarranty: on });

// Simpan langsung saat tiket nunggu harga/ACC harus jalan ke teknisi; status lain tetap.
for (const [from, to] of [
  ['Waiting Pricing', 'Approved - Ready to Repair'], ['Waiting Approval', 'Approved - Ready to Repair'],
  ['In Repair', 'In Repair'], ['Waiting Sparepart', 'Waiting Sparepart'], ['Completed', 'Completed'], ['Cancel Perbaikan', 'Cancel Perbaikan'],
]) {
  const t: any = { status: from };
  applyUpdate(t, costDirectSaveFields(t, [SVC], 0));
  if (t.status !== to || t.costStatus !== 'Approved') throw new Error(`simpan langsung dari ${from}: jadi ${t.status}, harusnya ${to}`);
}

// Tarik harga: unit yang udah selesai nggak balik ke teknisi.
for (const [from, to] of [['Waiting Approval', 'Waiting Pricing'], ['Completed', 'Completed'], ['Ready to Pickup', 'Ready to Pickup']]) {
  const got = costRetractFields({ status: from }).status;
  if (got !== to) throw new Error(`tarik harga dari ${from}: jadi ${got}, harusnya ${to}`);
}

// Harga belum beres: nggak bisa maju dari Completed, dan yang kelewat masih bisa diisi.
{
  const t: any = { status: 'Completed', costStatus: 'Needs Pricing', techNotes: 'ok' };
  for (const to of ['Ready to Pickup', 'Ready to Ship', 'Shipped to Store']) {
    if (!transitionBlockReason(t, to)) throw new Error(`harga belum beres tapi lolos ke ${to}`);
  }
  if (transitionBlockReason({ ...t, costStatus: 'Approved' }, 'Ready to Pickup')) throw new Error('harga sudah ACC tapi tertahan');
  if (transitionBlockReason({ ...t, isCancelled: true }, 'Ready to Pickup')) throw new Error('pengembalian unit batal tertahan');
  for (const status of ['Ready to Pickup', 'Ready to Ship', 'Shipped to Store', 'Arrived at Store', 'Shipped to Customer']) {
    if (!getTicketFlowActions({ ...t, status }).secondary.some(a => a.id === 'cost')) throw new Error(`tombol isi biaya hilang di ${status}`);
  }
}

// Nunggu sparepart: ACC harga (pelanggan / simpan langsung) nggak boleh lompat ke siap repair.
{
  const start = { status: 'Waiting Sparepart', costStatus: 'Needs Pricing', waitingSparepartStartedAt: NOW };
  const quoted: any = { ...start };
  applyUpdate(quoted, costProposalFields(quoted, [SVC], 0));
  const retracted: any = { ...quoted };
  applyUpdate(retracted, costRetractFields(retracted));
  applyUpdate(retracted, costProposalFields(retracted, [SVC], 0));
  const legacy = { status: 'Waiting Approval', costStatus: 'Awaiting Approval', waitingSparepartStartedAt: NOW, costDetails: [SVC] };
  for (const [name, t] of [['diajukan', quoted], ['ditarik lalu diajukan lagi', retracted], ['tiket lama', legacy]] as const) {
    for (const [by, fields] of [['pelanggan', customerDecisionFields(t, true)], ['simpan langsung', costDirectSaveFields(t, [SVC], 0)]] as const) {
      if (fields.status !== 'Waiting Sparepart') throw new Error(`nunggu part (${name}, ${by}): jadi ${fields.status}`);
    }
  }
  // Part sudah tiba, lalu harga diubah: nggak balik nunggu part.
  const arrived = { ...legacy, sparepartArrivedAt: NOW };
  if (customerDecisionFields(arrived, true).status !== 'Approved - Ready to Repair') throw new Error('part sudah tiba tapi masih ditahan');
  const inRepair: any = { status: 'In Repair', waitingSparepartStartedAt: NOW };
  applyUpdate(inRepair, costProposalFields(inRepair, [SVC], 0));
  if (customerDecisionFields(inRepair, true).status !== 'Approved - Ready to Repair') throw new Error('unit sudah dikerjakan tapi ditahan nunggu part');
  const approved = { status: 'Waiting Sparepart', costStatus: 'Approved' };
  if (isTechReadyForRepair(approved)) throw new Error('belum ada part tapi dianggap siap repair');
  if (!isTechReadyForRepair({ ...approved, partApprovedItems: [{}] })) throw new Error('part sudah di-ACC gudang tapi belum siap');
}

const SCENARIOS: { name: string; start: any; steps: Step[] }[] = [
  {
    name: 'KASUS BS0926204 — tolak harga → garansi → Cancel Perbaikan → biaya diubah Rp 0 → pulihkan',
    start: { id: 'BS0926204', origin: 'walk_in', status: 'In Queue', techQueuedAt: NOW, pickupMethod: 'SHIP_TO_STORE' },
    steps: [
      ['teknisi selesai', run('teknisi selesai perbaikan')],
      ['ajukan Rp 7.500.000', propose([PCB, SVC])],
      ['pelanggan tolak', run('pelanggan TOLAK harga')],
      ['tandai prioritas/garansi', priority(true)],
      ['Cancel Perbaikan', run('harga ditolak → Cancel Perbaikan')],
      ['teknisi selesai cancel', run('teknisi selesai Cancel Perbaikan')],
      ['Kevin simpan biaya PCB gratis', directSave([{ ...PCB, isFree: true }])],
      ['PULIHKAN', c => restore(c, 'previous')],
      ['front desk set ready', run('front desk set ready')],
    ],
  },
  {
    name: 'Tolak harga → nego → ajukan ulang lebih murah → deal',
    start: { id: 'NEGO', origin: 'walk_in', status: 'In Queue', techQueuedAt: NOW, pickupMethod: 'PICKUP' },
    steps: [
      ['teknisi selesai', run('teknisi selesai perbaikan')],
      ['ajukan Rp 7.500.000', propose([PCB, SVC])],
      ['pelanggan tolak', run('pelanggan TOLAK harga')],
      ['ajukan ulang diskon 1 jt', propose([PCB, SVC], 1000000)],
      ['pelanggan setuju', run('pelanggan SETUJU harga')],
    ],
  },
  {
    name: 'Semua part dicentang gratis (garansi penuh) di pengajuan harga',
    start: { id: 'FULL-GARANSI', origin: 'walk_in', status: 'In Queue', techQueuedAt: NOW, pickupMethod: 'PICKUP' },
    steps: [
      ['tandai prioritas/garansi', priority(true)],
      ['teknisi selesai', run('teknisi selesai perbaikan')],
      ['ajukan PCB & jasa gratis', propose([{ ...PCB, isFree: true }, { ...SVC, isFree: true }])],
      ['pelanggan setuju', run('pelanggan SETUJU harga')],
    ],
  },
  {
    name: 'Prioritas/garansi dicentang tapi part tidak digratiskan → tetap bayar',
    start: { id: 'PRIO-BAYAR', origin: 'walk_in', status: 'In Queue', techQueuedAt: NOW, pickupMethod: 'PICKUP' },
    steps: [
      ['tandai prioritas/garansi', priority(true)],
      ['teknisi selesai', run('teknisi selesai perbaikan')],
      ['ajukan Rp 7.500.000', propose([PCB, SVC])],
      ['pelanggan setuju', run('pelanggan SETUJU harga')],
    ],
  },
  {
    name: 'Garansi sebagian (PCB gratis, jasa bayar)',
    start: { id: 'PARTIAL', origin: 'walk_in', status: 'In Queue', techQueuedAt: NOW, pickupMethod: 'PICKUP' },
    steps: [
      ['teknisi selesai', run('teknisi selesai perbaikan')],
      ['ajukan PCB gratis + jasa', propose([{ ...PCB, isFree: true }, SVC])],
      ['pelanggan setuju', run('pelanggan SETUJU harga')],
    ],
  },
  {
    name: 'Batal dengan cancel fee → unit diserahkan → pulihkan (pelanggan berubah pikiran)',
    start: { id: 'FEE-LUNAS', origin: 'walk_in', status: 'In Queue', techQueuedAt: NOW, pickupMethod: 'PICKUP' },
    steps: [
      ['teknisi selesai', run('teknisi selesai perbaikan')],
      ['ajukan Rp 7.500.000', propose([PCB, SVC])],
      ['pelanggan tolak', run('pelanggan TOLAK harga')],
      ['admin batal, fee 150rb → Cancel Perbaikan', c => { recordCancel(c); applyUpdate(c.t, { ...preCancelSnapshot(c.t), status: 'Cancel Perbaikan', cancelFee: 150000, cancelReason: 'Dibatalkan oleh admin' }); }],
      ['teknisi selesai cancel', run('teknisi selesai Cancel Perbaikan')],
      ['serah terima (fee lunas)', run('serah terima unit')],
      ['PULIHKAN', c => restore(c, 'previous')],
    ],
  },
  {
    name: 'Batal gratis sebelum unit diterima (konsultasi) → pulihkan',
    start: { id: 'KONSUL', origin: 'online', status: 'Consultation', pickupMethod: 'PICKUP' },
    steps: [
      ['cancel', run('cancel dari konsultasi')],
      ['PULIHKAN', c => restore(c, 'previous')],
    ],
  },
];

function runScenarios() {
  let failed = 0;
  for (const s of SCENARIOS) {
    console.log(`\n▶ ${s.name}`);
    const c: Ctx = { t: { isWarranty: false, isPriority: false, ...s.start }, shadow: { statusBeforeCancel: null, agreed: null, repaired: false }, log: [] };
    for (const [label, fn] of s.steps) {
      const prev = { ...c.t };
      try {
        fn(c);
        checkInvariants(c, prev, label);
      } catch (e: any) {
        failed++;
        console.log(`  ✗ ${label}: ${e.message}`);
        break;
      }
      console.log(`  • ${label}`);
    }
    console.log(describe(c.t));
  }
  return failed;
}

// ─── Fuzz acak ─────────────────────────────────────────────────────────────────────
function fuzz(runs: number) {
  const failures = new Map<string, { count: number; trace: string[] }>();
  let steps = 0;
  for (let r = 0; r < runs; r++) {
    seed = r + 1;
    const c: Ctx = { t: newTicket(), shadow: { statusBeforeCancel: null, agreed: null, repaired: false }, log: [] };
    const len = 3 + Math.floor(rand() * 18);
    for (let i = 0; i < len; i++) {
      const options = ACTIONS.filter(a => a.when(c.t));
      if (options.length === 0) break;
      const a = pick(options);
      const prev = { ...c.t };
      c.log.push(`${i + 1}. ${a.name}  [${prev.status}/${prev.costStatus ?? '-'}]`);
      try {
        a.run(c);
        checkInvariants(c, prev, a.name);
        steps++;
      } catch (e: any) {
        if (!(e instanceof Violation)) throw e;
        const key = e.message.replace(/Rp [\d.]+|\d{3,}/g, 'N');
        const f = failures.get(key);
        if (f) f.count++; else failures.set(key, { count: 1, trace: [...c.log, `   → seed ${r + 1}: ${e.message}`] });
        break;
      }
    }
  }
  return { failures, steps };
}

const runs = Number(process.argv[2]) || 20000;
console.log('════ SKENARIO TERARAH ════');
const scenarioFailures = runScenarios();
console.log(`\n════ FUZZ ${runs.toLocaleString('id-ID')} alur acak ════`);
const { failures, steps } = fuzz(runs);
console.log(`${steps.toLocaleString('id-ID')} langkah dicek.`);
for (const [msg, f] of failures) {
  console.log(`\n✗ ${msg}  (${f.count}x) — contoh:`);
  console.log(f.trace.map(l => '   ' + l).join('\n'));
}
const total = scenarioFailures + failures.size;
console.log(total === 0 ? '\n✅ Semua invariant lolos.' : `\n❌ ${total} jenis pelanggaran.`);
process.exit(total === 0 ? 0 : 1);
