/**
 * Verification & stress tests for:
 *  1. Product category auto-classification (`inferProductCategory` / `resolveCategoryFromContext`)
 *  2. DOKU signature, digest & webhook HMAC-SHA256 verification
 *  3. Authoritative service billing & DOKU line-item invariants (incl. discounts, PARTIAL upward revision, cancel fee)
 *  4. Live DOKU Sandbox API smoke check (create checkout link + status check)
 *
 * Run:
 *   npx tsx --env-file=.env.local scripts/stress-service-doku.ts
 */
import assert from 'node:assert/strict';
import {
  inferProductCategory,
  resolveCategoryFromContext,
} from '../src/lib/sparepartPo';
import {
  buildDokuDigest,
  buildDokuSignature,
  checkDokuOrderStatus,
  createDokuCheckoutSession,
  getDokuCredentials,
  getDokuEnv,
  verifyDokuWebhookSignature,
} from '../src/lib/doku';
import {
  buildServiceDokuLineItems,
  computeServiceBillingState,
} from '../src/lib/serviceDokuPayment';

function testCategoryClassification() {
  console.log('1) Testing Bose CE / PRO / Breville auto-classification...');

  const proModels = [
    'Panaray 802',
    'AMM 108',
    'IZA 2120',
    'TONEMATCH T8S',
    'DS100SE',
    'L1 PRO 32',
    'L1 PRO 8',
    'ControlSpace ESP-00 II',
    'PowerShare PS602',
    'Sub 1',
    'SUB2',
    'DM8',
    'DM5C',
    'DM25',
    'EM90 X EM 180',
    'EX-1280C',
    'S1 PRO+',
    'FreeSpace FS2SE',
    '402 IV',
    '502 A',
  ];
  for (const model of proModels) {
    assert.equal(
      inferProductCategory(model, 'Bose', null),
      'PRO',
      `Expected ${model} (Bose) to resolve as PRO`,
    );
  }

  const ceModels = [
    'SA 3',
    'SA 4',
    '301 V',
    '901',
    'SoundTouch 300',
    'QC Ultra Headphones',
    'Bass Module 300 / 700',
    'Bass Module 500',
    'Bose Smart Ultra Soundbar',
    'SoundLink Max',
  ];
  for (const model of ceModels) {
    assert.equal(
      inferProductCategory(model, 'Bose', null),
      'CE',
      `Expected ${model} (Bose) to resolve as CE`,
    );
  }

  // Breville always resolves to Breville regardless of model name
  assert.equal(inferProductCategory('BES870', 'Breville', null), 'Breville');
  assert.equal(
    resolveCategoryFromContext({
      brand: 'Breville',
      relatedProductName: 'BES920',
      product: { name: 'BES920', brand: 'Breville', category: null },
    }),
    'Breville',
  );

  // Explicit category override wins on Bose
  assert.equal(
    resolveCategoryFromContext({
      explicitCategory: 'PRO',
      brand: 'Bose',
      relatedProductName: 'SoundTouch 300',
    }),
    'PRO',
  );

  // Linked sparepart category overrides ambiguous name
  assert.equal(
    resolveCategoryFromContext({
      brand: 'Bose',
      sparepart: { name: 'Cable Assembly', brand: 'Bose', category: null, relatedProduct: 'DM8' },
    }),
    'PRO',
  );

  console.log(`   OK (${proModels.length} PRO + ${ceModels.length} CE + Breville/override checks passed)`);
}

function testDokuCryptoAndWebhookVerification() {
  console.log('2) Testing DOKU digest, HMAC-SHA256 signature & webhook tamper detection...');

  const env = getDokuEnv();
  assert.equal(env, 'sandbox', 'DOKU_ENV in .env.local must currently be sandbox');
  const creds = getDokuCredentials('sandbox');
  assert.ok(creds.clientId.length > 0, 'DOKU_SANDBOX_CLIENT_ID must be non-empty');
  assert.ok(creds.secretKey.length > 0, 'DOKU_SANDBOX_SECRET_KEY must be non-empty');

  const samplePayload = JSON.stringify({
    order: { invoice_number: 'INV-TEST-001', amount: 350000 },
    transaction: { status: 'SUCCESS', date: '2026-11-18T11:30:00Z' },
    channel: { id: 'QRIS' },
  });
  const requestId = 'req-test-123';
  const requestTimestamp = '2026-11-18T11:30:00Z';
  const requestTarget = '/api/service/doku/webhook';

  const digest = buildDokuDigest(samplePayload);
  const sig = buildDokuSignature({
    clientId: creds.clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    digest,
    secretKey: creds.secretKey,
  });
  assert.ok(sig.startsWith('HMACSHA256='));

  const valid = verifyDokuWebhookSignature({
    rawBody: samplePayload,
    clientId: creds.clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    incomingSignature: sig,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.env, 'sandbox');

  // Tampered amount in body must fail signature check
  const tamperedBody = samplePayload.replace('350000', '100');
  const invalidTamper = verifyDokuWebhookSignature({
    rawBody: tamperedBody,
    clientId: creds.clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    incomingSignature: sig,
  });
  assert.equal(invalidTamper.valid, false);

  // Unknown Client-Id must fail
  const invalidClient = verifyDokuWebhookSignature({
    rawBody: samplePayload,
    clientId: 'BRN-UNKNOWN-9999',
    requestId,
    requestTimestamp,
    requestTarget,
    incomingSignature: sig,
  });
  assert.equal(invalidClient.valid, false);

  // Wrong signature string (different or same length) must fail
  const badSig = sig.slice(0, -1) + (sig.endsWith('A') ? 'B' : 'A');
  const invalidSig = verifyDokuWebhookSignature({
    rawBody: samplePayload,
    clientId: creds.clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    incomingSignature: badSig,
  });
  assert.equal(invalidSig.valid, false);

  console.log('   OK (valid webhook passes; tampered body / client / signature rejected)');
}

function testBillingStateAndLineItems() {
  console.log('3) Testing service billing invariants, upward revisions & DOKU line-item sums...');

  // Case A: Standard repair with multiple items, zero paid
  const normalTicket = {
    productName: 'Bose Smart Ultra Soundbar',
    costDetails: [
      { name: 'Power Board', price: 1500000, quantity: 1, isFree: false },
      { name: 'Jasa Teknisi', price: 250000, quantity: 1, isFree: false },
      { name: 'Cleaning', price: 100000, quantity: 1, isFree: true },
    ],
    costDiscount: 0,
  };
  const sA = computeServiceBillingState(normalTicket);
  assert.deepEqual(sA, {
    isCancelled: false,
    totalBill: 1750000,
    alreadyPaid: 0,
    outstanding: 1750000,
    isFullyPaid: false,
  });
  const linesA = buildServiceDokuLineItems(normalTicket, 'TKT-001', sA.outstanding, sA.totalBill);
  assert.equal(
    linesA.reduce((acc, it) => acc + it.price * it.quantity, 0),
    sA.outstanding,
  );

  // Case B: Repair with discount (must aggregate cleanly so DOKU line_items == order.amount)
  const discountedTicket = {
    ...normalTicket,
    costDiscount: 150000,
  };
  const sB = computeServiceBillingState(discountedTicket);
  assert.equal(sB.totalBill, 1600000);
  assert.equal(sB.outstanding, 1600000);
  const linesB = buildServiceDokuLineItems(discountedTicket, 'TKT-002', sB.outstanding, sB.totalBill);
  assert.equal(
    linesB.reduce((acc, it) => acc + it.price * it.quantity, 0),
    1600000,
  );

  // Case C: Upward price revision after previous payment -> PARTIAL only bills remaining difference!
  const revisedUpTicket = {
    ...normalTicket,
    paymentStatus: 'PARTIAL',
    paymentConfirmed: false,
    paymentConfirmedAmount: 1000000,
  };
  const sC = computeServiceBillingState(revisedUpTicket);
  assert.deepEqual(sC, {
    isCancelled: false,
    totalBill: 1750000,
    alreadyPaid: 1000000,
    outstanding: 750000,
    isFullyPaid: false,
  });
  const linesC = buildServiceDokuLineItems(revisedUpTicket, 'TKT-003', sC.outstanding, sC.totalBill);
  assert.equal(linesC.length, 1);
  assert.equal(linesC[0].price, 750000);

  // Case D: Fully paid ticket
  const paidTicket = {
    ...normalTicket,
    paymentConfirmed: true,
    paymentStatus: 'PAID',
    paymentConfirmedAmount: 1750000,
  };
  const sD = computeServiceBillingState(paidTicket);
  assert.equal(sD.outstanding, 0);
  assert.equal(sD.isFullyPaid, true);

  // Case E: Cancelled ticket with unpaid vs paid cancel fee
  const cancelUnpaid = {
    isCancelled: true,
    cancelFee: 150000,
    cancelFeePaid: false,
  };
  const sE1 = computeServiceBillingState(cancelUnpaid);
  assert.equal(sE1.isCancelled, true);
  assert.equal(sE1.outstanding, 150000);
  assert.equal(sE1.isFullyPaid, false);

  const cancelPaid = {
    isCancelled: true,
    cancelFee: 150000,
    cancelFeePaid: true,
  };
  const sE2 = computeServiceBillingState(cancelPaid);
  assert.equal(sE2.outstanding, 0);
  assert.equal(sE2.isFullyPaid, true);

  console.log('   OK (all 5 billing & line-item scenarios verified)');
}

async function testLiveDokuSandbox() {
  console.log('4) Testing live DOKU Sandbox Checkout creation + Order Status polling...');

  const invoiceNumber = `SRV-STRESS-${Date.now()}`;
  const checkout = await createDokuCheckoutSession({
    env: 'sandbox',
    amount: 125000,
    invoiceNumber,
    lineItems: [
      { id: 'TEST-PART', name: 'Stress Test Sparepart Servis', price: 125000, quantity: 1 },
    ],
    customer: {
      id: 'CUST-STRESS-01',
      name: 'Stress Test Customer',
      email: 'support@bettersound.id',
      phone: '081234567890',
    },
    callbackUrl: 'http://localhost:3000/service/STRESS-TEST?doku=return',
    paymentDueMinutes: 60,
  });

  assert.equal(checkout.env, 'sandbox');
  assert.equal(checkout.invoiceNumber, invoiceNumber);
  assert.ok(checkout.paymentUrl.startsWith('https://'), `Unexpected paymentUrl: ${checkout.paymentUrl}`);
  console.log(`   Checkout URL created (${invoiceNumber}): ${checkout.paymentUrl}`);

  const status = await checkDokuOrderStatus(invoiceNumber, 'sandbox');
  assert.equal(status.paid, false);
  assert.equal(status.status, 'PENDING');
  console.log(`   Order Status confirmed: ${status.status} (order=${status.rawOrderStatus}, tx=${status.rawTxStatus})`);
}

async function main() {
  testCategoryClassification();
  testDokuCryptoAndWebhookVerification();
  testBillingStateAndLineItems();
  await testLiveDokuSandbox();
  console.log('\nALL SERVICE DOKU & CATEGORY STRESS CHECKS PASSED');
}

main().catch((err) => {
  console.error('STRESS TEST FAILED:', err);
  process.exit(1);
});
