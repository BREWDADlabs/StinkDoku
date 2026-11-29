// The service worker. Built to /sw.js by tools/vite-sw.mjs, which writes the precache list and a version that changes
// only when a precached file does.
//   - The game page: this version's cache first, then the network. Never a redirected response: a browser refuses a
//     redirected response for a navigation, so a cached one would leave the game on an error page.
//   - Other pages (/privacy, /about, /support): network first, the cached copy offline.
//   - /api/* and /sudoku/*: never touched. (/sudoku/ holds puzzle packs that only earlier app versions read, behind a
//     tester-only switch; they are never precached.)
//   - /scenes/*: pictures come from the cache when they are there, else the network; their manifest asks the network
//     first. Only good replies are kept.
//   - Art that is not precached is kept on first use.
//   - Cache names start with stinky-dragons-. Activate deletes the other stinky-dragons-* caches and never stinky-scenes-v1.
//   - No skipWaiting on install: the page shows "Update ready" and, on tap, sends 'skip-waiting'.

declare const __PRECACHE__: string[];
declare const __VERSION__: string;

export const CACHE_PREFIX = 'stinky-dragons-';
/** Caches that belong to the game but not to this worker: never deleted. */
export const KEEP = ['stinky-scenes-v1'];

interface CacheLike {
  match(request: string | Request): Promise<Response | undefined>;
  put(request: string | Request, response: Response): Promise<void>;
  addAll(requests: string[]): Promise<void>;
}
export interface WorkerEnv {
  caches: { open(name: string): Promise<CacheLike>; keys(): Promise<string[]>; delete(name: string): Promise<boolean>; match(request: Request): Promise<Response | undefined> };
  fetch: (request: Request) => Promise<Response>;
  /** The scope URL, e.g. https://play.stinkdoku.com/ */
  scope: string;
  version: string;
  precache: string[];
  skipWaiting: () => Promise<void> | void;
  claim: () => Promise<void> | void;
}

export interface Handlers {
  cacheName: string;
  install(): Promise<void>;
  activate(): Promise<void>;
  /** The response for a request, or null when the worker leaves it alone (the browser handles it). */
  respond(request: Request): Promise<Response> | null;
  message(data: unknown): void;
}

export function createHandlers(env: WorkerEnv): Handlers {
  const cacheName = CACHE_PREFIX + env.version;
  const abs = (path: string): string => new URL(path, env.scope).href;
  const root = new URL(env.scope).pathname;
  const open = (): Promise<CacheLike> => env.caches.open(cacheName);
  // A redirected response is never served or stored (see the note on the game page above).
  const usable = (r: Response | undefined): Response | undefined => (r && !r.redirected ? r : undefined);
  const cached = async (request: Request | string): Promise<Response | undefined> => usable(await (await open()).match(request));
  const shell = (): Promise<Response | undefined> => cached(abs('./'));
  const keep = async (request: Request, response: Response): Promise<void> => {
    if (response.ok && !response.redirected) await (await open()).put(request, response.clone());
  };

  /** The game page comes from THIS version's cache, like its scripts, so a page never pairs with scripts of another version. */
  const gamePage = (request: Request): Promise<Response> => shell().then((hit) => hit ?? env.fetch(request)).catch(() => env.fetch(request));
  /** Any other page: the network, then its cached copy, then the game page, so an offline tap never ends on a browser error. */
  const otherPage = (request: Request): Promise<Response> => env.fetch(request).catch(async () => (await cached(request)) ?? (await shell()) ?? Response.error());
  const networkFirst = (request: Request): Promise<Response> =>
    env.fetch(request).then(async (res) => (await keep(request, res), res)).catch(async () => (await cached(request)) ?? Response.error());
  /** The cache, then the network. A scene picture is always kept and fails cleanly offline; other files are kept only when `keepNew` is true. */
  const cacheFirst = async (request: Request, keepNew: boolean): Promise<Response> => {
    const hit = await cached(request);
    if (hit) return hit;
    if (new URL(request.url).pathname.startsWith('/scenes/')) return env.fetch(request).then(async (res) => (await keep(request, res), res)).catch(() => Response.error());
    const res = await env.fetch(request);
    if (keepNew) await keep(request, res);
    return res;
  };

  return {
    cacheName,
    // The app itself must install whole. The bundled win pictures are extras: each is stored if it can be fetched, and a
    // missing one never stops the install (the game works without a picture; it does not work without its worker).
    async install() {
      const cache = await open();
      const extra = (u: string): boolean => u.startsWith('./scenes/');
      await cache.addAll(env.precache.filter((u) => !extra(u)).map(abs));
      await Promise.all(env.precache.filter(extra).map((u) => cache.addAll([abs(u)]).catch(() => undefined)));
    },
    async activate() {
      const names = await env.caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== cacheName && !KEEP.includes(n)).map((n) => env.caches.delete(n)));
      await env.claim();
    },
    respond(request) {
      if (request.method !== 'GET') return null;
      const url = new URL(request.url);
      if (url.origin !== new URL(env.scope).origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/sudoku/')) return null;
      if (request.mode === 'navigate') return url.pathname === root || url.pathname === root + 'index.html' ? gamePage(request) : otherPage(request);
      // The bundled win pictures are installed with the app and answer from the cache at once; only their list asks the network first.
      if (url.pathname.startsWith('/scenes/')) return url.pathname.endsWith('.webp') ? cacheFirst(request, true) : networkFirst(request);
      return cacheFirst(request, url.pathname.startsWith('/art/'));
    },
    message(data) {
      if (data === 'skip-waiting') void env.skipWaiting();
    },
  };
}

// ---- the real worker (only when built with a version; the tests import the factory above) -------------------------
interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  request: Request;
  respondWith(response: Promise<Response>): void;
}
interface WorkerScope {
  registration: { scope: string };
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: string, handler: (event: never) => void): void;
}

if (typeof __VERSION__ !== 'undefined') {
  const scope = self as unknown as WorkerScope;
  const h = createHandlers({
    caches: caches as unknown as WorkerEnv['caches'],
    fetch: (r) => fetch(r),
    scope: scope.registration.scope,
    version: __VERSION__,
    precache: __PRECACHE__,
    skipWaiting: () => scope.skipWaiting(),
    claim: () => scope.clients.claim(),
  });
  scope.addEventListener('install', ((e: ExtendableEventLike) => e.waitUntil(h.install())) as never);
  scope.addEventListener('activate', ((e: ExtendableEventLike) => e.waitUntil(h.activate())) as never);
  scope.addEventListener('fetch', ((e: FetchEventLike) => {
    const response = h.respond(e.request);
    if (response) e.respondWith(response);
  }) as never);
  scope.addEventListener('message', ((e: MessageEvent) => h.message(e.data)) as never);
}
