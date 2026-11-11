import type { Metadata } from 'next';
import Link from 'next/link';
import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import OurStoryTabs from '@/components/OurStoryTabs';
import { getSanityClient } from '@/lib/sanityServer';

export const metadata: Metadata = {
  title: 'Berita | Bose Indonesia',
  description: 'Kabar terbaru dari Bose: peluncuran produk, kolaborasi, dan cerita di balik suara Bose.',
};

const PER_PAGE = 9;
const fmt = (iso: string) => (iso || '').slice(0, 10);

export default async function NewsPage({ searchParams }: { searchParams?: Promise<{ q?: string; page?: string }> }) {
  const sp = (searchParams ? await searchParams : {}) || {};
  const q = (sp.q || '').trim();
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1);
  const client = await getSanityClient();

  const filter = q ? ` && (title match $kw || excerpt match $kw)` : '';
  const kw = q ? `*${q.replace(/[^\p{L}\p{N}\s-]/gu, '')}*` : '';
  const [navData, settings, total, posts] = await Promise.all([
    client.fetch(NAV_QUERY),
    client.fetch(`*[_type == "siteSettings"][0].newsPage{ title, subtitle, notice, emptyText, "hero": heroImage.asset->url }`).catch(() => null),
    client.fetch(`count(*[_type == "newsPost" && defined(slug.current) && hidden != true${filter}])`, { kw }),
    client.fetch(
      `*[_type == "newsPost" && defined(slug.current) && hidden != true${filter}] | order(pinned desc, publishedAt desc)[$from...$to]{ title, excerpt, publishedAt, category, "slug": slug.current, "img": image.asset->url, "alt": image.alt }`,
      { kw, from: (page - 1) * PER_PAGE, to: page * PER_PAGE }
    ),
  ]);
  const pages = Math.max(1, Math.ceil((total || 0) / PER_PAGE));
  const href = (p: number) => `/news?${new URLSearchParams({ ...(q ? { q } : {}), ...(p > 1 ? { page: String(p) } : {}) }).toString()}`.replace(/\?$/, '');

  return (
    <div className="kr-ui min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={navData || { shopCategories: [] }} />

      {/* Sampul */}
      <section className="relative w-full h-[260px] md:h-[500px] bg-[#0b0b0f] overflow-hidden">
        {settings?.hero && <img src={`${settings.hero}?w=2880&q=85&auto=format`} alt="" className="absolute inset-0 w-full h-full object-cover" />}
        <div className="absolute inset-x-0 bottom-0 pb-[50px] md:pb-[70px] text-center text-white px-[20px]">
          <h1 className="text-[30px] md:text-[48px] leading-[1.2] font-medium">{settings?.title || 'Berita'}</h1>
          <p className="mt-[8px] text-[14px] md:text-[16px] opacity-90">{settings?.subtitle || 'Ikuti kabar terbaru dari Bose.'}</p>
        </div>
      </section>

      <main className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] pb-[70px] md:pb-[110px] flex-grow">
        <OurStoryTabs active="/news" />

        {settings?.notice && <p className="mt-[40px] text-center text-[13px] md:text-[14px] text-[rgba(24,24,24,0.7)]">{settings.notice}</p>}

        {posts.length === 0 && !q && !total ? (
          // Belum ada berita yang terbit (semua masih draft) → keterangan "segera hadir"
          <div className="py-[80px] md:py-[120px] text-center">
            <h2 className="text-[22px] md:text-[30px] leading-[1.3] font-bold">Segera hadir</h2>
            <p className="mt-[16px] mx-auto max-w-[520px] text-[14px] md:text-[16px] leading-[1.9] text-[rgba(24,24,24,0.65)] whitespace-pre-line">
              {settings?.emptyText || 'Konten berita sedang dalam tahap penyusunan.\nNantikan kabar terbaru dari Bose Indonesia.'}
            </p>
            <Link href="/shop" className="inline-flex items-center mt-[32px] h-[46px] px-[36px] bg-[#181818] text-white text-[14px] hover:bg-black/80">Lihat produk</Link>
          </div>
        ) : posts.length === 0 ? (
          <p className="py-[100px] text-center text-[15px] text-[rgba(24,24,24,0.6)]">{q ? `Tidak ada berita untuk "${q}".` : 'Belum ada berita.'}</p>
        ) : (
          <ul className="mt-[40px] md:mt-[60px] grid grid-cols-1 md:grid-cols-3 gap-x-[24px] md:gap-x-[61px] gap-y-[40px] md:gap-y-[70px]">
            {posts.map((p: any) => (
              <li key={p.slug}>
                <Link href={`/news/${p.slug}`} className="block group">
                  <div className="w-full aspect-[4/3] bg-[#f4f4f4] overflow-hidden">
                    {p.img && <img src={`${p.img}?w=800&h=600&fit=crop&q=85&auto=format`} alt={p.alt || p.title} loading="lazy" className="w-full h-full object-cover transition-transform duration-700 md:group-hover:scale-[1.03]" />}
                  </div>
                  <h2 className="mt-[16px] text-[17px] md:text-[20px] leading-[1.4] font-bold line-clamp-2">{p.title}</h2>
                  {p.excerpt && <p className="mt-[8px] text-[13px] md:text-[14px] leading-[1.6] text-[rgba(24,24,24,0.6)] line-clamp-3">{p.excerpt}</p>}
                  <p className="mt-[12px] text-[12px] text-[rgba(24,24,24,0.5)]">{p.category ? `${p.category}  ·  ` : ''}{fmt(p.publishedAt)}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}

        {/* Cari (disembunyikan bila belum ada berita sama sekali) */}
        {(!!total || !!q) && (
        <form action="/news" method="get" className="mt-[60px] md:mt-[90px] mx-auto w-full max-w-[240px] flex items-center border-b border-[#ccc]">
          <input name="q" defaultValue={q} placeholder="Cari" aria-label="Cari berita" className="flex-1 h-[36px] text-[13px] bg-transparent outline-none placeholder:text-[#999]" />
          <button type="submit" aria-label="Cari" className="w-[30px] h-[36px] flex items-center justify-center text-[#181818]">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.6" /><path d="M15.5 15.5L21 21" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </button>
        </form>
        )}

        {/* Paginasi */}
        {pages > 1 && (
          <nav aria-label="Halaman" className="mt-[24px] flex items-center justify-center gap-[10px] text-[13px]">
            {page > 1 && <Link href={href(page - 1)} aria-label="Sebelumnya" className="px-[6px] text-[#999] hover:text-[#181818]">‹</Link>}
            {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
              <Link key={n} href={href(n)} aria-current={n === page ? 'page' : undefined}
                className={`w-[24px] text-center ${n === page ? 'font-bold text-[#181818]' : 'text-[#999] hover:text-[#181818]'}`}>{n}</Link>
            ))}
            {page < pages && <Link href={href(page + 1)} aria-label="Berikutnya" className="px-[6px] text-[#999] hover:text-[#181818]">›</Link>}
          </nav>
        )}
      </main>
      <Footer />
    </div>
  );
}
