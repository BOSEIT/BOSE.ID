"use client";

import { usePathname } from 'next/navigation';
import CartSidebar from './CartSidebar';
import CompareBar from './CompareBar';
import LiveChatWidget from './LiveChatWidget';

// Halaman dokumen cetak (invoice, receipt, z-report, label, serah terima) — fixed-position
// widget kayak live chat ikut kecetak nempel di pojok tiap halaman kalau nggak
// di-skip di sini, karena elemen fixed nggak otomatis ilang pas print.
const PRINT_DOCUMENT_PREFIXES = ['/service-invoice', '/invoice', '/receipt', '/zreport', '/label', '/serah-terima'];

// CartSidebar/CompareBar/LiveChatWidget dulu ke-render lewat root layout, jadi
// nongol juga di halaman admin (/admin9726) — nggak relevan buat staf dan makan
// tempat di layar kerja mereka. Dibungkus di sini biar gampang di-skip per path.
export default function CustomerChrome() {
  const pathname = usePathname();
  if (pathname?.startsWith('/admin9726')) return null;
  if (pathname && PRINT_DOCUMENT_PREFIXES.some(p => pathname.startsWith(p))) return null;

  return (
    <>
      <CartSidebar />
      <CompareBar />
      <LiveChatWidget />
    </>
  );
}
