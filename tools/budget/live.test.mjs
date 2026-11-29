// The Friends Live part of the resource model. The unit costs are the measured rows of
// tools/budget/unit-costs.json; these tests pin what the measurement must contain and how the model uses it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ASSUMPTIONS, LEASES, METERS, TIERS, existingDay, liveDay, liveUnitsOf, minus, unitsOf, withLiveDay } from './model.mjs';
import { DATA_FILE, DOC_FILE } from './report.mjs';

const data = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
const units = unitsOf(data);
const live = liveUnitsOf(data);
const cost = (id) => data.rows.find((row) => row.id === id).cost;

describe('the measured Friends Live rows', () => {
  it('cover every flow: connect, renew, close, a challenge won, declined and canceled, a visible player, a mass reconnect', () => {
    const ids = data.rows.map((row) => row.id);
    const wanted = ['live_connect_first', 'live_connect', 'live_ping', 'live_renew', 'live_connect_second', 'live_close_other_open', 'live_close', 'live_connect_20f', 'live_close_20f', 'live_challenge_win', 'live_challenge_decline', 'live_challenge_cancel', 'live_storm_100', 'live_storm_overlap_100', 'live_friends_open_20'];
    for (const n of [0, 1, 5, 20]) wanted.push(`live_visible_connect_${n}`, `live_visible_close_${n}`);
    for (const id of wanted) expect(ids, id).toContain(id);
  });

  it('a ping and a close beside another socket cost nothing; a renewal is one socket message and one row written', () => {
    for (const id of ['live_ping', 'live_close_other_open']) {
      expect(cost(id), id).toMatchObject({ workerRequests: 0, doRequests: 0, d1RowsRead: 0, d1RowsWritten: 0, doRowsWritten: 0 });
    }
    expect(cost('live_renew')).toMatchObject({ workerRequests: 0, doSocketMessages: 1, doRequests: 0.05, d1RowsWritten: 1, doRowsWritten: 0 });
  });

  it('a connection is two Worker requests, one object request, one nonce row and one lease row; a last close is one lease row', () => {
    expect(cost('live_connect')).toMatchObject({ workerRequests: 2, doFetch: 1, doRowsWritten: 1, d1RowsWritten: 1 });
    expect(cost('live_connect_first').d1RowsWritten).toBe(2); // the presence row and its key, once per player
    expect(cost('live_close')).toMatchObject({ workerRequests: 0, doRequests: 0, d1RowsWritten: 1 });
  });

  it('a visible player costs one object request for each connected friend who is told, on connect and on the last close', () => {
    for (const n of [0, 1, 5, 20]) {
      expect(cost(`live_visible_connect_${n}`).doRpc, `connect ${n}`).toBe(n);
      expect(cost(`live_visible_close_${n}`).doRpc, `close ${n}`).toBe(n);
    }
  });

  it('the friend challenge really was played to a win with no ready message, like the room-code match', () => {
    const row = data.rows.find((r) => r.id === 'live_challenge_win');
    expect(row.match.marks).toEqual({ a: 60, b: 60 });
    expect(row.match.reason).toBe('solved');
  });

  it('the mass reconnect served all hundred players, left every lease right, and the ticket limit held', () => {
    expect(data.storm).toMatchObject({ players: 100, reconnect: { served: 100, refused: [] }, overlap: { served: 100, refused: [] }, ticketLimit: { given: 6, refused: 4 } });
    expect(cost('live_storm_100').doSocketAccepts).toBe(100);
    expect(cost('live_storm_overlap_100').d1RowsWritten).toBe(100); // one lease each, and no lease 0 from the old sockets
  });
});

describe('the Friends Live model', () => {
  const hour = (renewS) => {
    const day = liveDay(100, renewS, live);
    return Object.fromEntries(METERS.map(([key]) => [key, day.total[key] / day.hours]));
  };

  it('D1 rows written by the socket alone are 8 an hour plus one per renewal (4 opens, 4 last closes)', () => {
    const lines = liveDay(100, 180, live).lines;
    const per = (label) => {
      const line = lines.find((l) => l.label.startsWith(label));
      return (line.count * line.unit.d1RowsWritten) / 600;
    };
    expect(per('Live connections') + per('Last closes') + per('Lease renewals')).toBe(8 + 20);
  });

  it('a longer lease only saves renewals', () => {
    const [short, long] = [hour(180), hour(600)];
    expect(short.d1RowsWritten - long.d1RowsWritten).toBeCloseTo(20 - 6, 6);
    expect(short.workerRequests).toBeCloseTo(long.workerRequests, 6);
    expect(short.doRowsWritten).toBeCloseTo(long.doRowsWritten, 6);
  });

  it('with Friends Live the challenge matches are counted once, by the new flow', () => {
    const before = existingDay(100, units);
    const after = existingDay(100, units, ASSUMPTIONS, { newChallenges: true });
    const matches = (day) => day.lines.find((l) => l.label === 'Matches played').count;
    expect(matches(after)).toBeCloseTo(matches(before) * (1 - ASSUMPTIONS.challengeShare.value), 6);
    expect(after.lines.find((l) => l.label === 'Friend challenges').count).toBe(0);
    const won = liveDay(100, 180, live).lines.find((l) => l.label.startsWith('Friend challenges played'));
    expect(won.count + matches(after)).toBeCloseTo(matches(before), 6);
  });

  it('every tier and lease gives finite numbers, and Friends Live never makes a meter smaller than its own lines', () => {
    for (const tier of TIERS) {
      for (const [, renew] of LEASES) {
        const total = withLiveDay(tier, renew, units, live);
        for (const [key] of METERS) expect(Number.isFinite(total[key]), `${tier} ${renew} ${key}`).toBe(true);
        expect(minus(total, existingDay(tier, units).total).d1RowsWritten).toBeGreaterThan(0);
      }
    }
  });
});

describe('the document', () => {
  it('presents the Friends Live numbers as measured, leaves no failure behavior untested, and names the storm tool', () => {
    const doc = readFileSync(DOC_FILE, 'utf8');
    expect(doc).not.toMatch(/\(provisional\)/);
    expect(doc).not.toMatch(/Still to test/);
    expect(doc).toMatch(/tools\/budget\/storm\.mjs/);
  });
});
