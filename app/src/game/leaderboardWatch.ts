// Game Center leaderboards wiring. Native iOS only, after an explicit Game Center sign-in; a no-op elsewhere.
//   Flames: the best stars per campaign level, summed (a replay cannot pad it)
//   Daily race: the ranked time (ms), unless the server flagged the result
//   Best race streak and head-to-head wins: the server's numbers (GET /device)
import { effect } from '@preact/signals';
import { loadCreds } from '../platform/api';
import { routes } from '../platform/apiRoutes';
import type { DailyResult } from '../platform/apiTypes';
import { IDS, lb as defaultLb, levelStarsTotal, type Leaderboards } from '../platform/leaderboards';
import type { GameStore } from './store/types';

/** Sends the values the server owns (best race streak, head-to-head wins). Failures are ignored. */
async function syncServerValues(lb: Leaderboards = defaultLb): Promise<void> {
  if (!lb.enabled() || !loadCreds()) return;
  try {
    const d = (await routes.getDevice()) as { bestStreak?: number; h2h?: { wins?: number } };
    await lb.submitScore(IDS.streak, d.bestStreak);
    await lb.submitScore(IDS.h2h, d.h2h?.wins);
  } catch {
    /* the boards are a bonus */
  }
}

/** After a race: the ranked time on the daily board (not when under review) and the best streak. */
export function afterRace(result: DailyResult, date: string, lb: Leaderboards = defaultLb): void {
  if (!result || result.flagged) return;
  void lb.submitScore(IDS.daily, result.adjustedMs || result.elapsedMs, { day: date });
  void lb.submitScore(IDS.streak, result.bestStreak);
}

/** Everything the boards need, sent quietly: after sign-in and on boot. */
export async function syncAll(store: GameStore, lb: Leaderboards = defaultLb): Promise<void> {
  try {
    if (!lb.enabled() || !(await lb.restore())) return;
    await lb.submitScore(IDS.stars, levelStarsTotal(store.save.peek().levels));
    await syncServerValues(lb);
  } catch {
    /* ignore */
  }
}

/** Restores the Game Center session at boot, and keeps the Flames board current as levels are cleared. */
export function watchLeaderboards(store: GameStore, lb: Leaderboards = defaultLb): () => void {
  void syncAll(store, lb);
  return effect(() => {
    const total = levelStarsTotal(store.save.value.levels);
    if (total > 0) void lb.submitScore(IDS.stars, total);
  });
}
