/* Fluxo — service worker: guarda o app no aparelho para abrir sem internet. */
const CACHE = 'fluxo-v1.4.0';
const FILES = ['./', './index.html', './styles.css', './parser.js', './core.js', './plans.js', './app.js', './sync.js', './firebase.js', './config.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './mark.png', './mark-white.png', './geist.woff2', './geist-mono.woff2', './icon-maskable-512.png'];

self.addEventListener('install', (e) => {
  // cache: 'reload' ignora a cópia do navegador e baixa cada arquivo de novo do site
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Primeiro o que está guardado no aparelho; busca na rede só o que faltar
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // config.js: busca na rede primeiro, para valer logo depois de editado no GitHub
  if (new URL(e.request.url).pathname.endsWith('/config.js')) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }).then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
