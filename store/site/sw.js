// Cabin Fever service worker. store/build-site.mjs adds it to the published website and replaces
// __BUILD_ID__ with the commit being deployed, so each deploy installs a fresh worker.
//
// Network first for everything: when online, players always get the newest files, so everyone in a
// multiplayer room runs the same version. The cache is only a backup that lets the game open
// without internet; with nothing cached, a page explains that a connection is needed.
const CACHE = 'cabin-fever-__BUILD_ID__';
const OFFLINE_PAGE = 'offline.html';
const CDN_HOSTS = new Set(['cdn.jsdelivr.net', 'fonts.gstatic.com']);
const SCOPE_PATH = new URL(self.registration.scope).pathname;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(['./', OFFLINE_PAGE]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('cabin-fever-') && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  if (sameOrigin ? !url.pathname.startsWith(SCOPE_PATH) : !CDN_HOSTS.has(url.hostname)) return;

  const navigate = request.mode === 'navigate';
  // Pages are stored without their query string (?room=1234, ?source=pwa all share one copy).
  const key = navigate ? url.origin + url.pathname : request;

  event.respondWith((async () => {
    try {
      // Our own files are checked with the server every time (cheap when unchanged), so an update
      // reaches players on their next launch. CDN files are versioned and can come from the cache.
      const response = navigate ? await fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' })
        : sameOrigin ? await fetch(request, { cache: 'no-cache' })
        : await fetch(request);
      if (response.ok && (response.type === 'basic' || response.type === 'cors')) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE).then((cache) => cache.put(key, copy)).catch(() => {}));
      }
      if (response.status >= 500) return (await caches.match(key)) ?? response; // server trouble
      return response;
    } catch (err) {
      const cached = await caches.match(key);
      if (cached) return cached;
      if (navigate) {
        const offline = await caches.match(OFFLINE_PAGE);
        if (offline) return offline;
      }
      throw err;
    }
  })());
});
