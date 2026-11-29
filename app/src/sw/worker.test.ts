import { describe, expect, it, vi } from 'vitest';
import { CACHE_PREFIX, KEEP, createHandlers, type WorkerEnv } from './worker';

const SCOPE = 'https://play.example.com/';

/** A tiny in-memory Cache Storage and network, so the rules can be checked without a browser. */
function setup(over: Partial<WorkerEnv> = {}, network: Record<string, Response | Error> = {}) {
  const stores = new Map<string, Map<string, Response>>();
  const open = async (name: string) => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    const key = (r: string | Request): string => new URL(typeof r === 'string' ? r : r.url, SCOPE).href;
    return {
      match: async (r: string | Request) => store.get(key(r))?.clone(),
      put: async (r: string | Request, res: Response) => void store.set(key(r), res),
      addAll: async (list: string[]) => list.forEach((u) => store.set(key(u), new Response('cached ' + u.replace(SCOPE, './')))),
    };
  };
  const fetchSpy = vi.fn(async (request: Request) => {
    const hit = network[new URL(request.url).pathname];
    if (hit instanceof Error) throw hit;
    return hit ? hit.clone() : new Response('network ' + new URL(request.url).pathname);
  });
  const env: WorkerEnv = {
    caches: { open, keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n), match: async () => undefined },
    fetch: fetchSpy,
    scope: SCOPE,
    version: 'v2',
    precache: ['./', './privacy', './assets/app.js'],
    skipWaiting: vi.fn(),
    claim: vi.fn(),
    ...over,
  };
  return { h: createHandlers(env), env, stores, fetchSpy };
}
const get = (path: string, mode: RequestMode = 'no-cors'): Request => {
  const r = new Request(SCOPE.slice(0, -1) + path);
  return mode === 'navigate' ? Object.defineProperty(r, 'mode', { value: 'navigate' }) : r;
};
const text = async (p: Promise<Response> | null): Promise<string> => (p ? (await p).text() : 'UNTOUCHED');

describe('install and activate', () => {
  it('precaches the list under a stinky-dragons- name and does NOT skip waiting', async () => {
    const { h, env, stores } = setup();
    await h.install();
    expect(h.cacheName).toBe(CACHE_PREFIX + 'v2');
    expect([...(stores.get(h.cacheName)?.keys() ?? [])]).toEqual([SCOPE, SCOPE + 'privacy', SCOPE + 'assets/app.js']);
    expect(env.skipWaiting).not.toHaveBeenCalled();
  });
  it('activate deletes the other stinky-dragons-* caches only, never the scene cache or anything else, then claims', async () => {
    const { h, env, stores } = setup();
    for (const name of ['stinky-dragons-v1', 'stinky-dragons-v106', 'stinky-scenes-v1', 'someone-elses']) stores.set(name, new Map());
    await h.install();
    await h.activate();
    expect([...stores.keys()].sort()).toEqual(['someone-elses', 'stinky-dragons-v2', 'stinky-scenes-v1']);
    expect(KEEP).toContain('stinky-scenes-v1');
    expect(env.claim).toHaveBeenCalled();
  });
  it('skip-waiting is only done when the page asks for it', () => {
    const { h, env } = setup();
    h.message('something else');
    expect(env.skipWaiting).not.toHaveBeenCalled();
    h.message('skip-waiting');
    expect(env.skipWaiting).toHaveBeenCalledOnce();
  });
});

describe('what the worker answers', () => {
  it('leaves /api/*, /sudoku/*, other origins and non-GET requests alone', () => {
    const { h } = setup();
    expect(h.respond(get('/api/v1/daily/today'))).toBeNull();
    expect(h.respond(get('/sudoku/manifest.json'))).toBeNull();
    expect(h.respond(new Request('https://other.example.com/x'))).toBeNull();
    expect(h.respond(new Request(SCOPE + 'x', { method: 'POST', body: 'a' }))).toBeNull();
  });
  it('the game page comes from this version\'s cache, even when the network has a newer one', async () => {
    const { h } = setup({}, { '/': new Response('NEW PAGE') });
    await h.install();
    expect(await text(h.respond(get('/', 'navigate')))).toBe('cached ./');
    expect(await text(h.respond(get('/index.html', 'navigate')))).toBe('cached ./');
  });
  it('a redirected cached copy is never used for a navigation (the browser would refuse it)', async () => {
    const { h, stores } = setup({}, { '/': new Response('FROM NETWORK') });
    await h.install();
    const redirected = new Response('redirect', { status: 200 });
    Object.defineProperty(redirected, 'redirected', { value: true });
    stores.get(h.cacheName)?.set(SCOPE, redirected);
    expect(await text(h.respond(get('/', 'navigate')))).toBe('FROM NETWORK');
  });
  it('other pages: network first, the cached copy offline, then the game page', async () => {
    const { h } = setup({}, { '/privacy': new Error('offline'), '/about': new Error('offline') });
    await h.install();
    expect(await text(h.respond(get('/privacy', 'navigate')))).toBe('cached ./privacy');
    expect(await text(h.respond(get('/about', 'navigate')))).toBe('cached ./');
    const online = setup({}, { '/privacy': new Response('LIVE PRIVACY') });
    expect(await text(online.h.respond(get('/privacy', 'navigate')))).toBe('LIVE PRIVACY');
  });
  it('scenes: what is not cached yet comes from the network, and only good replies are kept', async () => {
    const { h, stores } = setup({}, { '/scenes/a.webp': new Response('A'), '/scenes/bad.webp': new Response('nope', { status: 404 }), '/scenes/manifest.json': new Response('{}') });
    expect(await text(h.respond(get('/scenes/a.webp')))).toBe('A');
    expect(await text(h.respond(get('/scenes/bad.webp')))).toBe('nope');
    await text(h.respond(get('/scenes/manifest.json')));
    const kept = [...(stores.get(h.cacheName)?.keys() ?? [])];
    expect(kept).toContain(SCOPE + 'scenes/a.webp');
    expect(kept).toContain(SCOPE + 'scenes/manifest.json');
    expect(kept).not.toContain(SCOPE + 'scenes/bad.webp');
  });
  it('a scene fetched offline comes from the cache, or fails cleanly', async () => {
    const { h } = setup({}, { '/scenes/a.webp': new Error('offline') });
    await h.install();
    const res = await (h.respond(get('/scenes/a.webp')) as Promise<Response>);
    expect(res.type).toBe('error');
  });
  it('precached files come from the cache; art that is not precached is kept on first use; other files are not stored', async () => {
    const { h, stores } = setup({}, { '/art/anim/x_idle.webp': new Response('ANIM'), '/other.txt': new Response('OTHER') });
    await h.install();
    expect(await text(h.respond(get('/assets/app.js')))).toBe('cached ./assets/app.js');
    expect(await text(h.respond(get('/art/anim/x_idle.webp')))).toBe('ANIM');
    expect(await text(h.respond(get('/other.txt')))).toBe('OTHER');
    const kept = [...(stores.get(h.cacheName)?.keys() ?? [])];
    expect(kept).toContain(SCOPE + 'art/anim/x_idle.webp');
    expect(kept).not.toContain(SCOPE + 'other.txt');
  });
});
