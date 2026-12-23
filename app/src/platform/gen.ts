// The puzzle source: asks the generator worker for a level's board, keeps the next level ready while the
// current one is played, and falls back to generating on the same thread when Workers are not available
// (or the worker fails). A level past 1000 reports the attempt it found so the caller can remember it.
import { fairAttemptFor, levelPuzzleAttempt, rememberAttempt } from '../core/levels';
import type { Puzzle } from '../core/puzzle';
import type { GenRequest, GenResponse } from './gen.worker';

export interface WorkerLike {
  postMessage(message: GenRequest): void;
  terminate(): void;
  onmessage: ((e: { data: GenResponse }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface PuzzleSourceOptions {
  /** Creates the worker, or returns null when Workers are not available. */
  makeWorker?: () => WorkerLike | null;
  /** Known attempts for levels past 1000 (from the saved extras). */
  knownAttempt?: (level: number) => number | undefined;
  /** Called with the attempt used for a level, so it can be saved. */
  onAttempt?: (level: number, attempt: number) => void;
}

export interface PuzzleSource {
  /** The board for a level, from the cache, the worker or the same thread. */
  puzzle(level: number): Promise<Puzzle>;
  /** The board now when it is ready or can be made at once (no worker); null when it must be awaited. */
  puzzleNow(level: number): Puzzle | null;
  /** Starts making the board for a level in the background. */
  prepare(level: number): void;
  /** True when a worker is in use. */
  readonly threaded: boolean;
  dispose(): void;
}

const KEEP = 4;
/** A worker that has not answered after this long (a stalled download, a frozen thread) is given up on. */
const STALL_MS = 5000;

function defaultWorker(): WorkerLike | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('./gen.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
  } catch {
    return null;
  }
}

interface Ctx {
  o: PuzzleSourceOptions;
  worker: WorkerLike | null;
  waiting: Map<number, { level: number; resolve: (p: Puzzle) => void }>;
  ready: Map<number, Puzzle>;
  pending: Map<number, Promise<Puzzle>>;
  nextId: number;
}

function remember(c: Ctx, level: number, puzzle: Puzzle): void {
  c.ready.set(level, puzzle);
  while (c.ready.size > KEEP) c.ready.delete(c.ready.keys().next().value as number);
}

function onSameThread(c: Ctx, level: number): Puzzle {
  const known = c.o.knownAttempt?.(level);
  if (known !== undefined) rememberAttempt(level, known);
  const attempt = known ?? fairAttemptFor(level);
  c.o.onAttempt?.(level, attempt);
  return levelPuzzleAttempt(level, attempt);
}

/** The worker failed: finish every waiting request on this thread and stop using it. */
function giveUp(c: Ctx): void {
  c.worker?.terminate();
  c.worker = null;
  for (const [id, job] of [...c.waiting]) {
    c.waiting.delete(id);
    job.resolve(onSameThread(c, job.level));
  }
}

function wire(c: Ctx, w: WorkerLike): void {
  w.onmessage = (e) => {
    const r = e.data;
    const job = c.waiting.get(r.id);
    if (!job) return;
    c.waiting.delete(r.id);
    if (r.puzzle) {
      if (r.attempt !== undefined) c.o.onAttempt?.(job.level, r.attempt);
      job.resolve(r.puzzle);
    } else job.resolve(onSameThread(c, job.level));
  };
  w.onerror = () => giveUp(c);
}

function puzzle(c: Ctx, level: number): Promise<Puzzle> {
  const hit = c.ready.get(level);
  if (hit) return Promise.resolve(hit);
  const inFlight = c.pending.get(level);
  if (inFlight) return inFlight;
  const done = new Promise<Puzzle>((resolve) => {
    if (!c.worker) return resolve(onSameThread(c, level));
    const id = c.nextId++;
    c.waiting.set(id, { level, resolve });
    setTimeout(() => {
      if (c.waiting.has(id)) giveUp(c);
    }, STALL_MS);
    c.worker.postMessage({ id, level, attempt: c.o.knownAttempt?.(level) });
  }).then((p) => {
    remember(c, level, p);
    c.pending.delete(level);
    return p;
  });
  c.pending.set(level, done);
  return done;
}

export function createPuzzleSource(o: PuzzleSourceOptions = {}): PuzzleSource {
  const c: Ctx = { o, worker: (o.makeWorker ?? defaultWorker)(), waiting: new Map(), ready: new Map(), pending: new Map(), nextId: 1 };
  if (c.worker) wire(c, c.worker);
  return {
    puzzle: (level) => puzzle(c, level),
    puzzleNow(level) {
      const hit = c.ready.get(level);
      if (hit) return hit;
      if (c.worker) return null;
      const made = onSameThread(c, level);
      remember(c, level, made);
      return made;
    },
    prepare(level) {
      if (!c.ready.has(level)) void puzzle(c, level);
    },
    get threaded() {
      return c.worker !== null;
    },
    dispose() {
      c.worker?.terminate();
      c.worker = null;
      c.waiting.clear();
    },
  };
}
