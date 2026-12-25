// Request shapes of the released apps (v1.0.1-53 and v1.0.3-56) for the friends room and the Daily Race, played against the
// branch. Friends: POST /h2h/challenge { friendId, n }, accept, `hello` { deviceId, deviceKey, nickname, auto: true } on the room
// socket, `mark` { seq, index, mark }, `rematch`. Daily Race (race/controller.ts): GET /daily/today, POST /daily/start { date },
// POST /daily/submit { date, startToken, dragons, hints, mistakes, log }, a resume that asks start again for a fresh token.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { dailyStartRoute, dailySubmitRoute, dailyTodayRoute, dailySolution } from '../../src/worker/daily.js';
import { createDevice } from '../../src/worker/auth.js';
import { challenge, pair, send } from './invite-kit.js';
import { challengeRoom, fire, join, pause, roomState } from './challenge-room-kit.js';

const BASE = 'https://example.com/api/v1';

describe('a friends room as the old app plays it', () => {
  it('plays a match, rematches twice with both votes, and is told nothing went wrong', async () => {
    const { challenger: host, recipient: guest } = await pair();
    const created = await challenge(host, guest, 6); // { friendId, n }
    expect(created.status).toBe(200);
    const code = created.body.roomCode;
    expect((await send(guest, 'accept', code)).status).toBe(200);
    const hostSocket = await join(code, host);
    const guestSocket = await join(code, guest);
    for (let round = 1; round <= 3; round += 1) {
      await hostSocket.waitFor('countdown', round);
      await fire(code, 'start');
      await hostSocket.waitFor('start', round);
      const { solution } = await roomState(code);
      for (let row = 0; row < 6; row += 1) hostSocket.say({ type: 'mark', seq: round * 10 + row, index: row * 6 + solution[row], mark: 2 });
      await guestSocket.waitFor('game_over', round);
      await pause(); // the room paces messages per socket, as before
      hostSocket.say({ type: 'rematch' });
      guestSocket.say({ type: 'rematch' });
    }
    await hostSocket.waitFor('countdown', 4);
    expect([...hostSocket.ofType('error'), ...guestSocket.ofType('error')]).toEqual([]);
  });

  it('lets the same two friends rematch in a challenge room after a long session', async () => {
    const { host, guest, code } = await challengeRoom();
    await send(guest, 'accept', code);
    const hostSocket = await join(code, host);
    const guestSocket = await join(code, guest);
    await hostSocket.waitFor('countdown');
    await fire(code, 'start');
    await hostSocket.waitFor('start');
    hostSocket.say({ type: 'forfeit' });
    await guestSocket.waitFor('game_over');
    await runInDurableObject(env.ROOM.get(env.ROOM.idFromName(code)), async (room) => {
      const state = await room.ctx.storage.get('state');
      state.finishedCount = 60;
      await room.ctx.storage.put('state', state);
      room.messageTimes.clear();
    });
    hostSocket.say({ type: 'rematch' });
    guestSocket.say({ type: 'rematch' });
    await hostSocket.waitFor('countdown', 2);
    expect(hostSocket.ofType('error')).toEqual([]);
  });
});

const auth = (device) => ({ 'Content-Type': 'application/json', Authorization: `Device ${device.deviceId}.${device.deviceKey}` });
const post = (path, device, body) => new Request(`${BASE}${path}`, { method: 'POST', headers: auth(device), body: JSON.stringify(body) });

describe('the Daily Race as the old app plays it', () => {
  it('reads today, starts, resumes with the same start time and a fresh token, and submits its move log', async () => {
    const device = await createDevice(env, 'Compat Racer');
    const t0 = Date.now(); // dailyTodayRoute reads the real clock, so the date must be the real one
    const today = await (await dailyTodayRoute(new Request(`${BASE}/daily/today`), env, t0)).json();
    expect(Object.keys(today).sort()).toEqual(['date', 'engine', 'n', 'regions', 'serverNow']);
    const first = await (await dailyStartRoute(post('/daily/start', device, { date: today.date }), env, t0)).json();
    expect(Object.keys(first).sort()).toEqual(['date', 'startToken', 'startedAt']);
    // The app was closed and reopened: Resume asks start again for the same date.
    const resumed = await (await dailyStartRoute(post('/daily/start', device, { date: today.date }), env, t0 + 90_000)).json();
    expect(resumed.startedAt).toBe(first.startedAt);

    const solution = await dailySolution(env, today.date);
    const n = today.n;
    // The log of race/controller.ts: [ms since the start, square, 'd' or 'h'], one hint and one wrong dragon on the way.
    const log = [[4000, -1, 'h'], [6000, (solution[0] + 1) % n, 'd']];
    solution.forEach((col, row) => log.push([8000 + row * 1500, row * n + col, 'd']));
    const res = await dailySubmitRoute(post('/daily/submit', device, { date: today.date, startToken: resumed.startToken, dragons: solution, hints: 1, mistakes: 1, log }), env, t0 + 90_000 + 20_000);
    expect(res.status).toBe(200);
    const result = await res.json();
    expect(Object.keys(result).sort()).toEqual(['accepted', 'adjustedMs', 'bestStreak', 'elapsedMs', 'flagged', 'penaltyMs', 'rank', 'streak', 'total']);
    expect(result).toMatchObject({ accepted: true, flagged: false, rank: 1 });
    // A retry of the same finish (a dropped reply) returns the saved result.
    const again = await dailySubmitRoute(post('/daily/submit', device, { date: today.date, startToken: resumed.startToken, dragons: solution, hints: 1, mistakes: 1, log }), env, t0 + 200_000);
    expect(again.status).toBe(409);
    expect((await again.json()).accepted).toBe(true);
  });
});
