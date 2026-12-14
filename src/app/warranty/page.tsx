"use client";

import { useState, useRef, useEffect } from 'react';
import Link from '@/components/AppLink';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { SupportHero, SupportTabs } from '@/components/SupportChrome';
import { db, storage } from '@/lib/firebase';
import { collection, query, where, getDocs, addDoc, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { createClient } from 'next-sanity';
import { ShieldCheck, Search, Upload, CheckCircle2, XCircle, AlertCircle, Clock } from 'lucide-react';

const sanityClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '',
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-01-01',
  useCdn: true,
});

type WarrantyResult = {
  found: boolean;
  source?: 'customer_units' | 'registry';
  productName?: string;
  variant?: string;
  snStatus?: string;
  purchaseDate?: string;
  warrantyExpiry?: string;
  daysLeft?: number;
  isActive?: boolean;
  orderId?: string;
};

export default function WarrantyPage() {
  const [snInput, setSnInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<WarrantyResult | null>(null);
  const [error, setError] = useState('');

  // Dropdown data
  const [productsList, setProductsList] = useState<string[]>([]);
  const [storesList, setStoresList] = useState<{ id: string; name: string }[]>([]);
  const [customStoreName, setCustomStoreName] = useState('');

  // Registration form state
  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [form, setForm] = useState({
    name: '',
    email: '',
    productName: '',
    purchaseDate: '',
    storeName: '',
  });
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const fetchDropdownData = async () => {
      try {
        const [sanityProducts, storesSnap] = await Promise.all([
          sanityClient.fetch<{ name: string }[]>(`*[_type == "product"] | order(name asc) { name }`),
          getDocs(collection(db, 'stores')),
        ]);
        setProductsList(sanityProducts.map(p => p.name));
        setStoresList(storesSnap.docs.map(d => ({ id: d.id, name: (d.data().name || d.id) })));
      } catch (err) {
        console.warn('Gagal fetch dropdown data:', err);
      }
    };
    fetchDropdownData();
  }, []);

  const handleSearch = async () => {
    const sn = snInput.trim().toUpperCase();
    if (!sn) return;

    setLoading(true);
    setError('');
    setResult(null);
    setShowRegisterForm(false);
    setSubmitted(false);

    try {
      // Step 1: Check customer_units collection (post-app purchases)
      const q = query(collection(db, 'customer_units'), where('sn', '==', sn));
      const snap = await getDocs(q);

      if (!snap.empty) {
        const data = snap.docs[0].data();
        const purchasedAt: Date = data.createdAt?.toDate ? data.createdAt.toDate() : new Date(data.createdAt);
        const expiryDate = new Date(purchasedAt);
        expiryDate.setFullYear(expiryDate.getFullYear() + 1);

        const now = new Date();
        const daysLeft = Math.ceil((expiryDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

        setResult({
          found: true,
          source: 'customer_units',
          productName: data.productName,
          purchaseDate: purchasedAt.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
          warrantyExpiry: expiryDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
          daysLeft: Math.max(daysLeft, 0),
          isActive: daysLeft > 0,
          orderId: data.orderId,
        });
      } else {
        // Step 2: Fallback — search serialNumbersRegistry in product documents
        const productsSnap = await getDocs(collection(db, 'products'));
        let registryMatch: { productName: string; variant: string; snStatus: string } | null = null;

        for (const productDoc of productsSnap.docs) {
          const productData = productDoc.data();
          const registry = productData.serialNumbersRegistry;
          if (!registry) continue;

          // registry shape: { [storeId]: { [variant]: [{ sn, status, ... }] } }
          for (const storeId of Object.keys(registry)) {
            const storeRegistry = registry[storeId];
            for (const variant of Object.keys(storeRegistry)) {
              const snList: any[] = storeRegistry[variant];
              if (!Array.isArray(snList)) continue;
              const match = snList.find((entry: any) => entry.sn === sn);
              if (match) {
                registryMatch = {
                  productName: productData.name || productData.productName || 'Produk Bose',
                  variant,
                  snStatus: match.status || 'SOLD',
                };
                break;
              }
            }
            if (registryMatch) break;
          }
          if (registryMatch) break;
        }

        if (registryMatch) {
          setResult({
            found: true,
            source: 'registry',
            productName: registryMatch.productName,
            variant: registryMatch.variant,
            snStatus: registryMatch.snStatus,
          });
        } else {
          setResult({ found: false });
        }
      }
    } catch (err) {
      console.error(err);
      setError('Gagal memeriksa garansi. Coba lagi atau hubungi customer service.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalProductName = form.productName === '__other__' ? '' : form.productName;
    if (!form.name || !form.email || !finalProductName || !form.purchaseDate) return;

    setSubmitting(true);
    try {
      let proofUrl = '';
      if (proofFile) {
        const storageRef = ref(storage, `warranty-proofs/${snInput.trim().toUpperCase()}-${Date.now()}`);
        await uploadBytes(storageRef, proofFile);
        proofUrl = await getDownloadURL(storageRef);
      }

      await addDoc(collection(db, 'warranty_registrations'), {
        sn: snInput.trim().toUpperCase(),
        ...form,
        productName: finalProductName,
        storeName: form.storeName === '__other__' ? customStoreName : form.storeName,
        proofUrl,
        status: 'PENDING_REVIEW',
        createdAt: serverTimestamp(),
      });

      setSubmitted(true);
      setShowRegisterForm(false);
    } catch (err) {
      console.error(err);
      alert('Gagal mengirim registrasi. Silakan coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-white text-[#131317] font-sans flex flex-col">
      <Header navData={null} />
      <SupportHero subtitle="Cek status garansi produk Bose Anda." />
      <div className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px]"><SupportTabs active="/warranty" /></div>


      <div className="flex-grow max-w-[680px] w-full mx-auto px-4 pt-10 md:pt-14 pb-32">

        {/* BACK + TITLE */}
        <div className="text-center mb-10">
          <h1 className="text-[26px] md:text-[36px] leading-[1.3] font-bold">Cek Garansi</h1>
          <p className="mt-[16px] mx-auto max-w-[460px] text-[14px] md:text-[15px] leading-[1.8] text-[rgba(24,24,24,0.65)]">
            Masukkan nomor seri (S/N) produk Bose untuk memeriksa status garansi resmi Anda.
          </p>
        </div>

        {/* SEARCH BOX */}
        <div className="border-t border-b border-[#181818] py-[24px] flex flex-col sm:flex-row gap-[12px] mb-8">
          <input
            type="text"
            value={snInput}
            onChange={(e) => setSnInput(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            placeholder="Contoh: 012345ABCDEF"
            className="flex-1 h-[48px] bg-white border border-[#ccc] px-4 outline-none focus:border-[#181818] text-[14px] tracking-widest"
          />
          <button
            onClick={handleSearch}
            disabled={loading || !snInput.trim()}
            className="h-[48px] bg-[#181818] text-white px-8 text-[14px] hover:bg-black/80 transition flex items-center justify-center gap-2 disabled:opacity-40"
          >
            {loading ? 'Memeriksa...' : <><Search size={14} /> Cek</>}
          </button>
        </div>

        <p className="text-center text-[12px] text-[rgba(24,24,24,0.5)] mb-10">
          S/N biasanya terdapat di bagian bawah/belakang produk atau kemasan
        </p>

        {error && (
          <div className="bg-red-50 border border-red-200 p-4 rounded-xl text-sm font-bold text-red-700 flex items-center gap-3 mb-6">
            <AlertCircle size={18} /> {error}
          </div>
        )}

        {/* RESULT: FOUND in customer_units */}
        {result?.found && result.source === 'customer_units' && (
          <div className="border border-gray-200 rounded-2xl overflow-hidden shadow-xl shadow-gray-100/50 animate-in fade-in duration-300">
            {/* Status header */}
            <div className={`px-6 py-5 flex items-center gap-4 ${result.isActive ? 'bg-green-50 border-b border-green-100' : 'bg-red-50 border-b border-red-100'}`}>
              <div className={`w-12 h-12 rounded-full flex items-center justify-center ${result.isActive ? 'bg-green-100' : 'bg-red-100'}`}>
                {result.isActive
                  ? <CheckCircle2 size={22} className="text-green-600" />
                  : <XCircle size={22} className="text-red-500" />
                }
              </div>
              <div>
                <p className={`text-xs font-bold uppercase tracking-widest ${result.isActive ? 'text-green-600' : 'text-red-500'}`}>
                  {result.isActive ? 'Garansi Aktif' : 'Garansi Habis'}
                </p>
                <h2 className="font-black text-lg text-[#131317]">{result.productName}</h2>
              </div>
            </div>

            {/* Details */}
            <div className="px-6 py-6 space-y-4">
              <div className="flex justify-between text-sm border-b border-gray-100 pb-4">
                <span className="text-gray-500 font-medium">Nomor Seri</span>
                <span className="font-mono font-bold">{snInput.trim().toUpperCase()}</span>
              </div>
              <div className="flex justify-between text-sm border-b border-gray-100 pb-4">
                <span className="text-gray-500 font-medium">Tanggal Pembelian</span>
                <span className="font-bold">{result.purchaseDate}</span>
              </div>
              <div className="flex justify-between text-sm border-b border-gray-100 pb-4">
                <span className="text-gray-500 font-medium">Garansi Berakhir</span>
                <span className="font-bold">{result.warrantyExpiry}</span>
              </div>
              {result.isActive ? (
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500 font-medium">Sisa Garansi</span>
                  <span className="font-black text-green-600 flex items-center gap-1.5">
                    <Clock size={14} /> Berlaku hingga {result.warrantyExpiry} ({result.daysLeft} hari lagi)
                  </span>
                </div>
              ) : (
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500 font-medium">Keterangan</span>
                  <span className="font-bold text-red-500">Garansi telah berakhir pada {result.warrantyExpiry}</span>
                </div>
              )}
            </div>

            {/* CTA */}
            <div className="px-6 pb-6">
              <Link
                href={`/service?sn=${snInput.trim().toUpperCase()}&product=${encodeURIComponent(result.productName || '')}`}
                className="w-full flex items-center justify-center gap-2 py-3.5 bg-[#131317] text-white text-xs font-bold uppercase tracking-widest rounded-xl hover:bg-black transition-colors"
              >
                <ShieldCheck size={14} /> Ajukan Klaim Servis / Garansi
              </Link>
            </div>
          </div>
        )}

        {/* RESULT: FOUND in serialNumbersRegistry (pre-app purchase) */}
        {result?.found && result.source === 'registry' && (
          <div className="border border-amber-200 rounded-2xl overflow-hidden shadow-xl shadow-amber-50/50 animate-in fade-in duration-300">
            <div className="px-6 py-5 bg-amber-50 border-b border-amber-100 flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center">
                <AlertCircle size={22} className="text-amber-600" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-amber-600">Produk Ditemukan</p>
                <h2 className="font-black text-lg text-[#131317]">{result.productName}</h2>
              </div>
            </div>

            <div className="px-6 py-6 space-y-4">
              <div className="flex justify-between text-sm border-b border-gray-100 pb-4">
                <span className="text-gray-500 font-medium">Nomor Seri</span>
                <span className="font-mono font-bold">{snInput.trim().toUpperCase()}</span>
              </div>
              {result.variant && (
                <div className="flex justify-between text-sm border-b border-gray-100 pb-4">
                  <span className="text-gray-500 font-medium">Varian</span>
                  <span className="font-bold">{result.variant}</span>
                </div>
              )}
              <div className="flex justify-between text-sm border-b border-gray-100 pb-4">
                <span className="text-gray-500 font-medium">Status Unit</span>
                <span className="font-bold text-amber-600">{result.snStatus}</span>
              </div>
              <div className="bg-amber-50 border border-amber-100 rounded-xl p-4">
                <p className="text-sm text-amber-800 font-medium leading-relaxed mb-3">
                  Daftarkan produk Anda untuk mengaktifkan data garansi.
                </p>
                <p className="text-xs text-amber-600 font-medium leading-relaxed">
                  Untuk verifikasi garansi produk lama, hubungi service center terdekat.
                </p>
              </div>
            </div>

            <div className="px-6 pb-6 space-y-2.5">
              <button
                type="button"
                onClick={() => {
                  setForm(f => ({ ...f, productName: result.productName || f.productName }));
                  setShowRegisterForm(true);
                }}
                className="w-full flex items-center justify-center gap-2 py-3.5 bg-[#131317] text-white text-xs font-bold uppercase tracking-widest rounded-xl hover:bg-black transition-colors cursor-pointer"
              >
                <ShieldCheck size={14} /> Daftarkan Produk &amp; Aktifkan Garansi
              </button>
              <Link
                href="/account"
                className="w-full flex items-center justify-center gap-2 py-3 border border-gray-200 text-[#131317] text-xs font-bold uppercase tracking-widest rounded-xl hover:border-black transition-colors"
              >
                Buka Portal Akun Saya
              </Link>
            </div>
          </div>
        )}

        {/* RESULT: NOT FOUND OR REGISTRY REGISTRATION FORM */}
        {((result && !result.found) || (result?.found && result.source === 'registry' && showRegisterForm)) && !submitted && (
          <div className={`border border-gray-200 rounded-2xl overflow-hidden shadow-xl shadow-gray-100/50 animate-in fade-in duration-300 ${result?.found ? 'mt-6' : ''}`}>
            {!result?.found && (
              <div className="px-6 py-5 bg-amber-50 border-b border-amber-100 flex items-center gap-4">
                <div className="w-12 h-12 rounded-full bg-amber-100 flex items-center justify-center">
                  <AlertCircle size={22} className="text-amber-600" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-widest text-amber-600">Belum Terdaftar</p>
                  <h2 className="font-black text-lg text-[#131317]">S/N Tidak Ditemukan</h2>
                </div>
              </div>
            )}

            <div className="px-6 py-6">
              {!result?.found && (
                <>
                  <p className="text-sm text-gray-600 leading-relaxed mb-6">
                    Nomor seri <strong className="font-mono text-[#131317]">{snInput.trim().toUpperCase()}</strong> belum terdaftar di sistem garansi kami.
                    Ini bisa terjadi jika produk dibeli sebelum sistem ini diluncurkan.
                  </p>
                  <p className="text-sm text-gray-600 leading-relaxed mb-6">
                    Daftarkan produk Anda untuk mengaktifkan garansi resmi. Tim kami akan memverifikasi dalam <strong>1–2 hari kerja</strong>.
                  </p>
                </>
              )}

              {!showRegisterForm ? (
                <button
                  onClick={() => setShowRegisterForm(true)}
                  className="w-full py-3.5 bg-[#131317] text-white text-xs font-bold uppercase tracking-widest rounded-xl hover:bg-black transition-colors"
                >
                  Daftarkan Produk Ini
                </button>
              ) : (
                <form onSubmit={handleRegister} className="space-y-4">
                  <div className="border-t border-gray-100 pt-4">
                    <p className="text-xs font-bold uppercase tracking-widest text-gray-400 mb-4">Registrasi Garansi Manual</p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-widest text-gray-400 block mb-1.5">Nama Lengkap *</label>
                        <input
                          type="text"
                          required
                          value={form.name}
                          onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                          className="w-full border border-gray-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-black rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-widest text-gray-400 block mb-1.5">Email *</label>
                        <input
                          type="email"
                          required
                          value={form.email}
                          onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                          className="w-full border border-gray-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-black rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-widest text-gray-400 block mb-1.5">Nama Produk *</label>
                        <select
                          required
                          value={form.productName}
                          onChange={e => setForm(f => ({ ...f, productName: e.target.value }))}
                          className="w-full border border-gray-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-black rounded-lg bg-white"
                        >
                          <option value="">-- Pilih Produk --</option>
                          {productsList.map(name => (
                            <option key={name} value={name}>{name}</option>
                          ))}
                          <option value="__other__">Lainnya (tidak ada di daftar)</option>
                        </select>
                        {form.productName === '__other__' && (
                          <input
                            type="text"
                            required
                            placeholder="Ketik nama produk..."
                            className="mt-2 w-full border border-gray-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-black rounded-lg"
                            onChange={e => setForm(f => ({ ...f, productName: e.target.value || '__other__' }))}
                          />
                        )}
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase tracking-widest text-gray-400 block mb-1.5">Tanggal Beli *</label>
                        <input
                          type="date"
                          required
                          value={form.purchaseDate}
                          onChange={e => setForm(f => ({ ...f, purchaseDate: e.target.value }))}
                          className="w-full border border-gray-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-black rounded-lg"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="text-[11px] font-bold uppercase tracking-widest text-gray-400 block mb-1.5">Toko Pembelian</label>
                        <select
                          value={form.storeName}
                          onChange={e => { setForm(f => ({ ...f, storeName: e.target.value })); setCustomStoreName(''); }}
                          className="w-full border border-gray-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-black rounded-lg bg-white"
                        >
                          <option value="">-- Pilih Toko --</option>
                          {storesList.map(s => (
                            <option key={s.id} value={s.name}>{s.name}</option>
                          ))}
                          <option value="__other__">Toko Lain / Reseller</option>
                        </select>
                        {form.storeName === '__other__' && (
                          <input
                            type="text"
                            value={customStoreName}
                            onChange={e => { setCustomStoreName(e.target.value); setForm(f => ({ ...f, storeName: e.target.value })); }}
                            placeholder="Nama toko / reseller..."
                            className="mt-2 w-full border border-gray-200 px-3 py-2.5 text-sm font-medium outline-none focus:border-black rounded-lg"
                          />
                        )}
                      </div>
                      <div className="sm:col-span-2">
                        <label className="text-[11px] font-bold uppercase tracking-widest text-gray-400 block mb-1.5">Foto Bukti Pembelian (Opsional jika hilang)</label>
                        <div
                          onClick={() => fileInputRef.current?.click()}
                          className="border-2 border-dashed border-gray-200 rounded-xl p-6 flex flex-col items-center gap-2 cursor-pointer hover:border-black transition-colors"
                        >
                          <Upload size={20} className="text-gray-400" />
                          <p className="text-sm font-medium text-gray-500">
                            {proofFile ? proofFile.name : 'Foto struk / nota pembelian'}
                          </p>
                          <p className="text-[11px] text-gray-400 text-center leading-relaxed">
                            JPG, PNG, PDF — max 5MB · Pembelian Tokopedia/Shopee/Blibli tetap tersimpan di riwayat aplikasi. Bila nota hilang total, registrasi tetap bisa dikirim untuk pengecekan S/N.
                          </p>
                        </div>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*,.pdf"
                          className="hidden"
                          onChange={e => setProofFile(e.target.files?.[0] || null)}
                        />
                      </div>
                    </div>

                    <div className="flex gap-3 mt-6">
                      <button
                        type="button"
                        onClick={() => setShowRegisterForm(false)}
                        className="flex-1 py-3 border border-gray-200 text-xs font-bold uppercase tracking-widest rounded-xl hover:bg-gray-50 transition-colors"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="flex-2 flex-grow py-3 bg-[#131317] text-white text-xs font-bold uppercase tracking-widest rounded-xl hover:bg-black transition-colors disabled:opacity-50"
                      >
                        {submitting ? 'Mengirim...' : 'Kirim Registrasi'}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* SUCCESS STATE */}
        {submitted && (
          <div className="border border-green-200 rounded-2xl overflow-hidden shadow-xl shadow-green-50/50 animate-in fade-in duration-300">
            <div className="px-6 py-8 flex flex-col items-center text-center gap-4">
              <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center">
                <CheckCircle2 size={28} className="text-green-600" />
              </div>
              <h2 className="font-black text-xl text-[#131317]">Registrasi Terkirim!</h2>
              <p className="text-sm text-gray-600 leading-relaxed max-w-sm">
                Data Anda telah kami terima. Tim kami akan memverifikasi dan mengaktifkan garansi Anda dalam <strong>1–2 hari kerja</strong>.
                Kami akan menghubungi Anda via email setelah verifikasi selesai.
              </p>
              <button
                onClick={() => { setSnInput(''); setResult(null); setSubmitted(false); setForm({ name: '', email: '', productName: '', purchaseDate: '', storeName: '' }); setProofFile(null); }}
                className="mt-2 px-8 py-3 bg-[#131317] text-white text-xs font-bold uppercase tracking-widest rounded-xl hover:bg-black transition-colors"
              >
                Cek S/N Lain
              </button>
            </div>
          </div>
        )}

        {/* INFO SECTION */}
        {!result && !submitted && (
          <div className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { title: 'Garansi Resmi', desc: '1 tahun garansi dari tanggal pembelian', icon: <ShieldCheck size={18} /> },
              { title: 'Cek Kapan Saja', desc: 'Tidak perlu login untuk memeriksa status', icon: <Search size={18} /> },
              { title: 'Klaim Mudah', desc: 'Langsung ajukan servis dari hasil cek', icon: <CheckCircle2 size={18} /> },
            ].map((item, i) => (
              <div key={i} className="text-center p-4 bg-gray-50 rounded-2xl border border-gray-100">
                <div className="w-10 h-10 bg-white rounded-full border border-gray-200 flex items-center justify-center mx-auto mb-3 text-[#131317]">
                  {item.icon}
                </div>
                <h3 className="font-bold text-sm mb-1">{item.title}</h3>
                <p className="text-[12px] text-gray-500">{item.desc}</p>
              </div>
            ))}
          </div>
        )}

      </div>

      <Footer />
    </main>
  );
}
