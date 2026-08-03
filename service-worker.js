const CACHE = 'northstar-shell-v1';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './config.js', './manifest.webmanifest'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS))));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => { if (event.request.method !== 'GET' || event.request.url.includes('supabase.co')) return; event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request))); });
