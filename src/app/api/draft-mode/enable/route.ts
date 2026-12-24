import { cookies, draftMode } from 'next/headers';
import { NextResponse } from 'next/server';
import { isPreviewSecret } from '@/lib/previewSecret';
import { DRAFT_PREVIEW_COOKIE } from '@/lib/sanityServer';

function sanitizeRedirectPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const redirectParam = requestUrl.searchParams.get('redirect') || requestUrl.searchParams.get('slug') || '/';
  const isIframe = requestUrl.searchParams.get('iframe') === '1';

  const secret = requestUrl.searchParams.get('secret');
  if (!(await isPreviewSecret(secret))) {
    return new NextResponse('Link preview tidak valid. Buka preview dari Sanity Studio.', { status: 401 });
  }

  // 1. Aktifkan Next.js Draft Mode
  const draft = await draftMode();
  draft.enable();

  const isSecure = requestUrl.protocol === 'https:' || process.env.NODE_ENV === 'production';
  const cookieStore = await cookies();

  // 2. Pastikan cookie __prerender_bypass mendukung cross-site iframe (SameSite=None; Secure)
  const bypassCookie = cookieStore.get('__prerender_bypass');
  if (bypassCookie?.value) {
    cookieStore.set({
      name: '__prerender_bypass',
      value: bypassCookie.value,
      httpOnly: true,
      path: '/',
      secure: isSecure,
      sameSite: isSecure ? 'none' : 'lax',
    });
  }

  // 3. Set cookie penanda untuk UI Banner & Server Fallback (berlaku 12 jam)
  cookieStore.set({
    name: DRAFT_PREVIEW_COOKIE,
    value: secret!,
    httpOnly: false,
    path: '/',
    secure: isSecure,
    sameSite: isSecure ? 'none' : 'lax',
    maxAge: 60 * 60 * 12,
  });

  // 4. Susun URL tujuan redirect
  const safePath = sanitizeRedirectPath(redirectParam);
  const targetUrl = new URL(safePath, requestUrl.origin);
  if (isIframe) {
    targetUrl.searchParams.set('preview', secret!);
  }

  return NextResponse.redirect(targetUrl);
}

