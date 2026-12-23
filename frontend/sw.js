/*
 * Offline support for the app shell. API responses are never cached here (they can be
 * account-specific or paid content); only this site's own static files are.
 */
const VERSION = 'studious-v3.0.0';
const SHELL = [
  './', 'index.html', 'config.js', 'manifest.webmanifest', 'assets/css/app.css',
  ...['app', 'core', 'icons', 'picker', 'shared', 'state', 'pages-public', 'pages-student', 'pages-admin'].map((n) => `assets/js/${n}.js`),
  'assets/fonts/figtree-latin-wght-normal.woff2', 'assets/fonts/source-serif-4-latin-wght-normal.woff2',
  'assets/icons/icon.svg', 'assets/icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const shellUrls = new Set(SHELL.map((u) => new URL(u, self.location).href));
const isStatic = (url) => shellUrls.has(url.origin + url.pathname) || url.pathname.startsWith(new URL('assets/', self.location).pathname);

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const navigation = request.mode === 'navigate';
  if (!navigation && !isStatic(url)) return;
  // Network first so updates show at once; the cache is the offline fallback.
  e.respondWith(
    fetch(request).then((res) => {
      if (res.ok && !navigation) {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(url.origin + url.pathname, copy));
      }
      return res;
    }).catch(async () => (await caches.match(navigation ? 'index.html' : url.origin + url.pathname)) || Response.error()),
  );
});
