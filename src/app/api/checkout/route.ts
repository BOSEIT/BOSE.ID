import { NextResponse } from 'next/server';
import { webSaleError } from '@/lib/webSaleGuard';
import { isCheckoutPreviewServer } from '@/lib/previewMode';
import { dbAdmin, verifyFirebaseToken, verifyAdminRequest } from '@/lib/firebaseAdmin';
import { validatePromoCode, computeDiscountAmount } from '@/lib/promoValidation';
import { getCheckoutCatalog, type SanityCatalogBundle, type SanityCatalogProduct } from '@/lib/sanityCatalogSync';

interface VerifiedItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

function matchCartPrices(
  cart: any[],
  allProducts: SanityCatalogProduct[],
  bundles: SanityCatalogBundle[]
): { verified: VerifiedItem[]; errors: string[]; hasMismatchOrMissing: boolean } {
  const errors: string[] = [];
  const verified: VerifiedItem[] = [];
  let hasMismatchOrMissing = false;

  for (const item of cart) {
    if (!item?.id || typeof item.price !== 'number' || !item.quantity || item.quantity < 1) {
      errors.push(`Item keranjang tidak valid: ${item?.name || item?.id || '(tanpa nama)'}`);
      continue;
    }

    let expectedPrice: number | null = null;

    if (typeof item.id === 'string' && item.id.endsWith('-main') && item.bundleTitle) {
      const bundle = bundles.find((b) => b.title === item.bundleTitle);
      const slug = item.id.slice(0, -5);
      if (bundle && bundle.mainSlug === slug && typeof bundle.mainPrice === 'number') expectedPrice = bundle.mainPrice;
    } else if (typeof item.id === 'string' && item.id.endsWith('-bundle') && item.bundleTitle) {
      const bundle = bundles.find((b) => b.title === item.bundleTitle);
      const slug = item.id.slice(0, -7);
      const bundleItem = bundle?.bundleItems?.find((b) => b.slug === slug);
      if (bundleItem && typeof bundleItem.price === 'number') {
        expectedPrice = bundleItem.price - Number(bundleItem.discountAmount || 0);
      }
    } else {
      // Produk biasa — id-nya "${_id}" atau "${_id}-${warna}" (lihat AddToCartButton).
      const exact = allProducts.find((p) => p._id === item.id);
      const prefixed = exact ? null : allProducts.find((p) => item.id.startsWith(`${p._id}-`));
      const match = exact || prefixed;
      if (match) expectedPrice = match.price;
    }

    if (expectedPrice === null) {
      hasMismatchOrMissing = true;
      errors.push(`Produk "${item.name || item.id}" tidak ditemukan atau sudah tidak tersedia.`);
      continue;
    }
    if (Math.round(item.price) !== Math.round(expectedPrice)) {
      hasMismatchOrMissing = true;
      errors.push(`Harga "${item.name || item.id}" sudah berubah — silakan refresh keranjang.`);
      continue;
    }

    verified.push({ id: item.id, name: item.name, price: expectedPrice, quantity: item.quantity });
  }

  return { verified, errors, hasMismatchOrMissing };
}

// Validasi harga server-side: baca dari Firestore snapshot (0 hit Sanity saat normal, di-sync saat webhook Publish).
// Jika ada selisih/produk baru dan snapshot belum barusan disegarkan, lakukan 1x self-healing sync ke Sanity.
async function verifyCartPrices(cart: any[]): Promise<{ verified: VerifiedItem[]; errors: string[] }> {
  const initialCatalog = await getCheckoutCatalog({ forceRefresh: false });
  const firstPass = matchCartPrices(cart, initialCatalog.products, initialCatalog.bundles);

  if (firstPass.hasMismatchOrMissing && !initialCatalog.freshSynced) {
    try {
      const refreshed = await getCheckoutCatalog({ forceRefresh: true });
      const secondPass = matchCartPrices(cart, refreshed.products, refreshed.bundles);
      return { verified: secondPass.verified, errors: secondPass.errors };
    } catch {
      // Tetap gunakan hasil pass pertama jika sync ulang gagal
    }
  }

  return { verified: firstPass.verified, errors: firstPass.errors };
}

export async function POST(request: Request) {
  // Mode preview: pembayaran dikunci di sisi server (tidak pernah membuat transaksi Midtrans)
  if (isCheckoutPreviewServer()) {
    return NextResponse.json({ error: 'Mode preview: pembayaran dinonaktifkan.' }, { status: 403 });
  }
  try {
    // Proteksi origin
    const origin = request.headers.get('origin') || request.headers.get('referer') || '';
    const allowedOrigin = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
    const isVercel = origin.includes('.vercel.app');
    const isLocalhost = origin.includes('localhost') || origin.includes('127.0.0.1');
    const isValidOrigin = !origin || origin.startsWith(allowedOrigin) || isVercel || isLocalhost;

    if (!isValidOrigin) {
      console.warn(`[SECURITY] Checkout dari origin tidak diizinkan: ${origin}`);
      return NextResponse.json({ error: 'Akses Ditolak. Sumber request tidak diizinkan.' }, { status: 403 });
    }

    const body = await request.json();
    const { cart, shippingCost, shippingSubsidy, discount, customerName, customerEmail, customerPhone, address, storeId, splitCashDeduction, source, pointsUsed, promoCode, userTier } = body;

    const finalStoreId: string = storeId || 'gudang-utama';

    if (!Array.isArray(cart) || cart.length === 0) {
      return NextResponse.json({ error: 'Keranjang kosong.' }, { status: 400 });
    }

    // POS (kasir toko fisik) itu jalur trust yang beda — staff-nya udah login dan
    // sering jual dengan harga custom/nego, jadi TIDAK dicocokin ke katalog Sanity
    // kayak checkout web publik. Tapi klaim "source: pos" doang gampang dipalsuin
    // dari request langsung — makanya wajib dibuktikan pakai token staff asli dulu,
    // bukan cuma dipercaya dari body request.
    const isPos = source === 'pos';
    if (isPos) {
      const staff = await verifyAdminRequest(request);
      if (!staff) {
        console.warn('[SECURITY] Checkout source=pos ditolak — token staff tidak valid.');
        return NextResponse.json({ error: 'Akses POS tidak sah.' }, { status: 403 });
      }
      // Sama dengan akses halaman kasir; role lain hanya kalau dicentang POS di User & Staf.
      if (!['SUPERADMIN', 'ADMIN'].includes(staff.role)
        && !(await dbAdmin.collection('users').doc(staff.uid).get()).data()?.permissions?.pos) {
        return NextResponse.json({ error: 'Akun ini tidak punya akses kasir.' }, { status: 403 });
      }
    }

    // Barang disembunyikan, warna dimatikan, atau stok habis tidak boleh dibeli lewat web (kasir toko tidak dibatasi).
    if (!isPos) {
      const blocked = await webSaleError(cart);
      if (blocked) return NextResponse.json({ error: blocked }, { status: 400 });
    }

    let itemDetails: { id: string; price: number; quantity: number; name: string }[];
    if (isPos) {
      itemDetails = cart.map((item: any) => ({
        id: String(item.id).substring(0, 50),
        price: Math.round(item.price),
        quantity: item.quantity,
        name: String(item.name || item.id).substring(0, 50),
      }));
    } else {
      const { verified, errors: priceErrors } = await verifyCartPrices(cart);
      if (priceErrors.length > 0) {
        console.warn('[SECURITY] Checkout ditolak — item tidak valid:', priceErrors);
        return NextResponse.json({ error: priceErrors[0], detail: priceErrors }, { status: 400 });
      }
      itemDetails = verified.map((item) => ({
        id: item.id.substring(0, 50),
        price: Math.round(item.price),
        quantity: item.quantity,
        name: (item.name || item.id).substring(0, 50),
      }));
    }

    const serverKey = process.env.MIDTRANS_SERVER_KEY;
    if (!serverKey) {
      return NextResponse.json({ error: 'Server Key Midtrans belum di-setting.' }, { status: 500 });
    }

    // Format BOSE-{MMYY}{4 digit acak} (mis. BOSE-08260001) gantiin WEB-/POS-{timestamp}
    // yang keliatan kurang rapi buat customer. Prefix "BOSE-" cocokin pola yang udah
    // dikenali fitur search order ID di admin9726/orders (lihat isSearchingSpecificOrder).
    // Dicek dulu ke Firestore biar nggak tabrakan sama order lain di bulan yang sama
    // (orderId ini juga dipakai sebagai Midtrans order_id, harus unik) — retry
    // beberapa kali kalau kebetulan bentrok.
    const orderId = await (async () => {
      const now = new Date();
      const mmYY = `${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getFullYear()).slice(-2)}`;
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = `BOSE-${mmYY}${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
        const existing = await dbAdmin.collection('orders').where('orderId', '==', candidate).limit(1).get();
        if (existing.empty) return candidate;
      }
      // Extremely unlikely fallback — space exhausted, tambahin detik biar tetap unik.
      return `BOSE-${mmYY}${String(now.getSeconds()).padStart(2, '0')}${String(Math.floor(Math.random() * 100)).padStart(2, '0')}`;
    })();

    const itemsTotal = itemDetails.reduce((sum: number, item: any) => sum + (item.price * item.quantity), 0);

    if (shippingCost && shippingCost > 0) {
      const subsidyNote = shippingSubsidy > 0 ? ` (-Rp${Math.round(shippingSubsidy).toLocaleString('id-ID')} subsidi)` : '';
      itemDetails.push({ id: 'SHIPPING-FEE', price: Math.round(shippingCost), quantity: 1, name: `Ongkos Kirim JNE${subsidyNote}`.substring(0, 50) });
    }

    // Diskon promo di-recompute dari nol di server (kode + subtotal yang udah
    // diverifikasi), bukan percaya nominal `discount` yang dikirim client — dulu
    // itemnya cuma di-cap ke total pesanan tapi nggak pernah dicek beneran valid.
    // POS dikecualikan (belum kirim promoCode ke sini, staff nerapin diskon
    // langsung di kasir) — tetap pakai nominal `discount` yang lama biar nggak regresi.
    let finalDiscount = 0;
    if (!isPos && promoCode) {
      const promoResult = await validatePromoCode({ code: promoCode, subtotal: itemsTotal, userTier, userId: body.userId || null });
      if (!promoResult.ok) {
        return NextResponse.json({ error: promoResult.error }, { status: 400 });
      }
      finalDiscount = computeDiscountAmount(promoResult, itemsTotal, shippingCost || 0);
    } else if (isPos) {
      finalDiscount = Number(discount) || 0;
    }
    const maxAllowedDiscount = itemsTotal + (shippingCost || 0);
    if (finalDiscount > maxAllowedDiscount) finalDiscount = maxAllowedDiscount;
    if (finalDiscount > 0) {
      itemDetails.push({ id: 'PROMO-DISCOUNT', price: -Math.round(finalDiscount), quantity: 1, name: 'Promo Discount' });
    }

    if (splitCashDeduction && splitCashDeduction > 0) {
      itemDetails.push({ id: 'SPLIT-CASH-DEDUCT', price: -Math.round(splitCashDeduction), quantity: 1, name: 'Telah Dibayar Tunai (Split Cash)' });
    }

    // Poin reward cuma dipercaya kalau ada ID token Firebase yang valid DAN saldo
    // poin akun itu beneran cukup — sebelumnya pointsUsed dipercaya mentah dari
    // body request, siapa pun bisa klaim ribuan poin tanpa akun/saldo asli.
    // Token yang dikirim POS itu punya KASIR, bukan pemilik poin (pelanggan dipilih
    // manual di layar kasir) — UI kasir sudah nge-cap input-nya ke saldo asli
    // pelanggan, tapi itu cuma pengaman di browser. Kasir nakal yang manggil API
    // ini langsung (skip UI) masih bisa klaim poin sembarangan tanpa ini —
    // makanya tetap dicocokin ke saldo asli lewat `customerId` yang dikirim POS.
    let finalPointsUsed = 0;
    if (pointsUsed && pointsUsed > 0) {
      const customerId = isPos ? body.customerId : null;
      if (isPos && customerId) {
        const userSnap = await dbAdmin.collection('users').doc(customerId).get();
        const realBalance = Number(userSnap.data()?.bosePoints || 0);
        finalPointsUsed = Math.min(Number(pointsUsed), realBalance);
      } else if (!isPos) {
        const authUser = await verifyFirebaseToken(request);
        if (authUser) {
          const userSnap = await dbAdmin.collection('users').doc(authUser.uid).get();
          const realBalance = Number(userSnap.data()?.bosePoints || 0);
          finalPointsUsed = Math.min(Number(pointsUsed), realBalance);
        } else {
          console.warn('[SECURITY] pointsUsed diklaim tanpa token Firebase yang valid — diabaikan.');
        }
      } else {
        console.warn('[SECURITY] POS mengklaim pointsUsed tanpa customerId — diabaikan.');
      }
    }
    const pointsDiscount = finalPointsUsed * 100;
    if (pointsDiscount > 0) {
      itemDetails.push({ id: 'BOSE-POINTS', price: -Math.round(pointsDiscount), quantity: 1, name: `Bose Points Reward (${finalPointsUsed} pts)` });
    }

    // Harga produk sudah termasuk PPN — taxAmount cuma info breakdown dari client,
    // tidak ditambahkan lagi ke gross amount (menghindari PPN dobel-charge).

    const grossAmount = Math.max(1, Math.round(itemsTotal + (shippingCost || 0) - finalDiscount - pointsDiscount - (splitCashDeduction || 0)));
    const authString = Buffer.from(serverKey + ':').toString('base64');

    const siteUrl = (origin.startsWith('http') ? origin : null) || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
    const midtransPayload: Record<string, unknown> = {
      transaction_details: { order_id: orderId, gross_amount: grossAmount },
      credit_card: {
        secure: true,
        installment: {
          required: false,
          terms: { bni: [3, 6, 12], mandiri: [3, 6, 12], bca: [3, 6, 12], cimb: [3, 6, 12], bri: [3, 6, 12], offline: [3, 6, 12] },
        },
      },
      item_details: itemDetails,
      customer_details: {
        first_name: customerName,
        email: customerEmail,
        phone: customerPhone,
        shipping_address: {
          first_name: customerName,
          phone: customerPhone,
          address: address?.street || '',
          city: address?.city || '',
          postal_code: address?.zip || '',
          country_code: 'IDN',
        },
      },
    };

    if (isPos) {
      midtransPayload.callbacks = { finish: `${siteUrl}/admin9726/pos?payment_done=success&order_id=${orderId}` };
    }

    const isSandbox = serverKey.startsWith('SB-');
    const snapUrl = isSandbox
      ? 'https://app.sandbox.midtrans.com/snap/v1/transactions'
      : 'https://app.midtrans.com/snap/v1/transactions';

    // Midtrans kadang mengalami network blip (mis. ECONNRESET) — retry 2x
    // dengan jeda singkat sebelum menyerah, supaya blip transient tidak
    // langsung digagalkan sebagai error ke customer/kasir.
    let response: Response | undefined;
    let networkError: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await fetch(snapUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Basic ${authString}` },
          body: JSON.stringify(midtransPayload),
        });
        networkError = null;
        break;
      } catch (fetchErr) {
        networkError = fetchErr;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }

    if (!response) {
      console.error('Midtrans Network Error (setelah retry):', networkError);
      return NextResponse.json({ error: 'Tidak dapat menghubungi Midtrans, coba lagi.' }, { status: 503 });
    }

    const data = await response.json();
    if (!response.ok) {
      console.error('Midtrans Reject:', data);
      return NextResponse.json({ error: 'Gagal membuat tagihan', detail: data.error_messages }, { status: response.status });
    }

    return NextResponse.json({ token: data.token, orderId, resolvedStoreId: finalStoreId, verifiedDiscount: finalDiscount, verifiedPointsUsed: finalPointsUsed });
  } catch (error: any) {
    console.error('Backend Checkout Error:', error);
    return NextResponse.json({ error: 'Terjadi kesalahan sistem internal.' }, { status: 500 });
  }
}
