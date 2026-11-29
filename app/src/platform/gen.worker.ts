// Runs puzzle generation off the main thread. A level past 1000 searches up to 32 attempts for a board
// that logic can solve, which can take a second on a 9x9 board; the page must never freeze for that.
// Messages: { id, level, attempt? } in; { id, puzzle, attempt } or { id, error } out.
import { fairAttemptFor, levelPuzzleAttempt } from '../core/levels';
import type { Puzzle } from '../core/puzzle';

export interface GenRequest {
  id: number;
  level: number;
  /** A known attempt (from the saved extras): the search is skipped. */
  attempt?: number;
}

export interface GenResponse {
  id: number;
  puzzle?: Puzzle;
  attempt?: number;
  error?: string;
}

/** The work of one request; exported so the same code runs in the worker and in tests. */
export function handleGenRequest(req: GenRequest): GenResponse {
  try {
    const attempt = req.attempt ?? fairAttemptFor(req.level);
    return { id: req.id, puzzle: levelPuzzleAttempt(req.level, attempt), attempt };
  } catch (error) {
    return { id: req.id, error: error instanceof Error ? error.message : String(error) };
  }
}

const scope = self as unknown as { postMessage(message: unknown): void; onmessage: ((e: MessageEvent<GenRequest>) => void) | null };
if (typeof (globalThis as { importScripts?: unknown }).importScripts === 'function') {
  scope.onmessage = (e) => scope.postMessage(handleGenRequest(e.data));
}
