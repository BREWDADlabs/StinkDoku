#!/usr/bin/env node
// Turns the measured unit costs (tools/budget/unit-costs.json) and the model (tools/budget/model.mjs) into
// the tables of docs/RESOURCE_BUDGET.md. Each table sits between <!-- budget:name --> and <!-- /budget:name -->
// in that file and is replaced in place, so the prose around it is kept.
//
//   node tools/budget/report.mjs           rewrites the tables in the document
//   node tools/budget/report.mjs --check   exits 1 when the document's tables are not what the numbers give
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ASSUMPTIONS, LEASES, LIMITS, METERS, SAFE_SHARE, TIERS, ceiling, existingDay, friendsLiveDay, liveDay, liveUnitsOf, metersOf, minus, unitsOf, withLiveDay, worst } from './model.mjs';

export const DATA_FILE = 'tools/budget/unit-costs.json';
export const DOC_FILE = 'docs/RESOURCE_BUDGET.md';

// Table cells: numbers of 100 and more are rounded and grouped, smaller ones keep two decimals; shares under 10% keep one.
const num = (x) => (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('en-US') : String(Math.round(x * 100) / 100));
const pct = (x) => `${x * 100 >= 10 ? Math.round(x * 100) : Math.round(x * 1000) / 10}%`;
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

function unitTable(data) {
  const head = ['Action', 'Worker requests', 'DO requests', 'DO rows written', 'DO rows read', 'DO awake, s', 'D1 rows read', 'D1 rows written'];
  const rows = data.rows.map((r) => {
    const n = r.rooms || 1;
    const m = metersOf(r.cost);
    const awake = (r.cost.doHandlerMs + r.cost.doTimerHoldMs) / 1000 / n;
    const note = r.racersBefore !== undefined ? ` (${r.racersBefore} raced before)` : r.friendsConnected !== undefined ? ` (${r.friendsConnected} of the friends connected)` : '';
    const label = `${r.label}${note}`;
    return [n > 1 ? `${r.label}, per room` : label, num(m.workerRequests / n), num(m.doRequests / n), num(m.doRowsWritten / n), num(m.doRowsRead / n), num(awake), num(m.d1RowsRead / n), num(m.d1RowsWritten / n)];
  });
  return table(head, rows);
}

function growthTable(units) {
  const rows = [['Daily Race (start to submit)', units.race], ['Leaderboard, everyone', units.boardGlobal], ['Leaderboard, friends', units.boardFriends], ['Open Friends', units.friendsOpen]];
  return table(['Action', 'D1 rows read, with R players already raced today'], rows.map(([label, s]) => [label, `${Math.max(0, Math.round(s.read.a))} + ${num(s.read.b)} x R`]));
}

/** The Friends Live costs that depend on the friends list, as fitted lines. */
function liveFitTable(live) {
  const line = (p) => `${num(p.base)} + ${num(p.perFriend)} x F + ${num(p.perConnected)} x C`;
  return table(['Friends Live event', 'D1 rows read', 'Durable Object requests'], [
    ['A hidden player connects (ticket and socket)', `${num(live.connect.read.a)} + ${num(live.connect.read.b)} x F`, num(live.connect.at(0).doRequests)],
    ["A hidden player's last socket closes", `${num(live.close.read.a)} + ${num(live.close.read.b)} x F`, num(live.close.at(0).doRequests)],
    ['A renewal', num(live.renew.d1RowsRead), num(live.renew.doRequests)],
    ['Added when the player is visible, on connect', line(live.seenConnect.parts.d1RowsRead), line(live.seenConnect.parts.doRequests)],
    ['Added when the player is visible, on the last close', line(live.seenClose.parts.d1RowsRead), line(live.seenClose.parts.doRequests)],
  ]);
}

/** Friends Live by itself for one player-hour, at each lease setting (what it adds to the existing game). */
function livePerHourTable(units, live) {
  const hours = existingDay(100, units).hours;
  const added = LEASES.map(([, renew]) => minus(withLiveDay(100, renew, units, live), existingDay(100, units).total));
  return table(['Added per player-hour', ...LEASES.map(([lease, renew]) => `lease ${lease} / renew ${renew} s`)], METERS.map(([key, label]) => [label, ...added.map((t) => num(t[key] / hours))]));
}

/** The paper estimate (friendsLiveDay) beside the measurement, at 100 concurrent players and the default lease. */
function estimateTable(units, live) {
  const estimate = friendsLiveDay(100, 180);
  const measured = minus(withLiveDay(100, 180, units, live), existingDay(100, units).total);
  return table(['Meter, a day at 100 concurrent', 'Paper estimate', 'Measured and modeled'], METERS.map(([key, label]) => [label, num(estimate[key]), num(measured[key])]));
}

/** For each tier: every lease setting's tightest meter, and the shortest lease that keeps every meter under the safe share. */
function leaseTable(units, live) {
  const name = ([lease, renew]) => `${lease} / ${renew}`;
  return table(['Concurrent players', ...LEASES.map((l) => `Lease ${name(l)} s`), `Recommended LIVE_LEASE_S / LIVE_RENEW_S`], TIERS.map((tier) => {
    const tight = LEASES.map(([, renew]) => worst(withLiveDay(tier, renew, units, live)));
    const pick = LEASES.find((_, i) => tight[i].share < SAFE_SHARE);
    const written = LEASES.map(([, renew]) => withLiveDay(tier, renew, units, live).d1RowsWritten / LIMITS.d1RowsWritten);
    const cells = tight.map((t, i) => (t.key === 'd1RowsWritten' ? `${t.label} ${pct(t.share)}` : `${t.label} ${pct(t.share)}, D1 rows written ${pct(written[i])}`));
    return [String(tier), ...cells, pick ? name(pick) : `none fits (${name(LEASES.at(-1))} is the least over)`];
  }));
}

const assumptionTable = () => table(['Assumption', 'Value', 'Meaning'], Object.entries(ASSUMPTIONS).map(([key, a]) => [`\`${key}\``, String(a.value), a.why]));

function linesTable(day) {
  const head = ['Line', 'Times a day', 'Worker requests', 'DO requests', 'DO rows written', 'D1 rows read', 'D1 rows written'];
  const rows = day.lines.map((l) => [l.label, num(l.count), ...['workerRequests', 'doRequests', 'doRowsWritten', 'd1RowsRead', 'd1RowsWritten'].map((key) => num(l.count * l.unit[key]))]);
  rows.push(['**Total**', '', ...['workerRequests', 'doRequests', 'doRowsWritten', 'd1RowsRead', 'd1RowsWritten'].map((key) => `**${num(day.total[key])}**`)]);
  return table(head, rows);
}

function perHourTable(units) {
  const days = TIERS.map((tier) => existingDay(tier, units));
  return table(['Per player-hour', ...TIERS.map((t) => `${t} concurrent`)], METERS.map(([key, label]) => [label, ...days.map((d) => num(d.total[key] / d.hours))]));
}

/** One column per tier; each cell is the day's number and its share of the Free limit. */
function tierTable(totalOf) {
  const totals = TIERS.map(totalOf);
  const rows = METERS.map(([key, label]) => [label, num(LIMITS[key]), ...totals.map((t) => `${num(t[key])} (${pct(t[key] / LIMITS[key])})`)]);
  rows.push(['**Tightest meter**', '', ...totals.map((t) => `**${worst(t).label}, ${pct(worst(t).share)}**`)]);
  return table(['Meter', 'Free limit a day', ...TIERS.map((t) => `${t} concurrent`)], rows);
}

/** The same unit costs with the four growing queries made flat: what the limit would be if they read a fixed number of rows. */
function flat(units) {
  const still = (s) => ({ ...s, read: { a: s.read.a, b: 0 } });
  return { ...units, race: still(units.race), boardGlobal: still(units.boardGlobal), boardFriends: still(units.boardFriends), friendsOpen: still(units.friendsOpen) };
}

function limitsTable(units, live) {
  const existing = (c) => existingDay(c, units).total;
  const rows = [['Existing game alone', existing], ...LEASES.map(([lease, renew]) => [`Existing game + Friends Live, lease ${lease} / renew ${renew} s`, (c) => withLiveDay(c, renew, units, live)])];
  return table(
    ['Traffic', `Highest tier with every meter under ${SAFE_SHARE * 100}%`, `Most concurrent players under ${SAFE_SHARE * 100}%`, 'Most concurrent players under 100%', 'Meter that gives out first'],
    rows.map(([label, dayOf]) => {
      const tier = TIERS.filter((t) => worst(dayOf(t)).share < SAFE_SHARE).pop();
      const safe = ceiling(dayOf);
      return [label, tier === undefined ? 'none' : String(tier), String(safe), String(ceiling(dayOf, 1)), worst(dayOf(safe + 1)).label];
    }),
  );
}

/** Every generated table, by the name of its marker in the document. */
export function blocks(data) {
  const units = unitsOf(data);
  const live = liveUnitsOf(data);
  const existing = (c) => existingDay(c, units).total;
  const out = {
    units: unitTable(data),
    growth: growthTable(units),
    assumptions: assumptionTable(),
    'lines-100': linesTable(existingDay(100, units)),
    'per-hour': perHourTable(units),
    'tiers-existing': tierTable(existing),
    'live-fit': liveFitTable(live),
    'live-per-hour': livePerHourTable(units, live),
    'live-lines-100': linesTable(liveDay(100, 180, live)),
    'live-estimate': estimateTable(units, live),
    'friends-live-alone': tierTable((c) => minus(withLiveDay(c, 180, units, live), existing(c))),
    'lease-pick': leaseTable(units, live),
    limits: limitsTable(units, live),
    'limits-flat': limitsTable(flat(units), live),
  };
  for (const [lease, renew] of LEASES) out[`tiers-live-${lease}`] = tierTable((c) => withLiveDay(c, renew, units, live));
  return out;
}

/** The document with every marked table replaced. Throws when a marker is missing. */
export function fill(doc, generated) {
  let text = doc;
  for (const [name, body] of Object.entries(generated)) {
    const open = `<!-- budget:${name} -->`;
    const close = `<!-- /budget:${name} -->`;
    const from = text.indexOf(open);
    const to = text.indexOf(close);
    if (from < 0 || to < from) throw new Error(`${DOC_FILE} has no ${open} ... ${close} block`);
    text = `${text.slice(0, from + open.length)}\n${body}\n${text.slice(to)}`;
  }
  return text;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const doc = readFileSync(DOC_FILE, 'utf8');
  const next = fill(doc, blocks(JSON.parse(readFileSync(DATA_FILE, 'utf8'))));
  if (process.argv.includes('--check')) {
    if (next !== doc) {
      console.error(`${DOC_FILE} is out of date: run node tools/budget/report.mjs`);
      process.exit(1);
    }
    console.log(`${DOC_FILE} matches ${DATA_FILE}`);
  } else {
    writeFileSync(DOC_FILE, next);
    console.log(`updated ${DOC_FILE}`);
  }
}
