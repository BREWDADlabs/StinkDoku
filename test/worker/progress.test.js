import { SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { MAX_SYNC_LEVEL } from '../../src/worker/progress.js';

const BASE = 'https://example.com/api/v1';

let clientIp = 0;
async function newDevice() {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.30.0.${clientIp}` },
    body: '{}',
  });
  return res.json();
}

async function req(method, device, body) {
  const res = await SELF.fetch(`${BASE}/progress`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      Authorization: `Device ${device.deviceId}.${device.deviceKey}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

function campaign(count) {
  const levels = {};
  for (let n = 1; n <= count; n += 1) levels[n] = { stars: 3, seconds: 100 + (n % 500) };
  return { c: 3, unlocked: count + 1, levels, stats: { games: count, stars: count * 3, bestStreak: 0, totalTime: count * 120, wins: count } };
}

describe('progress sync for a long campaign', () => {
  it('accepts and returns 1000 completed levels (well past the 8 KB default body cap)', async () => {
    const device = await newDevice();
    const progress = campaign(1000);
    expect(JSON.stringify({ progress }).length).toBeGreaterThan(8192);
    const put = await req('PUT', device, { progress });
    expect(put.status).toBe(200);
    expect(put.body.progress.unlocked).toBe(1001);
    expect(Object.keys(put.body.progress.levels)).toHaveLength(1000);
    const get = await req('GET', device);
    expect(get.status).toBe(200);
    expect(get.body.progress.levels[1000]).toEqual({ stars: 3, seconds: 100 });
  });

  it('stores nothing above the level cap, so one account cannot grow without bound', async () => {
    const device = await newDevice();
    const progress = campaign(3);
    progress.levels[MAX_SYNC_LEVEL] = { stars: 1, seconds: 9 };
    progress.levels[MAX_SYNC_LEVEL + 1] = { stars: 1, seconds: 9 };
    const put = await req('PUT', device, { progress });
    expect(put.status).toBe(200);
    expect(Object.keys(put.body.progress.levels).map(Number)).toEqual([1, 2, 3, MAX_SYNC_LEVEL]);
  });

  it('still refuses a body far larger than any real campaign', async () => {
    const device = await newDevice();
    const put = await req('PUT', device, { progress: { junk: 'x'.repeat(700 * 1024) } });
    expect(put.status).toBe(413);
    expect(put.body.error).toBe('payload_too_large');
  });
});

describe('Reset progress holds across devices', () => {
  const three = () => ({ c: 3, r: 0, unlocked: 4, levels: { 1: { stars: 3, seconds: 30 }, 2: { stars: 2, seconds: 40 }, 3: { stars: 3, seconds: 50 } }, stats: { games: 3, stars: 8, bestStreak: 0, totalTime: 120, wins: 3 } });

  it('a device that syncs its old progress after a reset does not bring it back', async () => {
    const device = await newDevice();
    expect((await req('PUT', device, { progress: three() })).body.progress.unlocked).toBe(4);
    const reset = await req('DELETE', device);
    expect(reset.body.r).toBeGreaterThan(0);
    // The player's other device was offline during the reset and now sends what it has.
    const stale = await req('PUT', device, { progress: three() });
    expect(stale.status).toBe(200);
    expect(stale.body.progress).toMatchObject({ unlocked: 1, levels: {}, r: reset.body.r });
    expect(stale.body.progress.stats.games).toBe(0);
  });

  it('progress made after the reset is kept', async () => {
    const device = await newDevice();
    await req('PUT', device, { progress: three() });
    const { r } = (await req('DELETE', device)).body;
    const fresh = { c: 3, r, unlocked: 2, levels: { 1: { stars: 1, seconds: 99 } }, stats: { games: 1, stars: 1, bestStreak: 0, totalTime: 99, wins: 1 } };
    const put = await req('PUT', device, { progress: fresh });
    expect(put.body.progress).toMatchObject({ unlocked: 2, levels: { 1: { stars: 1, seconds: 99 } }, r });
  });

  it('a build from before reset marks (no r) still merges as it always did', async () => {
    const device = await newDevice();
    await req('DELETE', device);
    const legacy = three();
    delete legacy.r;
    expect((await req('PUT', device, { progress: legacy })).body.progress.unlocked).toBe(4);
  });

  it('the reset keeps the saved settings', async () => {
    const device = await newDevice();
    await req('PUT', device, { progress: { ...three(), settings: { theme: 'dark', sound: false }, settingsUpdatedAt: 5 } });
    await req('DELETE', device);
    const get = await req('GET', device);
    expect(get.body.progress.settings).toMatchObject({ theme: 'dark', sound: false });
  });
});

describe('friend sync for a player with many platform friends', () => {
  it('accepts 200 friend hashes (about 13.5 KB, past the 8 KB default body cap)', async () => {
    const device = await newDevice();
    const hash = (i) => i.toString(16).padStart(64, 'a');
    const body = { platform: 'ios', selfHash: hash(0), friendHashes: Array.from({ length: 200 }, (_, i) => hash(i + 1)) };
    expect(JSON.stringify(body).length).toBeGreaterThan(8192);
    const res = await SELF.fetch(`${BASE}/friends/platform`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Device ${device.deviceId}.${device.deviceKey}` },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ linked: 0, requested: 0 });
  });
});

describe('a sync whose reply was lost is not counted twice', () => {
  const gain = (games) => ({ c: 3, r: 0, unlocked: 2, levels: { 1: { stars: 3, seconds: 30 } }, stats: { games, stars: games * 2, bestStreak: 0, totalTime: games * 60, wins: games } });
  const put = (device, progress, seq) => req('PUT', device, seq === undefined ? { progress, delta: true } : { progress, seq, delta: true });

  it('the same request sent again adds nothing', async () => {
    const device = await newDevice();
    expect((await put(device, gain(23), 0)).body.progress.stats.games).toBe(23);
    // The reply never reached the device, so it sends the same gain with the same seq.
    const again = await put(device, gain(23), 0);
    expect(again.body.progress.stats).toMatchObject({ games: 23, stars: 46, totalTime: 1380, wins: 23 });
  });

  it('a repeat that has gained more since adds only the extra', async () => {
    const device = await newDevice();
    await put(device, gain(23), 0);
    expect((await put(device, gain(25), 0)).body.progress.stats.games).toBe(25);
    expect((await put(device, gain(25), 0)).body.progress.stats.games).toBe(25);
  });

  it('the next sync, with the next seq, is added in full', async () => {
    const device = await newDevice();
    await put(device, gain(23), 0);
    expect((await put(device, gain(2), 1)).body.progress.stats.games).toBe(25);
    expect((await put(device, gain(1), 2)).body.progress.stats.games).toBe(26);
  });

  it('a build that sends no seq is added every time, as before', async () => {
    const device = await newDevice();
    await put(device, gain(3));
    expect((await put(device, gain(3))).body.progress.stats.games).toBe(6);
  });

  it('an old build sends whole totals: the same totals again add nothing, more adds only the extra', async () => {
    const device = await newDevice();
    const old = (progress, seq) => req('PUT', device, { progress, seq });
    expect((await old(gain(23), 0)).body.progress.stats.games).toBe(23);
    expect((await old(gain(23), 1)).body.progress.stats).toMatchObject({ games: 23, stars: 46, totalTime: 1380, wins: 23 });
    expect((await old(gain(25), 2)).body.progress.stats.games).toBe(25);
    // Totals behind the stored ones (another device is ahead) add nothing.
    expect((await old(gain(10), 3)).body.progress.stats.games).toBe(25);
  });

  it('inflated totals from a device are dropped, and the reply carries the stored totals', async () => {
    const device = await newDevice();
    await put(device, gain(20), 0);
    const huge = await req('PUT', device, { progress: gain(4043647), seq: 1 });
    expect(huge.body.progress.stats).toMatchObject({ games: 20, stars: 40, wins: 20 });
    // The same guard covers a marked gain.
    expect((await put(device, gain(999999), 1)).body.progress.stats.games).toBe(20);
  });

  it('a first sync may bring a long offline history', async () => {
    const device = await newDevice();
    expect((await req('PUT', device, { progress: gain(900), seq: 0 })).body.progress.stats.games).toBe(900);
  });

  it('the bookkeeping is never sent to the client', async () => {
    const device = await newDevice();
    const res = await put(device, gain(1), 0);
    expect(res.body.progress._sync).toBeUndefined();
    expect((await req('GET', device)).body.progress._sync).toBeUndefined();
  });
});

