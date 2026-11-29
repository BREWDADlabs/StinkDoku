// The resource model of docs/RESOURCE_BUDGET.md. Pure arithmetic over the measured unit costs
// (tools/budget/unit-costs.json): no measuring here, and every number that is not measured is in ASSUMPTIONS.

/** Cloudflare Free, per day, from Cloudflare's pricing and limits pages. Check them again before relying on a total. */
export const LIMITS = {
  workerRequests: 100_000,
  doRequests: 100_000,
  doDurationGbS: 13_000,
  doRowsRead: 5_000_000,
  doRowsWritten: 100_000,
  d1RowsRead: 5_000_000,
  d1RowsWritten: 100_000,
};

export const METERS = [
  ['workerRequests', 'Worker requests'],
  ['doRequests', 'Durable Object requests'],
  ['doDurationGbS', 'Durable Object duration, GB-s (modeled)'],
  ['doRowsRead', 'Durable Object rows read'],
  ['doRowsWritten', 'Durable Object rows written'],
  ['d1RowsRead', 'D1 rows read'],
  ['d1RowsWritten', 'D1 rows written'],
];

/** The numbers of concurrent players the document's tables are worked out for. */
export const TIERS = [25, 100, 250, 500];
/** A day "fits" while every meter stays under this share of its Free limit. */
export const SAFE_SHARE = 0.7;
/** The lease settings the document compares, as [LIVE_LEASE_S, LIVE_RENEW_S]; the first is the default in wrangler.toml. */
export const LEASES = [[240, 180], [360, 300], [660, 600]];
const GB = 0.128; // a Durable Object is charged for 128 MB while it cannot hibernate

/** Everything here is an assumption about how people play, not a measurement. Change it and run report.mjs again. */
export const ASSUMPTIONS = {
  hoursPerConcurrent: { value: 6, why: 'Given: daily player-hours = concurrent players x 6.' },
  hoursPerPlayerPerDay: { value: 0.5, why: 'A player plays half an hour a day, so daily players = player-hours x 2.' },
  launchesPerHour: { value: 3, why: 'Sessions of 20 minutes: three launches per player-hour, all counted as web launches (the dearer kind).' },
  levelWinsPerHour: { value: 10, why: 'A level takes about 6 minutes.' },
  signedInGapsPerHour: { value: 12, why: 'Signed-in requests more than a minute apart per player-hour; each writes last_seen once.' },
  friendsOpensPerHour: { value: 1, why: 'The Friends screen is opened once per player-hour.' },
  friendAddsPerHour: { value: 0.05, why: 'One friend added per 20 player-hours.' },
  nicknameChangesPerHour: { value: 0.02, why: 'One name change per 50 player-hours.' },
  matchesPerPlayerHour: { value: 0.5, why: 'Each player plays one head-to-head match every two hours of play; a match has two players.' },
  quickShare: { value: 0.25, why: 'A quarter of matches come from quick match.' },
  challengeShare: { value: 0.25, why: 'A quarter of matches come from a friend challenge; the rest are room codes.' },
  raceShare: { value: 0.4, why: 'Four in ten daily players run the Daily Race.' },
  globalBoardViewsPerRace: { value: 1, why: 'Each racer opens the leaderboard for everyone once.' },
  friendsBoardViewsPerRace: { value: 0.5, why: 'Half of the racers also open the friends leaderboard.' },
  practiceWinsPerPlayer: { value: 0.5, why: 'Half of the daily players finish the daily practice board.' },
  newPlayerShare: { value: 0.1, why: 'One in ten daily players is new and registers.' },
  deleteShare: { value: 0.002, why: 'Two in a thousand daily players delete their data.' },
  liveConnectionsPerHour: { value: 4, why: 'Friends Live. Four live connections per player-hour (three launches and one reconnect).' },
  friendsPerPlayer: { value: 5, why: 'Friends Live. A player has five friends; a connection reads about two rows per friend.' },
  visibleShare: { value: 0.25, why: 'Friends Live. One player in four turns on "Show friends when I am online" (it is off by default).' },
  connectedFriendsPerVisible: { value: 1, why: 'Friends Live. When a visible player comes or goes, one of their friends holds a live socket and is told.' },
  declinesPerChallengeMatch: { value: 0.5, why: 'Friends Live. For every two challenges that become a match, one more is answered "Not now".' },
  cancelsPerChallengeMatch: { value: 0.25, why: 'Friends Live. For every four challenges that become a match, one more is called off by the challenger.' },
};

const valuesOf = (assumptions) => Object.fromEntries(Object.entries(assumptions).map(([key, a]) => [key, a.value]));
export const zero = () => Object.fromEntries(METERS.map(([key]) => [key, 0]));

/** A measured cost as the seven Free meters. Duration: handler time plus the time timers held the object awake. */
export function metersOf(cost) {
  return {
    workerRequests: cost.workerRequests,
    doRequests: cost.doRequests,
    doDurationGbS: ((cost.doHandlerMs + cost.doTimerHoldMs) / 1000) * GB,
    doRowsRead: cost.doRowsRead,
    doRowsWritten: cost.doRowsWritten,
    d1RowsRead: cost.d1RowsRead,
    d1RowsWritten: cost.d1RowsWritten,
  };
}

/** Least squares line y = a + b x through the points. */
export function fitLine(points) {
  const n = points.length;
  const mx = points.reduce((sum, [x]) => sum + x, 0) / n;
  const my = points.reduce((sum, [, y]) => sum + y, 0) / n;
  const sxx = points.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  const b = sxx === 0 ? 0 : points.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / sxx;
  return { a: my - b * mx, b };
}

/** The measured rows as unit costs. Actions measured at several leaderboard sizes get a line for their D1 rows read. */
export function unitsOf(data) {
  const row = (id) => {
    const found = data.rows.find((r) => r.id === id);
    if (!found) throw new Error(`unit-costs.json has no row "${id}"`);
    return found;
  };
  const unit = (id) => metersOf(row(id).cost);
  const scaled = (prefix) => {
    const rows = data.rows.filter((r) => r.id.startsWith(`${prefix}_`) && /_\d+$/.test(r.id));
    const base = metersOf(rows[0].cost);
    return { base, read: fitLine(rows.map((r) => [r.racersBefore, r.cost.d1RowsRead])) };
  };
  const cleanup = data.rows.find((r) => r.id === 'room_cleanup_x3');
  const per = (meters, n) => Object.fromEntries(Object.entries(meters).map(([key, value]) => [key, value / n]));
  const touched = data.rows.filter((r) => r.cost.lastSeenWrites > 0);
  const touchRows = touched.reduce((sum, r) => sum + r.cost.lastSeenRowsWritten, 0) / Math.max(1, touched.reduce((sum, r) => sum + r.cost.lastSeenWrites, 0));
  return {
    unit,
    race: scaled('race'),
    boardGlobal: scaled('board_global'),
    boardFriends: scaled('board_friends'),
    friendsOpen: scaled('friends_open'),
    roomCleanup: cleanup ? per(metersOf(cleanup.cost), cleanup.rooms) : zero(),
    lastSeen: { ...zero(), d1RowsWritten: touchRows || 1 },
  };
}

const at = (scaled, racers) => ({ ...scaled.base, d1RowsRead: scaled.read.a + scaled.read.b * racers });

/**
 * One day of the existing game at `concurrent` players: the lines (how often each action happens and what it costs)
 * and their sum. Costs that grow with the number of racers so far today are taken at half of the day's racers.
 */
export function existingDay(concurrent, units, assumptions = ASSUMPTIONS, { newChallenges = false } = {}) {
  const a = valuesOf(assumptions);
  const hours = concurrent * a.hoursPerConcurrent;
  const players = hours / a.hoursPerPlayerPerDay;
  const racers = players * a.raceShare;
  const rooms = (hours * a.matchesPerPlayerHour) / 2;
  const u = units.unit;
  // With Friends Live the matches that come from a friend challenge are costed whole by liveDay(), not here.
  const oldShare = newChallenges ? 0 : a.challengeShare;
  const lines = [
    ['Launches', hours * a.launchesPerHour, u('returning_launch')],
    ['Level wins', hours * a.levelWinsPerHour, u('level_win')],
    ['Daily practice wins', players * a.practiceWinsPerPlayer, u('daily_practice_win')],
    ['Last-seen writes', hours * a.signedInGapsPerHour, units.lastSeen],
    ['New players', players * a.newPlayerShare, u('first_launch')],
    ['Nickname changes', hours * a.nicknameChangesPerHour, u('nickname_change')],
    ['Friends screen opens', hours * a.friendsOpensPerHour, at(units.friendsOpen, racers / 2)],
    ['Friends added', hours * a.friendAddsPerHour, u('friend_add')],
    ['Daily Races', racers, at(units.race, racers / 2)],
    ['Leaderboard views, everyone', racers * a.globalBoardViewsPerRace, at(units.boardGlobal, racers / 2)],
    ['Leaderboard views, friends', racers * a.friendsBoardViewsPerRace, at(units.boardFriends, racers / 2)],
    ['Matches played', rooms * (newChallenges ? 1 - a.challengeShare : 1), u('room_match')],
    ['Room cleanups', rooms, units.roomCleanup],
    ['Quick match pairings', rooms * a.quickShare, u('quick_pairing')],
    ['Quick match queue alarms', rooms * a.quickShare, u('quick_queue_alarm')],
    ['Friend challenges', rooms * oldShare, u('challenge')],
    ['Delete my data', players * a.deleteShare, u('delete_my_data')],
  ].map(([label, count, unit]) => ({ label, count, unit }));
  const total = zero();
  for (const line of lines) for (const [key] of METERS) total[key] += line.count * line.unit[key];
  return { hours, players, racers, rooms, lines, total };
}

/**
 * A paper estimate of Friends Live that uses no measurement: per player-hour 4 connections and 3600 / renewS
 * renewals, counting only the requests and the writes a connection and a renewal must make (no D1 reads, no write on
 * the last close, nothing told to friends). The document shows it beside the measured model so the gap between
 * the two can be seen; every other table uses liveDay() below.
 */
export function friendsLiveDay(concurrent, renewS, assumptions = ASSUMPTIONS) {
  const hours = concurrent * assumptions.hoursPerConcurrent.value;
  const renewals = 3600 / renewS;
  return {
    ...zero(),
    workerRequests: hours * 8, // a ticket and a socket upgrade per connection
    doRequests: hours * (4 + renewals / 20), // 4 upgrades; renewals are socket messages, billed at 20 to 1
    doRowsWritten: hours * 4, // the used-ticket list, once per connection
    d1RowsWritten: hours * (4 + renewals), // the lease: once per connection and once per renewal
  };
}

export const add = (x, y) => Object.fromEntries(METERS.map(([key]) => [key, x[key] + y[key]]));
export const share = (total) => Object.fromEntries(METERS.map(([key]) => [key, total[key] / LIMITS[key]]));
export const worst = (total) => METERS.map(([key, label]) => ({ key, label, share: total[key] / LIMITS[key] })).sort((p, q) => q.share - p.share)[0];
export const fits = (total, limit = SAFE_SHARE) => worst(total).share < limit;

/** The largest number of concurrent players for which `dayOf(concurrent)` keeps every meter under `limit`. */
export function ceiling(dayOf, limit = SAFE_SHARE, max = 5000) {
  let best = 0;
  for (let concurrent = 1; concurrent <= max; concurrent += 1) {
    if (!fits(dayOf(concurrent), limit)) break;
    best = concurrent;
  }
  return best;
}

// ---- Friends Live, from the measured rows ----

const READ_AND_TOLD = ['d1RowsRead', 'doRequests'];

/**
 * What being seen adds to a connect or a last close, over a hidden player with the same friends: `at(F, C)` for a
 * player with F friends of whom C hold a live socket. Fitted from the visible player with 20 friends (C = 0, 1, 5,
 * 20) and the visible player with one friend (C = 0).
 */
function seenExtra(rows, kind) {
  const cost = (id) => rows.find((r) => r.id === id).cost;
  const series = rows.filter((r) => r.id.startsWith(`live_visible_${kind}_`));
  const parts = {};
  for (const key of READ_AND_TOLD) {
    const line = fitLine(series.map((r) => [r.friendsConnected, r.cost[key] - cost(`live_${kind}_20f`)[key]]));
    const lone = cost(`live_lone_visible_${kind}_0`)[key] - cost(`live_${kind}`)[key];
    const perFriend = (line.a - lone) / 19;
    parts[key] = { base: lone - perFriend, perFriend, perConnected: line.b };
  }
  const at = (friends, connected) => ({ ...zero(), ...Object.fromEntries(READ_AND_TOLD.map((key) => [key, parts[key].base + parts[key].perFriend * friends + parts[key].perConnected * connected])) });
  return { parts, at };
}

/** The Friends Live unit costs. A connect and a last close read more rows the more friends the player has. */
export function liveUnitsOf(data) {
  const cost = (id) => {
    const found = data.rows.find((r) => r.id === id);
    if (!found) throw new Error(`unit-costs.json has no row "${id}"`);
    return found.cost;
  };
  const byFriends = (kind) => {
    const read = fitLine([[1, cost(`live_${kind}`).d1RowsRead], [20, cost(`live_${kind}_20f`).d1RowsRead]]);
    return { read, at: (friends) => ({ ...metersOf(cost(`live_${kind}`)), d1RowsRead: read.a + read.b * friends }) };
  };
  return {
    connect: byFriends('connect'),
    close: byFriends('close'),
    renew: metersOf(cost('live_renew')),
    seenConnect: seenExtra(data.rows, 'connect'),
    seenClose: seenExtra(data.rows, 'close'),
    win: metersOf(cost('live_challenge_win')),
    decline: metersOf(cost('live_challenge_decline')),
    cancel: metersOf(cost('live_challenge_cancel')),
  };
}

/**
 * One day of Friends Live at `concurrent` players with a renewal every `renewS` seconds: its lines and their sum.
 * Renewals are taken as 3600 / renewS per player-hour (the most there can be: a socket that is open all hour).
 * The match start and end of a visible player are not measured; they are costed like that player's last close.
 */
export function liveDay(concurrent, renewS, live, assumptions = ASSUMPTIONS) {
  const a = valuesOf(assumptions);
  const hours = concurrent * a.hoursPerConcurrent;
  const connections = hours * a.liveConnectionsPerHour;
  const rooms = (hours * a.matchesPerPlayerHour) / 2;
  const matches = rooms * a.challengeShare;
  const [f, c] = [a.friendsPerPlayer, a.connectedFriendsPerVisible];
  const lines = [
    ['Live connections (ticket, socket, hello, lease)', connections, live.connect.at(f)],
    ['Lease renewals', hours * (3600 / renewS), live.renew],
    ['Last closes (lease to 0)', connections, live.close.at(f)],
    ['Visible players: friends told on connect', connections * a.visibleShare, live.seenConnect.at(f, c)],
    ['Visible players: friends told on last close', connections * a.visibleShare, live.seenClose.at(f, c)],
    ['Visible players: friends told on match start and end (not measured, costed as a last close)', rooms * 2 * 2 * a.visibleShare, live.seenClose.at(f, c)],
    ['Friend challenges played to a win (the whole match)', matches, live.win],
    ['Friend challenges answered "Not now"', matches * a.declinesPerChallengeMatch, live.decline],
    ['Friend challenges called off', matches * a.cancelsPerChallengeMatch, live.cancel],
  ].map(([label, count, unit]) => ({ label, count, unit }));
  const total = zero();
  for (const line of lines) for (const [key] of METERS) total[key] += line.count * line.unit[key];
  return { hours, lines, total };
}

/** The whole game with Friends Live: the existing traffic with its challenge matches taken out, plus liveDay(). */
export function withLiveDay(concurrent, renewS, units, live, assumptions = ASSUMPTIONS) {
  return add(existingDay(concurrent, units, assumptions, { newChallenges: true }).total, liveDay(concurrent, renewS, live, assumptions).total);
}

export const minus = (x, y) => Object.fromEntries(METERS.map(([key]) => [key, x[key] - y[key]]));
