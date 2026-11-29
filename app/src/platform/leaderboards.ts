// Game Center leaderboards. Native iOS only; a no-op everywhere else.
//   submitScore(id, score)   validates, queues, then sends through the native GameServices plugin
//   showLeaderboards(id?)    opens Apple's Game Center sheet
//   a small pending queue kept in localStorage (key stinky-leaderboards-v1), so an offline, signed-out or
//   failed submit is retried on the next launch, when Game Center becomes available, or when the app resumes.
// Rules: never block gameplay, never throw (every export resolves), do nothing on the plain web app, on Android, or
// until the player has signed in on this device (the opt-in flag).
import {
  BOARDS, MAX_AGE_MS, MAX_TRIES, SEND_TIMEOUT_MS, STORAGE_KEY, WAIT_REASONS, emptyState, isBetter, mergePending, normalizeScore, parseState, toBoardUnits, utcDay,
  type Board, type Entry, type State,
} from './leaderboardBoards';

export * from './leaderboardBoards';

type Answer = { ok?: boolean; reason?: string; available?: boolean; signedIn?: boolean };
type PluginFn = (arg?: unknown) => unknown;
export type GameServicesPlugin = Partial<Record<'submitScore' | 'showLeaderboards' | 'isAvailable' | 'restoreSession', PluginFn>>;
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface LeaderboardEnv {
  plugin?: () => GameServicesPlugin | undefined;
  storage?: StorageLike | null;
  now?: () => number;
  sendTimeoutMs?: number;
  onResume?: (fn: () => void) => (() => void) | void;
}
export type SubmitStatus = 'sent' | 'queued' | 'skipped' | 'noop' | 'invalid';

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | { ok: false; reason: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<{ ok: false; reason: string }>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** Reading and writing the queue, and reaching the native plugin: everything that touches the outside. */
function makeIo(env: LeaderboardEnv) {
  const getPlugin =
    env.plugin ??
    ((): GameServicesPlugin | undefined => {
      const cap = (globalThis as { Capacitor?: { Plugins?: Record<string, GameServicesPlugin> } }).Capacitor;
      return cap && cap.Plugins ? cap.Plugins.GameServices : undefined;
    });
  const store = (): StorageLike | null => {
    if (env.storage !== undefined) return env.storage;
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  };
  return {
    getPlugin,
    now: env.now ?? ((): number => Date.now()),
    load(): State {
      try {
        const text = store()?.getItem(STORAGE_KEY);
        return text ? parseState(text) : emptyState();
      } catch {
        return emptyState();
      }
    },
    save(state: State): void {
      try {
        store()?.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch {
        /* storage full or blocked: the queue is a convenience */
      }
    },
    clear(): void {
      try {
        store()?.removeItem(STORAGE_KEY);
      } catch {
        /* ignore */
      }
    },
    /** The plugin only exists inside the native app, and only the iOS build has submitScore. */
    boardPlugin(method: keyof GameServicesPlugin): GameServicesPlugin | null {
      try {
        const p = getPlugin();
        return p && typeof p[method] === 'function' ? p : null;
      } catch {
        return null;
      }
    },
    async call(p: GameServicesPlugin, method: keyof GameServicesPlugin, arg?: unknown): Promise<Answer> {
      try {
        const fn = p[method] as PluginFn;
        const result = await withTimeout(Promise.resolve(arg === undefined ? fn.call(p) : fn.call(p, arg)), env.sendTimeoutMs ?? SEND_TIMEOUT_MS);
        return result && typeof result === 'object' ? (result as Answer) : { ok: false, reason: 'unavailable' };
      } catch {
        return { ok: false, reason: 'error' };
      }
    },
  };
}
type Io = ReturnType<typeof makeIo>;

/** One operation at a time, so two quick wins cannot interleave their reads and writes of the queue. */
function makeSerial(): <T>(fn: () => Promise<T>) => Promise<T> {
  let chain: Promise<unknown> = Promise.resolve();
  return (fn) => {
    const run = chain.then(fn, fn);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
}

/** Sends the queue: drops what is stale, then submits in order until the plugin says "not now". */
function makeFlush(io: Io): () => Promise<{ sent: number; pending: number }> {
  return async () => {
    const state = io.load();
    const p = io.boardPlugin('submitScore');
    if (!p || !state.optIn) return { sent: 0, pending: Object.keys(state.pending).length };
    const t = io.now();
    const today = utcDay(t);
    let sent = 0;
    for (const id of Object.keys(state.pending)) {
      const e = state.pending[id] as Entry;
      if (((BOARDS[id] as Board).recurring && e.day !== today) || t - e.at > MAX_AGE_MS || e.tries >= MAX_TRIES) delete state.pending[id];
    }
    for (const id of Object.keys(state.pending)) {
      const e = state.pending[id] as Entry;
      const res = await io.call(p, 'submitScore', { id, score: e.score });
      if (res.ok === true) {
        state.sent[id] = { score: e.score, day: e.day };
        delete state.pending[id];
        sent += 1;
      } else if (WAIT_REASONS.has(res.reason ?? '')) {
        break; // not signed in or not available: everything else would fail the same way
      } else if (++e.tries >= MAX_TRIES) delete state.pending[id];
    }
    io.save(state);
    return { sent, pending: Object.keys(state.pending).length };
  };
}

type Serial = ReturnType<typeof makeSerial>;
type Flush = ReturnType<typeof makeFlush>;

/** Queues a score and tries to send it. `opts.day` is the UTC date it was earned on (only the daily board uses it). */
function makeSubmit(io: Io, serial: Serial, flush: Flush) {
  return (id: string, score: unknown, opts: { day?: string } = {}): Promise<{ status: SubmitStatus }> =>
    serial(async (): Promise<{ status: SubmitStatus }> => {
      const board = BOARDS[id];
      if (!board) return { status: 'invalid' };
      const value = normalizeScore(id, toBoardUnits(id, score));
      if (value === null) return { status: 'invalid' };
      if (!io.boardPlugin('submitScore')) return { status: 'noop' }; // plain web app, or Android
      const state = io.load();
      if (!state.optIn) return { status: 'noop' };
      const t = io.now();
      const day = board.recurring ? (typeof opts.day === 'string' && opts.day ? opts.day : utcDay(t)) : '';
      const done = state.sent[id];
      if (done && (!board.recurring || done.day === day) && !isBetter(id, value, done.score)) return { status: 'skipped' };
      state.pending = mergePending(state.pending, id, { score: value, day, at: t, tries: 0 });
      io.save(state);
      const result = await flush();
      return { status: io.load().pending[id] ? 'queued' : result.sent ? 'sent' : 'skipped' };
    }).catch(() => ({ status: 'queued' as const }));
}

/** Sign-in state, the Game Center sheet, and the resume retry. */
function makeSession(io: Io, serial: Serial, flush: Flush, env: LeaderboardEnv) {
  const enabled = (): boolean => Boolean(io.boardPlugin('submitScore') && io.boardPlugin('showLeaderboards') && io.load().optIn);
  /** Quietly re-establishes the Game Center session after a launch (no sign-in sheet), then retries the queue. */
  const restore = (): Promise<boolean> =>
    serial(async () => {
      if (!enabled()) return false;
      const p = io.getPlugin() as GameServicesPlugin;
      let signedIn = false;
      if (typeof p.isAvailable === 'function') {
        const st = await io.call(p, 'isAvailable');
        signedIn = st.available === true && st.signedIn === true;
      }
      if (!signedIn && typeof p.restoreSession === 'function') signedIn = (await io.call(p, 'restoreSession')).signedIn === true;
      if (signedIn) await flush();
      return signedIn;
    }).catch(() => false);
  return {
    enabled,
    restore,
    /** Opens the Game Center sheet (a single board when `id` is given). */
    showLeaderboards: (id?: string): Promise<{ ok: boolean; reason?: string }> =>
      serial(async () => {
        const p = io.boardPlugin('showLeaderboards');
        if (!p) return { ok: false, reason: 'web' };
        if (!io.load().optIn) return { ok: false, reason: 'not_signed_in' };
        const res = await io.call(p, 'showLeaderboards', id && BOARDS[id] ? { id } : {});
        return { ok: res.ok === true, reason: res.ok === true ? undefined : res.reason || 'error' };
      }).catch(() => ({ ok: false, reason: 'error' })),
    /** Called after an explicit, successful Game Center sign-in. */
    markOptIn(): void {
      const state = io.load();
      state.optIn = true;
      io.save(state);
    },
    /** Wires the resume retry. Safe to call once at boot; returns an unsubscribe function. */
    init(onResume: LeaderboardEnv['onResume'] = env.onResume): () => void {
      let off = (): void => undefined;
      try {
        const unsub = typeof onResume === 'function' ? onResume(() => void (enabled() && restore())) : undefined;
        if (typeof unsub === 'function') off = unsub;
      } catch {
        /* ignore */
      }
      return off;
    },
  };
}

/** Builds a leaderboards instance. `env` is injectable for tests. */
export function createLeaderboards(env: LeaderboardEnv = {}) {
  const io = makeIo(env);
  const serial = makeSerial();
  const flush = makeFlush(io);
  return {
    submitScore: makeSubmit(io, serial, flush),
    flushPending: (): Promise<{ sent: number; pending: number }> => serial(flush).catch(() => ({ sent: 0, pending: 0 })),
    /** Forgets everything stored here (used by Delete my data). */
    clearAll: (): void => io.clear(),
    ...makeSession(io, serial, flush, env),
  };
}

export type Leaderboards = ReturnType<typeof createLeaderboards>;
export const lb: Leaderboards = createLeaderboards();
