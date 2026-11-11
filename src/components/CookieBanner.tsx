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
        <div role="dialog" aria-label="Pengaturan cookie"
          className="fixed z-[9999] print:hidden bg-white border border-[#e5e5e5] shadow-[0_6px_24px_rgba(0,0,0,0.12)] bottom-0 left-0 right-0 md:bottom-[20px] md:left-[20px] md:right-auto md:w-[340px] p-[16px] md:p-[18px] animate-in slide-in-from-bottom duration-500">
          <p className="text-[12.5px] leading-[1.6] text-[#181818]">
            Kami memakai cookies agar situs berjalan dan untuk memahami penggunaan situs.{' '}
            <button onClick={() => setView('preferences')} className="underline underline-offset-2 text-[rgba(24,24,24,0.7)] hover:text-[#181818]">Atur</button>
          </p>
          <div className="mt-[12px] flex gap-[8px]">
            <button onClick={declineAll} className="flex-1 h-[36px] text-[12px] border border-[#ccc] text-[#181818] hover:border-[#181818] transition-colors">Tolak</button>
            <button onClick={acceptAll} className="flex-1 h-[36px] text-[12px] bg-[#181818] text-white hover:bg-black transition-colors">Terima</button>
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