"use client";

import { useState } from 'react';

// Form permintaan penawaran korporat — belum ada backend pengiriman, jadi pesan disusun
// otomatis dan dibuka di WhatsApp Customer Service (nomor resmi) agar benar-benar terkirim.
const WA = '628118009910';

export default function CorporateInquiryForm() {
  const [f, setF] = useState({ name: '', company: '', email: '', phone: '', qty: '10 - 49 unit', note: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const ok = f.name.trim() && f.company.trim() && (f.email.trim() || f.phone.trim());

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ok) return;
    const text = [
      'Halo Bose Indonesia, saya ingin mengajukan penawaran pembelian korporat.',
      `Nama: ${f.name}`, `Perusahaan: ${f.company}`,
      f.email && `Email: ${f.email}`, f.phone && `No. HP: ${f.phone}`,
      `Perkiraan jumlah: ${f.qty}`, f.note && `Kebutuhan: ${f.note}`,
    ].filter(Boolean).join('\n');
    window.open(`https://wa.me/${WA}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const field = 'w-full h-[44px] border-b border-[#ccc] bg-transparent text-[15px] outline-none focus:border-[#181818] placeholder:text-[#aaa]';
  const label = 'block text-[12px] text-[rgba(24,24,24,0.55)] mb-[2px]';
  return (
    <form onSubmit={submit} className="space-y-[22px]">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-[22px]">
        <div><label className={label}>Nama *</label><input className={field} value={f.name} onChange={set('name')} placeholder="Nama lengkap" /></div>
        <div><label className={label}>Perusahaan *</label><input className={field} value={f.company} onChange={set('company')} placeholder="Nama perusahaan" /></div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-[22px]">
        <div><label className={label}>Email kantor</label><input type="email" className={field} value={f.email} onChange={set('email')} placeholder="nama@perusahaan.com" /></div>
        <div><label className={label}>No. HP / WhatsApp</label><input className={field} value={f.phone} onChange={set('phone')} placeholder="0812xxxxxxx" /></div>
      </div>
      <div>
        <label className={label}>Perkiraan jumlah</label>
        <select className={field} value={f.qty} onChange={set('qty')}>
          <option>10 - 49 unit</option><option>50 - 199 unit</option><option>200+ unit</option>
        </select>
      </div>
      <div><label className={label}>Kebutuhan (opsional)</label><textarea rows={3} className={`${field} h-auto py-[8px]`} value={f.note} onChange={set('note')} placeholder="Produk yang diminati, tenggat waktu, dll." /></div>
      <button type="submit" disabled={!ok} className="w-full h-[50px] bg-[#181818] text-white text-[15px] hover:bg-black/80 disabled:opacity-40 disabled:cursor-not-allowed">Ajukan lewat WhatsApp</button>
      <p className="text-[12px] text-[rgba(24,24,24,0.5)] text-center">Pesan akan terisi otomatis dan dikirim ke WhatsApp Customer Service Bose Indonesia.</p>
    </form>
  );
}
