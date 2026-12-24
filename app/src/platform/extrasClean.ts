// The local extras file is read by code that does not check types, so a stored value of the wrong type (null, a string,
// an array where an object belongs) must never reach it. Valid entries are kept exactly as they are.
import type { Extras } from './saveTypes';

const isRec = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

function onlyWhere<T>(value: unknown, keep: (v: unknown) => v is T): Record<string, T> {
  const out: Record<string, T> = {};
  if (!isRec(value)) return out;
  for (const [key, entry] of Object.entries(value)) if (keep(entry)) out[key] = entry;
  return out;
}

const isScene = (v: unknown): v is Extras['scenes'][string] => isRec(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The five collections of the extras with anything of the wrong type replaced by an empty (or default) one. */
export function cleanCollections(stored: Record<string, unknown>, fallback: Extras): Pick<Extras, 'scenes' | 'lessons' | 'badges' | 'dragonCounts' | 'attempts'> {
  const counts = Array.isArray(stored.dragonCounts) ? stored.dragonCounts.map((n) => (isCount(n) ? n : 0)) : fallback.dragonCounts;
  return {
    scenes: onlyWhere(stored.scenes, isScene),
    lessons: Array.isArray(stored.lessons) ? stored.lessons.filter(isText) : [],
    badges: onlyWhere(stored.badges, isText),
    dragonCounts: counts,
    attempts: onlyWhere(stored.attempts, isCount),
  };
}
