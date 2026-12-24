// Hält das Programm offline bereit. Familiendaten laufen hier nicht durch.
const CACHE = 'openkin-programm';
const DATEIEN = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-512.png', 'beispiel/beispielfamilie.ged',
  'schrift/familjen-grotesk-latin-wght-normal.woff2', 'schrift/familjen-grotesk-latin-ext-wght-normal.woff2',
  'js/ahnenblatt.js', 'js/app.js', 'js/datum.js', 'js/gedcom.js', 'js/gesamt.js', 'js/fotos.js', 'js/layout.js', 'js/modell.js', 'js/speicher.js'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(DATEIEN.map((d) => new Request(d, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request.url, { cache: 'no-cache' });
      if (res.ok) await cache.put(e.request.url, res.clone());
      return res;
    } catch {
      return (await cache.match(e.request.url, { ignoreSearch: true })) ?? Response.error();
    }
  })());
});
