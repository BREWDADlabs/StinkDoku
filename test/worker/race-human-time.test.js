import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { HUMAN_MS_PER_DRAGON, dailySubmitRoute, suspiciousLimitMs } from '../../src/worker/daily.js';
import { createDevice } from '../../src/worker/auth.js';
import { signToken } from '../../src/worker/token.js';
import { storedRaceBoard } from '../../src/worker/race-board.js';
import { honestLog } from './honestLog.js';

// A race result faster than a person can place the board's dragons is kept off the leaderboard (flagged). The limit
// grows with the board: a 9x9 board has 9 dragons to place. Every real result so far (6x6 boards, the fastest 17.3 s)
// stays under no flag.

async function submitAfter(date, ms) {
  const created = await createDevice(env, 'Puffy Snortwing 42');
  const startAt = Date.parse(`${date}T12:00:00Z`);
  await env.DB.prepare('insert into daily_starts (player_id, date, started_at) values (?, ?, ?)').bind(created.playerId, date, startAt).run();
  const token = await signToken(env.TOKEN_SECRET, created.deviceId, date, startAt);
  const { solution } = storedRaceBoard(date).puzzle;
  const request = new Request('https://example.com/api/v1/daily/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Device ${created.deviceId}.${created.deviceKey}` },
    body: JSON.stringify({ date, startToken: token, dragons: solution, hints: 0, mistakes: 0, log: honestLog(solution) }),
  });
  return (await dailySubmitRoute(request, env, startAt + ms)).json();
}

describe('the suspicious time depends on the board size', () => {
  it('is the old 15 s for small boards and grows by one step per dragon above that', () => {
    expect(suspiciousLimitMs(6, env)).toBe(15_000);
    expect(suspiciousLimitMs(9, env)).toBe(9 * HUMAN_MS_PER_DRAGON);
    expect(suspiciousLimitMs(9, env)).toBeGreaterThan(suspiciousLimitMs(8, env));
  });

  it('flags a 9x9 race finished in 20 s, which the flat 15 s limit let through to the top of the board', async () => {
    const date = '2026-12-06'; // a 9x9 race board in the table
    expect(storedRaceBoard(date).puzzle.n).toBe(9);
    expect((await submitAfter(date, 20_000)).flagged).toBe(true);
  });

  it('does not flag a 9x9 race at a human pace', async () => {
    expect((await submitAfter('2026-12-06', 40_000)).flagged).toBe(false);
  });

  it('does not flag a 6x6 race at the fastest real time so far (17.3 s)', async () => {
    const date = '2026-12-01';
    expect(storedRaceBoard(date).puzzle.n).toBe(6);
    expect((await submitAfter(date, 17_347)).flagged).toBe(false);
  });
});
