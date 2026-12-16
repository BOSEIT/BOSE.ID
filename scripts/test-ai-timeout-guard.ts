import assert from 'node:assert/strict';
import { isCustomerAwaitingReply as waiting, hasOpenCustomerChat, isStaffModeArmed } from '../src/lib/aiTimeoutGuard';
import { hasUnknownPhoneNumber as phone } from '../src/lib/bot/phoneGuard';

const now = Date.now();
const min = 60_000, day = 24 * 60 * min;
const cust = (ago: number, text = 'Kapan unit saya selesai?') => ({ atMs: now - ago, text });
const bot = (ago: number, intent = 'status_check') => ({ atMs: now - ago, isAdmin: true, isBot: true, intent });
const staff = (ago: number) => ({ atMs: now - ago, isAdmin: true });
const sys = (ago: number) => ({ atMs: now - ago, isSystem: true });

assert.equal(waiting([cust(15 * min)], 0, now), true, 'belum dibalas siapa pun');
assert.equal(waiting([cust(15 * min), sys(14 * min)], 0, now), true, 'baru ada pesan sistem, belum dijawab');
assert.equal(waiting([cust(15 * min), sys(14 * min), bot(14 * min, 'escalate_human')], 0, now), false, 'bot sudah jawab escalate_human, jangan dobel');
assert.equal(waiting([cust(3 * day)], 0, now), false, 'chat lama >24 jam');
assert.equal(waiting([cust(20 * min), bot(19 * min)], 0, now), false, 'sudah dijawab bot');
assert.equal(waiting([cust(20 * min), staff(15 * min)], 0, now), false, 'sudah dijawab staf');
assert.equal(waiting([], 0, now), false, 'tidak pernah chat');
assert.equal(waiting([], now - 15 * min, now), false, 'klik Minta Staf tapi 0 chat customer -> jangan AI sapa sendiri');
assert.equal(waiting([cust(3 * day), staff(2 * day), sys(15 * min)], now - 15 * min, now), false, 'chat lama sudah dijawab staf, klik Minta Staf tanpa pesan baru -> jangan AI sapa sendiri');
assert.equal(waiting([cust(15 * min, 'Baik')], now - 15 * min, now), false, 'pesan penutup Baik -> jangan AI nimbrung');
assert.equal(waiting([cust(15 * min, 'Okey terimakasih ')], now - 15 * min, now), false, 'pesan penutup terimakasih -> jangan AI nimbrung');

// Autopilot: hanya chat pelanggan yang belum disusul staf yang boleh masuk antrean chat.
assert.equal(hasOpenCustomerChat([]), false, 'telat SLA, 0 chat');
assert.equal(hasOpenCustomerChat([sys(min), bot(min)]), false, 'cuma bot & sistem');
assert.equal(hasOpenCustomerChat([cust(3 * day)]), true, 'pertanyaan lama belum dibalas staf tetap terbuka');
assert.equal(hasOpenCustomerChat([cust(20 * min), bot(19 * min, 'escalate_human')]), true, 'balasan bot bukan balasan staf');
assert.equal(hasOpenCustomerChat([cust(20 * min), staff(15 * min)]), false, 'sudah dibalas staf');
assert.equal(hasOpenCustomerChat([cust(20 * min), staff(15 * min), cust(10 * min, 'Baik')]), false, 'penutup setelah staf');

assert.equal(isStaffModeArmed(0, now), false, 'belum disiagakan');
assert.equal(isStaffModeArmed(now - 5 * min, now), true, 'siaga 5 menit');
assert.equal(isStaffModeArmed(now - 31 * min, now), false, 'siaga kedaluwarsa');

const grounding = 'Store A telp 021-5890-1234. BCA 528-5979-797';
assert.equal(phone('nomor CS +62 812\u20113456\u20117890', grounding), true, 'nomor karangan');
assert.equal(phone('hubungi 0812-3456-7890', grounding), true, 'nomor karangan lokal');
assert.equal(phone('hubungi +62 21 5890 1234', grounding), false, 'nomor store resmi');
assert.equal(phone('transfer ke BCA 528-5979-797, biaya Rp 1.250.000, tiket BS1226173', grounding), false, 'rekening/harga/ID bukan telepon');
console.log('OK: 24 kasus');
