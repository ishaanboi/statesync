const cacheName = 'statesync-shell-v28';
const shell = ['/', '/app.js', '/accounts.js', '/model.js', '/history.js', '/vendor/qrcode.js', '/style.css', '/entry-aurora.js',
  '/fonts/outfit-light.woff2', '/fonts/inter-latin.woff2'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('statesync-shell-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !shell.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(url.pathname)));
});

