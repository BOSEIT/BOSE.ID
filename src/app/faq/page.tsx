import type { Metadata } from 'next';
import Link from '@/components/AppLink';
import { ChevronDown } from 'lucide-react';
import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { SupportHero, SupportTabs } from '@/components/SupportChrome';
import { getSanityClient } from '@/lib/sanityServer';

export const metadata: Metadata = {
  title: 'FAQ | Bose Indonesia',
  description: 'Pertanyaan yang sering diajukan seputar pesanan, pengiriman, garansi, dan layanan Bose Indonesia.',
};

const CATS = ['Pesanan & Pembayaran', 'Pengiriman', 'Garansi & Retur', 'Servis & Lainnya'];
const PER_PAGE = 10;

export default async function FaqPage({ searchParams }: { searchParams?: Promise<{ cat?: string; q?: string; page?: string }> }) {
  const sp = (searchParams ? await searchParams : {}) || {};
  const cat = CATS.includes(sp.cat || '') ? (sp.cat as string) : '';
  const q = (sp.q || '').trim().toLowerCase();
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1);

  const client = await getSanityClient();
  const [navData, faq] = await Promise.all([
    client.fetch(NAV_QUERY),
    client.fetch(`*[_type == "siteSettings"][0].chatWidget.botFaq[]{ question, answer, category, link, linkLabel, wa }`).catch(() => []),
  ]);
  const all: any[] = (faq || []).filter((f: any) => f?.question && f?.answer);
  const list = all.filter((f) => (!cat || f.category === cat) && (!q || `${f.question} ${f.answer}`.toLowerCase().includes(q)));
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const shown = list.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const href = (o: { cat?: string; page?: number }) => {
    const p = new URLSearchParams();
    const c = o.cat === undefined ? cat : o.cat; if (c) p.set('cat', c);
    if (q) p.set('q', sp.q || '');
    if (o.page && o.page > 1) p.set('page', String(o.page));
    const s = p.toString(); return `/faq${s ? `?${s}` : ''}`;
  };

  return (
    <div className="kr-ui min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={navData || { shopCategories: [] }} />
      <SupportHero subtitle="Pertanyaan yang paling sering diajukan." />

      <main className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] pb-[70px] md:pb-[110px] flex-grow">
        <SupportTabs active="/faq" />

        {/* Filter kategori */}
        <div className="mt-[32px] md:mt-[40px] flex flex-wrap gap-x-[8px] gap-y-[10px]">
          {['', ...CATS].map((c) => {
            const on = c === cat;
            return (
              <Link key={c || 'all'} href={href({ cat: c })}
                className={`h-[34px] leading-[34px] px-[16px] rounded-full text-[13px] md:text-[14px] ${on ? 'bg-[#181818] text-white font-medium' : 'text-[rgba(24,24,24,0.55)] hover:text-[#181818]'}`}>
                {c || 'Semua'}
              </Link>
            );
          })}
        </div>

        <div className="mt-[20px] border-t border-[#181818]">
          {shown.length === 0 ? (
            <p className="py-[80px] text-center text-[15px] text-[rgba(24,24,24,0.6)]">Tidak ada pertanyaan yang cocok.</p>
          ) : shown.map((f, i) => (
            <details key={i} className="group border-b border-[#181818]/70">
              <summary className="flex items-center gap-[16px] md:gap-[60px] py-[22px] md:py-[26px] cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                <span className="hidden md:block w-[120px] shrink-0 text-[12px] text-[rgba(24,24,24,0.45)]">{f.category || 'Lainnya'}</span>
                <span className="flex-1 text-[15px] md:text-[17px] leading-[1.5]">{f.question}</span>
                <ChevronDown className="w-[22px] h-[22px] shrink-0 transition-transform group-open:rotate-180" strokeWidth={1.3} />
              </summary>
              <div className="pb-[28px] md:pl-[180px] pr-[20px] text-[14px] md:text-[15px] leading-[1.9] text-[rgba(24,24,24,0.7)] whitespace-pre-line">
                {f.answer}
                {(f.link || f.wa) && (
                  <div className="mt-[14px] flex flex-wrap gap-[10px]">
                    {f.link && <Link href={f.link} className="inline-block h-[38px] leading-[38px] px-[20px] bg-[#181818] text-white text-[13px] hover:bg-black/80">{f.linkLabel || 'Selengkapnya'}</Link>}
                    {f.wa && <a href="https://wa.me/628118009910" target="_blank" rel="noopener noreferrer" className="inline-block h-[38px] leading-[36px] px-[20px] border border-[#181818] text-[13px] hover:bg-[#181818] hover:text-white">WhatsApp</a>}
                  </div>
                )}
              </div>
            </details>
          ))}
        </div>

        <form action="/faq" method="get" className="mt-[50px] mx-auto w-full max-w-[240px] flex items-center border-b border-[#ccc]">
          {cat && <input type="hidden" name="cat" value={cat} />}
          <input name="q" defaultValue={sp.q || ''} placeholder="Cari" aria-label="Cari FAQ" className="flex-1 h-[36px] text-[13px] bg-transparent outline-none placeholder:text-[#999]" />
          <button type="submit" aria-label="Cari" className="w-[30px] h-[36px] flex items-center justify-center">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.6" /><path d="M15.5 15.5L21 21" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
        </form>

        {pages > 1 && (
          <nav aria-label="Halaman" className="mt-[24px] flex items-center justify-center gap-[10px] text-[13px]">
            {page > 1 && <Link href={href({ page: page - 1 })} aria-label="Sebelumnya" className="px-[6px] text-[#999] hover:text-[#181818]">‹</Link>}
            {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
              <Link key={n} href={href({ page: n })} aria-current={n === page ? 'page' : undefined} className={`w-[24px] text-center ${n === page ? 'font-bold' : 'text-[#999] hover:text-[#181818]'}`}>{n}</Link>
            ))}
            {page < pages && <Link href={href({ page: page + 1 })} aria-label="Berikutnya" className="px-[6px] text-[#999] hover:text-[#181818]">›</Link>}
          </nav>
        )}
      </main>
      <Footer />
    </div>
  );
}
