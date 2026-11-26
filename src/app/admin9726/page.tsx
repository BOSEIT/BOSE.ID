import { Suspense } from 'react';
import AdminHome from '@/components/admin/AdminHome';

// Beranda panel admin: pintu ke semua menu. Dashboard penjualan lama ada di /admin9726/ringkasan.
export default function AdminHomePage() {
  return <Suspense fallback={null}><AdminHome /></Suspense>;
}
