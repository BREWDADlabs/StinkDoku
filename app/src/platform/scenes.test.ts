import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  validScene, parseManifest, mergeLibrary, pickSceneId, pushRecent, shuffledOrder, staggerDelays, revealDuration,
  coverLayout, tileBackground, planReveal, clearSceneLocalData, FLIP_MS, STAGGER_TOTAL_MS, STAGGER_MAX_MS, MAX_BYTES, CACHE_NAME, KEY_CACHED, KEY_REMOTE, KEY_RECENT,
} from './scenes';
import { createSceneLibrary } from './sceneLibrary';
// The shipped scene list comes with the art (`npm run art`), so it is read at run time rather than imported: the type
// check then works without the art.
const manifest = JSON.parse(readFileSync('app/static/scenes/manifest.json', 'utf8')) as {
  scenes: { id: string; w: number; h: number; original: { w: number; h: number; sha256: string } }[];
};

/** A small seeded random source (mulberry32), so a test gets the same picks every run. */
const seeded = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const scene = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, alt: 'A friendly dragon scene named ' + id, file: id + '.webp', w: 1024, h: 1024, bytes: 1000, ...extra });

describe('bundled manifest', () => {
  it('has the 10 scenes that ship in the app, all valid, unique ids, with real alt text (the rest are online)', () => {
    expect(manifest.scenes).toHaveLength(10);
    const list = parseManifest(manifest);
    expect(list).toHaveLength(10);
    expect(new Set(list.map(s => s.id)).size).toBe(10);
    for (const s of list) { expect(s.alt.length).toBeGreaterThan(30); expect(s.bytes).toBeLessThan(MAX_BYTES); }
  });
  it('originals are recorded (sha256) and the optimized files keep the original aspect ratio', () => {
    for (const s of manifest.scenes) {
      expect(s.original.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(Math.abs(s.w / s.h - s.original.w / s.original.h)).toBeLessThan(0.01);
      expect(Math.max(s.w, s.h)).toBeLessThanOrEqual(1024);
    }
  });
});

describe('manifest validation (remote data is untrusted)', () => {
  it('rejects paths, absolute URLs, bad ids, oversize images, short alt text and bad hashes', () => {
    expect(validScene(scene('ok'))).toBe(true);
    for (const bad of [
      scene('ok', { file: '../x.webp' }), scene('ok', { file: 'https://evil.example/x.webp' }), scene('ok', { file: 'a/b.webp' }),
      scene('Bad_ID'), scene('ok', { id: '' }), scene('ok', { bytes: MAX_BYTES + 1 }), scene('ok', { alt: 'short' }),
      scene('ok', { w: 10 }), scene('ok', { sha256: 'xyz' }), scene('ok', { file: 'x.svg' }), null, 'str',
    ]) expect(validScene(bad)).toBe(false);
  });
  it('parseManifest never throws and drops junk and duplicates', () => {
    expect(parseManifest('not json')).toEqual([]);
    expect(parseManifest({})).toEqual([]);
    expect(parseManifest({ scenes: [scene('a'), scene('a'), { nope: 1 }, scene('b')] }).map(s => s.id)).toEqual(['a', 'b']);
  });
  it('a remote entry can add scenes and refresh text but never replaces a bundled image', () => {
    const merged = mergeLibrary([scene('a')], [scene('a', { alt: 'A brand new description of the scene a', file: 'evil.webp' }), scene('z')]);
    const a = merged.find(s => s.id === 'a');
    expect(a?.source).toBe('bundled'); expect(a?.file).toBe('a.webp'); expect(a?.alt).toContain('brand new');
    expect(merged.find(s => s.id === 'z')?.source).toBe('remote');
  });
});

describe('scene selection: no immediate repeats', () => {
  it('never repeats the previous scene, and not again until about half the library has been seen', () => {
    const ids = manifest.scenes.map(s => s.id);
    const rand = seeded(7);
    let recent: string[] = [];
    const seq: string[] = [];
    for (let i = 0; i < 400; i++) { const id = pickSceneId(ids, recent, rand) as string; seq.push(id); recent = pushRecent(recent, id); }
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    const window = Math.floor(ids.length / 2);
    for (let i = window; i < seq.length; i++) expect(seq.slice(i - window, i)).not.toContain(seq[i] as string);
    expect(new Set(seq).size).toBe(ids.length); // and every scene does come up
  });
  it('works for tiny libraries: 0 -> null, 1 -> that one, 2 -> alternates', () => {
    expect(pickSceneId([])).toBeNull();
    expect(pickSceneId(['a'], ['a'])).toBe('a');
    expect(pickSceneId(['a', 'b'], ['a'], seeded(1))).toBe('b');
    expect(pickSceneId(['a', 'b'], ['b'], seeded(1))).toBe('a');
  });
  it('ignores recent ids that are no longer available', () => {
    expect(pickSceneId(['a', 'b', 'c'], ['x', 'y', 'b'], seeded(3))).not.toBe('b');
  });
  it('pushRecent moves an id to the end and stays bounded', () => {
    expect(pushRecent(['a', 'b', 'c'], 'a')).toEqual(['b', 'c', 'a']);
    expect(pushRecent(Array.from({ length: 60 }, (_, i) => 'i' + i), 'z', 40)).toHaveLength(40);
  });
});

describe('shuffled, staggered flip order', () => {
  it('is a fresh permutation of every tile each time', () => {
    for (const n of [5, 6, 7, 8, 9, 10]) {
      const a = shuffledOrder(n * n, seeded(n)), b = shuffledOrder(n * n, seeded(n + 100));
      expect([...a].sort((x, y) => x - y)).toEqual(Array.from({ length: n * n }, (_, i) => i));
      expect(a).not.toEqual(b);
    }
    // default RNG: two replays are (overwhelmingly) different
    expect(planReveal(8).order).not.toEqual(planReveal(8).order);
  });
  it('staggers one tile after another and bounds the whole animation for every grid size', () => {
    for (const n of [5, 6, 7, 8, 9, 10]) {
      const order = shuffledOrder(n * n, seeded(n));
      const d = staggerDelays(order);
      const sorted = order.map(i => d[i] as number);
      for (let k = 1; k < sorted.length; k++) expect(sorted[k]).toBeGreaterThanOrEqual(sorted[k - 1] as number);
      expect(sorted[0]).toBe(0);
      expect(new Set(d).size).toBeGreaterThan(n * n * 0.5);       // genuinely staggered, not simultaneous
      expect(Math.max(...d)).toBeLessThanOrEqual(STAGGER_TOTAL_MS);
      expect(revealDuration(order)).toBeLessThanOrEqual(STAGGER_TOTAL_MS + FLIP_MS);
      expect((sorted[1] as number) - (sorted[0] as number)).toBeLessThanOrEqual(STAGGER_MAX_MS);
    }
  });
});

describe('dynamic division of the complete image: no stretching, no seams', () => {
  it('coverLayout keeps the aspect ratio, covers the board and centers', () => {
    for (const [bw, bh, iw, ih] of [[360, 360, 1024, 1024], [300, 300, 1057, 1008], [412, 412, 1040, 1008], [335, 335, 1024, 768]] as [number, number, number, number][]) {
      const l = coverLayout(bw, bh, iw, ih);
      expect(l.w / l.h).toBeCloseTo(iw / ih, 6);
      expect(l.w).toBeGreaterThanOrEqual(bw - 1e-6); expect(l.h).toBeGreaterThanOrEqual(bh - 1e-6);
      expect(l.x).toBeLessThanOrEqual(1e-6); expect(l.y).toBeLessThanOrEqual(1e-6);
      expect(l.x + l.w / 2).toBeCloseTo(bw / 2, 6);
    }
  });
  it('slices of adjacent tiles line up exactly, for every grid size 5x5 - 9x9 and several board widths', () => {
    for (const n of [5, 6, 7, 8, 9]) for (const board of [250, 302, 360, 411, 469]) for (const [iw, ih] of [[1024, 1024], [1057, 1008]] as [number, number][]) {
      const gap = 1, cell = (board - gap * (n - 1)) / n;
      const lay = coverLayout(board, board, iw, ih);
      const bleed = 1;
      const tile = (r: number, c: number) => ({ x: c * (cell + gap), y: r * (cell + gap), w: cell, h: cell });
      // the image coordinate shown at a tile's own top-left (without bleed) must equal board-x minus image offset
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        const t = tile(r, c), bg = tileBackground(lay, t, bleed);
        const [px, py] = bg.position.split(' ').map(parseFloat) as [number, number];
        // face starts at (t.x - bleed): image x at the face's left = -px ; so the image x at the tile's left = -px + bleed
        expect(-px + bleed + lay.x).toBeCloseTo(t.x, 1);
        expect(-py + bleed + lay.y).toBeCloseTo(t.y, 1);
        expect(bg.width).toBeCloseTo(cell + 2 * bleed, 1);
        expect(bg.size).toBe(`${Math.round(lay.w * 100) / 100}px ${Math.round(lay.h * 100) / 100}px`);
      }
    }
  });
});

const bundledList = [scene('b1'), scene('b2'), scene('b3')];
const remoteList = [scene('b1', { alt: 'Fresh alt text for b1 scene' }), scene('r1', { sha256: undefined }), scene('r2')];
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null), setItem: (k: string, v: unknown) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), m }; };
const fakeCaches = () => {
  const store = new Map<string, unknown>();
  const deleted: string[] = [];
  return {
    store, deleted,
    open: async () => ({ put: async (u: string, r: unknown) => { store.set(u, r); }, match: async (u: string) => store.get(u) }),
    delete: async (name: string) => { deleted.push(name); if (name === CACHE_NAME) store.clear(); return name === CACHE_NAME; },
  };
};
const resp = (body: unknown, ok = true) => ({ ok, json: async () => body, arrayBuffer: async () => new TextEncoder().encode(String(body)).buffer, clone() { return this; }, blob: async () => new Blob([String(body)]) });
function make({ remote = remoteList as unknown[] | null, down = {} as Record<string, string>, caches = fakeCaches(), storage = mem(), subtle = null as SubtleCrypto | null } = {}) {
  const calls: string[] = [];
  const fetchImpl = async (url: string) => {
    calls.push(url);
    if (url === 'scenes/manifest.json') return resp({ scenes: bundledList });
    if (url === 'https://play.example/scenes/manifest.json') return remote ? resp({ scenes: remote }) : (() => { throw new Error('offline'); })();
    if (down[url] === 'fail') return resp('', false);
    return resp('IMAGE:' + url);
  };
  const lib = createSceneLibrary({ fetchImpl: fetchImpl as never, storage, caches: caches as never, remoteBase: 'https://play.example/scenes/', subtle });
  return { lib, calls, storage, caches };
}

describe('library: bundled + streamed scenes, offline cache (1)', () => {
  it('offline from the start: only bundled scenes are available, nothing breaks', async () => {
    const { lib } = make({ remote: null });
    await lib.loadBundled(); await lib.syncRemote();
    expect(lib.available().map(s => s.id)).toEqual(['b1', 'b2', 'b3']);
  });
  it('new remote scenes are discovered but not offered until they are downloaded', async () => {
    const { lib } = make();
    await lib.loadBundled();
    const miss = await lib.syncRemote();
    expect(miss.map(s => s.id)).toEqual(['r1', 'r2']);
    expect(lib.available().map(s => s.id)).toEqual(['b1', 'b2', 'b3']);
    expect(await lib.prefetch()).toBe(2);
    expect(lib.available().map(s => s.id)).toEqual(['b1', 'b2', 'b3', 'r1', 'r2']);
    expect(lib.missing()).toEqual([]);
  });
  it('downloaded scenes survive a restart (cache + id list), with no network', async () => {
    const first = make();
    await first.lib.loadBundled(); await first.lib.syncRemote(); await first.lib.prefetch();
    const again = make({ remote: null, caches: first.caches, storage: first.storage });
    await again.lib.loadBundled(); await again.lib.syncRemote();
    expect(again.lib.available().map(s => s.id)).toContain('r1');
    expect(await again.lib.urlFor(again.lib.available().find(s => s.id === 'b1') as never)).toBe('scenes/b1.webp');
  });
});

describe('library: bundled + streamed scenes, offline cache (2)', () => {
  it('limits how many scenes are fetched per launch, and skips failures', async () => {
    const many = Array.from({ length: 8 }, (_, i) => scene('n' + i, { sha256: undefined }));
    const { lib } = make({ remote: many, down: { 'https://play.example/scenes/n0.webp': 'fail' } });
    await lib.loadBundled(); await lib.syncRemote();
    expect(await lib.prefetch(3)).toBe(2);              // n0 failed, n1 + n2 ok, then the per-launch limit
    expect(lib.missing().map(s => s.id)).toContain('n0');
  });
  it('rejects a download whose sha256 does not match', async () => {
    const good = 'IMAGE:https://play.example/scenes/r1.webp';
    const digest = async (_alg: string, buf: ArrayBuffer) => { const text = new TextDecoder().decode(buf); return Uint8Array.from(text === good ? Array(32).fill(1) : Array(32).fill(2)).buffer; };
    const hex = '01'.repeat(32);
    const { lib } = make({ remote: [scene('r1', { sha256: hex }), scene('r2', { sha256: hex })], subtle: { digest } as unknown as SubtleCrypto });
    await lib.loadBundled(); await lib.syncRemote();
    await lib.prefetch();
    expect(lib.available().map(s => s.id)).toContain('r1');
    expect(lib.available().map(s => s.id)).not.toContain('r2');
  });
  it('without Cache Storage nothing remote is offered (no half-downloaded scenes)', async () => {
    const { lib } = make({ caches: null as never });
    await lib.loadBundled(); await lib.syncRemote();
    expect(await lib.prefetch()).toBe(0);
    expect(lib.available().map(s => s.id)).toEqual(['b1', 'b2', 'b3']);
  });
});

describe('library: bundled + streamed scenes, offline cache (3)', () => {
  it('pick() avoids an immediate repeat across markShown() calls', async () => {
    const { lib } = make({ remote: null });
    await lib.loadBundled();
    const rand = seeded(11); let last = null;
    for (let i = 0; i < 50; i++) { const s = lib.pick(rand) as { id: string }; expect(s.id).not.toBe(last); lib.markShown(s.id); last = s.id; }
  });
  it('uses the documented cache name', () => { expect(CACHE_NAME).toBe('stinky-scenes-v1'); expect(KEY_CACHED).toContain('scenes'); });
  it('clearLocal drops scene notes and the extra-scene cache, and bundled scenes stay available', async () => {
    const { lib, storage, caches } = make();
    await lib.loadBundled();
    await lib.syncRemote();
    await lib.prefetch();
    lib.markShown('b1');
    expect(storage.getItem(KEY_CACHED)).toBeTruthy();
    expect(storage.getItem(KEY_REMOTE)).toBeTruthy();
    expect(storage.getItem(KEY_RECENT)).toContain('b1');
    expect(caches.store.size).toBeGreaterThan(0);
    await lib.clearLocal();
    expect(storage.getItem(KEY_REMOTE)).toBeNull();
    expect(storage.getItem(KEY_CACHED)).toBeNull();
    expect(storage.getItem(KEY_RECENT)).toBeNull();
    expect(caches.deleted).toEqual([CACHE_NAME]);
    expect(caches.store.size).toBe(0);
    expect(lib.available().map(s => s.id)).toEqual(['b1', 'b2', 'b3']);
    const again = make({ caches, storage });
    await again.lib.loadBundled();
    await again.lib.syncRemote();
    expect(again.lib.available().map(s => s.id)).toEqual(['b1', 'b2', 'b3']);
    expect(again.lib.missing().map(s => s.id)).toEqual(['r1', 'r2']);
  });
});

describe('library: bundled + streamed scenes, offline cache (4)', () => {
  it('clearSceneLocalData names only the scene cache', async () => {
    const removed: string[] = [];
    const deleted: string[] = [];
    await clearSceneLocalData({
      storage: { removeItem: (key) => removed.push(key) },
      caches: { delete: async (name: string) => { deleted.push(name); return true; } },
    });
    expect(removed).toEqual([KEY_REMOTE, KEY_CACHED, KEY_RECENT]);
    expect(deleted).toEqual([CACHE_NAME]);
    expect(deleted.some(name => String(name).startsWith('stinky-dragons-'))).toBe(false);
  });
});
