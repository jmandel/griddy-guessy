// What this site does while no page of it is open.

// Notifications: one for each room, the newest in place of the last, so that a
// lively game buzzes once and not at every clue.
self.addEventListener('push', (e) => {
  const { title, body, room } = e.data.json();
  e.waitUntil(self.registration.showNotification(title, { body, tag: room, icon: 'icon-192.png', badge: 'badge.png', data: { room } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(`#${e.notification.data.room}`, self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window' }).then((pages) => {
    const open = pages.find((p) => p.url === url);
    return open ? open.focus() : clients.openWindow(url);
  }));
});

// The font is kept on the device. GitHub Pages lets browsers keep a file for
// only ten minutes, and text that changes typeface after it appears looks slow.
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
