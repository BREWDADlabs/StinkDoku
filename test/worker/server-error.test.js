import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { dailySubmitRoute } from '../../src/worker/daily.js';
import { createDevice } from '../../src/worker/auth.js';
import { signToken } from '../../src/worker/token.js';
import { generate, hashString } from '../../src/shared/puzzle.js';

const BASE = 'https://example.com/api/v1';

describe('API error boundary', () => {
  // A database that fails every query, as during a D1 outage.
  const brokenEnv = { ...env, DB: { prepare() { throw new Error('D1 is down'); } } };

  it('answers an unexpected failure with JSON 500 server_error, with CORS headers', async () => {
    const res = await worker.fetch(new Request(`${BASE}/device`, {
      headers: { Authorization: 'Device abc.def', Origin: 'capacitor://localhost' },
    }), brokenEnv, {});
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'server_error' });
    // Without this header the native app cannot read the reply and reports "no internet".
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('capacitor://localhost');
  });

  it('does not put the failure text in the reply', async () => {
    const res = await worker.fetch(new Request(`${BASE}/daily/today`), brokenEnv, {});
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('D1 is down');
  });
});

describe('POST /daily/submit sent twice at the same moment', () => {
  it('saves one result: one 200 and one 409 with the same time, never a 500', async () => {
    const created = await createDevice(env, 'Puffy Snortwing 42');
    const date = '2026-07-20';
    const startAt = Date.parse('2026-07-20T12:00:00Z');
    await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?)')
      .bind(created.playerId, date, startAt).run();
    const startToken = await signToken(env.TOKEN_SECRET, created.deviceId, date, startAt);
    const submit = () => dailySubmitRoute(new Request(`${BASE}/daily/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Device ${created.deviceId}.${created.deviceKey}` },
      body: JSON.stringify({ date, startToken, dragons: generate(6, hashString(date)).solution, hints: 0, mistakes: 0 }),
    }), env, startAt + 60_000);
    const replies = await Promise.all([submit(), submit()]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    const bodies = await Promise.all(replies.map((r) => r.json()));
    expect(bodies.map((b) => b.elapsedMs)).toEqual([60_000, 60_000]);
    expect(bodies.map((b) => b.streak)).toEqual([1, 1]);
    const rows = await env.DB.prepare('select count(*) as c from daily_results where player_id = ?').bind(created.playerId).first();
    expect(rows.c).toBe(1);
  });
});
