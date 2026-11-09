import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { order_id, gross_amount, payment_type, bank, token_id, customer_details } = body;

    // 1. Ambil Server Key dari .env
    const serverKey = process.env.MIDTRANS_SERVER_KEY || '';
    
    // Core API mewajibkan Server Key di-encode ke format Base64 (Syarat wajib Midtrans)
    const base64ServerKey = Buffer.from(serverKey + ':').toString('base64');
    
    // 2. Endpoint Core API (Gunakan Sandbox dulu untuk testing)
    const apiUrl = 'https://api.sandbox.midtrans.com/v2/charge'; 

    // 3. Susun Payload Dasar
    const payload: any = {
      payment_type: payment_type,
      transaction_details: {
        order_id: order_id,
        gross_amount: gross_amount,
      },
      customer_details: customer_details,
    };

    // 4. LOGIKA A: Jika Pembeli memilih Virtual Account (misal BCA/Mandiri)
    if (payment_type === 'bank_transfer') {
      payload.bank_transfer = { bank: bank };
    }
    
    // 5. LOGIKA B: Jika Pembeli memilih Kartu Kredit
    if (payment_type === 'credit_card') {
      payload.credit_card = {
        token_id: token_id, // Token rahasia hasil enkripsi browser
        authentication: true // Wajib 'true' agar memunculkan layar OTP (3D Secure) dari bank
      };
    }

    // 6. Tembak Data ke Midtrans
    const response = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': `Basic ${base64ServerKey}`
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();
    
    // Jika sukses, kembalikan data ke Frontend (nanti berisi Nomor VA atau Link OTP)
    return NextResponse.json({ success: true, data });

  } catch (error: any) {
    console.error("Core API Error:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}