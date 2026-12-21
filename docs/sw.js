/* Service worker: guarda la app para que abra rápido y sin conexión.
   Los datos no pasan por aquí (van directo al servidor de Google). */
const VERSION = 'gtc-v14';
const SHELL = ['./', './index.html', './css/app.css', './js/app.js', './js/statement.js', './manifest.webmanifest', './icons/icon-192.png',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  // Solo http(s): las extensiones del navegador (chrome-extension://) no se pueden guardar en caché.
  if (!/^https?:$/.test(u.protocol) || e.request.method !== 'GET' || u.hostname.endsWith('script.google.com') || u.hostname.endsWith('googleusercontent.com')) return;
  const own = u.origin === location.origin;
  // Archivos propios: primero la red (para recibir actualizaciones), si falla el caché.
  // Librerías y fuentes: primero el caché.
  e.respondWith(own
    ? fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }))
    : caches.match(e.request).then(m => m || fetch(e.request).then(r => { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); return r; })));
});
