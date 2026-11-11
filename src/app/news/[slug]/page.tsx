import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PortableText } from '@portabletext/react';
import { NAV_QUERY } from '@/lib/navQuery';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import OurStoryTabs from '@/components/OurStoryTabs';
import { getSanityClient } from '@/lib/sanityServer';

const POST = `*[_type == "newsPost" && slug.current == $slug && hidden != true][0]{ title, excerpt, publishedAt, category, sourceName, sourceUrl, body, "img": image.asset->url, "alt": image.alt }`;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const client = await getSanityClient();
  const p = await client.fetch(POST, { slug }).catch(() => null);
  if (!p) return { title: 'Berita | Bose Indonesia' };
  return {
    title: `${p.title} | Berita Bose Indonesia`,
    description: p.excerpt,
    openGraph: { title: p.title, description: p.excerpt, images: p.img ? [{ url: p.img }] : [] },
  };
}

export default async function NewsDetail({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const client = await getSanityClient();
  const [navData, settings, post, siblings] = await Promise.all([
    client.fetch(NAV_QUERY),
    client.fetch(`*[_type == "siteSettings"][0].newsPage{ "hero": heroImage.asset->url, title, subtitle }`).catch(() => null),
    client.fetch(POST, { slug }),
    client.fetch(`*[_type == "newsPost" && defined(slug.current) && hidden != true] | order(pinned desc, publishedAt desc){ title, "slug": slug.current }`),
  ]);
  if (!post) notFound();
  const idx = siblings.findIndex((s: any) => s.slug === slug);
  const prev = idx >= 0 ? siblings[idx + 1] : null; // lebih lama
  const next = idx > 0 ? siblings[idx - 1] : null;  // lebih baru

  return (
    <div className="kr-ui min-h-screen bg-white flex flex-col text-[#181818]">
      <Header navData={navData || { shopCategories: [] }} />

      <section className="relative w-full h-[260px] md:h-[500px] bg-[#0b0b0f] overflow-hidden">
        {settings?.hero && <img src={`${settings.hero}?w=2880&q=85&auto=format`} alt="" className="absolute inset-0 w-full h-full object-cover" />}
        <div className="absolute inset-x-0 bottom-0 pb-[50px] md:pb-[70px] text-center text-white px-[20px]">
          <p className="text-[30px] md:text-[48px] leading-[1.2] font-medium">{settings?.title || 'Berita'}</p>
          <p className="mt-[8px] text-[14px] md:text-[16px] opacity-90">{settings?.subtitle || 'Ikuti kabar terbaru dari Bose.'}</p>
        </div>
      </section>

      <main className="w-full max-w-[1440px] mx-auto px-[20px] md:px-[70px] pt-[28px] md:pt-[67px] pb-[70px] md:pb-[110px] flex-grow">
        <OurStoryTabs active="/news" />

        <article className="mt-[40px] md:mt-[70px] mx-auto w-full max-w-[800px]">
          <h1 className="text-[18px] md:text-[20px] leading-[1.5] font-normal">{post.title}</h1>
          <p className="mt-[14px] pb-[14px] border-b border-[#e5e5e5] text-[12px] text-[rgba(24,24,24,0.55)]">
            {post.category ? `${post.category}  ` : ''}<span className="ml-[6px]">{(post.publishedAt || '').slice(0, 10)}</span>
          </p>

          {post.img && <img src={`${post.img}?w=1600&q=88&auto=format`} alt={post.alt || post.title} className="w-full mt-[28px] bg-[#f4f4f4]" />}

          <div className="mt-[28px] text-[15px] md:text-[16px] leading-[1.9] text-[#333] space-y-[18px]">
            <PortableText value={post.body || []} components={{ types: { image: ({ value }: any) => value?.asset ? <img src={`${value.asset.url || ''}`} alt={value.alt || ''} className="w-full" /> : null } }} />
          </div>

          {post.sourceUrl && (
            <p className="mt-[32px] text-[12px] text-[rgba(24,24,24,0.55)]">
              Ringkasan dari {post.sourceName || 'sumber resmi'}.{' '}
              <a href={post.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-[#181818]">Baca sumber asli</a>
            </p>
          )}

          {/* Sebelumnya / berikutnya */}
          <ul className="mt-[48px] border-t border-[#181818] text-[14px]">
            {next && <li className="flex gap-[20px] py-[16px] border-b border-[#e5e5e5]"><span className="w-[84px] shrink-0 text-[rgba(24,24,24,0.5)]">Lebih baru</span><Link href={`/news/${next.slug}`} className="hover:underline truncate">{next.title}</Link></li>}
            {prev && <li className="flex gap-[20px] py-[16px] border-b border-[#e5e5e5]"><span className="w-[84px] shrink-0 text-[rgba(24,24,24,0.5)]">Lebih lama</span><Link href={`/news/${prev.slug}`} className="hover:underline truncate">{prev.title}</Link></li>}
          </ul>
          <div className="mt-[32px] text-center">
            <Link href="/news" className="inline-block h-[44px] leading-[44px] px-[36px] bg-[#181818] text-white text-[14px] hover:bg-black/80">Daftar berita</Link>
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
}
