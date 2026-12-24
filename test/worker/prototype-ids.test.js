// C5.3: ids that name something every object has (toString, constructor, ...) are never stored, read back or merged.
// C5.4: hints and mistakes reported by an app without a move log are held to 0..1000.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { mergePlayers } from '../../src/worker/link.js';
import { dailyFor, dailySolution } from '../../src/worker/daily.js';
import { dailySubmitAfterLink } from '../../src/worker/daily-link.js';
import { signToken } from '../../src/worker/token.js';
import { PROTOTYPE_IDS } from '../../src/worker/progress-guard.js';

const BASE = 'https://example.com/api/v1';
let n = 0;
const mk = () => createDevice(env, `Proto ${++n}`);
const call = (d, method, path, body) => SELF.fetch(`${BASE}${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}`, 'cf-connecting-ip': `10.85.${Math.floor(++n / 250)}.${n % 250}` },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const day = { first: '2026-01-01', level: 3 };
// JSON text, because a plain object literal cannot carry an own `__proto__` key.
const blobText = (extras) => `{"v":1,"extras":${extras}}`;
const POISON = `{"scenes":{"__proto__":{"first":"2026-01-01","level":3},"toString":{"first":"2026-01-01","level":3},"constructor":{"first":"2026-01-01","level":3},"ok1":{"first":"2026-01-01","level":3}},"lessons":["valueOf","hasOwnProperty","single"],"badges":{"constructor":"2026-01-02","prototype":"2026-01-02","propertyIsEnumerable":"2026-01-02","first-level":"2026-01-02"},"counts":[0,0,0,0,0,0,0,0,0,0],"prefs":{},"prefsUpdatedAt":0}`;

describe('C5.3 prototype-named ids', () => {
  it('lists the nine names', () => {
    expect(PROTOTYPE_IDS.size).toBe(9);
  });
  it('PUT drops them from scenes, lessons and badges and keeps the real ids', async () => {
    const d = await mk();
    const res = await SELF.fetch(`${BASE}/progress`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}`, 'cf-connecting-ip': '10.85.9.1' },
      body: `{"progress":${blobText(POISON)}}`,
    });
    const body = await res.json();
    expect(Object.keys(body.progress.extras.scenes)).toEqual(['ok1']);
    expect(body.progress.extras.lessons).toEqual(['single']);
    expect(Object.keys(body.progress.extras.badges)).toEqual(['first-level']);
  });
  it('a stored row that already holds them is read back without them (GET)', async () => {
    const d = await mk();
    await env.DB.prepare('update players set progress = ?, progress_updated_at = 1 where id = ?').bind(blobText(POISON), d.playerId).run();
    const got = await (await call(d, 'GET', '/progress')).json();
    expect(Object.keys(got.progress.extras.scenes)).toEqual(['ok1']);
    expect(got.progress.extras.lessons).toEqual(['single']);
  });
  it('a link merge neither invents nor blanks an id: the merged blob has no prototype-named entries', async () => {
    const a = await mk(); const b = await mk();
    await env.DB.prepare('update players set progress = ?, progress_updated_at = 1 where id = ?').bind(blobText(POISON), a.playerId).run();
    await env.DB.prepare('update players set progress = ?, progress_updated_at = 1 where id = ?')
      .bind(blobText(`{"scenes":{"toString":${JSON.stringify(day)},"ok2":${JSON.stringify(day)}},"badges":{"valueOf":"2026-02-01"}}`), b.playerId).run();
    await mergePlayers(env, a.playerId, b.playerId);
    const merged = JSON.parse((await env.DB.prepare('select progress from players where id = ?').bind(a.playerId).first()).progress);
    expect(Object.keys(merged.extras.scenes).sort()).toEqual(['ok1', 'ok2']);
    expect(Object.keys(merged.extras.badges)).toEqual(['first-level']);
    expect(merged.extras.lessons).toEqual(['single']);
  });
});

describe('C5.4 legacy hints and mistakes', () => {
  const date = '2026-12-24';
  const t0 = Date.parse('2026-12-24T12:00:00Z');
  async function legacySubmit(extra) {
    const d = await mk();
    await dailyFor(env, date);
    await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?)').bind(d.playerId, date, t0).run();
    const startToken = await signToken(env.TOKEN_SECRET, d.deviceId, date, t0);
    const dragons = await dailySolution(env, date);
    const res = await dailySubmitAfterLink(new Request(`${BASE}/daily/submit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}` },
      body: JSON.stringify({ date, startToken, dragons, ...extra }),
    }), env, t0 + 120_000);
    const row = await env.DB.prepare('select hints, mistakes from daily_results where player_id = ?').bind(d.playerId).first();
    return { res, row };
  }
  it('huge numbers from an app without a log are held to 1000', async () => {
    const { res, row } = await legacySubmit({ hints: 4_000_000_000, mistakes: 99999 });
    expect(res.status).toBe(200);
    expect(row).toEqual({ hints: 1000, mistakes: 1000 });
  });
  it('ordinary numbers pass through unchanged', async () => {
    const { row } = await legacySubmit({ hints: 3, mistakes: 2 });
    expect(row).toEqual({ hints: 3, mistakes: 2 });
  });
});
