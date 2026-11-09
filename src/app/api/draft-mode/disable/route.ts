import { cookies, draftMode } from 'next/headers';
import { NextResponse } from 'next/server';
import { DRAFT_PREVIEW_COOKIE } from '@/lib/sanityServer';

function sanitizeRedirectPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const redirectParam = requestUrl.searchParams.get('redirect');

  // 1. Matikan Next.js Draft Mode
  const draft = await draftMode();
  draft.disable();

  // 2. Hapus cookie penanda Draft Preview
  const isSecure = requestUrl.protocol === 'https:' || process.env.NODE_ENV === 'production';
  const cookieStore = await cookies();
  cookieStore.set({
    name: DRAFT_PREVIEW_COOKIE,
    value: '',
    httpOnly: false,
    path: '/',
    secure: isSecure,
    sameSite: isSecure ? 'none' : 'lax',
    maxAge: 0,
  });

  // 3. Kembalikan ke halaman sebelumnya tanpa query ?preview=draft
  let fallbackPath = '/';
  const referer = request.headers.get('referer');
  if (referer) {
    try {
      const refUrl = new URL(referer);
      refUrl.searchParams.delete('preview');
      refUrl.searchParams.delete('_t');
      fallbackPath = `${refUrl.pathname}${refUrl.search}`;
    } catch {
      fallbackPath = '/';
    }
  }

  const safePath = sanitizeRedirectPath(redirectParam || fallbackPath);
  const targetUrl = new URL(safePath, requestUrl.origin);
  targetUrl.searchParams.delete('preview');
  targetUrl.searchParams.delete('_t');

  return NextResponse.redirect(targetUrl);
}

