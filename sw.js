// Toolbin preview cache: cache-first ONLY for preview images, so a fetched
// thumbnail is held in the browser Cache Storage and repeat visits /
// Show More revisits don't refetch it. Everything else (HTML, app.js,
// /api/posts) is network-only here, so data and code never go stale.
const CACHE = 'toolbin-previews-v2';
const MAX_ENTRIES = 300;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function prune(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ENTRIES; i += 1) {
    await cache.delete(keys[i]);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.destination !== 'image') return;
  const url = new URL(request.url);
  // Same-origin stored previews (/api/preview) cache-first; other own
  // assets stay network so code/data never go stale.
  if (url.origin === self.location.origin &&
      !url.pathname.startsWith('/api/preview')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(request, { ignoreSearch: false });
    if (hit) return hit;
    const response = await fetch(request);
    // Cache successful (incl. opaque cross-origin) image responses only.
    if (response.ok || response.type === 'opaque') {
      cache.put(request, response.clone()).then(() => prune(cache)).catch(() => {});
    }
    return response;
  })());
});
