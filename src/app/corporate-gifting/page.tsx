import type { Metadata } from 'next';
import { Gift, Briefcase, Headphones } from 'lucide-react';
import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { SupportHero, SupportTabs } from '@/components/SupportChrome';
import CorporateInquiryForm from '@/components/CorporateInquiryForm';
import { getSanityClient } from '@/lib/sanityServer';

export const metadata: Metadata = {
  title: 'Corporate Gifting | Bose Indonesia',
  description: 'Pembelian perusahaan dan hadiah korporat Bose dengan harga khusus untuk pembelian dalam jumlah besar.',
};

const BENEFITS = [
  { Icon: Gift, t: 'Apresiasi yang berkelas', d: 'Berikan penghargaan lewat hadiah yang dikenal dunia karena kualitasnya.' },
  { Icon: Briefcase, t: 'Harga khusus jumlah besar', d: 'Dapatkan penawaran khusus bertingkat untuk pesanan korporat dalam jumlah besar.' },
  { Icon: Headphones, t: 'Pendampingan dari tim kami', d: 'Dibantu mulai dari pemilihan produk hingga pengiriman dan logistik.' },
];

export default async function CorporateGiftingPage() {
  const client = await getSanityClient();
  const navData = await client.fetch(NAV_QUERY);

  return (
    <div className="kr-ui w-full min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={navData || { shopCategories: [] }} />
      <SupportHero subtitle="Pembelian perusahaan dan hadiah korporat." />

      <main className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] pb-[70px] md:pb-[110px] flex-grow">
        <SupportTabs active="/corporate-gifting" />

        <section className="mt-[50px] md:mt-[80px] text-center">
          <h2 className="text-[26px] md:text-[36px] leading-[1.3] font-bold">Corporate Gifting</h2>
          <p className="mt-[20px] mx-auto max-w-[760px] text-[14px] md:text-[15px] leading-[1.9] text-[rgba(24,24,24,0.65)]">
            Hadiahkan lebih dari sekadar produk — hadiahkan pengalaman. Tim korporat kami siap membantu memilih produk Bose yang tepat untuk kebutuhan perusahaan Anda, dengan harga khusus untuk pembelian dalam jumlah besar.
          </p>
        </section>

        <div className="mt-[40px] md:mt-[64px] grid grid-cols-1 lg:grid-cols-2 gap-[48px] lg:gap-[100px] border-t border-[#181818] pt-[36px] md:pt-[56px]">
          <ul className="space-y-[32px]">
            {BENEFITS.map(({ Icon, t, d }) => (
              <li key={t} className="flex gap-[18px]">
                <span className="w-[52px] h-[52px] shrink-0 rounded-full bg-[#f4f4f4] flex items-center justify-center"><Icon size={22} strokeWidth={1.4} /></span>
                <div>
                  <h3 className="text-[17px] md:text-[19px] font-bold">{t}</h3>
                  <p className="mt-[6px] text-[14px] leading-[1.8] text-[rgba(24,24,24,0.65)]">{d}</p>
                </div>
              </li>
            ))}
          </ul>

          <div>
            <h3 className="pb-[14px] border-b border-[#181818] text-[18px] md:text-[20px] font-bold mb-[28px]">Ajukan penawaran</h3>
            <CorporateInquiryForm />
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
