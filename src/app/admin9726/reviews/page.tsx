"use client";

import AdminPageTitle from '@/components/admin/AdminPageTitle';
import EnterSearchInput from '@/components/admin/EnterSearchInput';
import { useEffect, useState } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, doc, deleteDoc, query, orderBy } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { useRouter } from 'next/navigation';
import { Star, Trash2, Search, Package } from 'lucide-react';
import { PremiumAlert, PremiumConfirm } from '@/lib/premiumAlert';
import { createClient } from 'next-sanity';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

export default function ProductReviewsPage() {
  const router = useRouter();
  const [reviews, setReviews] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  const fetchData = async () => {
    setLoading(true);
    try {
      const sanityProducts = await sanityClient.fetch(`*[_type == "product"] { _id, name, "imageUrl": images[0].asset->url }`);
      setProducts(sanityProducts);
      const q = query(collection(db, 'reviews'), orderBy('createdAt', 'desc'));
      const snapshot = await getDocs(q);
      setReviews(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (error) {
      console.error('Gagal menarik data ulasan:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      if (!user) router.push('/admin9726/login');
      else fetchData();
    });
    return () => unsub();
  }, []);

  const handleDeleteReview = async (id: string) => {
    const result = await PremiumConfirm.fire({
      title: 'Hapus Ulasan?',
      text: 'Hapus ulasan ini secara permanen?',
      icon: 'warning',
      confirmButtonText: 'Ya, Hapus',
    });
    if (result.isConfirmed) {
      try {
        await deleteDoc(doc(db, 'reviews', id));
        PremiumAlert.fire({ title: 'Terhapus', text: 'Ulasan berhasil dihapus.', icon: 'success' });
        fetchData();
      } catch {
        PremiumAlert.fire({ title: 'Error', text: 'Gagal menghapus ulasan.', icon: 'error' });
      }
    }
  };

  const getProductInfo = (productId: string) =>
    products.find(p => p._id === productId) || { name: 'Unknown Product', imageUrl: null };
  const qLower = searchTerm.trim().toLowerCase();
  const filtered = qLower
    ? reviews.filter(r =>
        r.comment?.toLowerCase().includes(qLower) ||
        r.userName?.toLowerCase().includes(qLower) ||
        getProductInfo(r.productId).name.toLowerCase().includes(qLower)
      )
    : reviews;
  const avgGlobal = reviews.length > 0
    ? (reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / reviews.length).toFixed(1)
    : '0.0';

  return (
    <div className="max-w-[1360px] mx-auto pb-20">
      <div className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-black/10">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-neutral-400 mb-1">Sales · Pelanggan</p>
          <AdminPageTitle title="Ulasan Produk" desc="Moderasi ulasan dan rating produk dari pelanggan." />
        </div>
        <div className="flex items-stretch border border-black/10 bg-white divide-x divide-black/10 shrink-0">
          <div className="px-5 py-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Rata-rata</p>
            <p className="text-xl font-bold tabular-nums mt-0.5">{avgGlobal} <span className="text-xs font-normal text-neutral-400">/ 5.0</span></p>
          </div>
          <div className="px-5 py-3">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-neutral-400">Total Ulasan</p>
            <p className="text-xl font-bold tabular-nums mt-0.5">{reviews.length}</p>
          </div>
        </div>
      </div>

      <div className="mb-5 flex items-center justify-between gap-4">
        <label className="flex items-center gap-2.5 h-10 w-full max-w-sm border-b border-black/20 focus-within:border-black">
          <Search size={15} className="text-neutral-400 shrink-0" />
          <EnterSearchInput
            placeholder="Cari ulasan, produk, atau customer ↵"
            value={searchTerm}
            onSearch={(term) => setSearchTerm(term)}
            className="w-full bg-transparent text-sm outline-none placeholder:text-neutral-400"
          />
        </label>
        <span className="text-xs text-neutral-500 tabular-nums shrink-0">{filtered.length} ulasan</span>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-neutral-400 border border-black/10 bg-white">Memuat ulasan…</div>
      ) : (
        <div className="bg-white border border-black/10 overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-black/10 text-[11px] uppercase tracking-[0.14em] text-neutral-400">
                <th className="py-3.5 px-5 font-semibold w-1/4">Produk</th>
                <th className="py-3.5 px-5 font-semibold w-1/5">Customer</th>
                <th className="py-3.5 px-5 font-semibold">Ulasan</th>
                <th className="py-3.5 px-5 font-semibold text-right w-24">Aksi</th>
              </tr>
            </thead>
            <tbody className="text-sm divide-y divide-black/10">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-center py-12 text-neutral-400">Belum ada ulasan yang sesuai.</td>
                </tr>
              ) : filtered.map(rev => {
                const prod = getProductInfo(rev.productId);
                return (
                  <tr key={rev.id} className="hover:bg-neutral-50 transition-colors">
                    <td className="py-4 px-5 align-top">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-neutral-50 border border-black/10 p-1 shrink-0 flex items-center justify-center">
                          {prod.imageUrl ? (
                            <img src={prod.imageUrl} alt={prod.name} className="w-full h-full object-contain mix-blend-multiply" />
                          ) : (
                            <Package size={16} className="text-neutral-300" />
                          )}
                        </div>
                        <p className="font-semibold text-black text-xs line-clamp-2">{prod.name}</p>
                      </div>
                    </td>
                    <td className="py-4 px-5 align-top">
                      <p className="font-semibold text-sm text-black">{rev.userName || 'Guest'}</p>
                      <p className="text-xs text-neutral-400 mt-0.5 tabular-nums">
                        {rev.createdAt?.toDate ? rev.createdAt.toDate().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}
                      </p>
                    </td>
                    <td className="py-4 px-5 align-top">
                      <div className="flex items-center gap-0.5 mb-1.5">
                        {[1, 2, 3, 4, 5].map(i => (
                          <Star key={i} size={13} className={i <= rev.rating ? 'fill-black text-black' : 'fill-neutral-200 text-neutral-200'} />
                        ))}
                      </div>
                      <p className="text-neutral-700 text-[13px] leading-relaxed">{rev.comment}</p>
                    </td>
                    <td className="py-4 px-5 align-top text-right">
                      <button
                        onClick={() => handleDeleteReview(rev.id)}
                        className="text-neutral-400 hover:text-red-600 p-2 transition-colors"
                        title="Hapus Ulasan"
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
