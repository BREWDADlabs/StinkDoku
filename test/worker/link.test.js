import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { LINK_CODE_RE, createLinkCodeRoute, joinLinkCodeRoute } from '../../src/worker/link.js';

const BASE = 'https://example.com/api/v1';

let clientIp = 0;
async function newDevice(nickname) {
  clientIp += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.10.0.${clientIp}` },
    body: JSON.stringify(nickname == null ? {} : { nickname }),
  });
  return res.json();
}

const auth = (device) => ({ Authorization: `Device ${device.deviceId}.${device.deviceKey}` });

async function req(method, path, device, body) {
  const res = await SELF.fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(device ? auth(device) : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function playerIdOf(device) {
  const row = await env.DB.prepare('select player_id from devices where id = ?').bind(device.deviceId).first();
  return row.player_id;
}

const makeCode = async (device) => (await req('POST', '/link/code', device)).body;
const joinLink = (device, code) => req('POST', '/link/join', device, { code });
const listDevices = (device) => req('GET', '/link/devices', device);
const unlink = (device, id) => req('DELETE', `/link/devices/${id}`, device);

describe('link codes', () => {
  it('mints an 8-char code and links a second device to the same player', async () => {
    const a = await newDevice('Puffy Snortwing 42');
    const b = await newDevice('Snorty Chompsnout 11');
    const { code, expiresAt } = await makeCode(a);
    expect(code).toMatch(LINK_CODE_RE);
    expect(expiresAt).toBeGreaterThan(Date.now());

    const res = await joinLink(b, code);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ linked: true, nickname: a.nickname, deviceCount: 2 });

    // B now plays as A: same player id, same nickname.
    expect(await playerIdOf(b)).toBe(await playerIdOf(a));
    expect((await req('GET', '/device', b)).body.nickname).toBe(a.nickname);
  });

  it('rejects a malformed code (400) and an unknown one (404)', async () => {
    const a = await newDevice();
    expect((await joinLink(a, 'nope!')).body.error).toBe('bad_code');
    expect((await joinLink(a, 'ZZZZZZZZ')).body.error).toBe('no_code');
  });

  it('rejects an expired code with 410, then drops the row', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const { code } = await makeCode(a);
    await env.DB.prepare('update link_codes set expires_at = ? where code = ?').bind(Date.now() - 1, code).run();
    const expired = await joinLink(b, code);
    expect(expired.status).toBe(410);
    expect(expired.body.error).toBe('expired');
    expect((await env.DB.prepare('select count(*) as c from link_codes where code = ?').bind(code).first()).c).toBe(0);
    expect((await joinLink(b, code)).body.error).toBe('no_code');
  });

  it('a successful link removes the code, so a second redeem is not found', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const c = await newDevice();
    const fresh = await makeCode(a);
    expect((await joinLink(b, fresh.code)).status).toBe(200);
    expect((await env.DB.prepare('select count(*) as c from link_codes where code = ?').bind(fresh.code).first()).c).toBe(0);
    const reused = await joinLink(c, fresh.code);
    expect(reused.status).toBe(404);
    expect(reused.body.error).toBe('no_code');
  });

  it('refuses to link a player to themselves and keeps the code for the other device', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const { code } = await makeCode(a);
    const res = await joinLink(a, code);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('self_code');
    const still = await env.DB.prepare('select consumed_at from link_codes where code = ?').bind(code).first();
    expect(still).toBeTruthy();
    expect(still.consumed_at).toBeNull();
    expect((await joinLink(b, code)).status).toBe(200);
  });

  it('drops consumed and expired codes without touching another player\'s live code', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const live = await makeCode(b);
    const pa = await playerIdOf(a);
    const now = Date.now();
    await env.DB.prepare(
      'insert into link_codes (code, player_id, created_by, created_at, expires_at, consumed_at) values (?, ?, ?, ?, ?, ?)'
    ).bind('ZZZZZZZ2', pa, a.deviceId, now - 1000, now + 600000, now - 500).run();
    await env.DB.prepare(
      'insert into link_codes (code, player_id, created_by, created_at, expires_at) values (?, ?, ?, ?, ?)'
    ).bind('YYYYYYY3', pa, a.deviceId, now - 1000, now - 1).run();

    const minted = await makeCode(a);
    expect(minted.code).toMatch(LINK_CODE_RE);
    const stale = await env.DB.prepare("select code from link_codes where code in ('ZZZZZZZ2', 'YYYYYYY3')").all();
    expect(stale.results || []).toEqual([]);
    const other = await env.DB.prepare('select code, consumed_at from link_codes where code = ?').bind(live.code).first();
    expect(other.code).toBe(live.code);
    expect(other.consumed_at).toBeNull();
    expect((await joinLink(a, live.code)).status).toBe(200);
  });

  it('only the newest code stays valid (one active code per player)', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const first = await makeCode(a);
    const second = await makeCode(a);
    expect((await joinLink(b, first.code)).body.error).toBe('no_code');
    expect((await joinLink(b, second.code)).status).toBe(200);
  });

  it('returns 429 when RL_LINK_CODE / RL_LINK_JOIN deny', async () => {
    const a = await newDevice();
    const denyCode = { RL_LINK_CODE: { limit: async () => ({ success: false }) } };
    const res = await createLinkCodeRoute(new Request(`${BASE}/link/code`, { method: 'POST', headers: auth(a) }), { ...env, ...denyCode });
    expect(res.status).toBe(429);

    const b = await newDevice();
    const denyJoin = { RL_LINK_JOIN: { limit: async () => ({ success: false }) } };
    const joinReq = new Request(`${BASE}/link/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth(b) },
      body: JSON.stringify({ code: 'ABCDEFGH' }),
    });
    const res2 = await joinLinkCodeRoute(joinReq, { ...env, ...denyJoin });
    expect(res2.status).toBe(429);
  });

  it('requires auth', async () => {
    expect((await SELF.fetch(`${BASE}/link/code`, { method: 'POST' })).status).toBe(401);
    expect((await SELF.fetch(`${BASE}/link/devices`)).status).toBe(401);
  });
});

// `device` asks `otherDevice` by code and `otherDevice` accepts.
async function giveFriend(device, otherDevice) {
  const code = (await req('GET', '/friends', otherDevice)).body.friendCode;
  await req('POST', '/friends', device, { code });
  await req('POST', `/friends/requests/${await playerIdOf(device)}/accept`, otherDevice);
}

describe('joining merges the two identities', () => {
  it('keeps the target nickname, unions friends, re-points h2h + results and merges progress', async () => {
    const a = await newDevice('Puffy Puffpaw 42');   // target (owns the code)
    const b = await newDevice('Snorty Puffpaw 11');  // joins
    const c = await newDevice('Grumpy Puffpaw 07');  // a's friend
    const d = await newDevice('Snoozy Puffpaw 03');  // b's friend
    await giveFriend(a, c);
    await giveFriend(b, d);

    const pa = await playerIdOf(a);
    const pb = await playerIdOf(b);
    const pc = await playerIdOf(c);
    const pd = await playerIdOf(d);

    // Streaks: b has the more recent daily (its streak/last_daily win); best_streak is the max of both and the result.
    await env.DB.prepare('update players set streak = 5, best_streak = 7, last_daily = ? where id = ?').bind('2026-06-10', pa).run();
    await env.DB.prepare('update players set streak = 9, best_streak = 3, last_daily = ? where id = ?').bind('2026-06-12', pb).run();

    // Head-to-head: b beat c.
    await env.DB.prepare("insert into h2h_matches (id, room_code, n, seed, p1, p2, winner, reason, started_at, ended_at) values (?, 'TEST01', 6, 1, ?, ?, ?, 'solved', 1, 2)")
      .bind(crypto.randomUUID(), pb, pc, pb).run();

    // Daily results: shared date (b faster) plus a date only b played.
    const addResult = (playerId, date, ms) => env.DB.prepare(
      'insert into daily_results (player_id, date, elapsed_ms, hints, mistakes, submitted_at) values (?, ?, ?, 0, 0, 1)'
    ).bind(playerId, date, ms).run();
    await addResult(pa, '2026-06-01', 50000);
    await addResult(pb, '2026-06-01', 40000);
    await addResult(pb, '2026-06-02', 30000);

    // Campaign progress: b is further along with more games.
    await env.DB.prepare('update players set progress = ? where id = ?')
      .bind(JSON.stringify({ unlocked: 3, levels: { 1: { stars: 2, seconds: 40 } }, stats: { games: 2, stars: 2, bestStreak: 1, totalTime: 60, wins: 10 } }), pa).run();
    await env.DB.prepare('update players set progress = ? where id = ?')
      .bind(JSON.stringify({ unlocked: 8, levels: { 1: { stars: 3, seconds: 30 }, 2: { stars: 1, seconds: 20 } }, stats: { games: 4, stars: 4, bestStreak: 2, totalTime: 90, wins: 30 } }), pb).run();

    const { code } = await makeCode(a);
    expect((await joinLink(b, code)).status).toBe(200);

    // The joining player is gone; its devices now point at the target player.
    expect((await env.DB.prepare('select count(*) as c from players where id = ?').bind(pb).first()).c).toBe(0);
    expect(await playerIdOf(b)).toBe(pa);

    const merged = await env.DB.prepare('select nickname, streak, best_streak, last_daily from players where id = ?').bind(pa).first();
    expect(merged.nickname).toBe(a.nickname);
    expect(merged.streak).toBe(9);
    expect(merged.last_daily).toBe('2026-06-12');
    expect(merged.best_streak).toBe(9);

    const friendIds = (await env.DB.prepare('select friend_id as id from friends where player_id = ?').bind(pa).all())
      .results.map((r) => r.id).sort();
    expect(friendIds).toEqual([pc, pd].sort());

    const match = await env.DB.prepare('select p1, winner from h2h_matches where room_code = ?').bind('TEST01').first();
    expect(match.p1).toBe(pa);
    expect(match.winner).toBe(pa);

    const results = (await env.DB.prepare('select date, elapsed_ms from daily_results where player_id = ? order by date').bind(pa).all()).results;
    expect(results).toEqual([
      { date: '2026-06-01', elapsed_ms: 40000 },
      { date: '2026-06-02', elapsed_ms: 30000 },
    ]);

    const progress = JSON.parse((await env.DB.prepare('select progress from players where id = ?').bind(pa).first()).progress);
    expect(progress.unlocked).toBe(8);
    expect(progress.levels['1']).toEqual({ stars: 3, seconds: 30 });
    expect(progress.levels['2']).toEqual({ stars: 1, seconds: 20 });
    expect(progress.stats).toEqual({ games: 6, stars: 6, bestStreak: 2, totalTime: 150, wins: 40 });
  });

  it('copies an older client_ms when the better race row moves onto the linked player', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const pa = await playerIdOf(a);
    const pb = await playerIdOf(b);
    await env.DB.prepare(
      'insert into daily_results (player_id, date, elapsed_ms, client_ms, hints, mistakes, submitted_at, flagged) values (?, ?, ?, ?, 0, 0, 1, 0)'
    ).bind(pb, '2026-07-01', 45000, 44000).run();
    const { code } = await makeCode(a);
    expect((await joinLink(b, code)).status).toBe(200);
    const row = await env.DB.prepare(
      'select elapsed_ms, client_ms from daily_results where player_id = ? and date = ?'
    ).bind(pa, '2026-07-01').first();
    expect(row).toEqual({ elapsed_ms: 45000, client_ms: 44000 });
  });
});

describe('device list + unlink + delete', () => {
  async function linkedPair() {
    const a = await newDevice('Puffy Snortwing 42');
    const b = await newDevice();
    const { code } = await makeCode(a);
    await joinLink(b, code);
    return { a, b };
  }

  it('lists every device of the player and marks the caller', async () => {
    const { a, b } = await linkedPair();
    const res = await listDevices(a);
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(2);
    expect(res.body.devices.map((d) => d.id).sort()).toEqual([a.deviceId, b.deviceId].sort());
    expect(res.body.devices.find((d) => d.id === a.deviceId).thisDevice).toBe(true);
    expect(res.body.devices.find((d) => d.id === b.deviceId).thisDevice).toBe(false);
  });

  it('refuses to unlink the only device', async () => {
    const a = await newDevice();
    const res = await unlink(a, a.deviceId);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('last_device');
  });

  it('unlinks another device and rejects unknown ids', async () => {
    const { a, b } = await linkedPair();
    expect((await unlink(a, 'not-a-uuid')).body.error).toBe('bad_device');
    expect((await unlink(a, '00000000-0000-0000-0000-000000000000')).body.error).toBe('no_device');

    const res = await unlink(a, b.deviceId);
    expect(res.body).toEqual({ unlinked: true, self: false });
    expect((await listDevices(a)).body.count).toBe(1);
    expect((await req('GET', '/device', b)).status).toBe(401);
  });

  it('can unlink the caller itself (leaving the shared identity)', async () => {
    const { a, b } = await linkedPair();
    expect((await unlink(a, a.deviceId)).body).toEqual({ unlinked: true, self: true });
    expect((await req('GET', '/device', a)).status).toBe(401);
    expect((await listDevices(b)).body.count).toBe(1);
  });

  it('delete online data removes EVERY linked device', async () => {
    const { a, b } = await linkedPair();
    expect((await req('DELETE', '/device', a)).status).toBe(200);
    expect((await req('GET', '/device', a)).status).toBe(401);
    expect((await req('GET', '/device', b)).status).toBe(401);
    const left = await env.DB.prepare('select count(*) as c from devices where id in (?, ?)').bind(a.deviceId, b.deviceId).first();
    expect(left.c).toBe(0);
  });
});

describe('campaign-progress sync', () => {
  it('GET is empty then PUT merges deltas (max unlock, sum stats, best stars)', async () => {
    const a = await newDevice();
    expect((await req('GET', '/progress', a)).body).toEqual({ progress: null, updatedAt: 0 });

    const first = await req('PUT', '/progress', a, {
      delta: true,
      progress: { unlocked: 4, levels: { 1: { stars: 2, seconds: 40 } }, stats: { games: 3, stars: 3, bestStreak: 2, totalTime: 60, wins: 10 }, settings: { theme: 'dark' }, settingsUpdatedAt: 5 },
    });
    expect(first.status).toBe(200);
    expect(first.body.progress.unlocked).toBe(4);
    expect(first.body.progress.stats.games).toBe(3);

    const second = await req('PUT', '/progress', a, {
      delta: true,
      progress: { unlocked: 3, levels: { 1: { stars: 3, seconds: 30 }, 2: { stars: 1, seconds: 10 } }, stats: { games: 2, stars: 2, bestStreak: 1, totalTime: 40, wins: 5 }, settings: { theme: 'dark' }, settingsUpdatedAt: 5 },
    });
    const p = second.body.progress;
    expect(p.unlocked).toBe(4);
    expect(p.levels['1']).toEqual({ stars: 3, seconds: 30 });
    expect(p.levels['2']).toEqual({ stars: 1, seconds: 10 });
    expect(p.stats).toEqual({ games: 5, stars: 5, bestStreak: 2, totalTime: 100, wins: 15 });

    const got = await req('GET', '/progress', a);
    expect(got.body.progress.unlocked).toBe(4);
    expect(got.body.updatedAt).toBeGreaterThan(0);
  });

  it('rejects a malformed progress body and requires auth', async () => {
    const a = await newDevice();
    expect((await req('PUT', '/progress', a, {})).body.error).toBe('bad_progress');
    expect((await SELF.fetch(`${BASE}/progress`)).status).toBe(401);
  });

  it('DELETE resets the synced progress (auth required)', async () => {
    const a = await newDevice();
    await req('PUT', '/progress', a, {
      progress: { unlocked: 5, levels: { 1: { stars: 3, seconds: 20 } }, stats: { games: 2 }, settingsUpdatedAt: 5 },
    });
    expect((await req('GET', '/progress', a)).body.progress.unlocked).toBe(5);

    // Auth is required.
    expect((await req('DELETE', '/progress')).status).toBe(401);

    const reset = await req('DELETE', '/progress', a);
    expect(reset.status).toBe(200);
    expect(reset.body.reset).toBe(true);
    expect(reset.body.updatedAt).toBeGreaterThan(0);

    const after = await req('GET', '/progress', a);
    // The emptied copy stays, carrying the reset mark (see test/worker/progress.test.js).
    expect(after.body.progress).toMatchObject({ unlocked: 1, levels: {}, r: reset.body.r });
  });

  it('DELETE resets progress for every linked device', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const { code } = await makeCode(a);
    expect((await joinLink(b, code)).status).toBe(200);
    expect(await playerIdOf(b)).toBe(await playerIdOf(a));

    // Progress written by A is visible to B (same player)…
    await req('PUT', '/progress', a, {
      progress: { unlocked: 6, levels: { 1: { stars: 2, seconds: 30 } }, stats: { games: 3 }, settingsUpdatedAt: 9 },
    });
    expect((await req('GET', '/progress', b)).body.progress.unlocked).toBe(6);

    // …and resetting from B clears it for A too.
    expect((await req('DELETE', '/progress', b)).body.reset).toBe(true);
    expect((await req('GET', '/progress', a)).body.progress).toMatchObject({ unlocked: 1, levels: {} });
  });
});

