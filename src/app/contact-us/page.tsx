import type { Metadata } from 'next';
import Link from 'next/link';
import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { SupportHero, SupportTabs } from '@/components/SupportChrome';
import { getSanityClient } from '@/lib/sanityServer';

export const metadata: Metadata = {
  title: 'Hubungi Kami | Bose Indonesia',
  description: 'Hubungi tim Customer Service PT Prima Audio Indonesia lewat WhatsApp atau email.',
};

const DEFAULT_HOURS = '09.00 – 17.00 WIB';

const rowsFor = (hours: string, sc?: { name?: string; address?: string } | null) => [
  { k: 'WhatsApp', v: <a href="https://wa.me/628118009910" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">0811-8009-910</a> },
  { k: 'Jam layanan', v: hours },
  { k: 'Email', v: <a href="mailto:support@primaaudio.co.id" className="underline underline-offset-2">support@primaaudio.co.id</a> },
  { k: 'Perusahaan', v: 'PT Prima Audio Indonesia — distributor resmi Bose di Indonesia' },
  { k: 'Lokasi', v: 'Jakarta, Indonesia' },
  ...(sc?.address ? [{ k: 'Service Center', v: <>{sc.name ? <>{sc.name}<br /></> : null}{sc.address}</> }] : []),
];

export default async function ContactUsPage() {
  const client = await getSanityClient();
  const [navData, sp] = await Promise.all([
    client.fetch(NAV_QUERY),
    client.fetch(`*[_type == "siteSettings"][0].supportPage{ openingHours, serviceCenter{ name, address } }`).catch(() => null),
  ]);
  const ROWS = rowsFor(sp?.openingHours || DEFAULT_HOURS, sp?.serviceCenter);

  return (
    <div className="kr-ui min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={navData || { shopCategories: [] }} />
      <SupportHero subtitle="Kami siap membantu Anda." />

      <main className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] pb-[70px] md:pb-[110px] flex-grow">
        <SupportTabs active="/contact-us" />

        <section className="mt-[50px] md:mt-[80px] text-center">
          <h2 className="text-[26px] md:text-[36px] leading-[1.3] font-bold">Hubungi Kami</h2>
          <p className="mt-[20px] mx-auto max-w-[760px] text-[14px] md:text-[15px] leading-[1.9] text-[rgba(24,24,24,0.65)]">
            Tim audio specialist dan customer service PT Prima Audio Indonesia siap membantu pertanyaan seputar produk Bose Anda.
            Untuk jawaban cepat, lihat <Link href="/faq" className="underline underline-offset-2">FAQ</Link> terlebih dahulu.
          </p>
        </section>

        <section className="mt-[40px] md:mt-[64px] mx-auto w-full max-w-[860px] border-t border-b border-[#181818] py-[10px]">
          <dl>
            {ROWS.map((r) => (
              <div key={r.k} className="flex gap-[20px] py-[16px] md:py-[18px] border-b border-[#e5e5e5] last:border-b-0 text-[14px] md:text-[16px]">
                <dt className="w-[110px] md:w-[160px] shrink-0 font-bold">{r.k}</dt>
                <dd className="flex-1 text-[rgba(24,24,24,0.75)]">{r.v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <div className="mt-[36px] flex flex-wrap items-center justify-center gap-[10px]">
          <a href="https://wa.me/628118009910" target="_blank" rel="noopener noreferrer" className="h-[46px] leading-[46px] px-[36px] bg-[#181818] text-white text-[14px] hover:bg-black/80">Chat WhatsApp</a>
          <a href="mailto:support@primaaudio.co.id" className="h-[46px] leading-[44px] px-[36px] border border-[#181818] text-[14px] hover:bg-[#181818] hover:text-white transition-colors">Kirim email</a>
          <Link href="/stores" className="h-[46px] leading-[44px] px-[36px] border border-[#181818] text-[14px] hover:bg-[#181818] hover:text-white transition-colors">Cari toko</Link>
        </div>
      </main>
      <Footer />
    </div>
  );
}
