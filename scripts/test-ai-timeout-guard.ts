import assert from 'node:assert/strict';
import { isCustomerAwaitingReply as waiting } from '../src/lib/aiTimeoutGuard';

const now = Date.now();
const min = 60_000, day = 24 * 60 * min;
const cust = (ago: number) => ({ atMs: now - ago });
const bot = (ago: number, intent = 'status_check') => ({ atMs: now - ago, isAdmin: true, isBot: true, intent });
const staff = (ago: number) => ({ atMs: now - ago, isAdmin: true });
const sys = (ago: number) => ({ atMs: now - ago, isSystem: true });

assert.equal(waiting([cust(15 * min)], 0, now), true, 'belum dibalas');
assert.equal(waiting([cust(15 * min), sys(14 * min), bot(14 * min, 'escalate_human')], 0, now), true, 'baru diteruskan ke staf');
assert.equal(waiting([cust(3 * day)], 0, now), false, 'chat lama');
assert.equal(waiting([cust(20 * min), bot(19 * min)], 0, now), false, 'sudah dijawab bot');
assert.equal(waiting([cust(20 * min), staff(15 * min)], 0, now), false, 'sudah dijawab staf');
assert.equal(waiting([], 0, now), false, 'tidak pernah chat');
assert.equal(waiting([cust(3 * day), staff(2 * day), sys(15 * min)], now - 15 * min, now), true, 'pelanggan tekan Minta Staf');
console.log('OK: 7 kasus');
