import type { Metadata } from 'next';
import Link from '@/components/AppLink';
import { Award, ShieldCheck, Headset, ShieldAlert, ChevronDown } from 'lucide-react';
import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { SupportTabs } from '@/components/SupportChrome';
import { getSanityClient } from '@/lib/sanityServer';

export const metadata: Metadata = {
  title: 'Tentang PAI | Bose Indonesia',
  description: 'PT Prima Audio Indonesia — distributor resmi Bose di Indonesia. Produk original, garansi resmi, dan layanan purna jual terbaik.',
};

// Teks "Kenapa Beli di PAI" (tetap di kode); sampul & blok foto di atasnya dari Sanity (siteSettings.aboutPage).
const BENEFITS = [
  { title: 'Produk Resmi', content: 'Produk Bose original melalui jalur distribusi resmi Indonesia.', Icon: Award },
  { title: 'Garansi Resmi', content: 'Perlindungan garansi yang lebih jelas sesuai ketentuan yang berlaku.', Icon: ShieldCheck },
  { title: 'Customer Service', content: 'Bantuan sebelum dan sesudah pembelian dari tim Bose Indonesia.', Icon: Headset },
  { title: 'Belanja Lebih Aman', content: 'Mengurangi risiko produk tidak resmi, tidak lengkap, atau tanpa support.', Icon: ShieldAlert },
];

const POLICIES = [
  { title: 'Produk Bose original dan resmi', content: 'Setiap produk yang tersedia melalui Bose.id, Bose Official Store, dan toko resmi Bose Indonesia merupakan produk Bose original yang masuk melalui jalur distribusi resmi.\n\nDengan membeli dari jalur resmi, pelanggan mendapatkan kepastian bahwa produk yang diterima adalah produk asli, bukan barang tidak resmi, replika, refurbished tanpa keterangan, atau produk dari jalur distribusi yang tidak dapat diverifikasi.' },
  { title: 'Garansi resmi di Indonesia', content: 'Produk Bose yang dibeli melalui jalur resmi mendapatkan garansi resmi sesuai ketentuan yang berlaku di Indonesia.\n\nGaransi resmi memberikan perlindungan yang lebih jelas apabila pelanggan mengalami kendala teknis pada produk. Pelanggan dapat menghubungi Customer Service atau Service Center resmi untuk mendapatkan arahan pemeriksaan, perbaikan, atau penanganan lebih lanjut sesuai ketentuan garansi.' },
  { title: 'Dukungan Customer Service resmi', content: 'Pembelian melalui Bose.id dan jaringan resmi Bose Indonesia didukung oleh tim Customer Service yang dapat membantu pelanggan sebelum dan sesudah pembelian.\n\nDengan jalur resmi, pelanggan tidak hanya membeli produk, tetapi juga mendapatkan support yang jelas saat membutuhkan bantuan.' },
  { title: 'Pengalaman belanja yang lebih aman', content: 'Bose.id dan toko resmi Bose Indonesia dirancang untuk memberikan pengalaman belanja yang lebih aman dan terpercaya.\n\nPelanggan dapat membeli dengan lebih tenang karena informasi produk, harga, promo, status pesanan, dan layanan purna jual dikelola oleh pihak resmi yang bertanggung jawab atas distribusi dan penjualan Bose di Indonesia.' },
  { title: 'Informasi produk yang lebih akurat', content: 'Produk Bose memiliki teknologi dan fitur yang perlu dipahami dengan benar agar pelanggan dapat memilih produk yang paling sesuai.\n\nMelalui Bose.id dan jaringan resmi Bose Indonesia, pelanggan bisa mendapatkan informasi yang lebih akurat mengenai fitur utama, spesifikasi teknis, kompatibilitas, hingga cara setup dan penggunaan produk.' },
  { title: 'Akses ke produk, promo, dan launching resmi', content: 'Dengan membeli melalui jalur resmi Bose Indonesia, pelanggan dapat menikmati akses ke produk terbaru, promo resmi, dan campaign resmi Bose yang tersedia di Indonesia.\n\nProduk baru, program bundling, seasonal promotion, dan aktivitas launching akan mengikuti ketentuan resmi dari Bose Indonesia.' },
  { title: 'Dapat mencoba produk di toko resmi Bose', content: 'Melalui jaringan toko resmi Bose di Indonesia, pelanggan dapat merasakan langsung kualitas suara, kenyamanan penggunaan, fitur noise cancelling, performa speaker, dan pengalaman home theater sebelum membeli.\n\nIni sangat penting karena setiap pelanggan memiliki preferensi suara dan kebutuhan penggunaan yang berbeda.' },
  { title: 'Layanan purna jual yang lebih jelas', content: 'Produk audio premium membutuhkan dukungan purna jual yang jelas. Dengan membeli melalui jalur resmi, pelanggan memiliki akses yang lebih mudah untuk mendapatkan bantuan jika terjadi kendala, mulai dari pemeriksaan teknis hingga rekomendasi service center.' },
];

export default async function AboutPage() {
  const client = await getSanityClient();
  const [navData, about] = await Promise.all([
    client.fetch(NAV_QUERY),
    client.fetch(`*[_type == "siteSettings"][0].aboutPage{ title, subtitle, "hero": heroImage.asset->url, sections[]{ heading, body, imageAlt, "img": image.asset->url } }`).catch(() => null),
  ]);
  const sections: any[] = about?.sections || [];

  return (
    <div className="kr-ui min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={navData || { shopCategories: [] }} />

      <section className="relative w-full h-[260px] md:h-[500px] bg-[#0b0b0f] overflow-hidden">
        {about?.hero && <img src={`${about.hero}?w=2880&q=85&auto=format`} alt="" className="absolute inset-0 w-full h-full object-cover" />}
        <div className="absolute inset-x-0 bottom-0 pb-[50px] md:pb-[70px] text-center text-white px-[20px]">
          <h1 className="text-[30px] md:text-[48px] leading-[1.2] font-medium">{about?.title || 'Tentang PAI'}</h1>
          <p className="mt-[8px] text-[14px] md:text-[16px] opacity-90">{about?.subtitle || 'Distributor resmi Bose di Indonesia'}</p>
        </div>
      </section>

      <main className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] pb-[70px] md:pb-[110px] flex-grow">
        <SupportTabs active="/about" />

        {/* Blok teks + foto selang-seling (pola 소개) */}
        <div className="mt-[40px] md:mt-[64px]">
          {sections.map((s, i) => {
            const imageRight = i % 2 === 0;
            const paras = String(s.body || '').split(/\n\s*\n/).filter(Boolean);
            return (
              <div key={i} className="grid grid-cols-1 md:grid-cols-2 items-center">
                <div className={`${imageRight ? 'md:order-1' : 'md:order-2 md:pl-[110px]'} py-[28px] md:py-[40px] ${imageRight ? 'md:pr-[60px]' : ''}`}>
                  <h2 className="text-[22px] md:text-[28px] leading-[1.45] font-bold">{s.heading}</h2>
                  <div className="mt-[24px] space-y-[18px] text-[14px] md:text-[15px] leading-[1.9] text-[rgba(24,24,24,0.7)]">
                    {paras.map((t, k) => <p key={k}>{t}</p>)}
                  </div>
                </div>
                <div className={`${imageRight ? 'md:order-2' : 'md:order-1'} w-full aspect-square bg-[#f4f4f4] overflow-hidden`}>
                  {s.img && <img src={`${s.img}?w=1200&h=1200&fit=crop&q=88&auto=format`} alt={s.imageAlt || s.heading} loading="lazy" className="w-full h-full object-cover" />}
                </div>
              </div>
            );
          })}
        </div>

        {/* Kenapa Beli di PAI (digabung dari halaman lama) */}
        <section id="kenapa-beli" className="mt-[60px] md:mt-[100px] scroll-mt-[160px]">
          <div className="text-center">
            <h2 className="text-[26px] md:text-[36px] leading-[1.3] font-bold">Kenapa Beli di PAI?</h2>
            <p className="mt-[14px] mx-auto max-w-[720px] text-[14px] md:text-[16px] leading-[1.8] text-[rgba(24,24,24,0.65)]">
              Saat membeli produk Bose, tempat Anda membeli sama pentingnya dengan produk yang Anda pilih. Bose.id didukung penuh oleh PT Prima Audio Indonesia dan PT Solusi Inti Manunggal.
            </p>
          </div>

          <ul className="mt-[40px] md:mt-[56px] grid grid-cols-2 md:grid-cols-4 gap-x-[20px] gap-y-[32px]">
            {BENEFITS.map(({ title, content, Icon }) => (
              <li key={title} className="text-center">
                <span className="mx-auto w-[64px] h-[64px] rounded-full bg-[#f4f4f4] flex items-center justify-center"><Icon size={26} strokeWidth={1.4} /></span>
                <h3 className="mt-[16px] text-[15px] md:text-[17px] font-bold">{title}</h3>
                <p className="mt-[8px] text-[13px] leading-[1.7] text-[rgba(24,24,24,0.6)]">{content}</p>
              </li>
            ))}
          </ul>

          <div className="mt-[48px] md:mt-[72px] border-t border-[#181818]">
            {POLICIES.map((p, i) => (
              <details key={p.title} className="group border-b border-[#e5e5e5]">
                <summary className="flex items-center gap-[20px] py-[20px] md:py-[24px] cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                  <span className="w-[28px] shrink-0 text-[13px] text-[rgba(24,24,24,0.4)]">{String(i + 1).padStart(2, '0')}</span>
                  <span className="flex-1 text-[15px] md:text-[18px]">{p.title}</span>
                  <ChevronDown className="w-[20px] h-[20px] shrink-0 transition-transform group-open:rotate-180 text-[#181818]" strokeWidth={1.4} />
                </summary>
                <div className="pb-[28px] pl-[48px] pr-[20px] text-[14px] md:text-[15px] leading-[1.9] text-[rgba(24,24,24,0.7)] whitespace-pre-line">{p.content}</div>
              </details>
            ))}
          </div>

          <div className="mt-[48px] text-center">
            <Link href="/shop" className="inline-block h-[48px] leading-[48px] px-[48px] bg-[#181818] text-white text-[15px] hover:bg-black/80">Belanja produk resmi</Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
