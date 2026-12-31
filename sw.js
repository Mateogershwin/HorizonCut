/* HorizonCut service worker: keeps a copy of the app so it opens without internet.
 * The network always comes first, so a new version shows up as soon as it is published. */
const CACHE = 'horizoncut';
const SHELL = [
  './', 'css/style.css', 'icon.svg', 'manifest.webmanifest', 'fonts/gabarito.woff2', 'fonts/figtree.woff2', 'vendor/mp4-muxer.js',
  ...['filter', 'model', 'media', 'render', 'ai', 'player', 'export', 'timeline', 'fx', 'motion', 'stickers', 'music', 'beats',
    'inspector', 'panels', 'crop', 'app', 'home', 'install', 'config', 'cloud', 'sync', 'demo', 'social'].map((n) => `js/${n}.js`),
];
// Several MB, so these are fetched quietly afterwards and don't hold up installing.
const LATER = ['vendor/person/files.js', 'vendor/person/selfie_segmentation.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(self.clients.claim());
  caches.open(CACHE).then((c) => c.addAll(LATER)).catch(() => {});
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = () => cache.match(r, { ignoreSearch: r.mode === 'navigate' }).then((m) => m || (r.mode === 'navigate' ? cache.match('./') : undefined));
    const net = fetch(r).then((res) => {
      if (res.ok && res.type === 'basic') cache.put(r, res.clone());
      return res;
    });
    net.catch(() => {});
    // On a very slow connection, open the saved copy after four seconds.
    const slow = new Promise((ok) => setTimeout(ok, 4000)).then(saved).then((m) => m || net);
    try { return await Promise.race([net, slow]); } catch (_) { return (await saved()) || Response.error(); }
  })());
});
