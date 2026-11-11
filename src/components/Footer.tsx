"use client";

/**
 * Footer storefront — struktur bose.co.kr (diukur dari DOM-nya):
 * 1) Kolom menu: latar #181818, kolom selebar 217px mulai x=70 (konten 1300px),
 *    judul Poppins 16px putih, link 14px #999 berjarak 36px.
 * 2) Info kontak & perusahaan: #181818, judul 16px bold #f8f8f8, teks 13px #999.
 * 3) Pita legal putih: 12px #3b3b3b, rata tengah.
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { db } from '@/lib/firebase';
import { collection, addDoc, serverTimestamp, query, where, getDocs } from 'firebase/firestore';

type FooterCol = { title: string; links: { label: string; href: string; external?: boolean }[] };
const COLUMNS: FooterCol[] = [
  { title: 'Tentang Kami', links: [
    { label: 'Tentang PAI', href: '/about' },
    { label: 'Kenapa Beli di PAI', href: '/about#kenapa-beli' },
    { label: 'Toko Kami', href: '/stores' },
    { label: 'Karier', href: 'https://recruitment.intiberkatjaya.com', external: true },
  ] },
  { title: 'Headphones', links: [
    { label: 'Semua Headphones', href: '/shop?category=headphones' },
    { label: 'Earbuds', href: '/shop?category=earbuds' },
  ] },
  { title: 'Speaker', links: [
    { label: 'Semua Speaker', href: '/shop?category=speakers' },
    { label: 'Home Theater', href: '/shop?category=home-theater' },
    { label: 'Amplifier', href: '/shop?category=amplifiers' },
  ] },
  { title: 'Penawaran', links: [
    { label: 'Mega Promo', href: '/shop?filter=sale' },
    { label: 'Produk Baru', href: '/shop?filter=new' },
    { label: 'Corporate Gifting', href: '/corporate-gifting' },
  ] },
  { title: 'Bose Apps', links: [
    { label: 'Bose App', href: '/bose-apps#bose-app' },
    { label: 'Bose Connect', href: '/bose-apps#bose-connect' },
    { label: 'Bose QC Earbuds', href: '/bose-apps#bose-qce' },
  ] },
  { title: 'Layanan Pelanggan', links: [
    { label: 'FAQ', href: '/faq' },
    { label: 'Service Center', href: '/service' },
    { label: 'Lacak Pesanan', href: '/track' },
    { label: 'Cek Garansi', href: '/warranty' },
    { label: 'Hubungi Kami', href: '/contact-us' },
    { label: 'Masuk / Daftar', href: '/login' },
  ] },
];

export default function Footer() {
  const [open, setOpen] = useState<string | null>(null);
  const [columns, setColumns] = useState<FooterCol[]>(COLUMNS);
  const [csLabel, setCsLabel] = useState('WhatsApp 0811-8009-910');
  const [csUrl, setCsUrl] = useState('https://wa.me/628118009910');
  const [companyLine, setCompanyLine] = useState('PT Prima Audio Indonesia — Distributor resmi Bose di Indonesia');

  // Teks dari Sanity (Pengaturan Situs → Footer & Info Produk); bila kosong tetap pakai teks bawaan di atas.
  useEffect(() => {
    fetch('/api/site-content').then((r) => r.json()).then((d) => {
      const cols = (d?.footerColumns || []).filter((c: any) => c?.title && c?.links?.length)
        .map((c: any) => ({ title: c.title, links: c.links.filter((l: any) => l?.label && l?.href) }));
      if (cols.length) setColumns(cols);
      if (d?.footerCsLabel) setCsLabel(d.footerCsLabel);
      if (d?.footerCsUrl) setCsUrl(d.footerCsUrl);
      if (d?.footerCompanyLine) setCompanyLine(d.footerCompanyLine);
    }).catch(() => {});
  }, []);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterStatus, setNewsletterStatus] = useState<'idle' | 'loading' | 'success' | 'exists'>('idle');

  const handleNewsletterSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const email = newsletterEmail.trim().toLowerCase();
    if (!email || !email.includes('@')) return;
    setNewsletterStatus('loading');
    try {
      const q = query(collection(db, 'newsletter_subscribers'), where('email', '==', email));
      const snap = await getDocs(q);
      if (!snap.empty) { setNewsletterStatus('exists'); return; }
      await addDoc(collection(db, 'newsletter_subscribers'), { email, subscribedAt: serverTimestamp(), source: 'footer' });
      setNewsletterStatus('success');
      setNewsletterEmail('');
    } catch {
      setNewsletterStatus('idle');
    }
  };

  const linkEl = (l: { label: string; href: string; external?: boolean }) => l.external
    ? <a href={l.href} target="_blank" rel="noopener noreferrer" className="text-[14px] leading-[23.8px] text-[#999] hover:text-white transition-colors">{l.label}</a>
    : <Link href={l.href} className="text-[14px] leading-[23.8px] text-[#999] hover:text-white transition-colors">{l.label}</Link>;

  return (
    <footer className="kr-ui">
      {/* 1. KOLOM MENU */}
      <div className="bg-[#181818] text-white">
        <div className="max-w-[1340px] mx-auto px-[15px] md:px-[20px] pt-8 pb-6 md:pt-[95px] md:pb-[70px]">
          <div className="hidden md:grid grid-cols-6">
            {columns.map((col) => (
              <div key={col.title}>
                <p className="font-poppins text-[16px] leading-[22.4px] text-white mb-[20px]">{col.title}</p>
                <ul className="flex flex-col gap-[12px]">
                  {col.links.map((l) => <li key={l.label}>{linkEl(l)}</li>)}
                </ul>
              </div>
            ))}
          </div>
          {/* HP: akordeon */}
          <div className="md:hidden divide-y divide-white/10">
            {columns.map((col) => (
              <div key={col.title}>
                <button type="button" onClick={() => setOpen(open === col.title ? null : col.title)} aria-expanded={open === col.title}
                  className="font-poppins w-full flex items-center justify-between py-3.5 text-[15px] text-white text-left">
                  {col.title}
                  <ChevronDown size={16} className={`text-[#999] transition-transform ${open === col.title ? 'rotate-180' : ''}`} />
                </button>
                {open === col.title && (
                  <ul className="flex flex-col gap-2 pb-4">
                    {col.links.map((l) => <li key={l.label}>{linkEl(l)}</li>)}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 2. INFO KONTAK & PERUSAHAAN */}
      <div className="bg-[#181818] text-white border-t border-white/5">
        <div className="max-w-[1340px] mx-auto px-[15px] md:px-[20px] py-8 md:pt-[58px] md:pb-[60px] md:grid md:grid-cols-[217px_1fr_auto] md:gap-0">
          <div className="mb-5 md:mb-0">
            <img src="/bose-logo.png" alt="Bose" className="h-[22px] w-auto brightness-0 invert opacity-90" />
          </div>
          <div>
            <p className="text-[15px] md:text-[16px] font-bold leading-[32px] text-[#f8f8f8]">
              Layanan Pelanggan : <a href={csUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">{csLabel}</a>
            </p>
            <p className="text-[13px] leading-[26px] text-[#999] mt-1.5">
              {companyLine}
            </p>
            <p className="text-[12px] font-bold leading-[20.4px] text-[#999] mt-4 flex flex-wrap gap-x-3">
              <Link href="/legal?tab=terms" className="hover:text-white">Syarat Penggunaan</Link><span aria-hidden="true">I</span>
              <Link href="/legal?tab=privacy" className="hover:text-white">Kebijakan Privasi</Link><span aria-hidden="true">I</span>
              <Link href="/legal?tab=legal" className="hover:text-white">Informasi Legal</Link>
            </p>
            <div className="flex gap-5 mt-5">
              <a href="https://id-id.facebook.com/BoseIndonesia/" target="_blank" rel="noopener noreferrer" aria-label="Facebook" className="text-[#999] hover:text-white transition-colors">
              <svg width="20" height="20" fill="currentColor" viewBox="0 0 24 24"><path d="M22.675 0h-21.35c-.732 0-1.325.593-1.325 1.325v21.351c0 .731.593 1.324 1.325 1.324h11.495v-9.294h-3.128v-3.622h3.128v-2.671c0-3.1 1.893-4.788 4.659-4.788 1.325 0 2.463.099 2.795.143v3.24l-1.918.001c-1.504 0-1.795.715-1.795 1.763v2.313h3.587l-.467 3.622h-3.12v9.293h6.116c.73 0 1.323-.593 1.323-1.325v-21.35c0-.732-.593-1.325-1.325-1.325z"/></svg>
           </a>
              <a href="https://www.instagram.com/bose.by.pai?igsh=ZGQwdTk0MHBuNGxk" target="_blank" rel="noopener noreferrer" aria-label="Instagram" className="text-[#999] hover:text-white transition-colors">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg>
           </a>
              <a href="https://youtube.com/@bosebypai?si=Anq9Xp_2yPVJCNVE" target="_blank" rel="noopener noreferrer" aria-label="YouTube" className="text-[#999] hover:text-white transition-colors">
              <svg width="20" height="20" fill="currentColor" viewBox="0 0 24 24"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-5.818 3.568z"/></svg>
           </a>
              <a href="https://www.tiktok.com/@bose.by.pai?_r=1&_t=ZS-97CYqKOLdjx" target="_blank" rel="noopener noreferrer" aria-label="TikTok" className="text-[#999] hover:text-white transition-colors">
              <svg width="20" height="20" fill="currentColor" viewBox="0 0 24 24"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z"/></svg>
           </a>
            </div>
          </div>
          <form onSubmit={handleNewsletterSubmit} className="mt-7 md:mt-0 md:w-[340px]">
            <p className="text-[13px] font-bold text-[#f8f8f8]">Dapatkan info promo & produk terbaru</p>
            <div className="flex mt-2.5">
              <input type="email" value={newsletterEmail} onChange={(e) => setNewsletterEmail(e.target.value)} placeholder="Alamat email Anda"
                aria-label="Alamat email" disabled={newsletterStatus === 'success'}
                className="flex-1 min-w-0 bg-transparent border border-[#444] px-3 py-2 text-[13px] text-white placeholder:text-[#777] outline-none focus:border-[#999]" />
              <button type="submit" disabled={newsletterStatus === 'loading' || newsletterStatus === 'success'}
                className="shrink-0 bg-white text-[#181818] px-4 text-[12px] font-bold disabled:opacity-60">
                {newsletterStatus === 'loading' ? '...' : newsletterStatus === 'success' ? 'Terdaftar' : 'Daftar'}
              </button>
            </div>
            {newsletterStatus === 'exists' && <p className="text-[12px] text-amber-400 mt-2">Email ini sudah terdaftar.</p>}
          </form>
        </div>
      </div>

      {/* 3. PITA LEGAL */}
      <div className="bg-white py-[30px] px-[15px]">
        <p className="text-[12px] leading-[20.4px] text-[#3b3b3b] text-center">
          Nama usaha: PT Prima Audio Indonesia <span className="mx-2 text-[#ccc]">|</span>
          © {new Date().getFullYear()} PT Prima Audio Indonesia. Hak cipta dilindungi.
        </p>
      </div>
    </footer>
  );
}
