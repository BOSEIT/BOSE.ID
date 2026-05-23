"use client";

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, ShoppingBag, Users, Settings, LogOut } from 'lucide-react';
import { auth } from '@/lib/firebase';
import { signOut } from 'firebase/auth';
import { useRouter } from 'next/navigation';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  // Jika sedang di halaman login admin, sembunyikan sidebar
  if (pathname === '/admin/login') {
    return <div className="min-h-screen bg-gray-50">{children}</div>;
  }

  const handleLogout = async () => {
    await signOut(auth);
    router.push('/admin/login');
  };

  return (
    <div className="flex min-h-screen bg-gray-50 font-sans text-[#131317]">
      {/* SIDEBAR ADMIN */}
      <aside className="w-64 bg-white border-r border-gray-200 flex flex-col">
        <div className="p-6 border-b border-gray-200">
          <h1 className="text-xl font-black tracking-tighter uppercase">Admin Portal</h1>
          <p className="text-[11px] text-gray-500 font-bold tracking-widest uppercase mt-1">Management System</p>
        </div>
        
        <nav className="flex-1 py-6 flex flex-col gap-2 px-4">
          <Link href="/admin" className={`flex items-center gap-3 px-4 py-3 rounded-md text-sm font-bold transition-colors ${pathname === '/admin' ? 'bg-black text-white' : 'text-gray-600 hover:bg-gray-100 hover:text-black'}`}>
            <LayoutDashboard size={18} /> Dashboard
          </Link>
          <Link href="/admin/orders" className={`flex items-center gap-3 px-4 py-3 rounded-md text-sm font-bold transition-colors ${pathname.includes('/admin/orders') ? 'bg-black text-white' : 'text-gray-600 hover:bg-gray-100 hover:text-black'}`}>
            <ShoppingBag size={18} /> Orders
          </Link>
          <Link href="/admin/customers" className="flex items-center gap-3 px-4 py-3 rounded-md text-sm font-bold text-gray-600 hover:bg-gray-100 hover:text-black transition-colors">
            <Users size={18} /> Customers
          </Link>
        </nav>

        <div className="p-4 border-t border-gray-200">
          <button onClick={handleLogout} className="flex items-center gap-3 px-4 py-3 w-full text-left rounded-md text-sm font-bold text-red-600 hover:bg-red-50 transition-colors">
            <LogOut size={18} /> Logout
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT AREA */}
      <main className="flex-1 p-8 overflow-y-auto">
        {children}
      </main>
    </div>
  );
}