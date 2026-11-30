// Network-first for same-origin GETs (so new deploys show up immediately), cache fallback for offline play.
const CACHE = 'drift-v2';
const SHELL = ['./', 'main.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin || r.url.endsWith('.apk')) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    try { const res = await fetch(r, { cache: 'no-cache' }); if (res.ok) c.put(r, res.clone()); return res; }
    catch { const hit = await c.match(r, { ignoreSearch: true }); if (hit) return hit; throw new Error('offline'); }
  }));
});
