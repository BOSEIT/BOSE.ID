"use client";

import Link from 'next/link';
import { Plus, Minus, Send } from 'lucide-react';
import { useState } from 'react';
import { db } from '@/lib/firebase';
import { collection, addDoc, serverTimestamp, query, where, getDocs } from 'firebase/firestore';

export default function Footer() {
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterStatus, setNewsletterStatus] = useState<'idle' | 'loading' | 'success' | 'exists'>('idle');

  const toggleSection = (section: string) => {
    setOpenSection(openSection === section ? null : section);
  };

  const handleNewsletterSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    const email = newsletterEmail.trim().toLowerCase();
    if (!email || !email.includes('@')) return;
    setNewsletterStatus('loading');
    try {
      const q = query(collection(db, 'newsletter_subscribers'), where('email', '==', email));
      const snap = await getDocs(q);
      if (!snap.empty) {
        setNewsletterStatus('exists');
        return;
      }
      await addDoc(collection(db, 'newsletter_subscribers'), {
        email,
        subscribedAt: serverTimestamp(),
        source: 'footer',
      });
      setNewsletterStatus('success');
      setNewsletterEmail('');
    } catch {
      setNewsletterStatus('idle');
    }
  };

  return (
    <footer className="bg-white text-[#191919] pt-12 md:pt-16 pb-8 font-sans border-t border-gray-200">
      <div className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-0 lg:gap-10 py-6 md:py-10 border-b border-gray-200">
          
          {/* Kolom 1: Customer Care */}
          <div className="flex flex-col border-b border-gray-100 lg:border-0 py-4 lg:py-0">
            <button onClick={() => toggleSection('care')} className="flex justify-between items-center lg:cursor-default w-full text-left">
              <h4 className="font-black md:font-bold text-[15px] md:text-[13px] uppercase md:normal-case tracking-widest md:tracking-normal text-black">Customer Care</h4>
              <div className="lg:hidden text-gray-400">
                {openSection === 'care' ? <Minus size={18} /> : <Plus size={18} />}
              </div>
            </button>
            <div className={`flex-col gap-4 mt-6 lg:mt-4 lg:flex overflow-hidden transition-all duration-500 ${openSection === 'care' ? 'flex max-h-[500px] opacity-100' : 'hidden max-h-0 opacity-0 lg:max-h-full lg:opacity-100'}`}>
              <a href="https://service.bettersound.id" target="_blank" rel="noopener noreferrer" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">Repair & Replacement</a>
              <Link href="/track" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">Order Tracking</Link>
              <Link href="/warranty" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">Check Warranty</Link>
              <Link href="/login" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">Sign In or Join My Bose</Link>
              <Link href="/contact-us" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">Contact Us</Link>
            </div>
          </div>

          {/* Kolom 2: Our company */}
          <div className="flex flex-col border-b border-gray-100 lg:border-0 py-4 lg:py-0">
            <button onClick={() => toggleSection('company')} className="flex justify-between items-center lg:cursor-default w-full text-left">
              <h4 className="font-black md:font-bold text-[15px] md:text-[13px] uppercase md:normal-case tracking-widest md:tracking-normal text-black">Our company</h4>
              <div className="lg:hidden text-gray-400">
                {openSection === 'company' ? <Minus size={18} /> : <Plus size={18} />}
              </div>
            </button>
            <div className={`flex-col gap-4 mt-6 lg:mt-4 lg:flex overflow-hidden transition-all duration-500 ${openSection === 'company' ? 'flex max-h-[500px] opacity-100' : 'hidden max-h-0 opacity-0 lg:max-h-full lg:opacity-100'}`}>
              <Link href="/about" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">About Us</Link>
              <Link href="/stores" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">Find a Store</Link>
              <a href="https://recruitment.intiberkatjaya.com" target="_blank" rel="noopener noreferrer" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">Careers</a>
            </div>
          </div>

          {/* Kolom 3: Offers */}
          <div className="flex flex-col border-b border-gray-100 lg:border-0 py-4 lg:py-0">
            <button onClick={() => toggleSection('offers')} className="flex justify-between items-center lg:cursor-default w-full text-left">
              <h4 className="font-black md:font-bold text-[15px] md:text-[13px] uppercase md:normal-case tracking-widest md:tracking-normal text-black">Offers</h4>
              <div className="lg:hidden text-gray-400">
                {openSection === 'offers' ? <Minus size={18} /> : <Plus size={18} />}
              </div>
            </button>
            <div className={`flex-col gap-4 mt-6 lg:mt-4 lg:flex overflow-hidden transition-all duration-500 ${openSection === 'offers' ? 'flex max-h-[500px] opacity-100' : 'hidden max-h-0 opacity-0 lg:max-h-full lg:opacity-100'}`}>
              <Link href="/corporate-gifting" className="text-[14px] md:text-[13px] font-medium text-gray-600 hover:text-black hover:underline">Corporate Gifting</Link>
            </div>
          </div>

          {/* Kolom 4: Apps */}
          <div className="flex flex-col py-4 lg:py-0">
            <h4 className="font-black md:font-bold text-[15px] md:text-[13px] uppercase md:normal-case tracking-widest md:tracking-normal text-black mb-6 lg:mb-2">Bose Apps</h4>
            <div className="flex flex-col gap-6 lg:mt-4">
              <Link href="/bose-apps#bose-app" className="flex items-center gap-4 cursor-pointer group">
                <div className="w-12 h-12 rounded-none flex items-center justify-center shadow-sm border border-gray-200 group-hover:border-black group-hover:scale-105 transition-all overflow-hidden bg-gray-50">
                  <img src="/bose-app-icon.png" alt="Bose App" className="w-full h-full object-cover" />
                </div>
                <span className="text-[14px] md:text-[13px] font-bold text-gray-600 group-hover:text-black hover:underline">Bose App</span>
              </Link>
              <Link href="/bose-apps#bose-connect" className="flex items-center gap-4 cursor-pointer group">
                <div className="w-12 h-12 rounded-none flex items-center justify-center shadow-sm border border-gray-200 group-hover:border-black group-hover:scale-105 transition-all overflow-hidden bg-gray-50">
                  <img src="/bose-connect-icon.png" alt="Bose Connect" className="w-full h-full object-cover" />
                </div>
                <span className="text-[14px] md:text-[13px] font-bold text-gray-600 group-hover:text-black hover:underline">Bose Connect</span>
              </Link>
              <Link href="/bose-apps#bose-qce" className="flex items-center gap-4 cursor-pointer group">
                <div className="w-12 h-12 rounded-none flex items-center justify-center shadow-sm border border-gray-200 group-hover:border-black group-hover:scale-105 transition-all overflow-hidden bg-gray-50">
                  <img src="/bose-qce-icon.png" alt="Bose QC Earbuds" className="w-full h-full object-cover" />
                </div>
                <span className="text-[14px] md:text-[13px] font-bold text-gray-600 group-hover:text-black hover:underline">Bose QC Earbuds</span>
              </Link>
            </div>
          </div>
        </div>

{/* Newsletter */}
        <div className="py-8 border-b border-gray-200 flex flex-col md:flex-row items-start md:items-center gap-4 md:gap-10">
          <div className="shrink-0">
            <p className="font-black text-[13px] uppercase tracking-widest text-black">Stay in the Loop</p>
            <p className="text-[12px] text-gray-500 mt-1">Dapatkan penawaran eksklusif & info produk terbaru.</p>
          </div>
          <form onSubmit={handleNewsletterSubmit} className="flex gap-2 w-full max-w-md">
            <input
              type="email"
              value={newsletterEmail}
              onChange={e => setNewsletterEmail(e.target.value)}
              placeholder="Masukkan email Anda..."
              disabled={newsletterStatus === 'success'}
              className="flex-1 border border-gray-300 rounded-md px-4 py-2.5 text-[13px] outline-none focus:border-black transition-colors disabled:bg-gray-50 disabled:text-gray-400"
            />
            <button
              type="submit"
              disabled={newsletterStatus === 'loading' || newsletterStatus === 'success'}
              className="bg-[#131317] text-white px-4 py-2.5 rounded-md flex items-center gap-2 text-[11px] font-black uppercase tracking-widest hover:bg-black/80 transition-colors disabled:opacity-50 shrink-0"
            >
              <Send size={13} />
              {newsletterStatus === 'loading' ? '...' : newsletterStatus === 'success' ? 'Terdaftar!' : 'Subscribe'}
            </button>
          </form>
          {newsletterStatus === 'exists' && (
            <p className="text-[11px] text-amber-600 font-bold">Email ini sudah terdaftar.</p>
          )}
        </div>

{/* Social Icons & Copyright */}
        <div className="py-8 flex gap-6 md:gap-8 justify-center lg:justify-start">
           {/* Facebook */}
           <a href="https://id-id.facebook.com/BoseIndonesia/" target="_blank" rel="noopener noreferrer" className="text-black hover:text-gray-500 transition-colors">
              <svg width="20" height="20" fill="currentColor" viewBox="0 0 24 24"><path d="M22.675 0h-21.35c-.732 0-1.325.593-1.325 1.325v21.351c0 .731.593 1.324 1.325 1.324h11.495v-9.294h-3.128v-3.622h3.128v-2.671c0-3.1 1.893-4.788 4.659-4.788 1.325 0 2.463.099 2.795.143v3.24l-1.918.001c-1.504 0-1.795.715-1.795 1.763v2.313h3.587l-.467 3.622h-3.12v9.293h6.116c.73 0 1.323-.593 1.323-1.325v-21.35c0-.732-.593-1.325-1.325-1.325z"/></svg>
           </a>
           {/* Instagram */}
           <a href="https://www.instagram.com/bose.by.pai?igsh=ZGQwdTk0MHBuNGxk" target="_blank" rel="noopener noreferrer" className="text-black hover:text-gray-500 transition-colors">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg>
           </a>
           {/* YouTube */}
           <a href="https://youtube.com/@bosebypai?si=Anq9Xp_2yPVJCNVE" target="_blank" rel="noopener noreferrer" className="text-black hover:text-gray-500 transition-colors">
              <svg width="20" height="20" fill="currentColor" viewBox="0 0 24 24"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-5.818 3.568z"/></svg>
           </a>
           {/* TikTok */}
           <a href="https://www.tiktok.com/@bose.by.pai?_r=1&_t=ZS-97CYqKOLdjx" target="_blank" rel="noopener noreferrer" className="text-black hover:text-gray-500 transition-colors">
              <svg width="20" height="20" fill="currentColor" viewBox="0 0 24 24"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z"/></svg>
           </a>
        </div>

        <div className="pt-8 border-t border-gray-200 flex flex-col xl:flex-row gap-6 text-[12px] text-gray-500 font-bold justify-between items-center lg:items-start text-center lg:text-left">
          <p className="whitespace-nowrap">© {new Date().getFullYear()} PT Prima Audio Indonesia.</p>
          <div className="flex flex-wrap justify-center lg:justify-end gap-x-6 gap-y-3 uppercase tracking-widest text-[10px] items-center">
            <Link href="/legal?tab=legal" className="hover:text-black transition-colors">Legal Notice</Link>
            <Link href="/legal?tab=privacy" className="hover:text-black transition-colors">Privacy Policy</Link>
            <Link href="/legal?tab=terms" className="hover:text-black transition-colors">Terms of Use</Link>
            {/* [+] TAMBAHAN: Tombol untuk membuka ulang Cookie Preferences */}
            <button 
              onClick={() => window.dispatchEvent(new Event('openCookiePreferences'))} 
              className="hover:text-black transition-colors uppercase tracking-widest"
            >
              Cookie Settings
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}