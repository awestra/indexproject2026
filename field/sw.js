// Cache only the field form shell; report submission remains network-only.
const CACHE = 'srca-field-v4';
const SHELL = ['./', './field.css', './field.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', '/images/srca-logo.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('srca-field-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (event.request.method !== 'GET' || url.origin !== scope.origin) return;
  const shellUrl = SHELL.map(asset => new URL(asset, scope).href);
  if (event.request.mode === 'navigate' && url.pathname === scope.pathname) {
    event.respondWith(fetch(event.request).catch(() => caches.match(scope.href)));
  } else if (shellUrl.includes(url.href)) {
    event.respondWith(caches.match(event.request).then(hit => hit || fetch(event.request)));
  }
});
