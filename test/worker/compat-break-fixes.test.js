// The released apps (v1.0.1-53, v1.0.3-56 and v1.0.4-57: apiRoutes.ts, h2hClient.ts, session.ts, sync.ts and link.ts are
// byte-identical in the three tags; v1.0.4 adds only adoptReset to progressSync.ts) against the Worker of the break-fixes
// branch. Each test replays the requests and frames those apps send, through the real Worker entry point:
//   progress sync with a 409 and the app's retry, link join and the sync after it, a Daily Race started before a link,
//   the friend room (create, join, lobby, countdown, start, marks, finish, rematch, reconnect into a finished room),
//   quick match, and the recovery after "Delete my data" (401 bad_auth, POST /device, the same request again).
import { env, SELF, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../../src/worker/index.js';
import { dailySolution } from '../../src/worker/daily.js';
import { openRoom, pause, roomOf, settled } from './challenge-room-kit.js';
import { mkDevice, matchRows, roomState, toPlaying, twoPlayers } from './break-room-kit.js';
import { syncPayload } from './compat-fixtures/tag-sync-builder.mjs';

const BASE = 'https://example.com/api/v1';
const ctx = { waitUntil() {}, passThroughOnException() {} };
const SETTINGS = { sound: true, haptics: true, autoShade: true, patterns: true, theme: 'system', settingsUpdatedAt: 0 };
const PROGRESS_KEYS = new Set(['v', 'c', 'r', 'unlocked', 'levels', 'stats', 'settings', 'settingsUpdatedAt', 'updatedAt', 'extras']);
let ipCounter = 0;
const ip = () => `10.90.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
const authOf = (d) => ({ Authorization: `Device ${d.deviceId}.${d.deviceKey}` });
const via = (e, path, init = {}) => worker.fetch(new Request(`https://example.com${path}`, { ...init, headers: { 'cf-connecting-ip': ip(), ...(init.headers || {}) } }), e, ctx);
const api = async (d, method, path, body, e = env) => {
  const res = await via(e, `/api/v1${path}`, { method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(d ? authOf(d) : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const saveOf = (done, games) => {
  const levels = {};
  for (let n = 1; n <= done; n += 1) levels[n] = { done: true, stars: 2, seconds: 30 + n };
  return { campaignVersion: 3, progressReset: 0, unlocked: done + 1, levels, stats: { games, stars: 2 * games, bestStreak: games, totalTime: 30 * games, wins: games } };
};
// What progressSync.ts sends: the gain since the last reply, `seq`, `delta: true`.
const syncBody = (save, seq) => ({ progress: syncPayload(save, SETTINGS, { stats: {} }, Date.now(), null), seq, delta: true });

// The conditional progress write finds the row changed, `times` times (another device synced in between).
function contended(times, playerId) {
  let left = times;
  return {
    ...env,
    DB: {
      prepare(sql) {
        const stmt = env.DB.prepare(sql);
        if (!sql.startsWith('update players set progress')) return stmt;
        return { bind: (...args) => ({ run: async () => {
          if (left > 0) {
            left -= 1;
            const row = await env.DB.prepare('select progress_updated_at from players where id = ?').bind(playerId).first();
            await env.DB.prepare('update players set progress_updated_at = ? where id = ?').bind((row.progress_updated_at || 0) + 5, playerId).run();
          }
          return stmt.bind(...args).run();
        } }) };
      },
    } };
}

describe('compat: progress sync with a 409 and the app retry (sync.ts: any error is retried after 5 s)', () => {
  it('a 409 conflict writes nothing; the same body and seq again is accepted once and counted once', async () => {
    const d = await mkDevice('Compat Sync');
    const body = syncBody(saveOf(3, 4), 0);
    const refused = await api(d, 'PUT', '/progress', body, contended(50, d.playerId));
    expect(refused).toMatchObject({ status: 409, body: { error: 'conflict' } });
    const retried = await api(d, 'PUT', '/progress', body);
    expect(retried.status).toBe(200);
    expect(Object.keys(retried.body.progress).every((k) => PROGRESS_KEYS.has(k))).toBe(true);
    expect(retried.body.progress.stats.games).toBe(4);
    const again = await api(d, 'PUT', '/progress', body); // the reply was lost: the app sends the same seq again
    expect(again.body.progress.stats.games).toBe(4);
    const next = await api(d, 'PUT', '/progress', syncBody(saveOf(5, 6), 1));
    expect(next.status).toBe(200);
    expect(Object.keys(next.body.progress.levels)).toHaveLength(5);
  });
  it('a conflict that clears on its own (one overlapping write) is a plain 200 for the app', async () => {
    const d = await mkDevice('Compat Sync');
    const res = await api(d, 'PUT', '/progress', syncBody(saveOf(2, 2), 0), contended(2, d.playerId));
    expect(res.status).toBe(200);
  });
});

describe('compat: link join and the sync after it', () => {
  it('POST /link/code, POST /link/join { code }, GET /link/devices, then the sync of the joined device', async () => {
    const a = await mkDevice('Compat Link'); const b = await mkDevice('Compat Link');
    const day = (ago) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10); // the server reads the real clock
    await env.DB.prepare('update players set streak = 4, best_streak = 4, last_daily = ? where id = ?').bind(day(1), a.playerId).run();
    await env.DB.prepare('update players set streak = 1, best_streak = 1, last_daily = ? where id = ?').bind(day(0), b.playerId).run();
    await api(a, 'PUT', '/progress', syncBody(saveOf(2, 2), 0));
    const code = await api(a, 'POST', '/link/code');
    expect(Object.keys(code.body).sort()).toEqual(['code', 'expiresAt']);
    const joined = await api(b, 'POST', '/link/join', { code: code.body.code });
    expect(joined).toMatchObject({ status: 200, body: { linked: true, deviceCount: 2 } });
    expect((await api(b, 'GET', '/link/devices')).body.count).toBe(2);
    const synced = await api(b, 'PUT', '/progress', syncBody(saveOf(1, 1), 0));
    expect(synced.status).toBe(200);
    expect(Object.keys(synced.body.progress).every((k) => PROGRESS_KEYS.has(k))).toBe(true);
    const me = await api(b, 'GET', '/device');
    expect(me.body.streak).toBe(5); // 4 ending yesterday + 1 today
  });
});

describe('compat: a Daily Race started before a link, finished after it', () => {
  it('start on both phones, link, finish on the joined phone with its own token: accepted, timed from its own start', async () => {
    const a = await mkDevice('Compat Daily'); const b = await mkDevice('Compat Daily');
    const t0 = Date.now();
    const date = new Date(t0).toISOString().slice(0, 10);
    const at = (ms) => ({ ...env, NOW_OVERRIDE: t0 + ms });
    const startA = await api(a, 'POST', '/daily/start', { date }, at(0));
    const startB = await api(b, 'POST', '/daily/start', { date }, at(5000));
    expect(Object.keys(startB.body).sort()).toEqual(['date', 'startToken', 'startedAt']);
    const code = await api(a, 'POST', '/link/code');
    await api(b, 'POST', '/link/join', { code: code.body.code });
    const solution = await dailySolution(env, date);
    const n = solution.length;
    const log = solution.map((col, row) => [9000 + row * 1500, row * n + col, 'd']);
    const res = await api(b, 'POST', '/daily/submit', { date, startToken: startB.body.startToken, dragons: solution, hints: 0, mistakes: 0, log }, at(65_000));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ accepted: true, elapsedMs: 60_000 }); // from B's own start (5 s), not A's
    expect(startA.body.startToken).toBeTruthy();
  });
});

describe('compat: the friend room as the old app plays it (hello with nickname)', () => {
  const hello = () => ({ nickname: 'N'.repeat(40) });
  it('create { n }, join, lobby, ready, countdown, start, marks to a win, game_over, two rematch votes, a new board', async () => {
    const created = await api(null, 'POST', '/h2h/rooms', { n: 6 });
    expect(Object.keys(created.body)).toEqual(['roomCode']);
    const code = created.body.roomCode;
    const a = await mkDevice('Compat Room'); const b = await mkDevice('Compat Room');
    const sa = await openRoom(code); sa.hello(a, hello(a)); await sa.waitFor('welcome');
    const sb = await openRoom(code); sb.hello(b, hello(b)); await sb.waitFor('welcome');
    expect(sa.last('welcome')).toMatchObject({ roomCode: code, you: { slot: 'p1' }, phase: 'lobby' });
    await sa.waitFor('lobby', 2);
    sa.say({ type: 'ping', t: 5 });
    expect((await sa.waitFor('pong'))[0].t).toBe(5);
    sa.say({ type: 'ready' }); sb.say({ type: 'ready' });
    const cd = (await sa.waitFor('countdown'))[0];
    expect(Object.keys(cd).sort()).toEqual(['n', 'regions', 'startsAt', 'type']);
    await runInDurableObject(roomOf(code), async (room) => { const s = await room.ctx.storage.get('state'); s.deadlines.start = Date.now() - 1; await room.ctx.storage.put('state', s); });
    await runInDurableObject(roomOf(code), (room) => room.alarm());
    await sa.waitFor('start');
    const { solution, n } = await roomState(code);
    const size = n;
    for (let row = 0; row < size; row += 1) sa.say({ type: 'mark', seq: row + 1, index: row * size + solution[row], mark: 2 });
    const over = await sb.waitFor('game_over');
    expect(over[0]).toMatchObject({ reason: 'solved', winner: 'p1' });
    expect(sa.ofType('mark_result').every((m) => m.ok === true)).toBe(true);
    expect(await matchRows(code)).toHaveLength(1);
    const first = cd.regions.join('');
    await runInDurableObject(roomOf(code), (room) => room.messageTimes.clear());
    sa.say({ type: 'rematch' }); sb.say({ type: 'rematch' });
    await sa.waitFor('countdown', 2);
    expect(sa.ofType('countdown').at(-1).regions.join('')).not.toBe(first);
    expect(sa.ofType('error')).toEqual([]);
  });
});

describe('compat: the friend room, finished and dropped', () => {
  const hello = () => ({ nickname: 'N'.repeat(40) });
  it('a forfeit in a running match is recorded; a player who reconnects into the finished room and presses Ready gets a new board', async () => {
    const ctx2 = await twoPlayers();
    await toPlaying(ctx2);
    const first = ctx2.sa.last('countdown').regions.join('');
    ctx2.sb.say({ type: 'forfeit' });
    await ctx2.sa.waitFor('game_over');
    expect((await matchRows(ctx2.code)).filter((r) => r.winner && r.reason === 'forfeit')).toHaveLength(1);
    await runInDurableObject(roomOf(ctx2.code), (room) => room.messageTimes.clear());
    const a2 = await openRoom(ctx2.code); a2.hello(ctx2.a, hello(ctx2.a)); await a2.waitFor('welcome');
    const b2 = await openRoom(ctx2.code); b2.hello(ctx2.b, hello(ctx2.b)); await b2.waitFor('welcome');
    expect(a2.last('welcome').phase).toBe('finished');
    a2.say({ type: 'ready' }); b2.say({ type: 'ready' });
    await a2.waitFor('countdown');
    expect(a2.last('countdown').regions.join('')).not.toBe(first);
    expect(a2.ofType('error')).toEqual([]);
  });
  it('a drop in a running match: the player returns inside the grace and gets the board back; the opponent is told both ways', async () => {
    const c = await twoPlayers();
    await toPlaying(c);
    await c.sb.hangUp();
    const down = (await c.sa.waitFor('opponent_status'))[0];
    expect(down).toMatchObject({ connected: false });
    expect(down.graceEndsAt).toBeGreaterThan(Date.now());
    const back = await openRoom(c.code); back.hello(c.b, hello(c.b));
    await back.waitFor('state');
    expect(back.ofType('state')[0].phase).toBe('playing');
    await pause(40);
    expect(c.sa.ofType('opponent_status').at(-1)).toMatchObject({ connected: true });
    expect((await roomState(c.code)).phase).toBe('playing');
  });
});

describe('compat: quick match as the old app plays it', () => {
  async function queue(device) {
    const res = await SELF.fetch(`${BASE}/h2h/quickmatch/ws`, { headers: { Upgrade: 'websocket', 'cf-connecting-ip': ip() } });
    const ws = res.webSocket; const frames = [];
    ws.addEventListener('message', (e) => frames.push(JSON.parse(e.data)));
    ws.accept();
    ws.send(JSON.stringify({ type: 'hello', deviceId: device.deviceId, deviceKey: device.deviceKey, nickname: device.nickname }));
    return { frames, ws };
  }
  const until = async (check) => { for (let i = 0; i < 100; i += 1) { if (check()) return; await pause(30); } throw new Error('timed out'); };
  it('two players hello, are queued, matched to one room, and both are seated there with welcome', async () => {
    const a = await mkDevice('Compat Quick'); const b = await mkDevice('Compat Quick');
    const qa = await queue(a); const qb = await queue(b);
    await until(() => qa.frames.some((f) => f.type === 'matched') && qb.frames.some((f) => f.type === 'matched'));
    expect(qa.frames[0].type).toBe('queued');
    const code = qa.frames.find((f) => f.type === 'matched').roomCode;
    expect(qb.frames.find((f) => f.type === 'matched').roomCode).toBe(code);
    const ra = await openRoom(code); ra.hello(a, { nickname: a.nickname }); await ra.waitFor('welcome');
    const rb = await openRoom(code); rb.hello(b, { nickname: b.nickname }); await rb.waitFor('welcome');
    await settled(code);
    expect(rb.last('welcome').players).toHaveLength(2);
    expect(rb.last('welcome').you.slot).toBe('p2');
  });
});

describe('compat: the app after "Delete my data" on another device (bad_auth, register, the same request again)', () => {
  it('the stale credential gets 401 bad_auth once, POST /device registers, the retry works', async () => {
    const stale = await mkDevice('Compat Stale');
    await env.DB.prepare('delete from devices where id = ?').bind(stale.deviceId).run();
    const first = await api(stale, 'GET', '/progress');
    expect(first).toMatchObject({ status: 401, body: { error: 'bad_auth' } });
    const reg = await via(env, '/api/v1/device', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ platform: 'ios' }) });
    expect(reg.status).toBe(200);
    const fresh = await reg.json();
    expect((await api(fresh, 'GET', '/progress')).status).toBe(200);
  });
});
