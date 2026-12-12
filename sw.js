// Network first with a cache fallback: a new deploy shows up on the next open, and the app still starts offline.
const CACHE = 'shotef-shell-v1';
const SLOW_MS = 3000;
const SHELL = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'data/words.json',
  'js/api.js', 'js/app.js', 'js/audio.js', 'js/check.js', 'js/debug.js', 'js/deck.js', 'js/mylist.js', 'js/history.js', 'js/i18n.js', 'js/idb.js', 'js/onboarding.js', 'js/play.js',
  'js/prompts.js', 'js/qr.js', 'js/ru.js', 'js/settings.js', 'js/srs.js', 'js/store.js', 'js/sync.js', 'js/synccode.js', 'js/text.js', 'js/tts.js', 'js/ui.js', 'js/views.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];
const SHELL_URLS = new Set(SHELL.map(file => new URL(file, self.registration.scope).href));

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL.map(file => new Request(file, { cache: 'reload' })))));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('shotef-') && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function fresh(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (res.ok) await (await caches.open(CACHE)).put(url, res.clone());
  return res;
}

async function respond(url) {
  const network = fresh(url);
  const cached = await caches.match(url);
  if (!cached) return network;
  const slow = new Promise(resolve => setTimeout(resolve, SLOW_MS, cached));
  return Promise.race([network.catch(() => cached), slow]);
}

self.addEventListener('fetch', e => {
  const url = e.request.url.split(/[?#]/)[0];
  if (e.request.method !== 'GET' || !SHELL_URLS.has(url)) return;
  const reply = respond(url);
  e.respondWith(reply);
  e.waitUntil(reply.catch(() => {}));
});
