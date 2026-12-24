// An old app (v1.0.1-53 and v1.0.3-56 send the same sync bodies: their progress, extras and sync sources are byte-identical)
// must never be refused by the size limits of the Worker. The request bodies below are built by the tag's own
// progressFromLocal / syncPayload (test/worker/compat-fixtures/tag-sync-builder.mjs) and sent as the tag's apiRoutes does:
// PUT /progress { progress, seq, delta: true }.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { MAX_STORED_BYTES, MAX_SYNC_LEVEL } from '../../src/worker/progress.js';
import { syncPayload } from './compat-fixtures/tag-sync-builder.mjs';

const BASE = 'https://example.com/api/v1';
const NOW = 1_766_500_000_000;
const SETTINGS = { sound: true, haptics: true, autoShade: true, patterns: true, theme: 'dark', settingsUpdatedAt: NOW };
const ZERO = { stats: { games: 0, stars: 0, totalTime: 0, wins: 0 } };

// The client keeps at most 400 pictures, 64 lessons and 200 badges (progressExtras.ts); ids may be 48 characters long.
function fullExtras() {
  const pad = (prefix, i) => `${prefix}${String(i).padStart(3, '0')}`.padEnd(48, 'x');
  return {
    scenes: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [pad('scene-', i), { first: '2026-12-24T10:00:00.000Z', level: 9999 }])),
    lessons: Array.from({ length: 64 }, (_, i) => pad('lesson-', i)),
    badges: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [pad('badge-', i), '2026-12-24'])),
    dragonCounts: Array(10).fill(99999), prefs: { leftHanded: true, relaxed: true }, prefsUpdatedAt: NOW,
  };
}

// A finished campaign of `count` levels: every level done with three stars.
function finishedSave(count, seconds) {
  const levels = {};
  for (let n = 1; n <= count; n += 1) levels[n] = { done: true, stars: 3, seconds: seconds(n) };
  return { campaignVersion: 3, progressReset: NOW - 1000, unlocked: count + 1, levels, stats: { games: count, stars: count * 3, bestStreak: 60, totalTime: count * 400, wins: count } };
}

async function put(device, body) {
  const res = await SELF.fetch(`${BASE}/progress`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Device ${device.deviceId}.${device.deviceKey}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const storedLength = async (device) => (await env.DB.prepare('select length(p.progress) as n from players p join devices d on d.player_id = p.id where d.id = ?').bind(device.deviceId).first()).n;
const oldBody = (save) => ({ progress: syncPayload(save, SETTINGS, ZERO, NOW, null, fullExtras()), seq: 0, delta: true });

describe('an old app is not refused by the progress size limits', () => {
  it('has a first sync of the whole shipped campaign (3,250 boards) with every extra at its cap', async () => {
    const device = await createDevice(env, 'Compat Heavy');
    const body = oldBody(finishedSave(3250, (n) => 40 + (n % 900)));
    expect(JSON.stringify(body).length).toBeLessThan(512 * 1024);
    const res = await put(device, body);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.progress.levels)).toHaveLength(3250);
    expect(Object.keys(res.body.progress.extras.scenes)).toHaveLength(400);
    expect(await storedLength(device)).toBeLessThan(MAX_STORED_BYTES);
  });

  it('keeps the level times of a slow real player unchanged (a day per level is already far beyond real play)', async () => {
    const device = await createDevice(env, 'Compat Slow');
    const res = await put(device, oldBody(finishedSave(50, () => 86_399)));
    expect(res.status).toBe(200);
    expect(res.body.progress.levels['50'].seconds).toBe(86_399);
  });

  it('accepts a save at the server\'s own level ceiling (10,000 levels) with 5-digit times and every extra at its cap', async () => {
    const device = await createDevice(env, 'Compat Ceiling');
    const body = oldBody(finishedSave(MAX_SYNC_LEVEL, (n) => 10_000 + (n % 80_000)));
    expect(JSON.stringify(body).length).toBeLessThan(512 * 1024);
    const res = await put(device, body);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.progress.levels)).toHaveLength(MAX_SYNC_LEVEL);
    expect(await storedLength(device)).toBeLessThan(MAX_STORED_BYTES);
  });

  it('accepts 3,250 levels of the largest time the clamp allows on every level (11 days each), far beyond real play', async () => {
    const device = await createDevice(env, 'Compat Clamp Edge');
    const res = await put(device, oldBody(finishedSave(3250, () => 1_000_000)));
    expect(res.status).toBe(200);
    expect(await storedLength(device)).toBeLessThan(MAX_STORED_BYTES);
  });

  it('refuses only a save that no player can make: 10,000 levels that each took 11 days, which would store over 400 KB', async () => {
    const device = await createDevice(env, 'Compat Impossible');
    const res = await put(device, oldBody(finishedSave(MAX_SYNC_LEVEL, () => 1_000_000)));
    expect(res.status).toBe(413);
    expect(res.body.error).toBe('progress_too_large');
  });

  it('syncs again, as the old app does after every win, without being refused as the stored copy fills', async () => {
    const device = await createDevice(env, 'Compat Again');
    const save = finishedSave(3250, (n) => 40 + (n % 900));
    const first = await put(device, oldBody(save));
    expect(first.status).toBe(200);
    const more = finishedSave(3251, (n) => 40 + (n % 900));
    const known = first.body.progress.levels;
    const next = { progress: syncPayload(more, SETTINGS, { stats: more.stats }, NOW + 1000, known, fullExtras()), seq: 1, delta: true };
    const second = await put(device, next);
    expect(second.status).toBe(200);
    expect(Object.keys(second.body.progress.levels)).toHaveLength(3251);
  });
});
