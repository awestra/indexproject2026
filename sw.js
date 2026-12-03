const CACHE = 'srca-lite-v3';
const SHELL = ['/', '/styles.css', '/app.js', '/tier.js', '/content.js', '/impact-map/', '/impact-map/map.css', '/impact-map/map.js', '/images/srca-logo.png?low=1', '/offline.html'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('srca-lite-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/staff') || url.pathname.startsWith('/api/admin') || url.pathname.startsWith('/board') || url.pathname.startsWith('/admin') || url.pathname.startsWith('/crm') || url.pathname.startsWith('/field') || url.pathname === '/session' || url.pathname === '/login') return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request) || ((url.pathname === '/' || url.pathname === '/index.html') ? await cache.match('/') : null);
      const update = fetch(request).then(response => {
        if (response.ok && response.headers.get('content-type')?.includes('text/html')) cache.put(request, response.clone());
        return response;
      }).catch(() => null);
      if (cached) { event.waitUntil(update); return cached; }
      return await update || await cache.match('/offline.html');
    })());
    return;
  }

  if (url.pathname === '/content.js' || url.pathname === '/api/public/content' || url.pathname === '/api/impact-locations') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        throw new Error('No network response or cached content is available.');
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/images/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    })());
  }
});
