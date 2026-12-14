import type { Metadata } from 'next';
import Link from '@/components/AppLink';
import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import SearchControls from '@/components/search/SearchControls';
import { getSanityClient } from '@/lib/sanityServer';

export const metadata: Metadata = { title: 'Cari | Bose Indonesia', robots: { index: false } };
export const revalidate = 300;

const rp = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

/** Kata kunci → pola GROQ prefix per kata ("head ph" → ["head*","ph*"]); karakter selain huruf/angka dibuang. */
function toPatterns(keyword: string): string[] {
  return keyword.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}-]/gu, '')).filter(Boolean).slice(0, 6).map((w) => `${w}*`);
}

const ORDER: Record<string, string> = {
  relevance: '| score(name match $kw, tagline match $kw) | order(_score desc, _createdAt desc)',
  new: '| order(_createdAt desc)',
  price_asc: '| order(price asc)',
  price_desc: '| order(price desc)',
};

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ keyword?: string; tab?: string; sort?: string; preview?: string }> }) {
  const sp = await searchParams;
  const keyword = (sp.keyword || '').trim().slice(0, 80);
  const tab: 'shop' | 'news' = sp.tab === 'news' ? 'news' : 'shop';
  const sort = ORDER[sp.sort || ''] ? (sp.sort as string) : 'relevance';
  const kw = toPatterns(keyword);

  const client = await getSanityClient(sp.preview);
  const [navData, products, posts] = await Promise.all([
    client.fetch(NAV_QUERY),
    kw.length
      ? client.fetch(
          `*[_type == "product" && defined(slug.current) && (name match $kw || tagline match $kw)] ${ORDER[sort]}[0...60]{
            _id, name, price, originalPrice, "slug": slug.current,
            "img": coalesce(variants[0].images[0].asset->url, images[0].asset->url)
          }`, { kw })
      : Promise.resolve([]),
    kw.length
      ? client.fetch(
          `*[_type == "newsPost" && defined(slug.current) && hidden != true && (title match $kw || excerpt match $kw)] | order(publishedAt desc)[0...30]{
            title, "slug": slug.current, "img": image.asset->url
          }`, { kw }).catch(() => [])
      : Promise.resolve([]),
  ]);

  const items: { key: string; href: string; img?: string; name: string; price?: number; orig?: number }[] = tab === 'shop'
    ? (products || []).map((p: any) => ({ key: p._id, href: `/product/${p.slug}`, img: p.img, name: p.name, price: p.price, orig: p.originalPrice }))
    : (posts || []).map((n: any) => ({ key: n.slug, href: `/news/${n.slug}`, img: n.img, name: n.title }));

  return (
    <div className="kr-ui min-h-screen bg-[#f8f8f8] flex flex-col text-[#181818]">
      <Header navData={navData || { shopCategories: [] }} />
      <main className="flex-1 pt-[40px] md:pt-[106px] pb-[60px] md:pb-[100px]">
        <h1 className="text-center text-[20px] leading-[24px] md:text-[30px] md:leading-[36px] font-bold px-[15px]">Cari produk yang Anda inginkan!</h1>
        <div className="mt-[16px] md:mt-[26px]">
          <SearchControls keyword={keyword} tab={tab} sort={sort} counts={{ shop: products?.length || 0, news: posts?.length || 0 }} />
        </div>

        <section className="mt-[16px] md:mt-[16px] mx-[15px] md:mx-auto md:w-[900px] bg-white md:rounded-[12px] px-0 py-[16px] md:p-[24px]" aria-label="Hasil pencarian">
          {!keyword ? (
            <p className="py-[60px] text-center text-[14px] text-[#6c737c]">Ketik kata kunci untuk mencari produk Bose.</p>
          ) : items.length === 0 ? (
            <p className="py-[60px] text-center text-[14px] text-[#6c737c]">Tidak ada hasil untuk &ldquo;{keyword}&rdquo;.</p>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-x-[16px] md:gap-x-[20px] gap-y-[28px] md:gap-y-[40px]">
              {items.map((it) => {
                const pct = it.orig && it.price && it.orig > it.price ? Math.round((1 - it.price / it.orig) * 100) : 0;
                return (
                  <Link key={it.key} href={it.href} className="group block min-w-0">
                    <div className="aspect-square bg-[#f4f4f4] overflow-hidden flex items-center justify-center">
                      {it.img && <img src={`${it.img}?w=480&auto=format`} alt="" loading="lazy" className="w-full h-full object-contain p-[8px] mix-blend-multiply group-hover:scale-[1.03] transition-transform duration-500" />}
                    </div>
                    <p className="mt-[16px] md:mt-[20px] text-[16px] leading-[24px] font-semibold text-[#131517] line-clamp-2">{it.name}</p>
                    {typeof it.price === 'number' && (
                      <div className="mt-[4px]">
                        {pct > 0 && <p className="text-[14px] leading-[22px] font-medium text-[#525961] line-through">{rp(it.orig as number)}</p>}
                        <p className="text-[16px] leading-[24px] font-medium text-black">
                          {pct > 0 && <span className="text-[#d30230] mr-[6px]">{pct}%</span>}{rp(it.price)}
                        </p>
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
}
