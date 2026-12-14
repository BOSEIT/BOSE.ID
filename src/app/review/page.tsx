"use client";

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { auth, db } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, addDoc, query, where, getDocs, serverTimestamp } from 'firebase/firestore';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Link from '@/components/AppLink';
import { Star, ArrowLeft, CheckCircle2 } from 'lucide-react';

function ReviewForm() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const orderId = searchParams.get('orderId') || '';
  const productSlug = searchParams.get('slug') || '';
  const productName = searchParams.get('name') || 'Produk Bose';

  const [user, setUser] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [rating, setRating] = useState(0);
  const [hovered, setHovered] = useState(0);
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [alreadyReviewed, setAlreadyReviewed] = useState(false);

  useEffect(() => {
    return onAuthStateChanged(auth, async (u) => {
      setUser(u && !u.isAnonymous ? u : null);
      if (u && !u.isAnonymous && productSlug) {
        // Cek apakah sudah pernah review produk ini dari order yang sama
        const snap = await getDocs(
          query(collection(db, 'reviews'),
            where('userId', '==', u.uid),
            where('productSlug', '==', productSlug),
            where('orderId', '==', orderId)
          )
        );
        if (!snap.empty) setAlreadyReviewed(true);
      }
      setLoading(false);
    });
  }, [productSlug, orderId]);

  const handleSubmit = async () => {
    if (!user || rating === 0 || !comment.trim()) return;
    setSubmitting(true);
    try {
      await addDoc(collection(db, 'reviews'), {
        userId: user.uid,
        userEmail: user.email,
        userName: user.displayName || user.email?.split('@')[0],
        productSlug,
        productName,
        orderId,
        rating,
        comment: comment.trim(),
        status: 'PENDING',
        createdAt: serverTimestamp(),
      });
      setDone(true);
    } catch (e) {
      console.error(e);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return (
    <div className="flex-grow flex items-center justify-center">
      <div className="text-xs font-bold text-gray-400 uppercase tracking-widest animate-pulse">Memuat...</div>
    </div>
  );

  if (!user) return (
    <div className="flex-grow flex flex-col items-center justify-center gap-6 px-4">
      <div className="text-center">
        <h2 className="text-2xl font-black uppercase tracking-tight mb-2">Login Diperlukan</h2>
        <p className="text-sm text-gray-500 mb-6">Kamu perlu login untuk meninggalkan ulasan.</p>
        <Link
          href={`/login?redirect=${encodeURIComponent(`/review?orderId=${orderId}&slug=${productSlug}&name=${encodeURIComponent(productName)}`)}`}
          className="bg-black text-white px-8 py-3 rounded-xl font-bold text-sm uppercase tracking-widest hover:bg-gray-800 transition"
        >
          Login Sekarang
        </Link>
      </div>
    </div>
  );

  if (done) return (
    <div className="flex-grow flex flex-col items-center justify-center gap-4 px-4 text-center">
      <CheckCircle2 size={48} className="text-green-500" />
      <h2 className="text-2xl font-black uppercase tracking-tight">Ulasan Terkirim!</h2>
      <p className="text-sm text-gray-500">Terima kasih. Ulasan kamu sedang dalam proses review oleh tim kami.</p>
      <Link href={`/product/${productSlug}`} className="mt-4 bg-black text-white px-8 py-3 rounded-xl font-bold text-sm uppercase tracking-widest hover:bg-gray-800 transition">
        Kembali ke Produk
      </Link>
    </div>
  );

  if (alreadyReviewed) return (
    <div className="flex-grow flex flex-col items-center justify-center gap-4 px-4 text-center">
      <CheckCircle2 size={48} className="text-blue-400" />
      <h2 className="text-2xl font-black uppercase tracking-tight">Sudah Diulas</h2>
      <p className="text-sm text-gray-500">Kamu sudah pernah memberikan ulasan untuk produk ini dari order yang sama.</p>
      <Link href={`/product/${productSlug}`} className="mt-4 border border-black text-black px-8 py-3 rounded-xl font-bold text-sm uppercase tracking-widest hover:bg-gray-50 transition">
        Lihat Produk
      </Link>
    </div>
  );

  return (
    <div className="flex-grow max-w-xl w-full mx-auto px-4 pt-28 pb-32">
      <div className="mb-8">
        <Link href={`/product/${productSlug}`} className="inline-flex items-center gap-2 text-xs font-bold text-gray-400 uppercase tracking-widest hover:text-black transition mb-6">
          <ArrowLeft size={13} /> Kembali ke Produk
        </Link>
        <h1 className="text-3xl font-black uppercase tracking-tight">Tulis Ulasan</h1>
        <p className="text-sm text-gray-500 mt-1">Order <span className="font-bold text-black">#{orderId}</span></p>
      </div>

      <div className="bg-gray-50 border border-gray-200 rounded-2xl p-6 mb-6">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">Produk</p>
        <p className="font-black text-lg">{productName}</p>
      </div>

      {/* Star rating */}
      <div className="mb-6">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">Rating</p>
        <div className="flex gap-2">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              onClick={() => setRating(star)}
              onMouseEnter={() => setHovered(star)}
              onMouseLeave={() => setHovered(0)}
              className="transition-transform hover:scale-110"
            >
              <Star
                size={36}
                className={`transition-colors ${(hovered || rating) >= star ? 'fill-amber-400 text-amber-400' : 'text-gray-200'}`}
              />
            </button>
          ))}
        </div>
        {rating > 0 && (
          <p className="text-xs text-gray-500 mt-2">
            {['', 'Sangat Buruk', 'Buruk', 'Cukup', 'Bagus', 'Sangat Bagus!'][rating]}
          </p>
        )}
      </div>

      {/* Review text */}
      <div className="mb-8">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">Ulasan</p>
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={5}
          placeholder="Ceritakan pengalaman kamu menggunakan produk ini..."
          className="w-full bg-white border border-gray-200 rounded-xl px-4 py-3 text-sm outline-none focus:border-black resize-none transition"
        />
        <p className="text-xs text-gray-400 mt-1 text-right">{comment.length}/500</p>
      </div>

      <button
        onClick={handleSubmit}
        disabled={submitting || rating === 0 || !comment.trim()}
        className="w-full bg-black text-white py-4 rounded-xl font-bold uppercase tracking-widest text-sm hover:bg-gray-800 transition disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {submitting ? 'Mengirim...' : 'Kirim Ulasan'}
      </button>
    </div>
  );
}

export default function ReviewPage() {
  return (
    <main className="min-h-screen bg-white text-[#131317] font-sans flex flex-col">
      <Header navData={null} />
      <Suspense fallback={<div className="flex-grow flex items-center justify-center text-xs text-gray-400 animate-pulse uppercase tracking-widest">Memuat...</div>}>
        <ReviewForm />
      </Suspense>
      <Footer />
    </main>
  );
}
