// Vercel Routing Middleware: security headers only.
//
// Toolbin is PUBLIC by the owner's explicit choice (2026-12-24): no login,
// no password, anyone with the link can view the dashboard and its data.
// The old login/session/Basic-Auth gate was removed; legacy auth paths
// (/login, /auto-login, ...) redirect to the dashboard. Since 2026-12-25
// the site is indexable on Google by the owner's explicit choice (SEO +
// sitemap + Vercel Web Analytics). Cards never embed X/Instagram media;
// previews are static thumbnails linking to the original post.
//
// There is deliberately NO `matcher`: without one the middleware runs on
// every request, so the headers below apply to pages, assets and data alike.

import { next } from '@vercel/functions';

export const config = {
  runtime: 'nodejs',
  // No matcher on purpose: apply headers to all routes, assets and data alike.
};

const SECURITY_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "media-src 'none'",
    "frame-src 'none'",
    "connect-src 'self'",
    "worker-src 'self'",
    "font-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

// Paths from the old login gate; send anyone holding an old link home.
const LEGACY_AUTH_PATHS = new Set([
  '/login',
  '/login.html',
  '/login.js',
  '/auto-login',
  '/api/login',
  '/api/logout',
  '/api/auto-login',
]);

export default function middleware(request) {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/posts' || pathname === '/api/preview'
      || pathname === '/api/og'
      || ['/og.png', '/apple-touch-icon.png', '/favicon.ico',
          '/favicon-32x32.png', '/icon-192.png', '/icon-512.png']
        .includes(pathname)) {
    // The function sets Cache-Control itself (public, s-maxage=60) so the
    // data/preview endpoints set Cache-Control themselves (CDN/immutable);
    // every other header still applies.
    const { 'Cache-Control': _ignored, ...headers } = SECURITY_HEADERS;
    return next({ headers });
  }
  if (LEGACY_AUTH_PATHS.has(pathname)) {
    return new Response(null, {
      status: 302,
      headers: { ...SECURITY_HEADERS, Location: '/' },
    });
  }
  return next({ headers: SECURITY_HEADERS });
}
