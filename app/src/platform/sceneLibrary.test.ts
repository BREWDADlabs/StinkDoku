import { describe, expect, it } from 'vitest';
import { createSceneLibrary } from './sceneLibrary';

const scene = (id: string) => ({ id, name: id, alt: 'A long enough description of the picture.', file: `${id}.webp`, w: 1024, h: 1024, bytes: 1000 });
const BASE = 'https://art.example/';

/** A library with 2 bundled and 2 online pictures, a fake cache, and a switch for being offline. */
function setup(online = true) {
  const stored = new Map<string, string>();
  const cache = new Map<string, Response>();
  const asked: string[] = [];
  const state = { online };
  const lib = createSceneLibrary({
    fetchImpl: async (url) => {
      asked.push(url);
      if (url.endsWith('scenes/manifest.json')) return new Response(JSON.stringify({ schema: 1, scenes: [scene('b1'), scene('b2')] }));
      if (url === BASE + 'manifest.json') return new Response(JSON.stringify({ schema: 1, scenes: [scene('b1'), scene('b2'), scene('o1'), scene('o2')] }));
      return new Response(new Uint8Array(500));
    },
    storage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v), removeItem: (k) => void stored.delete(k) },
    caches: { open: async () => ({ put: async (u: string, r: Response) => void cache.set(u, r), match: async (u: string) => cache.get(u)?.clone() }) } as unknown as CacheStorage,
    remoteBase: BASE,
    online: () => state.online,
  });
  return { lib, asked, cache, state };
}

describe('the picture library', () => {
  it('online it can pick any picture, and an online picture is loaded from the art address, not kept', async () => {
    const { lib, asked, cache } = setup();
    await lib.loadBundled();
    await lib.syncRemote();
    expect(lib.all().map((s) => s.id).sort()).toEqual(['b1', 'b2', 'o1', 'o2']);
    const o1 = lib.all().find((s) => s.id === 'o1')!;
    expect(await lib.urlFor(o1)).toBe(BASE + 'o1.webp');
    expect(asked.filter((u) => u.endsWith('.webp'))).toEqual([]); // nothing downloaded in the background
    expect(cache.size).toBe(0);
    expect(new Set(Array.from({ length: 60 }, (_, i) => lib.pick(() => (i % 10) / 10)?.id)).size).toBeGreaterThan(2);
  });

  it('offline it picks only the bundled pictures and the ones the player saved', async () => {
    const { lib, state } = setup();
    await lib.loadBundled();
    await lib.syncRemote();
    state.online = false;
    for (let i = 0; i < 20; i++) expect(['b1', 'b2']).toContain(lib.pick(() => i / 20)?.id);
    const o2 = lib.all().find((s) => s.id === 'o2')!;
    expect(lib.isSaved('o2')).toBe(false);
    expect(await lib.download(o2)).toBe(true); // the player taps Save (while online)
    expect(lib.isSaved('o2')).toBe(true);
    const ids = new Set(Array.from({ length: 60 }, (_, i) => lib.pick(() => i / 60)?.id));
    expect(ids.has('o2')).toBe(true);
    expect(ids.has('o1')).toBe(false);
  });

  it('with no art address and no network it still serves the bundled pictures', async () => {
    const lib = createSceneLibrary({ fetchImpl: async () => new Response(JSON.stringify({ schema: 1, scenes: [scene('b1')] })), online: () => false });
    await lib.loadBundled();
    expect(lib.pick()?.id).toBe('b1');
    expect(await lib.urlFor(lib.all()[0]!)).toBe('scenes/b1.webp');
  });
});
