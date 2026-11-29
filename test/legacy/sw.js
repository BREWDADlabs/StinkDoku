/* Stinky Dragons offline cache. Update version when deploying changed assets. */
const CACHE = 'stinky-dragons-v106';
const ASSETS = ['./', './index.html', './js/puzzle.js', './js/config.js', './js/api.js', './js/h2h.js', './js/friends.js', './js/progress.js', './js/link.js', './js/layout.js', './js/a11y.js', './js/walkthrough.js', './js/firstrun.js', './js/taphint.js', './js/tiers.js', './js/marks.js', './js/hints.js', './js/scoring.js', './js/par.js', './js/calendar.js', './js/levels.js', './js/milestones.js', './js/campaign-table.js', './js/pause.js', './js/native.js', './js/storage.js', './js/dragons.js', './js/rating.js', './js/scenes.js', './js/reveal.js', './js/sudoku/check.js', './js/sudoku/game.js', './js/sudoku/library.js', './js/sudoku/ui.js', './js/sudoku/symbols.js', './sudoku/manifest.json', './sudoku/pack-0001.json', './scenes/manifest.json', './scenes/jungle-glade.webp', './scenes/trattoria-night.webp', './scenes/moonlit-bike.webp', './scenes/savanna-overlook.webp', './scenes/rainy-airfield.webp', './scenes/willow-pond.webp', './scenes/ocean-liner.webp', './scenes/chocolate-river.webp', './scenes/balloon-house.webp', './scenes/backyard-bbq.webp', './scenes/campfire-hammocks.webp', './scenes/water-park.webp', './scenes/waterfall-hike.webp', './scenes/canyon-trail.webp', './scenes/jungle-cove.webp', './scenes/fishing-dock.webp', './scenes/drag-strip.webp', './scenes/rodeo.webp', './scenes/school-hallway.webp', './scenes/family-band.webp', './art/dragons/dragon-01-peach-blue.webp', './art/dragons/dragon-02-lime-purple.webp', './art/dragons/dragon-03-lavender-green.webp', './art/dragons/dragon-04-aqua-red-orange.webp', './art/dragons/dragon-05-rose-cyan.webp', './art/dragons/dragon-06-sky-orange-peach.webp', './art/dragons/dragon-07-butter-periwinkle.webp', './art/dragons/dragon-08-mint-pink.webp', './art/dragons/dragon-09-apricot-lime.webp', './art/dragons/dragon-10-periwinkle-gold.webp', './art/anim/anim.json', './js/anim.js', './art/anim/dragon-01-peach-blue_idle.webp', './art/anim/dragon-01-peach-blue_placed.webp', './art/anim/dragon-01-peach-blue_sleep.webp', './art/anim/dragon-01-peach-blue_stink-puff-cloud.webp', './art/anim/dragon-01-peach-blue_stink-puff.webp', './art/anim/dragon-02-lime-purple_idle.webp', './art/anim/dragon-02-lime-purple_placed.webp', './art/anim/dragon-02-lime-purple_sleep.webp', './art/anim/dragon-02-lime-purple_stink-puff-cloud.webp', './art/anim/dragon-02-lime-purple_stink-puff.webp', './art/anim/dragon-03-lavender-green_cheer.webp', './art/anim/dragon-03-lavender-green_fly-in.webp', './art/anim/dragon-03-lavender-green_idle.webp', './art/anim/dragon-03-lavender-green_kick-impact-fx.webp', './art/anim/dragon-03-lavender-green_placed.webp', './art/anim/dragon-03-lavender-green_sit-down.webp', './art/anim/dragon-03-lavender-green_sleep.webp', './art/anim/dragon-03-lavender-green_stink-puff-cloud.webp', './art/anim/dragon-03-lavender-green_stink-puff.webp', './art/anim/dragon-04-aqua-red-orange_idle.webp', './art/anim/dragon-04-aqua-red-orange_placed.webp', './art/anim/dragon-04-aqua-red-orange_sleep.webp', './art/anim/dragon-04-aqua-red-orange_stink-puff-cloud.webp', './art/anim/dragon-04-aqua-red-orange_stink-puff.webp', './art/anim/dragon-05-rose-cyan_idle.webp', './art/anim/dragon-05-rose-cyan_placed.webp', './art/anim/dragon-05-rose-cyan_sleep.webp', './art/anim/dragon-05-rose-cyan_stink-puff-cloud.webp', './art/anim/dragon-05-rose-cyan_stink-puff.webp', './art/anim/dragon-06-sky-orange-peach_idle.webp', './art/anim/dragon-06-sky-orange-peach_placed.webp', './art/anim/dragon-06-sky-orange-peach_sleep.webp', './art/anim/dragon-06-sky-orange-peach_stink-puff-cloud.webp', './art/anim/dragon-06-sky-orange-peach_stink-puff.webp', './art/anim/dragon-07-butter-periwinkle_idle.webp', './art/anim/dragon-07-butter-periwinkle_placed.webp', './art/anim/dragon-07-butter-periwinkle_sleep.webp', './art/anim/dragon-07-butter-periwinkle_stink-puff-cloud.webp', './art/anim/dragon-07-butter-periwinkle_stink-puff.webp', './art/anim/dragon-08-mint-pink_idle.webp', './art/anim/dragon-08-mint-pink_placed.webp', './art/anim/dragon-08-mint-pink_sleep.webp', './art/anim/dragon-08-mint-pink_stink-puff-cloud.webp', './art/anim/dragon-08-mint-pink_stink-puff.webp', './art/anim/dragon-09-apricot-lime_idle.webp', './art/anim/dragon-09-apricot-lime_placed.webp', './art/anim/dragon-09-apricot-lime_sleep.webp', './art/anim/dragon-09-apricot-lime_stink-puff-cloud.webp', './art/anim/dragon-09-apricot-lime_stink-puff.webp', './art/marks/claw-dark.svg', './art/ratings/flame-earned.png', './art/ratings/flame-unearned.png', './privacy', './about', './support', './manifest.webmanifest', './art/mascot-head.webp', './icon-192.png', './icon-512.png', './icon-maskable-192.png', './icon-maskable-512.png', './apple-touch-icon.png', './js/leaderboards.js', './js/gate.js', './js/escape.js', './js/sync.js'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('stinky-dragons-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Only this version's cache, so a page never mixes files from two versions.
const fromCache = request => caches.open(CACHE).then(cache => cache.match(request));
// The game page. The precached './index.html' entry is a REDIRECTED response (the host redirects /index.html to /), and a
// redirected response cannot answer a navigation: the page fails to load. './' is the same page stored without a redirect.
const shell = () => fromCache('./').then(cached => (cached && !cached.redirected ? cached : undefined));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  // Never serve the API from cache — always go to the network.
  if (url.pathname.startsWith('/api/')) return;
  if (event.request.mode === 'navigate') {
    const root = new URL(self.registration.scope).pathname;
    if (url.pathname === root || url.pathname === root + 'index.html') {
      // The game page comes from THIS version's cache, like its scripts. Fetching the page from the network while the
      // scripts came from the cache paired a new index.html with old modules on the first launch after every deploy
      // (a link error and an empty board when the page imported something the old module did not export).
      // An update is picked up by the new service worker and shows on the next launch.
      event.respondWith(shell().then(cached => cached || fetch(event.request)).catch(() => fetch(event.request)));
    } else {
      // Other pages (e.g. /privacy): network first, the exact cached page offline, else the game shell.
      event.respondWith(fetch(event.request).catch(() => caches.match(event.request).then(cached => (cached && !cached.redirected ? cached : shell()))));
    }
  } else if (url.pathname.startsWith('/sudoku/')) {
    // Daily Sudoku manifest + packs: network first so a new pack appears without a new service worker; cached copy offline.
    event.respondWith(fetch(event.request).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(event.request, copy)); } return res; }).catch(() => caches.match(event.request)));
  } else if (url.pathname === '/scenes/manifest.json') {
    // Network first so newly added scenes appear without waiting for a new service worker; cached copy offline.
    // Only a good reply is kept: a 404 or 500 saved here would replace the scene list for offline play.
    event.respondWith(fetch(event.request).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(event.request, copy)); } return res; }).catch(() => caches.match(event.request)));
  } else if (url.pathname.startsWith('/scenes/')) {
    // Scene images: network first so a replaced upload is seen, then keep a copy for offline play.
    event.respondWith(fetch(event.request).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(event.request, copy)); } return res; }).catch(() => caches.match(event.request)));
  } else {
    event.respondWith(fromCache(event.request).then(cached => cached || fetch(event.request)));
  }
});

