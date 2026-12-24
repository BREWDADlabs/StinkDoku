// C1.2: which daily row survives a link follows the leaderboard order (unflagged, adjusted time, elapsed, mistakes, hints).
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { mergePlayers, isBetterResult } from '../../src/worker/link.js';

let n = 0;
const mk = () => createDevice(env, `Result Link ${++n}`);
const addResult = (p, date, o) => env.DB.prepare(
  'insert into daily_results (player_id, date, elapsed_ms, client_ms, hints, mistakes, submitted_at, flagged) values (?, ?, ?, null, ?, ?, 1, ?)'
).bind(p.playerId, date, o.ms, o.hints || 0, o.mistakes || 0, o.flagged || 0).run();
const result = (id, date) => env.DB.prepare('select elapsed_ms, hints, mistakes, flagged from daily_results where player_id = ? and date = ?').bind(id, date).first();

describe('C1.2 which daily row survives a link', () => {
  it('a clean 20.6 s run beats an 18.0 s run with 5 hints + 5 mistakes (ranked 93 s)', async () => {
    const a = await mk(); const b = await mk();
    await addResult(a, '2026-12-24', { ms: 20626 });
    await addResult(b, '2026-12-24', { ms: 18007, hints: 5, mistakes: 5 });
    await mergePlayers(env, a.playerId, b.playerId);
    expect((await result(a.playerId, '2026-12-24')).elapsed_ms).toBe(20626);
  });
  it('the joining side keeps its row when it ranks better', async () => {
    const a = await mk(); const b = await mk();
    await addResult(a, '2026-12-24', { ms: 18007, hints: 5, mistakes: 5 });
    await addResult(b, '2026-12-24', { ms: 20626 });
    await mergePlayers(env, a.playerId, b.playerId);
    expect((await result(a.playerId, '2026-12-24')).elapsed_ms).toBe(20626);
  });
  it('an unflagged run is never replaced by a flagged (off-board) run', async () => {
    const a = await mk(); const b = await mk();
    await addResult(a, '2026-12-24', { ms: 30000 });
    await addResult(b, '2026-12-24', { ms: 9205, flagged: 1 });
    await mergePlayers(env, a.playerId, b.playerId);
    const row = await result(a.playerId, '2026-12-24');
    expect(row.flagged).toBe(0);
    expect(row.elapsed_ms).toBe(30000);
  });
  it('a flagged target row IS replaced by an unflagged joining row', async () => {
    const a = await mk(); const b = await mk();
    await addResult(a, '2026-12-24', { ms: 9205, flagged: 1 });
    await addResult(b, '2026-12-24', { ms: 40000 });
    await mergePlayers(env, a.playerId, b.playerId);
    expect((await result(a.playerId, '2026-12-24')).flagged).toBe(0);
  });
  it('order matches the board: adjusted, elapsed, mistakes, hints', () => {
    const r = (elapsed_ms, hints, mistakes, flagged = 0) => ({ elapsed_ms, hints, mistakes, submitted_at: 1, flagged });
    expect(isBetterResult(r(20000, 0, 0), r(18000, 1, 0))).toBe(true);
    expect(isBetterResult(r(18000, 1, 0), r(20000, 0, 0))).toBe(false);
    expect(isBetterResult(r(20000, 1, 0), r(30000, 0, 0))).toBe(true); // equal ranked 30 s: lower elapsed wins
    expect(isBetterResult(r(30000, 0, 0), r(20000, 1, 0))).toBe(false);
    expect(isBetterResult(r(20000, 1, 0), r(20000, 0, 0))).toBe(false);
    expect(isBetterResult(r(1, 0, 0, 1), r(99999, 0, 0, 0))).toBe(false);
  });
});
