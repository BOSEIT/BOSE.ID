'use client';

import { useState, useEffect } from 'react';
import { X, Check } from 'lucide-react';

export default function CookieBanner() {
  const [showBanner, setShowBanner] = useState(false);
  const [view, setView] = useState<'banner' | 'preferences'>('banner');
  
  // State untuk pilihan toggle di menu preferensi
  const [preferences, setPreferences] = useState({
    analytics: true,
    marketing: false,
  });

  useEffect(() => {
    const raw = localStorage.getItem('bose_cookie_consent');
    if (!raw) {
      setShowBanner(true);
    } else {
      // Re-ask consent after 365 days
      try {
        const parsed = JSON.parse(raw);
        const savedAt = parsed._savedAt ? new Date(parsed._savedAt).getTime() : 0;
        const ageMs = Date.now() - savedAt;
        const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
        if (!savedAt || ageMs > YEAR_MS) {
          localStorage.removeItem('bose_cookie_consent');
          setShowBanner(true);
        }
      } catch {
        localStorage.removeItem('bose_cookie_consent');
        setShowBanner(true);
      }
    }

    // [+] EVENT LISTENER: Untuk membuka modal dari tempat lain (seperti Footer)
    const handleOpenPreferences = () => {
      const existingConsent = localStorage.getItem('bose_cookie_consent');
      if (existingConsent) {
        try {
          const parsed = JSON.parse(existingConsent);
          // Set toggle sesuai pilihan mereka sebelumnya
          setPreferences({
            analytics: parsed.analytics ?? true,
            marketing: parsed.marketing ?? false,
          });
        } catch (e) {
          console.error("Gagal membaca cookie consent", e);
        }
      }
      setShowBanner(true);
      setView('preferences');
    };

    window.addEventListener('openCookiePreferences', handleOpenPreferences);
    return () => window.removeEventListener('openCookiePreferences', handleOpenPreferences);
  }, []);

  const acceptAll = () => {
    const allConsents = { strictlyNecessary: true, analytics: true, marketing: true, _savedAt: new Date().toISOString() };
    localStorage.setItem('bose_cookie_consent', JSON.stringify(allConsents));
    setShowBanner(false);
    window.dispatchEvent(new Event('cookieConsentUpdated')); // [+] TRIGGER EVENT
  };

  const declineAll = () => {
    const minConsents = { strictlyNecessary: true, analytics: false, marketing: false, _savedAt: new Date().toISOString() };
    localStorage.setItem('bose_cookie_consent', JSON.stringify(minConsents));
    setShowBanner(false);
    window.dispatchEvent(new Event('cookieConsentUpdated')); // [+] TRIGGER EVENT
  };

  const savePreferences = () => {
    const savedConsents = { strictlyNecessary: true, ...preferences, _savedAt: new Date().toISOString() };
    localStorage.setItem('bose_cookie_consent', JSON.stringify(savedConsents));
    setShowBanner(false);
    window.dispatchEvent(new Event('cookieConsentUpdated')); // [+] TRIGGER EVENT
  };

  if (!showBanner) return null;

  return (
    <>
      {/* ============================================== */}
      {/* 1. SLIM WHITE BANNER (MINIMALIST & KOTAK TEGAS)  */}
      {/* ============================================== */}
      {view === 'banner' && (
        <div className="fixed bottom-0 left-0 w-full z-[9999] print:hidden bg-white border-t border-gray-200 shadow-[0_-10px_40px_rgba(0,0,0,0.05)] animate-in slide-in-from-bottom duration-500 rounded-none">
          <div className="max-w-[1440px] mx-auto px-4 py-5 md:px-8 md:py-6 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5 md:gap-8">
            
            <div className="flex-1 pr-0 lg:pr-10">
              <h3 className="text-[13px] md:text-[14px] font-black text-[#131317] uppercase tracking-widest mb-1.5">
                Privacy & Cookie Policy
              </h3>
              <p className="text-[12px] md:text-[13px] text-gray-600 font-medium leading-relaxed">
                Kami menggunakan cookies esensial agar situs ini dapat berfungsi, serta cookies analitik dan pemasaran untuk memberikan pengalaman terbaik bagi Anda. 
                <button 
                  onClick={() => setView('preferences')} 
                  className="ml-1.5 inline-block text-[#131317] font-bold underline underline-offset-2 hover:text-gray-500 transition-colors"
                >
                  Kelola Preferensi
                </button>
              </p>
            </div>

            <div className="flex flex-row gap-3 w-full lg:w-auto shrink-0 mt-2 lg:mt-0">
              <button
                onClick={declineAll}
                className="flex-1 lg:flex-none px-6 md:px-8 py-3.5 text-[11px] font-bold tracking-[0.15em] uppercase border border-gray-300 text-[#131317] rounded-none hover:border-black transition-colors duration-300 text-center"
              >
                Tolak
              </button>
              <button
                onClick={acceptAll}
                className="flex-1 lg:flex-none px-6 md:px-8 py-3.5 text-[11px] font-bold tracking-[0.15em] uppercase bg-[#131317] text-white border border-[#131317] rounded-none hover:bg-black transition-colors duration-300 shadow-md text-center"
              >
                Terima Semua
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ============================================== */}
      {/* 2. PREFERENCES MODAL (FLOW SETTING COOKIES)      */}
      {/* ============================================== */}
      {view === 'preferences' && (
        <div className="fixed inset-0 z-[10000] print:hidden bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-2xl rounded-none shadow-2xl flex flex-col max-h-[90vh]">
            
            {/* Header Modal */}
            <div className="p-6 md:p-8 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
              <h3 className="text-xl md:text-2xl font-headline font-black uppercase tracking-tighter text-[#131317]">
                Preferensi Cookies
              </h3>
              <button onClick={() => setView('banner')} className="text-gray-400 hover:text-black transition-colors">
                <X size={24} strokeWidth={1.5} />
              </button>
            </div>

            {/* List Konfigurasi */}
            <div className="p-6 md:p-8 overflow-y-auto flex-1 space-y-8 custom-scrollbar">
              
              {/* Strictly Necessary (Wajib, tidak bisa dimatikan) */}
              <div className="flex flex-col md:flex-row justify-between gap-4">
                <div className="flex-1 pr-4">
                  <h4 className="text-[14px] font-black text-[#131317] uppercase tracking-wide mb-1.5">Cookies Esensial (Wajib)</h4>
                  <p className="text-[12px] text-gray-600 leading-relaxed font-medium">Diperlukan agar website dapat beroperasi dengan normal (seperti menyimpan keranjang belanja dan sesi login). Tidak dapat dinonaktifkan.</p>
                </div>
                <div className="shrink-0 flex items-start mt-1 md:mt-0">
                  <span className="text-[11px] font-bold text-gray-400 uppercase tracking-widest bg-gray-100 px-3 py-1.5 border border-gray-200">Selalu Aktif</span>
                </div>
              </div>

              {/* Analytics Cookies */}
              <div className="flex flex-col md:flex-row justify-between gap-4 border-t border-gray-100 pt-6">
                <div className="flex-1 pr-4">
                  <h4 className="text-[14px] font-black text-[#131317] uppercase tracking-wide mb-1.5">Analitik & Performa</h4>
                  <p className="text-[12px] text-gray-600 leading-relaxed font-medium">Membantu kami memahami bagaimana pengunjung berinteraksi dengan website dengan mengumpulkan dan melaporkan informasi secara anonim (contoh: Google Analytics).</p>
                </div>
                <div className="shrink-0 flex items-start mt-2 md:mt-0">
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" className="sr-only peer" checked={preferences.analytics} onChange={() => setPreferences({ ...preferences, analytics: !preferences.analytics })} />
                    <div className="w-12 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#131317]"></div>
                  </label>
                </div>
              </div>

              {/* Marketing Cookies */}
              <div className="flex flex-col md:flex-row justify-between gap-4 border-t border-gray-100 pt-6">
                <div className="flex-1 pr-4">
                  <h4 className="text-[14px] font-black text-[#131317] uppercase tracking-wide mb-1.5">Pemasaran / Marketing</h4>
                  <p className="text-[12px] text-gray-600 leading-relaxed font-medium">Digunakan untuk melacak pengunjung di seluruh situs web. Tujuannya adalah untuk menampilkan iklan yang relevan dan menarik bagi pengguna (contoh: Meta Pixel, TikTok Pixel).</p>
                </div>
                <div className="shrink-0 flex items-start mt-2 md:mt-0">
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" className="sr-only peer" checked={preferences.marketing} onChange={() => setPreferences({ ...preferences, marketing: !preferences.marketing })} />
                    <div className="w-12 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#131317]"></div>
                  </label>
                </div>
              </div>

            </div>

            {/* Footer Modal */}
            <div className="p-6 md:p-8 border-t border-gray-100 flex flex-col sm:flex-row justify-end gap-3 bg-gray-50/50">
              <button
                onClick={declineAll}
                className="w-full sm:w-auto px-8 py-3.5 text-[11px] font-bold tracking-[0.15em] uppercase border border-gray-300 text-[#131317] rounded-none hover:bg-white transition-colors duration-300 text-center"
              >
                Tolak Semua
              </button>
              <button
                onClick={savePreferences}
                className="w-full sm:w-auto px-8 py-3.5 text-[11px] font-bold tracking-[0.15em] uppercase bg-[#131317] text-white rounded-none hover:bg-black transition-colors duration-300 shadow-md text-center flex items-center justify-center gap-2"
              >
                <Check size={14} /> Simpan Pilihan
              </button>
            </div>

          </div>
        </div>
      )}
    </>
  );
}