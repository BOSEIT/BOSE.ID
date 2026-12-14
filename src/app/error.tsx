"use client";

import { useEffect } from 'react';
import Link from '@/components/AppLink';
import { RotateCcw } from 'lucide-react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Terjadi masalah sistem:", error);
  }, [error]);

  return (
    <div className="min-h-screen bg-white flex flex-col font-sans">
      <Header navData={null} />

      <main className="flex-grow flex flex-col items-center justify-center px-6 text-center py-20 relative overflow-hidden">
        <div className="absolute inset-0 pointer-events-none select-none flex items-center justify-center">
          <span className="text-[280px] md:text-[400px] font-black text-gray-50 leading-none tracking-tighter">
            500
          </span>
        </div>

        <div className="relative z-10">
          <p className="text-[11px] font-bold uppercase tracking-[0.4em] text-gray-400 mb-6">
            Error 500 — Server Error
          </p>
          <h1 className="text-4xl md:text-6xl font-black uppercase tracking-tighter text-[#131317] leading-none mb-4">
            Something Broke
          </h1>
          <p className="text-gray-500 font-medium mb-12 max-w-md mx-auto text-sm md:text-base leading-relaxed">
            Mohon maaf, kami kesulitan terhubung ke server. Silakan coba beberapa saat lagi atau kembali ke beranda.
          </p>

          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <button
              onClick={() => reset()}
              className="flex items-center justify-center gap-2 bg-[#131317] text-white px-10 py-4 font-bold text-[12px] uppercase tracking-[0.2em] hover:bg-black transition-all duration-300 shadow-xl hover:shadow-2xl hover:-translate-y-1"
            >
              <RotateCcw size={14} /> Coba Lagi
            </button>
            <Link
              href="/"
              className="flex items-center justify-center bg-white border-2 border-[#131317] text-[#131317] px-10 py-4 font-bold text-[12px] uppercase tracking-[0.2em] hover:bg-gray-50 transition-all duration-300"
            >
              Beranda
            </Link>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}