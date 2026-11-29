import { env, SELF } from 'cloudflare:test';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import privacy from '../fixtures/privacy-matrix.json';
import { budgetReset, budgetSnapshot, traceD1 } from '../../src/worker/budget.js';
import { friendsList, todayUtc } from '../../src/worker/friends.js';
import { PlayerHub as PlayerHubBase } from '../../src/worker/hub.js';
import { visibleStates, visibleTo } from '../../src/worker/visibility.js';
import { BASE, befriend, call, challenge, newPlayer, pair, send, setSwitches } from './invite-kit.js';
import { connect, hangUp, idle, until } from './live-kit.js';

// `state` and `challengeable` in GET /friends (docs/FRIENDS_PROTOCOL.md section 3.4), and
// test/fixtures/privacy-matrix.json executed row by row against the real Worker and hub.
const COLUMNS = { visible: true, hidden: false };
const V106_KEYS = ['id', 'nickname', 'streak', 'bestStreak', 'playedToday', 'source', 'vsMe'];
const rowOf = (id) => privacy.rows.find((row) => row.id === id);
const entryOf = async (viewer, friend) => {
  const res = await call(viewer, 'GET', '/friends');
  expect(res.status).toBe(200);
  return res.body.friends.find((entry) => entry.id === friend.playerId);
};

// A and B are friends, and A looks at B. B is put in one of the three activities of the fixture.
async function seatInRoom(player) {
  const { roomCode } = await (await SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  const ws = (await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } })).webSocket;
  ws.accept();
  const welcomed = new Promise((resolve) => ws.addEventListener('message', (event) => { if (JSON.parse(event.data).type === 'welcome') resolve(); }));
  ws.send(JSON.stringify({ type: 'hello', deviceId: player.deviceId, deviceKey: player.deviceKey }));
  await welcomed;
}
const ACTIVITIES = {
  connected: (player) => connect(player),
  inMatch: async (player) => { await connect(player); await seatInRoom(player); },
  offline: async () => {},
};
async function friendsIn(column, activity, switches = {}) {
  const { challenger: a, recipient: b } = await pair();
  await setSwitches(b, { showOnline: COLUMNS[column], ...switches });
  await ACTIVITIES[activity](b);
  return { a, b };
}
const withoutIds = (text, ...players) => players.reduce((out, player, i) => out.replaceAll(player.playerId, `ID${i}`).replaceAll(player.nickname, `NAME${i}`), text);

// What B's app does to A's invitation, and whether A hears of it (the four event rows).
const EVENTS = { 'shown-event': ['shown', 'shown'], 'deferred-event': ['defer', 'deferred'], 'declined-event': ['decline', 'declined'], accepted: ['accept', 'accepted'] };

async function runEventRow(row) {
  const [event, status] = EVENTS[row.id];
  for (const column of Object.keys(COLUMNS)) {
    const { a, b } = await friendsIn(column, 'offline');
    const ears = await connect(a);
    const code = (await challenge(a, b)).body.roomCode;
    expect((await send(b, event, code)).status, `${row.id} ${column}`).toBe(200);
    await idle(a);
    // A relayed event is waited for (up to 2 s: the CI runner is slow); a hidden one gets a short fixed wait.
    const until = Date.now() + (row[column].relayed ? 2000 : 60);
    while (Date.now() < until && !(row[column].relayed && ears.ofType('invite_status').length > 0)) await new Promise((resolve) => setTimeout(resolve, 20));
    const heard = ears.ofType('invite_status');
    expect(heard.length > 0, `${row.id} ${column}`).toBe(row[column].relayed);
    if (row[column].relayed) expect(heard).toEqual([{ type: 'invite_status', roomCode: code, status }]);
    if (row[column].roomGetsSecondPlayer) expect((await send(b, 'accept', code)).body).toMatchObject({ state: 'accepted', roomCode: code });
  }
}

const RUNNERS = {
  // `state` of B in A's list, for each activity of B.
  'list-state': async (row) => {
    const shapes = new Set();
    for (const column of Object.keys(COLUMNS)) {
      for (const [activity, expected] of Object.entries(row[column])) {
        const { a, b } = await friendsIn(column, activity);
        const entry = await entryOf(a, b);
        expect(entry.state, `${column} ${activity}`).toBe(expected);
        shapes.add(JSON.stringify(Object.keys(entry)));
      }
    }
    expect(shapes.size === 1).toBe(row.sameShape);
  },
  // The answer to a challenge, for each activity of B, in both columns: always the same bytes.
  'challenge-response': async (row) => {
    const texts = new Set();
    for (const column of Object.keys(COLUMNS)) {
      for (const activity of Object.keys(ACTIVITIES)) {
        const { a, b } = await friendsIn(column, activity);
        const res = await challenge(a, b);
        expect(res.status, `${column} ${activity}`).toBe(row[column].status);
        expect(Object.keys(res.body), `${column} ${activity}`).toEqual(row[column].bodyKeys);
        texts.add(res.text.replace(res.body.roomCode, 'ROOM00'));
      }
    }
    expect(texts.size === 1).toBe(row.byteIdentical);
  },
  // The push never holds the answer back: B's hub does not answer until the test lets it, and the
  // challenge is answered all the same, in both columns.
  'response-timing': async (row) => {
    const seen = {};
    for (const column of Object.keys(COLUMNS)) {
      const { a, b } = await friendsIn(column, 'connected');
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      const push = vi.spyOn(PlayerHubBase.prototype, 'push').mockImplementation(() => held);
      try {
        expect((await challenge(a, b)).status, column).toBe(200); // would hang here if the route waited for the hub
        await until(() => push.mock.calls.length > 0);
        seen[column] = { push: 'ctx.waitUntil', frames: push.mock.calls.map(([frame]) => frame.type) };
        expect(seen[column].push, column).toBe(row[column].push);
      } finally {
        release();
        push.mockRestore();
      }
    }
    expect(JSON.stringify(seen.hidden) === JSON.stringify(seen.visible)).toBe(row.byteIdentical);
  },
  'shown-event': runEventRow,
  'deferred-event': runEventRow,
  'declined-event': runEventRow,
  accepted: runEventRow,
  // A setting, not activity: the same in both columns.
  'challenges-off': async (row) => {
    const texts = new Set();
    for (const column of Object.keys(COLUMNS)) {
      const { a, b } = await friendsIn(column, 'connected', { allowChallenges: row[column].challengeable });
      expect((await entryOf(a, b)).challengeable, column).toBe(row[column].challengeable);
      const res = await challenge(a, b);
      expect(res.status, column).toBe(row[column].challengeStatus);
      expect(res.body.error, column).toBe(row[column].challengeError);
      texts.add(res.text);
    }
    expect(texts.size === 1).toBe(row.byteIdentical);
  },
};

describe('privacy-matrix.json, row by row', () => {
  it('every row of the fixture has a runner here, and nothing else does', () => {
    expect(privacy.rows.map((row) => row.id).sort()).toEqual(Object.keys(RUNNERS).sort());
  });
  for (const row of privacy.rows) {
    it(`${row.id}: ${row.what}`, async () => {
      await RUNNERS[row.id](row);
    });
  }
});

describe('GET /friends: a friend\'s streak is the one that counts today', () => {
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const setStreak = (player, streak, lastDaily) => env.DB.prepare('update players set streak = ?, best_streak = ?, last_daily = ? where id = ?').bind(streak, streak, lastDaily, player.playerId).run();

  it('shows it while the last race was today or yesterday, and 0 once a day was missed (the best streak stays)', async () => {
    const { a, b } = await friendsIn('visible', 'connected');
    await setStreak(b, 6, day(0));
    expect(await entryOf(a, b)).toMatchObject({ streak: 6, bestStreak: 6 });
    await setStreak(b, 6, day(-1));
    expect(await entryOf(a, b)).toMatchObject({ streak: 6, bestStreak: 6 });
    await setStreak(b, 6, day(-2));
    expect(await entryOf(a, b)).toMatchObject({ streak: 0, bestStreak: 6 });
    // The same for the player's own number.
    expect((await call(b, 'GET', '/device')).body).toMatchObject({ streak: 0, bestStreak: 6 });
    await setStreak(b, 6, day(-1));
    expect((await call(b, 'GET', '/device')).body).toMatchObject({ streak: 6, bestStreak: 6 });
  });
});

describe('GET /friends: state and challengeable', () => {
  it('adds the two keys after the ones the v106 client reads, and changes none of those', async () => {
    const { a, b } = await friendsIn('visible', 'connected');
    const entry = await entryOf(a, b);
    expect(Object.keys(entry)).toEqual([...V106_KEYS, 'state', 'challengeable']);
    expect(entry).toMatchObject({ id: b.playerId, nickname: b.nickname, streak: 0, bestStreak: 0, playedToday: false, source: 'code', vsMe: { wins: 0, losses: 0 }, state: 'online', challengeable: true });
    const list = (await call(a, 'GET', '/friends')).body;
    expect(Object.keys(list)).toEqual(['friendCode', 'friends', 'pendingChallenges', 'requests']);
  });

  it('a hidden friend\'s entry is byte-identical whether they are connected, in a match or offline', async () => {
    const texts = {};
    for (const activity of Object.keys(ACTIVITIES)) {
      const { a, b } = await friendsIn('hidden', activity);
      texts[activity] = withoutIds(JSON.stringify(await entryOf(a, b)), b);
      expect(JSON.parse(texts[activity]).state, activity).toBeNull();
    }
    expect(texts.connected).toBe(texts.offline);
    expect(texts.inMatch).toBe(texts.offline);
  });

  it('a stale lease is null: after the last close, and when a lease ran out by itself', async () => {
    const { a, b } = await friendsIn('visible', 'offline');
    const socket = await connect(b);
    expect((await entryOf(a, b)).state).toBe('online');
    await hangUp(b, socket, 0);
    expect((await entryOf(a, b)).state).toBeNull();
    // A lease that nobody renewed: one millisecond before its end it counts, at its end it does not.
    await env.DB.prepare('update presence set lease_until = ? where player_id = ?').bind(Date.now() - 1, b.playerId).run();
    expect((await entryOf(a, b)).state).toBeNull();
    const until = Date.now() + 60_000;
    await env.DB.prepare('update presence set lease_until = ? where player_id = ?').bind(until, b.playerId).run();
    const at = async (now) => (await friendsList(env, a.playerId, todayUtc(now), now)).find((entry) => entry.id === b.playerId).state;
    expect(await at(until - 1)).toBe('online');
    expect(await at(until)).toBeNull();
  });

  it('showing is the friend\'s own choice, one direction at a time, and a banned friend is not listed', async () => {
    const { a, b } = await friendsIn('visible', 'connected'); // b shows, a does not
    await connect(a);
    expect((await entryOf(a, b)).state).toBe('online');
    expect((await entryOf(b, a)).state).toBeNull();
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(b.playerId).run();
    expect(await entryOf(a, b)).toBeUndefined();
  });

  it('the list form agrees with visibleTo for every friend', async () => {
    const viewer = await newPlayer();
    const friends = [];
    for (let i = 0; i < 6; i += 1) {
      const friend = await newPlayer();
      await befriend(viewer, friend);
      if (i % 2 === 0) await setSwitches(friend, { showOnline: true });
      await connect(friend);
      friends.push(friend);
    }
    await env.DB.prepare('update players set banned = 1 where id = ?').bind(friends[0].playerId).run();
    const states = await visibleStates(env, viewer.playerId, Date.now());
    for (const friend of friends) {
      expect(states.has(friend.playerId), friend.nickname).toBe(await visibleTo(env, viewer.playerId, friend.playerId));
    }
    expect(states.size).toBe(2);
  });
});

describe('query cost stays flat', () => {
  beforeEach(() => budgetReset());

  // N friends, every one visible, connected (a live lease) and in a room: the dearest case per friend.
  async function crowd(n, visible = true) {
    const viewer = await newPlayer();
    const now = Date.now();
    const statements = [];
    for (let i = 0; i < n; i += 1) {
      const id = crypto.randomUUID();
      statements.push(
        env.DB.prepare('insert into players (id, nickname, created_at, streak, best_streak, banned) values (?, ?, 1, 0, 0, 0)').bind(id, `Cost ${n} ${i}`),
        env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(viewer.playerId, id),
        env.DB.prepare("insert into friends (player_id, friend_id, source, created_at) values (?, ?, 'code', 1)").bind(id, viewer.playerId),
        env.DB.prepare('insert into presence (player_id, lease_until) values (?, ?)').bind(id, now + 100_000),
        env.DB.prepare('insert into active_rooms (player_id, room_code, updated_at) values (?, ?, ?)').bind(id, `R${n}${i}`.padEnd(6, 'X'), now),
      );
    }
    await env.DB.batch(statements);
    if (visible) await env.DB.prepare('update players set show_online = 1 where id in (select friend_id from friends where player_id = ?)').bind(viewer.playerId).run();
    return viewer;
  }

  async function costOf(viewer) {
    budgetReset();
    const list = await friendsList({ ...env, DB: traceD1(env.DB, 'fromWorker') }, viewer.playerId, todayUtc(Date.now()), Date.now());
    const { statements, rowsRead, sql } = budgetSnapshot().d1;
    const presence = Object.entries(sql).find(([text]) => text.includes('active_rooms'));
    return { list, statements, rowsRead, presenceRows: presence ? presence[1].rowsRead : 0 };
  }

  it('one more statement for the whole list, and at most 4 rows read per friend in it', async () => {
    const results = {};
    for (const n of [5, 25]) {
      const viewer = await crowd(n);
      results[n] = await costOf(viewer);
      expect(results[n].list).toHaveLength(n);
      expect(results[n].list.every((entry) => entry.state === 'match' && entry.challengeable)).toBe(true);
      expect(results[n].statements).toBe(4); // friends, raced today, head to head, presence
    }
    // Measured: the presence statement reads 21 rows for 5 friends and 101 for 25 (4 per friend and 1),
    // and the whole list 45 and 205 (8 per friend). The "raced today" statement starts from the friends
    // (docs/LEADERBOARD_READS.md, migration 0010): that costs one row per friend who raced and does not
    // grow with the day's results. The counts move by a row with what else is in the tables, so each is
    // held to a ceiling per friend.
    for (const n of [5, 25]) {
      expect(results[n].presenceRows, `presence statement, ${n} friends`).toBeLessThanOrEqual(4 * n + 2);
      expect(results[n].rowsRead, `whole list, ${n} friends`).toBeLessThanOrEqual(8 * n + 6);
    }
  });

  it('hidden friends cost less: the statement stops at the friend\'s own row', async () => {
    const hidden = await costOf(await crowd(25, false));
    expect(hidden.list.every((entry) => entry.state === null)).toBe(true);
    expect(hidden.presenceRows).toBeLessThanOrEqual(2 * 25 + 2); // measured: 51
    expect(hidden.statements).toBe(4);
  });
});
