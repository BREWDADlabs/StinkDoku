import { afterEach, describe, expect, it, vi } from 'vitest';

function fakeLS(seed: Record<string, string>) {
  const m = new Map(Object.entries(seed));
  return { getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null), setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}
async function load(extrasText: string) {
  vi.resetModules();
  vi.stubGlobal('localStorage', fakeLS({ 'stinky-dragons-extra-v1': extrasText }));
  const { storage } = await import('./storage');
  await storage.init();
  return (await import('./save')).loadExtras();
}
afterEach(() => vi.unstubAllGlobals());

describe('stored extras of the wrong type', () => {
  it('null attempts load as an empty object', async () => {
    const ex = await load('{"scenes":{},"lessons":[],"attempts":null}');
    expect(ex.attempts['1001']).toBeUndefined();
  });
  it('null collections load as empty ones, with the default dragon counts', async () => {
    const ex = await load('{"dragonCounts":null,"lessons":null,"scenes":null,"badges":null,"attempts":null}');
    expect([...ex.dragonCounts].every((n) => n === 0)).toBe(true);
    expect(ex.dragonCounts.length).toBe(10);
    expect(ex.lessons.includes('x')).toBe(false);
    expect(Object.keys(ex.scenes)).toEqual([]);
    expect(Object.keys(ex.badges)).toEqual([]);
  });
  it('wrong types inside a collection are dropped, and the rest is kept', async () => {
    const ex = await load('{"scenes":{"a":{"first":"2026-01-01","level":3},"b":5},"lessons":["x",3,null],"badges":{"k":"2026-01-02","j":7},"dragonCounts":[1,"2",null,4],"attempts":{"1001":2,"1002":"x"}}');
    expect(ex.scenes).toEqual({ a: { first: '2026-01-01', level: 3 } });
    expect(ex.lessons).toEqual(['x']);
    expect(ex.badges).toEqual({ k: '2026-01-02' });
    expect(ex.dragonCounts).toEqual([1, 0, 0, 4]);
    expect(ex.attempts).toEqual({ '1001': 2 });
  });
  it('a good extras file loads exactly as it was stored', async () => {
    const good = { v: 1, scenes: { a: { first: 'd', level: null } }, lessons: ['l1'], badges: { b: 'd' }, dragonCounts: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], attempts: { '1001': 1 }, prefs: { volume: 0.5 } };
    const ex = await load(JSON.stringify(good));
    expect(ex).toMatchObject({ ...good, prefs: expect.objectContaining({ volume: 0.5, music: true }) });
  });
});
