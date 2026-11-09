import { MetadataRoute } from 'next';

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://bose-indonesia.vercel.app';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin9726/', '/api/', '/invoice/', '/receipt/'],
      },
    ],
    sitemap: `${BASE_URL}/sitemap.xml`,
  };
}
