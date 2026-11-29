// Counts shown on the Stats screen. "Levels won" counts finished campaign levels; "Dragons placed" reads
// stats.wins: the field keeps that name in the save and in sync, so every device and the server agree.
import { levelSize } from './puzzle';
import type { Stats } from './progress';

export function levelsWon(levels: Record<string, { done?: unknown }> | null | undefined): number {
  return Object.values(levels ?? {}).filter((e) => Boolean(e && e.done)).length;
}

export function dragonsPlaced(stats: Partial<Stats> | null | undefined): number {
  return Math.max(0, Math.trunc(Number(stats?.wins) || 0));
}

export interface SizeStats {
  /** Board size (5 for 5x5). */
  n: number;
  /** Finished levels of this size. */
  games: number;
  /** Mean of the best times, whole seconds. */
  avgSeconds: number;
  /** Fastest best time, whole seconds (0 when none was saved). */
  bestSeconds: number;
  /** Flames earned (best per level, summed). */
  flames: number;
}

/** Per board size: finished levels, average and best time, and flames. Sizes with nothing finished are left out. */
export function statsBySize(levels: Record<string, { done?: unknown; stars?: unknown; seconds?: unknown }> | null | undefined): SizeStats[] {
  const groups = new Map<number, { games: number; total: number; timed: number; best: number; flames: number }>();
  for (const [key, e] of Object.entries(levels ?? {})) {
    const level = Number(key);
    if (!e || !e.done || !Number.isInteger(level) || level < 1) continue;
    const n = levelSize(level);
    const g = groups.get(n) ?? { games: 0, total: 0, timed: 0, best: Infinity, flames: 0 };
    g.games++;
    g.flames += Math.max(0, Math.min(3, Math.trunc(Number(e.stars) || 0)));
    const seconds = Number(e.seconds);
    if (Number.isFinite(seconds) && seconds > 0) {
      g.total += seconds;
      g.timed++;
      g.best = Math.min(g.best, seconds);
    }
    groups.set(n, g);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([n, g]) => ({ n, games: g.games, avgSeconds: g.timed ? Math.round(g.total / g.timed) : 0, bestSeconds: g.timed ? Math.floor(g.best) : 0, flames: g.flames }));
}

/** Mean seconds per finished game from the totals (0 with no games). */
export function averageSeconds(stats: Partial<Stats> | null | undefined): number {
  const games = Number(stats?.games) || 0;
  return games > 0 ? Math.round((Number(stats?.totalTime) || 0) / games) : 0;
}
