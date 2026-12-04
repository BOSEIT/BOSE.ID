import assert from 'node:assert/strict';
import { workingMsBetween } from '../src/lib/serviceOperatingHours';
import { getTicketSlaMetrics } from '../src/lib/slaCheck';
import { customerDecisionFields } from '../src/lib/ticketCost';
const at = (s: string) => new Date(`${s}+07:00`).getTime();
const h = (a: string, b: string) => workingMsBetween(at(a), at(b)) / 3_600_000;
assert.equal(h('2026-12-04T08:30:00', '2026-12-04T17:00:00'), 7.5);   // Jumat penuh
assert.equal(h('2026-12-04T16:00:00', '2026-12-07T09:30:00'), 2);     // Jumat sore -> Senin pagi
assert.equal(h('2026-12-05T08:00:00', '2026-12-06T20:00:00'), 0);     // akhir pekan
const m = getTicketSlaMetrics({ status: 'Completed', assignedAt: new Date(at('2026-12-04T16:00:00')), completedAt: new Date(at('2026-12-07T10:00:00')) });
assert.equal(m.techLate, false);
// cek dulu -> ACC -> kembali ke teknisi; sudah diperbaiki -> ACC -> tetap Completed
const fv = { serverTimestamp: () => 'ts', increment: (n: number) => n };
assert.equal(customerDecisionFields({ status: 'Waiting Approval', costDetails: [] }, true, fv).status, 'Approved - Ready to Repair');
assert.equal(customerDecisionFields({ status: 'Completed', costDetails: [] }, true, fv).status, 'Completed');
console.log('OK');
process.exit(0);
