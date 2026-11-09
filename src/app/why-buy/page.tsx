import { NAV_QUERY } from '@/lib/navQuery';
import { ChevronDown, ShieldCheck, RefreshCw, BadgePercent, Award, Headset, ShieldAlert } from 'lucide-react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Link from 'next/link';
import { getSanityClient } from '@/lib/sanityServer';

// --- HARDCODED DATA PREMIUM (Eksklusif Sesuai Dokumen Resmi) ---
const premiumBenefits = [
  { title: "Produk Resmi", content: "Produk Bose original melalui jalur distribusi resmi Indonesia.", icon: <Award key="1" /> },
  { title: "Garansi Resmi", content: "Perlindungan garansi yang lebih jelas sesuai ketentuan yang berlaku.", icon: <ShieldCheck key="2" /> },
  { title: "Customer Service", content: "Bantuan sebelum dan sesudah pembelian dari tim Bose Indonesia.", icon: <Headset key="3" /> },
  { title: "Belanja Lebih Aman", content: "Mengurangi risiko produk tidak resmi, tidak lengkap, atau tanpa support.", icon: <ShieldAlert key="4" /> },
];

const detailedPolicies = [
  {
    title: "1. Produk Bose Original dan Resmi",
    content: "Setiap produk yang tersedia melalui Bose.id, Bose Official Store, dan toko resmi Bose Indonesia merupakan produk Bose original yang masuk melalui jalur distribusi resmi.\n\nDengan membeli dari jalur resmi, pelanggan mendapatkan kepastian bahwa produk yang diterima adalah produk asli, bukan barang tidak resmi, replika, refurbished tanpa keterangan, atau produk dari jalur distribusi yang tidak dapat diverifikasi."
  },
  {
    title: "2. Garansi Resmi di Indonesia",
    content: "Produk Bose yang dibeli melalui jalur resmi mendapatkan garansi resmi sesuai ketentuan yang berlaku di Indonesia.\n\nGaransi resmi memberikan perlindungan yang lebih jelas apabila pelanggan mengalami kendala teknis pada produk. Pelanggan dapat menghubungi Customer Service atau Service Center resmi untuk mendapatkan arahan pemeriksaan, perbaikan, atau penanganan lebih lanjut sesuai ketentuan garansi."
  },
  {
    title: "3. Dukungan Customer Service Resmi",
    content: "Pembelian melalui Bose.id dan jaringan resmi Bose Indonesia didukung oleh tim Customer Service yang dapat membantu pelanggan sebelum dan sesudah pembelian.\n\nDengan jalur resmi, pelanggan tidak hanya membeli produk, tetapi juga mendapatkan support yang jelas saat membutuhkan bantuan."
  },
  {
    title: "4. Pengalaman Belanja yang Lebih Aman",
    content: "Bose.id dan toko resmi Bose Indonesia dirancang untuk memberikan pengalaman belanja yang lebih aman dan terpercaya.\n\nPelanggan dapat membeli dengan lebih tenang karena informasi produk, harga, promo, status pesanan, dan layanan purna jual dikelola oleh pihak resmi yang bertanggung jawab atas distribusi dan penjualan Bose di Indonesia."
  },
  {
    title: "5. Informasi Produk yang Lebih Akurat",
    content: "Produk Bose memiliki teknologi dan fitur yang perlu dipahami dengan benar agar pelanggan dapat memilih produk yang paling sesuai.\n\nMelalui Bose.id dan jaringan resmi Bose Indonesia, pelanggan bisa mendapatkan informasi yang lebih akurat mengenai fitur utama, spesifikasi teknis, kompatibilitas, hingga cara setup dan penggunaan produk."
  },
  {
    title: "6. Akses ke Produk, Promo, dan Launching Resmi",
    content: "Dengan membeli melalui jalur resmi Bose Indonesia, pelanggan dapat menikmati akses ke produk terbaru, promo resmi, dan campaign resmi Bose yang tersedia di Indonesia.\n\nProduk baru, program bundling, seasonal promotion, dan aktivitas launching akan mengikuti ketentuan resmi dari Bose Indonesia."
  },
  {
    title: "7. Dapat Mencoba Produk di Toko Resmi Bose",
    content: "Melalui jaringan toko resmi Bose di Indonesia, pelanggan dapat merasakan langsung kualitas suara, kenyamanan penggunaan, fitur noise cancelling, performa speaker, dan pengalaman home theater sebelum membeli.\n\nIni sangat penting karena setiap pelanggan memiliki preferensi suara dan kebutuhan penggunaan yang berbeda."
  },
  {
    title: "8. Layanan Purna Jual yang Lebih Jelas",
    content: "Produk audio premium membutuhkan dukungan purna jual yang jelas. Dengan membeli melalui jalur resmi, pelanggan memiliki akses yang lebih mudah untuk mendapatkan bantuan jika terjadi kendala, mulai dari pemeriksaan teknis hingga rekomendasi service center."
  }
];

export default async function WhyBuyPage() {
  // Hanya ambil Data Navigasi untuk Header (Kebal dari error CORS)
  const sanityClient = await getSanityClient();
  const navData = await sanityClient.fetch(NAV_QUERY);

  return (
    <main className="min-h-screen bg-white">
      <Header navData={navData} />
      
      {/* --- HERO SECTION (HARDCORE & PREMIUM) --- */}
      <section className="bg-[#131317] text-white py-24 md:py-32 px-4 text-center overflow-hidden relative">
         <div className="absolute inset-0 bg-gradient-to-br from-[#0255cc]/20 to-transparent opacity-50" />
         <div className="relative z-10 max-w-5xl mx-auto">
            {/* Menggunakan Logo PAI Menggantikan Teks */}
            <h1 className="text-4xl md:text-6xl font-black tracking-tighter uppercase mb-8 leading-[0.9] flex items-center justify-center gap-3 md:gap-5 flex-wrap">
              <span>Why Buy Direct From</span>
              <img 
                src="/pai.png" 
                alt="PAI Logo" 
                className="h-[36px] sm:h-[48px] md:h-[64px] w-auto object-contain inline-block transform -translate-y-1 md:-translate-y-2" 
              />
            </h1>
            <p className="text-lg md:text-xl text-gray-400 font-medium max-w-3xl mx-auto leading-relaxed">
               Saat membeli produk Bose, tempat Anda membeli sama pentingnya dengan produk yang Anda pilih. Dapatkan produk Bose original, garansi resmi, dan layanan purna jual terbaik langsung dari jalur distribusi resmi Indonesia.
            </p>
         </div>
      </section>

      {/* --- VISUAL BENEFITS GRID --- */}
      <section className="max-w-[1440px] mx-auto px-4 md:px-8 lg:px-12 -mt-16 relative z-20">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {premiumBenefits.map((benefit, idx) => (
              <div key={idx} className="bg-white p-8 shadow-2xl border border-gray-100 flex flex-col items-center text-center group hover:bg-[#131317] transition-colors duration-500">
                  <div className="w-16 h-16 bg-[#f8f8f8] rounded-full flex items-center justify-center mb-6 text-[#131317] group-hover:bg-white group-hover:scale-110 transition-all duration-500">
                    {benefit.icon}
                  </div>
                  <h3 className="text-xl font-black uppercase tracking-tight mb-4 group-hover:text-white transition-colors">
                    {benefit.title}
                  </h3>
                  <p className="text-gray-500 text-sm leading-relaxed group-hover:text-gray-300 transition-colors">
                    {benefit.content}
                  </p>
              </div>
            ))}
        </div>
      </section>

      {/* --- DETAILED ACCORDION (PREMIUM STYLING) --- */}
      <div className="max-w-4xl mx-auto px-4 md:px-8 py-20 md:py-32">
        <div className="text-center mb-16">
          <h2 className="text-3xl md:text-4xl font-black tracking-tighter uppercase mb-4 text-[#131317]">
            Mengapa Harus Membeli dari Jalur Resmi?
          </h2>
          <p className="text-gray-500 font-medium max-w-2xl mx-auto">
            Bose.id didukung penuh oleh PT Prima Audio Indonesia dan PT Solusi Inti Manunggal untuk memastikan pengalaman belanja kelas dunia.
          </p>
        </div>

        <div className="border-t-2 border-[#131317]">
          {detailedPolicies.map((policy, idx) => (
            <details key={idx} className="group border-b border-gray-200">
              <summary className="w-full py-6 flex justify-between items-center cursor-pointer list-none [&::-webkit-details-marker]:hidden outline-none">
                <h3 className="text-lg md:text-xl font-black group-hover:text-[#0255cc] transition-colors pr-8 uppercase tracking-tight text-[#131317]">
                  {policy.title}
                </h3>
                <div className="group-open:rotate-180 transition-transform duration-300 shrink-0 text-gray-400 group-hover:text-[#131317]">
                  <ChevronDown className="w-6 h-6" />
                </div>
              </summary>
              
              <div className="pb-8 animate-in fade-in duration-300">
                <div className="bg-[#f8f8f8] p-6 md:p-8 border-l-4 border-[#131317]">
                  <p className="text-gray-600 font-medium leading-relaxed whitespace-pre-wrap text-[15px] md:text-base">
                    {policy.content}
                  </p>
                </div>
              </div>
            </details>
          ))}
        </div>
      </div>

      {/* --- CTA SECTION --- */}
      <section className="bg-[#f8f8f8] py-24 px-4 text-center border-t border-gray-200">
         <h2 className="text-3xl md:text-4xl font-black uppercase mb-6 tracking-tighter text-[#131317]">
           Buy Official. Enjoy Bose with Confidence.
         </h2>
         <p className="text-gray-500 font-medium max-w-2xl mx-auto mb-10">
           Pilih Bose.id, Bose Official Store, dan toko resmi Bose Indonesia untuk pengalaman belanja yang lebih aman, terpercaya, dan nyaman.
         </p>
         <Link href="/shop" className="inline-block bg-[#131317] text-white px-14 py-4 font-black tracking-widest uppercase hover:bg-[#0255cc] hover:scale-105 transition-all shadow-xl">
            Shop All Products
         </Link>
      </section>

      <Footer />
    </main>
  );
}