// Keeps the font on the device. GitHub Pages lets browsers keep a file for only
// ten minutes, and text that changes typeface after it appears looks slow.
// (Nothing else is kept: the page itself must always be the current one.)
// A changed font needs a new name.
const CACHE = 'fonts-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(clients.claim()));
self.addEventListener('fetch', (e) => {
  if (!e.request.url.endsWith('.woff2')) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const kept = await c.match(e.request);
    if (kept) return kept;
    const r = await fetch(e.request);
    if (r.ok) await c.put(e.request, r.clone());
    return r;
  }));
});
