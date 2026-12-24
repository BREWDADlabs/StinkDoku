// C3.1: streak across a device link. Only days the data proves were played are bridged; a streak is never lowered
// and a broken streak never becomes a live one.
import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { mergePlayers, pickStreak } from '../../src/worker/link.js';
import { liveStreak } from '../../src/worker/streak.js';

let n = 0;
const mk = () => createDevice(env, `Streak Link ${++n}`);
const setStreak = (p, streak, best, last) => env.DB.prepare('update players set streak=?, best_streak=?, last_daily=? where id=?')
  .bind(streak, best, last, p.playerId).run();
const player = (id) => env.DB.prepare('select streak, best_streak, last_daily from players where id = ?').bind(id).first();

async function link(sa, sb) {
  const a = await mk();
  const b = await mk();
  await setStreak(a, sa[0], sa[1], sa[2]);
  await setStreak(b, sb[0], sb[1], sb[2]);
  await mergePlayers(env, a.playerId, b.playerId);
  return player(a.playerId);
}

describe('C3.1 streak across a link', () => {
  it('gap 1: the other side played yesterday only, newer plays today -> 2', async () => {
    expect((await link([1, 1, '2026-12-23'], [1, 1, '2026-12-24'])).streak).toBe(2);
  });
  it('gap 1: older long streak ending yesterday + newer streak 1 today = 51', async () => {
    const row = await link([50, 50, '2026-12-23'], [1, 1, '2026-12-24']);
    expect(row.streak).toBe(51);
    expect(row.best_streak).toBe(51);
    expect(row.last_daily).toBe('2026-12-24');
  });
  it('same, joining side is the long one', async () => {
    expect((await link([1, 1, '2026-12-24'], [50, 50, '2026-12-23'])).streak).toBe(51);
  });
  it('gap 3 with a long newer streak (runs overlap): 50 ending 12-22 and 9 ending 12-25 = 53', async () => {
    expect((await link([50, 50, '2026-12-22'], [9, 9, '2026-12-25'])).streak).toBe(53);
  });
  it('gap 2 overlap: 50 ending 12-22 and 3 ending 12-24 = 52', async () => {
    expect((await link([50, 50, '2026-12-22'], [3, 3, '2026-12-24'])).streak).toBe(52);
  });
  it('big gap: a broken streak stays broken, the best is kept', async () => {
    const row = await link([50, 50, '2026-11-01'], [2, 2, '2026-12-24']);
    expect(row.streak).toBe(2);
    expect(row.best_streak).toBe(50);
  });
  it('NOT invented: a missed day between the runs stays the newer streak', async () => {
    const row = await link([50, 50, '2026-12-22'], [1, 1, '2026-12-24']);
    expect(row.streak).toBe(1);
    expect(row.best_streak).toBe(50);
  });
  it('equal dates: max, not sum', async () => {
    expect((await link([7, 7, '2026-12-24'], [5, 5, '2026-12-24'])).streak).toBe(7);
  });
  it('a side with no streak changes nothing', async () => {
    const row = await link([0, 4, null], [3, 3, '2026-12-24']);
    expect(row.streak).toBe(3);
    expect(row.best_streak).toBe(4);
  });
  it('best_streak is never lowered and never below the result', async () => {
    const row = await link([2, 30, '2026-12-23'], [1, 1, '2026-12-24']);
    expect(row.streak).toBe(3);
    expect(row.best_streak).toBe(30);
  });
  it('invariant: the live streak after a link is never below either side, and never above the days possible', () => {
    const days = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];
    const today = '2026-12-24';
    for (const la of days) for (const lb of days) for (const sa of [0, 1, 3, 9]) for (const sb of [0, 1, 3, 9]) {
      const merged = pickStreak({ streak: sa, last_daily: sa ? la : null }, { streak: sb, last_daily: sb ? lb : null });
      const live = liveStreak(merged.streak, merged.last_daily, today);
      const want = Math.max(liveStreak(sa, sa ? la : null, today), liveStreak(sb, sb ? lb : null, today));
      expect(live, `${sa}@${la} + ${sb}@${lb}`).toBeGreaterThanOrEqual(want);
      expect(merged.streak).toBeLessThanOrEqual(sa + sb);
    }
  });
});
