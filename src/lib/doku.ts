import crypto from 'crypto';

export type DokuEnv = 'sandbox' | 'production';

export interface DokuCredentials {
  env: DokuEnv;
  baseUrl: string;
  checkoutJsUrl: string;
  clientId: string;
  secretKey: string;
  apiKey: string;
  publicKey: string;
}

export function getDokuEnv(): DokuEnv {
  return String(process.env.DOKU_ENV || 'sandbox').trim().toLowerCase() === 'production'
    ? 'production'
    : 'sandbox';
}

export function getDokuCredentials(forceEnv?: DokuEnv): DokuCredentials {
  const env = forceEnv || getDokuEnv();
  if (env === 'production') {
    const clientId = String(process.env.DOKU_PROD_CLIENT_ID || '').trim();
    const secretKey = String(process.env.DOKU_PROD_SECRET_KEY || '').trim();
    const apiKey = String(process.env.DOKU_PROD_API_KEY || '').trim();
    const publicKey = String(process.env.DOKU_PROD_PUBLIC_KEY || '').replace(/\\n/g, '\n').trim();
    if (!clientId || !secretKey) {
      throw new Error('Kredensial DOKU Production belum lengkap (DOKU_PROD_CLIENT_ID / DOKU_PROD_SECRET_KEY).');
    }
    return {
      env: 'production',
      baseUrl: 'https://api.doku.com',
      checkoutJsUrl: 'https://jokul.doku.com/jokul-checkout-js/v1/jokul-checkout-1.0.0.js',
      clientId,
      secretKey,
      apiKey,
      publicKey,
    };
  }

  const clientId = String(process.env.DOKU_SANDBOX_CLIENT_ID || '').trim();
  const secretKey = String(process.env.DOKU_SANDBOX_SECRET_KEY || '').trim();
  const apiKey = String(process.env.DOKU_SANDBOX_API_KEY || '').trim();
  const publicKey = String(process.env.DOKU_SANDBOX_PUBLIC_KEY || '').replace(/\\n/g, '\n').trim();
  if (!clientId || !secretKey) {
    throw new Error('Kredensial DOKU Sandbox belum lengkap (DOKU_SANDBOX_CLIENT_ID / DOKU_SANDBOX_SECRET_KEY).');
  }
  return {
    env: 'sandbox',
    baseUrl: 'https://api-sandbox.doku.com',
    checkoutJsUrl: 'https://sandbox.doku.com/jokul-checkout-js/v1/jokul-checkout-1.0.0.js',
    clientId,
    secretKey,
    apiKey,
    publicKey,
  };
}

/** Finds matching DOKU environment credentials by incoming webhook Client-Id header. */
export function resolveCredentialsByClientId(clientId: string): DokuCredentials | null {
  const clean = String(clientId || '').trim();
  if (!clean) return null;
  for (const env of ['sandbox', 'production'] as const) {
    try {
      const creds = getDokuCredentials(env);
      if (creds.clientId === clean) return creds;
    } catch {
      // ignore unconfigured env
    }
  }
  return null;
}

export function buildDokuTimestamp(date = new Date()): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

export function buildDokuDigest(rawBody: string): string {
  return crypto.createHash('sha256').update(rawBody, 'utf8').digest('base64');
}

export function buildDokuSignature(params: {
  clientId: string;
  requestId: string;
  requestTimestamp: string;
  requestTarget: string;
  digest?: string;
  secretKey: string;
}): string {
  const lines = [
    `Client-Id:${params.clientId}`,
    `Request-Id:${params.requestId}`,
    `Request-Timestamp:${params.requestTimestamp}`,
    `Request-Target:${params.requestTarget}`,
  ];
  if (params.digest !== undefined) {
    lines.push(`Digest:${params.digest}`);
  }
  const componentString = lines.join('\n');
  const hmac = crypto
    .createHmac('sha256', params.secretKey)
    .update(componentString, 'utf8')
    .digest('base64');
  return `HMACSHA256=${hmac}`;
}

export function verifyDokuWebhookSignature(params: {
  rawBody: string;
  clientId: string;
  requestId: string;
  requestTimestamp: string;
  requestTarget: string;
  incomingSignature: string;
}): { valid: boolean; env: DokuEnv | null; reason?: string } {
  const creds = resolveCredentialsByClientId(params.clientId);
  if (!creds) {
    return { valid: false, env: null, reason: 'Client-Id tidak cocok dengan konfigurasi Sandbox/Production.' };
  }
  if (!params.requestId || !params.requestTimestamp || !params.incomingSignature) {
    return { valid: false, env: creds.env, reason: 'Header signature DOKU tidak lengkap.' };
  }

  const digest = buildDokuDigest(params.rawBody);
  const expected = buildDokuSignature({
    clientId: creds.clientId,
    requestId: params.requestId,
    requestTimestamp: params.requestTimestamp,
    requestTarget: params.requestTarget,
    digest,
    secretKey: creds.secretKey,
  });

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(params.incomingSignature.trim(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, env: creds.env, reason: 'Signature webhook DOKU tidak valid.' };
  }
  return { valid: true, env: creds.env };
}

export interface DokuLineItemInput {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

export interface CreateDokuCheckoutInput {
  amount: number;
  invoiceNumber: string;
  lineItems: DokuLineItemInput[];
  customer: {
    id: string;
    name: string;
    email?: string;
    phone?: string;
  };
  callbackUrl: string;
  callbackUrlCancel?: string;
  callbackUrlResult?: string;
  notificationUrl?: string;
  paymentDueMinutes?: number;
  env?: DokuEnv;
}

export interface CreateDokuCheckoutResult {
  env: DokuEnv;
  invoiceNumber: string;
  requestId: string;
  paymentUrl: string;
  tokenId?: string;
  expiredDate?: string;
  raw: Record<string, unknown>;
}

export async function createDokuCheckoutSession(
  input: CreateDokuCheckoutInput
): Promise<CreateDokuCheckoutResult> {
  const creds = getDokuCredentials(input.env);
  const requestTarget = '/checkout/v1/payment';

  const amount = Math.round(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Nominal pembayaran DOKU harus lebih besar dari Rp 0.');
  }

  // Pastikan line_items valid dan totalnya sama persis dengan order.amount
  const cleanLines = input.lineItems
    .map((it, idx) => ({
      id: String(it.id || `ITEM-${idx + 1}`).replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64) || `ITEM-${idx + 1}`,
      name: String(it.name || 'Biaya Layanan Servis').trim().slice(0, 255) || 'Biaya Layanan Servis',
      price: Math.round(Number(it.price) || 0),
      quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
    }))
    .filter(it => it.price > 0);

  const lineSum = cleanLines.reduce((s, it) => s + it.price * it.quantity, 0);
  const finalLineItems =
    cleanLines.length > 0 && lineSum === amount
      ? cleanLines
      : [
          {
            id: input.invoiceNumber.slice(0, 64),
            name: `Biaya Layanan Servis (${input.invoiceNumber})`,
            price: amount,
            quantity: 1,
          },
        ];

  const cleanEmail =
    input.customer.email && !input.customer.email.endsWith('.local') && input.customer.email.includes('@')
      ? input.customer.email.trim().slice(0, 100)
      : 'support@bettersound.id';
  const cleanPhone = String(input.customer.phone || '').replace(/[^0-9+]/g, '').slice(0, 20);
  // VA/channel DOKU menolak nama berisi tanda baca (mis. kurung): sisakan huruf, angka, spasi.
  const cleanName =
    String(input.customer.name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 50) || 'Pelanggan';
  const cleanCustId = String(input.customer.id || input.invoiceNumber).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'CUST';

  const orderObj: Record<string, unknown> = {
    amount,
    invoice_number: input.invoiceNumber,
    currency: 'IDR',
    callback_url: input.callbackUrl,
    ...(input.callbackUrlCancel ? { callback_url_cancel: input.callbackUrlCancel } : {}),
    ...(input.callbackUrlResult ? { callback_url_result: input.callbackUrlResult } : {}),
    line_items: finalLineItems,
  };

  const basePayload: Record<string, unknown> = {
    order: orderObj,
    payment: {
      payment_due_date: input.paymentDueMinutes ?? 1440,
    },
    customer: {
      id: cleanCustId,
      name: cleanName,
      email: cleanEmail,
      ...(cleanPhone ? { phone: cleanPhone } : {}),
    },
  };

  const sendCheckout = async (includeOverrideUrl: boolean) => {
    const reqId = crypto.randomUUID();
    const reqTs = buildDokuTimestamp();
    const bodyObj =
      includeOverrideUrl && input.notificationUrl && input.notificationUrl.startsWith('https://')
        ? {
            ...basePayload,
            additional_info: {
              override_notification_url: input.notificationUrl,
            },
          }
        : basePayload;

    const rawBody = JSON.stringify(bodyObj);
    const digest = buildDokuDigest(rawBody);
    const signature = buildDokuSignature({
      clientId: creds.clientId,
      requestId: reqId,
      requestTimestamp: reqTs,
      requestTarget,
      digest,
      secretKey: creds.secretKey,
    });

    const res = await fetch(`${creds.baseUrl}${requestTarget}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Client-Id': creds.clientId,
        'Request-Id': reqId,
        'Request-Timestamp': reqTs,
        Signature: signature,
      },
      body: rawBody,
    });

    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      json = { raw: text };
    }

    const errMsgs = Array.isArray(json.error_messages) ? json.error_messages.join(', ') : '';
    const errObjMsg = String((json.error as Record<string, unknown> | undefined)?.message || '');
    const msg = errMsgs || errObjMsg || String(json.message || `DOKU Checkout gagal (${res.status})`);
    return { ok: res.ok, status: res.status, reqId, json, msg };
  };

  const tryWithOverride = !!(input.notificationUrl && input.notificationUrl.startsWith('https://'));
  let attempt = await sendCheckout(tryWithOverride);

  // Jika Back Office DOKU belum mengonfigurasi Notification URL dasar dengan path yang sama,
  // DOKU bisa menolak parameter override_notification_url — retry otomatis tanpa override
  // agar checkout tetap sukses (status tetap terverifikasi lewat redirect & polling kasir).
  if (!attempt.ok && tryWithOverride && /notification|override|additional_info|url/i.test(attempt.msg)) {
    console.warn('[DOKU] Retry checkout tanpa override_notification_url:', attempt.msg);
    attempt = await sendCheckout(false);
  }

  if (!attempt.ok) {
    throw new Error(attempt.msg);
  }

  const resp = (attempt.json.response || {}) as Record<string, unknown>;
  const payment = (resp.payment || {}) as Record<string, unknown>;
  const url = String(payment.url || '').trim();
  if (!url) {
    throw new Error('DOKU tidak mengembalikan payment.url.');
  }

  return {
    env: creds.env,
    invoiceNumber: input.invoiceNumber,
    requestId: attempt.reqId,
    paymentUrl: url,
    tokenId: payment.token_id ? String(payment.token_id) : undefined,
    expiredDate: payment.expired_date ? String(payment.expired_date) : undefined,
    raw: attempt.json,
  };
}

export interface DokuOrderStatusResult {
  env: DokuEnv;
  invoiceNumber: string;
  paid: boolean;
  status: 'PAID' | 'PENDING' | 'EXPIRED' | 'FAILED';
  rawTxStatus: string;
  rawOrderStatus: string;
  amount: number;
  channel: string;
  acquirer: string;
  transactionDate: string;
  raw: Record<string, unknown>;
}

export async function checkDokuOrderStatus(
  invoiceNumber: string,
  forceEnv?: DokuEnv
): Promise<DokuOrderStatusResult> {
  const creds = getDokuCredentials(forceEnv);
  const requestTarget = `/orders/v1/status/${encodeURIComponent(invoiceNumber)}`;
  const requestId = crypto.randomUUID();
  const requestTimestamp = buildDokuTimestamp();

  const signature = buildDokuSignature({
    clientId: creds.clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    secretKey: creds.secretKey,
  });

  const res = await fetch(`${creds.baseUrl}${requestTarget}`, {
    method: 'GET',
    headers: {
      'Client-Id': creds.clientId,
      'Request-Id': requestId,
      'Request-Timestamp': requestTimestamp,
      Signature: signature,
    },
    cache: 'no-store',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    // 404 di DOKU status berarti transaksi checkout belum pernah dibuka/dipilih channel oleh user
    if (res.status === 404) {
      return {
        env: creds.env,
        invoiceNumber,
        paid: false,
        status: 'PENDING',
        rawTxStatus: 'NOT_FOUND',
        rawOrderStatus: 'ORDER_GENERATED',
        amount: 0,
        channel: '',
        acquirer: '',
        transactionDate: '',
        raw: json,
      };
    }
    const errMsgs = Array.isArray(json.error_messages) ? json.error_messages.join(', ') : '';
    throw new Error(errMsgs || String(json.message || `Gagal cek status DOKU (${res.status})`));
  }

  const order = (json.order || {}) as Record<string, unknown>;
  const tx = (json.transaction || {}) as Record<string, unknown>;
  const channelObj = (json.channel || {}) as Record<string, unknown>;
  const acquirerObj = (json.acquirer || {}) as Record<string, unknown>;

  const rawTxStatus = String(tx.status || '').trim().toUpperCase();
  const rawOrderStatus = String(order.status || '').trim().toUpperCase();

  const paid = rawTxStatus === 'SUCCESS' || rawTxStatus === 'PAID';
  let status: DokuOrderStatusResult['status'] = 'PENDING';
  if (paid) status = 'PAID';
  else if (rawOrderStatus.includes('EXPIRED') || rawTxStatus === 'EXPIRED') status = 'EXPIRED';
  else if (rawTxStatus === 'FAILED' || rawTxStatus === 'CANCELLED') status = 'FAILED';

  return {
    env: creds.env,
    invoiceNumber,
    paid,
    status,
    rawTxStatus,
    rawOrderStatus,
    amount: Math.round(Number(order.amount) || 0),
    channel: String(channelObj.id || ''),
    acquirer: String(acquirerObj.id || ''),
    transactionDate: String(tx.date || order.date || ''),
    raw: json,
  };
}

export function formatDokuChannelLabel(channel?: string, acquirer?: string): string {
  const c = String(channel || '').toUpperCase();
  const a = String(acquirer || '').toUpperCase();
  if (c.includes('QRIS')) return 'DOKU QRIS';
  if (c.includes('VIRTUAL_ACCOUNT') || c.startsWith('VA_')) {
    const bank = c.replace('VIRTUAL_ACCOUNT_', '').replace('BANK_', '').replace(/_/g, ' ').trim();
    return `DOKU VA ${bank || a}`.trim();
  }
  if (c.includes('CREDIT_CARD')) return 'DOKU Kartu Kredit/Debit';
  if (c.includes('EMONEY') || c.includes('OVO') || c.includes('DANA') || c.includes('SHOPEEPAY') || c.includes('LINKAJA')) {
    return `DOKU ${c.replace(/_/g, ' ')}`;
  }
  if (c) return `DOKU ${c.replace(/_/g, ' ')}`;
  if (a) return `DOKU ${a}`;
  return 'DOKU';
}
