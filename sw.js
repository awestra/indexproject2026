// Version this public asset cache whenever the offline shell changes.
const CACHE = 'srca-lite-v3';
const SHELL = ['/', '/styles.css', '/app.js', '/tier.js', '/content.js', '/impact-map/', '/impact-map/map.css', '/impact-map/map.js', '/images/srca-logo.png?low=1', '/offline.html'];

// Install the small public shell up front so the site can render useful content
// during a later offline visit; skipWaiting makes the new cache active promptly.
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  // Retire only older versions of this app's cache, leaving unrelated caches
  // owned by the browser or other applications untouched.
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('srca-lite-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Never cache authenticated, administrative, or application data. These
  // routes may contain personal records or depend on the current session.
  if (url.pathname.startsWith('/staff') || url.pathname.startsWith('/api/admin') || url.pathname.startsWith('/board') || url.pathname.startsWith('/admin') || url.pathname.startsWith('/crm') || url.pathname.startsWith('/field') || url.pathname === '/session' || url.pathname === '/login') return;

  if (request.mode === 'navigate') {
    // Return cached public HTML quickly while refreshing it in the background.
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
    // Public data uses network-first behavior so online visitors see current
    // approved content, with cached data as the offline fallback.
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
    // Cache public images on first use; query strings remain part of the cache
    // key so low-data variants do not collide with full-size images.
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
