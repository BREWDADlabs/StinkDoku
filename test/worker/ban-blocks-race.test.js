// A banned player cannot race the Daily or change their nickname. Before this, the ban only hid the result from the
// boards: the start and the submit went through (the result was stored and the streak counted), and the nickname
// could be changed back right after a moderator reset it.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { dailyStartRoute, dailySubmitRoute } from '../../src/worker/daily.js';
import { createDevice } from '../../src/worker/auth.js';
import { signToken } from '../../src/worker/token.js';
import { generate, hashString } from '../../src/shared/puzzle.js';

const BASE = 'https://example.com/api/v1';

async function bannedDevice() {
  const created = await createDevice(env, 'Puffy Snortwing 42');
  await env.DB.prepare('update players set banned = 1 where id = ?').bind(created.playerId).run();
  return created;
}

const authHeaders = (created) => ({
  'Content-Type': 'application/json',
  Authorization: `Device ${created.deviceId}.${created.deviceKey}`,
});

const post = (path, created, body) =>
  new Request(`${BASE}${path}`, { method: 'POST', headers: authHeaders(created), body: JSON.stringify(body) });

describe('a banned player', () => {
  it('cannot start the Daily race (403 banned) and no start is stored', async () => {
    const created = await bannedDevice();
    const now = Date.parse('2026-06-20T12:00:00Z');
    const res = await dailyStartRoute(post('/daily/start', created, { date: '2026-06-20' }), env, now);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('banned');
    const row = await env.DB.prepare('select count(*) as c from daily_starts where player_id = ?').bind(created.playerId).first();
    expect(row.c).toBe(0);
  });

  it('cannot submit a race started before the ban: no result, no streak', async () => {
    const created = await createDevice(env, 'Puffy Snortwing 42');
    const date = '2026-06-21';
    const startAt = Date.parse('2026-06-21T12:00:00Z');
    await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?)')
      .bind(created.playerId, date, startAt)
      .run();
    const startToken = await signToken(env.TOKEN_SECRET, created.deviceId, date, startAt);
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(created.playerId).run();

    const dragons = generate(6, hashString(date)).solution;
    const res = await dailySubmitRoute(post('/daily/submit', created, { date, startToken, dragons }), env, startAt + 60_000);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('banned');
    const result = await env.DB.prepare('select count(*) as c from daily_results where player_id = ?').bind(created.playerId).first();
    expect(result.c).toBe(0);
    const player = await env.DB.prepare('select streak, last_daily from players where id = ?').bind(created.playerId).first();
    expect(player).toMatchObject({ streak: 0, last_daily: null });
  });

  it('cannot change their nickname (403 banned) and keeps the one a moderator gave', async () => {
    const created = await bannedDevice();
    const res = await SELF.fetch(`${BASE}/device/nickname`, {
      method: 'PUT',
      headers: authHeaders(created),
      body: JSON.stringify({ nickname: 'Sneezy Flufftail 07' }),
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('banned');
    const player = await env.DB.prepare('select nickname from players where id = ?').bind(created.playerId).first();
    expect(player.nickname).toBe('Puffy Snortwing 42');
  });

  it('a player who is not banned still changes their nickname', async () => {
    const created = await createDevice(env, 'Puffy Snortwing 42');
    const res = await SELF.fetch(`${BASE}/device/nickname`, {
      method: 'PUT',
      headers: authHeaders(created),
      body: JSON.stringify({ nickname: 'Sneezy Flufftail 07' }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).nickname).toBe('Sneezy Flufftail 07');
  });
});
