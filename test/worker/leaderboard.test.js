import { publicNickname } from '../../src/worker/nickname.js';
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { leaderboardRoute } from '../../src/worker/leaderboard.js';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';

// Signed-out boards show each typed name as the player's public name (nickname.js publicNickname).
const made = new Map();
const shown = (name) => publicNickname(made.get(name).playerId, name);

async function addResult(nickname, date, opts = {}) {
  const { elapsedMs = 30000, hints = 0, mistakes = 0, flagged = 0, banned = 0, submittedAt = 1000 } = opts;
  const device = await createDevice(env, nickname);
  made.set(nickname, device);
  if (banned) await env.DB.prepare('update players set banned = 1 where id = ?').bind(device.playerId).run();
  await env.DB.prepare(
    'insert into daily_results (player_id, date, elapsed_ms, hints, mistakes, submitted_at, flagged) values (?, ?, ?, ?, ?, ?, ?)'
  ).bind(device.playerId, date, elapsedMs, hints, mistakes, submittedAt, flagged).run();
  return device;
}

function lb(date, opts = {}) {
  return leaderboardRoute(new Request(`${BASE}/daily/leaderboard?date=${date}`, opts), env);
}

describe('GET /api/v1/daily/leaderboard', () => {
  it('orders by elapsed, then mistakes, then hints, and excludes flagged + banned', async () => {
    const date = '2026-06-01';
    await addResult('Alpha Snortwing 01', date, { elapsedMs: 50000, submittedAt: 1 });
    await addResult('Beta Snortwing 02', date, { elapsedMs: 40000, submittedAt: 2 });
    await addResult('Gamma Snortwing 03', date, { elapsedMs: 40000, mistakes: 1, submittedAt: 3 });
    await addResult('Delta Snortwing 04', date, { elapsedMs: 30000, flagged: 1, submittedAt: 4 });
    await addResult('Epsilon Snortwing 05', date, { elapsedMs: 20000, banned: 1, submittedAt: 5 });

    const body = await (await lb(date)).json();
    expect(body.total).toBe(3);
    expect(body.entries.map((e) => e.nickname)).toEqual([
      'Beta Snortwing 02', 'Gamma Snortwing 03', 'Alpha Snortwing 01',
    ].map(shown));
    expect(body.entries.map((e) => e.rank)).toEqual([1, 2, 3]);
    expect(body.entries[0]).toMatchObject({ elapsedMs: 40000, hints: 0, mistakes: 0 });
  });

  it('fills me for the authenticated device and ranks it', async () => {
    const date = '2026-06-02';
    await addResult('Alpha Snortwing 01', date, { elapsedMs: 50000, submittedAt: 1 });
    const mine = await addResult('Beta Snortwing 02', date, { elapsedMs: 40000, submittedAt: 2 });
    const body = await (await lb(date, {
      headers: { Authorization: `Device ${mine.deviceId}.${mine.deviceKey}` },
    })).json();
    expect(body.me).toMatchObject({ rank: 1, elapsedMs: 40000, penaltyMs: 0, adjustedMs: 40000 });
  });

  it('leaves me null for a flagged result or no result', async () => {
    const date = '2026-06-03';
    const flagged = await addResult('Alpha Snortwing 01', date, { elapsedMs: 50000, flagged: 1 });
    const auth = { Authorization: `Device ${flagged.deviceId}.${flagged.deviceKey}` };
    expect((await (await lb(date, { headers: auth })).json()).me).toBeNull();

    const none = await createDevice(env, 'Beta Snortwing 02');
    const auth2 = { Authorization: `Device ${none.deviceId}.${none.deviceKey}` };
    expect((await (await lb(date, { headers: auth2 })).json()).me).toBeNull();
  });

  it('clamps limit to 1–100 (default 50) but keeps the true total', async () => {
    const date = '2026-06-04';
    for (let i = 0; i < 3; i++) await addResult(`Alpha Snortwing 0${i}`, date, { elapsedMs: 10000 + i, submittedAt: i });
    const body = await (await lb(`${date}&limit=2`)).json();
    expect(body.entries).toHaveLength(2);
    expect(body.total).toBe(3);
    // out-of-range and missing limits are clamped, never an error
    for (const [query, shown] of [['&limit=0', 1], ['&limit=-5', 1], ['&limit=1000', 3], ['&limit=abc', 3], ['', 3]]) {
      const res = await lb(`${date}${query}`);
      expect(res.status).toBe(200);
      const got = await res.json();
      expect(got.entries, query).toHaveLength(shown);
      expect(got.total).toBe(3);
    }
  });

  it('rejects a bad date with 400', async () => {
    const res = await lb('not-a-date');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('bad_date');
  });
});

describe('ranked time = elapsed + penalties', () => {
  it('a clean slower run beats a faster run that used hints and made mistakes', async () => {
    const date = '2026-09-01';
    await addResult('Hinty Snortwing 01', date, { elapsedMs: 40000, hints: 2, mistakes: 1, submittedAt: 1 }); // 40+20+5 = 65 s
    const clean = await addResult('Clean Snortwing 02', date, { elapsedMs: 60000, submittedAt: 2 }); // 60 s
    const res = await lb(date, { headers: { Authorization: `Device ${clean.deviceId}.${clean.deviceKey}` } });
    const body = await res.json();
    expect(body.entries.map((e) => e.nickname)).toEqual(['Clean Snortwing 02', shown('Hinty Snortwing 01')]); // the viewer sees their own typed name
    expect(body.entries[0]).toMatchObject({ elapsedMs: 60000, penaltyMs: 0, adjustedMs: 60000, rank: 1 });
    expect(body.entries[1]).toMatchObject({ elapsedMs: 40000, penaltyMs: 25000, adjustedMs: 65000, rank: 2 });
    expect(body.me).toMatchObject({ rank: 1, elapsedMs: 60000, penaltyMs: 0, adjustedMs: 60000 });
  });

  it('breaks an equal ranked time by the raw time', async () => {
    const date = '2026-09-02';
    await addResult('Hinted Snortwing 03', date, { elapsedMs: 50000, hints: 1, submittedAt: 1 }); // 60 s
    await addResult('Plain Snortwing 04', date, { elapsedMs: 60000, submittedAt: 2 }); // 60 s
    const body = await (await lb(date)).json();
    expect(body.entries.map((e) => e.nickname)).toEqual(['Hinted Snortwing 03', 'Plain Snortwing 04'].map(shown));
  });
});
