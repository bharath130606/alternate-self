const name = 'alternate-self-shell-v1.0.0';
const prefix = 'alternate-self-shell-';
const paths = ['./', './index.html', './styles.css', './manifest.webmanifest',
  './assets/icon-192.png', './assets/icon-512.png',
  './js/app.js', './js/model.js', './js/storage.js', './js/archive.js', './js/media.js',
  './js/playback.js', './js/clip.js', './js/ui.js', './js/compare.js', './js/capture.js'];
const shell = new Set(paths.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(name).then(cache => cache.addAll(paths)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== name)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // Only immutable app assets belong in the cache. No recordings, blob URLs or previews.
  if (request.method !== 'GET' || !shell.has(url.origin + url.pathname)) return;
  event.respondWith(caches.open(name).then(async cache => {
    const saved = await cache.match(url.origin + url.pathname);
    return saved || fetch(request);
  }));
});
