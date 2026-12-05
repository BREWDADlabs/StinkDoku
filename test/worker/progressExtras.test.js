import { SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

// The optional `extras` part of the progress blob (scrapbook pictures, lessons, badges, dragon counts, two layout
// preferences) on the real route: stored and returned, never dropped by a request that does not know it (builds 50 to
// 52), counted once when a request is repeated, bounded, and reset with the rest of the progress (preferences stay).
const BASE = 'https://example.com/api/v1';

let clientIp = 0;
async function newDevice() {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.31.0.${clientIp}` }, body: '{}' });
  return res.json();
}
async function req(method, device, body, path = '/progress') {
  const res = await SELF.fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), Authorization: `Device ${device.deviceId}.${device.deviceKey}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const counts = (...n) => [...n, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0].slice(0, 10);
const base = (over = {}) => ({ c: 3, r: 0, unlocked: 2, levels: { 1: { stars: 3, seconds: 30 } }, stats: { games: 1, stars: 3, bestStreak: 0, totalTime: 30, wins: 1 }, ...over });
const extras = (over = {}) => ({ scenes: { 'balloon-house': { first: '2026-11-05', level: 30 } }, lessons: ['single', 'line'], badges: { 'first-level': '2026-11-01' }, counts: counts(4, 2), prefs: { leftHanded: true, relaxed: false }, prefsUpdatedAt: 50, ...over });
const put = (device, progress, seq) => req('PUT', device, seq === undefined ? { progress, delta: true } : { progress, seq, delta: true });

describe('extras on the progress route', () => {
  it('are stored and come back on the reply and on a later GET', async () => {
    const device = await newDevice();
    const res = await put(device, base({ extras: extras() }), 1);
    expect(res.status).toBe(200);
    expect(res.body.progress.extras).toMatchObject({ lessons: ['line', 'single'], counts: counts(4, 2), prefs: { leftHanded: true, relaxed: false }, prefsUpdatedAt: 50 });
    const get = await req('GET', device);
    expect(get.body.progress.extras.scenes).toEqual({ 'balloon-house': { first: '2026-11-05', level: 30 } });
    expect(get.body.progress.extras.badges).toEqual({ 'first-level': '2026-11-01' });
  });
  it('an old build\'s request (no extras, with or without the delta mark) never drops them', async () => {
    const device = await newDevice();
    await put(device, base({ extras: extras() }), 1);
    const afterDelta = await put(device, base({ unlocked: 5 }), 2);
    expect(afterDelta.body.progress.unlocked).toBe(5);
    expect(afterDelta.body.progress.extras).toMatchObject({ lessons: ['line', 'single'], counts: counts(4, 2), prefs: { leftHanded: true } });
    const afterTotals = await req('PUT', device, { progress: base({ unlocked: 6 }) });
    expect(afterTotals.body.progress.extras).toMatchObject({ lessons: ['line', 'single'], counts: counts(4, 2) });
  });
  it('the reply to a player with no extras has no extras part (old clients see the blob they always saw)', async () => {
    const device = await newDevice();
    const res = await put(device, base(), 1);
    expect('extras' in res.body.progress).toBe(false);
  });
  it('the dragon counts are added as gains, and the same request sent again adds nothing', async () => {
    const device = await newDevice();
    await put(device, base({ extras: extras({ counts: counts(3) }) }), 1);
    const second = await put(device, base({ extras: extras({ counts: counts(2, 1) }) }), 2);
    expect(second.body.progress.extras.counts).toEqual(counts(5, 1));
    const again = await put(device, base({ extras: extras({ counts: counts(2, 1) }) }), 2);
    expect(again.body.progress.extras.counts).toEqual(counts(5, 1));
    const more = await put(device, base({ extras: extras({ counts: counts(3, 1) }) }), 2); // the same sync, now with one more placed
    expect(more.body.progress.extras.counts).toEqual(counts(6, 1));
  });
  it('a gain no real play explains is dropped, and the rest of the request still counts', async () => {
    const device = await newDevice();
    await put(device, base({ extras: extras({ counts: counts(3) }) }), 1);
    const res = await put(device, base({ extras: extras({ counts: counts(900000), lessons: ['chain'] }) }), 2);
    expect(res.body.progress.extras.counts).toEqual(counts(3));
    expect(res.body.progress.extras.lessons).toEqual(['chain', 'line', 'single']);
  });
  it('are bounded: bad ids and more than the caps are not stored', async () => {
    const device = await newDevice();
    const scenes = Object.fromEntries(Array.from({ length: 450 }, (_, i) => [`s${String(i).padStart(3, '0')}`, { first: '2026-11-05', level: 1 }]));
    scenes['bad id!'] = { first: '2026-11-05', level: 1 };
    const res = await put(device, base({ extras: extras({ scenes }) }), 1);
    expect(Object.keys(res.body.progress.extras.scenes)).toHaveLength(400);
    expect(res.body.progress.extras.scenes['bad id!']).toBeUndefined();
  });
  it('Reset progress clears pictures, lessons, badges and counts but keeps the preferences, and an older device cannot bring them back', async () => {
    const device = await newDevice();
    await put(device, base({ extras: extras() }), 1);
    const reset = await req('DELETE', device);
    const get = await req('GET', device);
    expect(get.body.progress.extras).toMatchObject({ scenes: {}, lessons: [], badges: {}, counts: counts(), prefs: { leftHanded: true, relaxed: false }, prefsUpdatedAt: 50 });
    const stale = await put(device, base({ r: 0, extras: extras({ lessons: ['reach'], counts: counts(9) }) }), 2);
    expect(stale.body.progress.r).toBe(reset.body.r);
    expect(stale.body.progress.extras.lessons).toEqual([]);
    expect(stale.body.progress.extras.counts).toEqual(counts());
    expect(stale.body.progress.extras.prefs).toEqual({ leftHanded: true, relaxed: false });
  });
  it('linking two players adds their counts and merges their pictures, lessons and badges', async () => {
    const a = await newDevice();
    const b = await newDevice();
    await put(a, base({ extras: extras({ counts: counts(5), lessons: ['single'] }) }), 1);
    await put(b, base({ extras: extras({ counts: counts(2, 7), lessons: ['reach'], scenes: { 'castle': { first: '2026-11-02', level: 4 } } }) }), 1);
    const code = (await req('POST', a, undefined, '/link/code')).body.code;
    expect((await req('POST', b, { code }, '/link/join')).status).toBe(200);
    const get = await req('GET', a);
    expect(get.body.progress.extras.counts).toEqual(counts(7, 7));
    expect(get.body.progress.extras.lessons).toEqual(['reach', 'single']);
    expect(Object.keys(get.body.progress.extras.scenes).sort()).toEqual(['balloon-house', 'castle']);
  });
});
