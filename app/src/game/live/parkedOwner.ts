// Who owns the parked game when the app is open in two tabs. The parked key is one slot.
// Where the browser has Web Locks, the owner holds the lock `sd-parked` for as long as its match lasts; the browser
// frees it when the tab closes, so a key with a free lock is an orphan that the next tab may restore.
// Where it has none, the tab id and a heartbeat time inside the snapshot decide: another tab's key is left alone
// until its heartbeat has been silent for OWNER_STALE_MS.
export const PARKED_LOCK = 'sd-parked';
export const HEARTBEAT_MS = 30_000;
/** Three missed heartbeats. A hidden tab's timers can be slowed to one a minute, so one missed beat proves nothing. */
export const OWNER_STALE_MS = 90_000;
export const TAB_KEY = 'sd-tab-id';

/** The part of navigator.locks that is used. */
export interface LockManagerLike {
  request(name: string, options: { ifAvailable: true }, callback: (lock: unknown) => unknown): Promise<unknown>;
}

export interface Claim {
  /** Gives the slot up (the match is over, or the tab is going away). */
  release(): void;
  /** True when the owner must keep the heartbeat in the snapshot fresh (no Web Locks). */
  heartbeat: boolean;
}

export interface Owner {
  tabId: string;
  /**
   * Tries to become the owner of the slot. `stored` is who the snapshot now in the slot says it belongs to (null
   * when the slot is empty or unreadable). Resolves with null when another tab owns it.
   */
  claim(stored: { tabId: string; heartbeatAt: number } | null, now: number): Promise<Claim | null>;
}

/** Asks for the lock without waiting. Resolves with the function that frees it, or null when it is taken. */
function tryLock(locks: LockManagerLike): Promise<(() => void) | null> {
  return new Promise((resolve) => {
    const request = locks.request(PARKED_LOCK, { ifAvailable: true }, (lock) => {
      if (lock === null) {
        resolve(null);
        return undefined;
      }
      return new Promise<void>((free) => resolve(free)); // the lock is held until `free` is called
    });
    request.catch(() => resolve(null));
  });
}

/** How long a tab waits for a lock that can only be held by its own page from before a reload. */
export const OWN_LOCK_WAIT_MS = 1500;
const OWN_LOCK_RETRY_MS = 150;
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * The lock, tried once; and, when the snapshot is this tab's own (the page was reloaded during its match), tried
 * again for a short while: the page that held it is being torn down and the browser frees its lock a moment later.
 */
async function lockFor(locks: LockManagerLike, mine: boolean): Promise<(() => void) | null> {
  let free = await tryLock(locks);
  for (let waited = 0; !free && mine && waited < OWN_LOCK_WAIT_MS; waited += OWN_LOCK_RETRY_MS) {
    await pause(OWN_LOCK_RETRY_MS);
    free = await tryLock(locks);
  }
  return free;
}

export function createOwner(o: { tabId: string; locks: LockManagerLike | null }): Owner {
  const { tabId, locks } = o;
  return {
    tabId,
    async claim(stored, now) {
      if (locks) {
        const free = await lockFor(locks, stored?.tabId === tabId);
        return free ? { release: free, heartbeat: false } : null;
      }
      const alive = stored !== null && stored.tabId !== tabId && now - stored.heartbeatAt < OWNER_STALE_MS;
      return alive ? null : { release: () => undefined, heartbeat: true };
    },
  };
}

/** An owner that is only made when it is first needed, so a launch with nothing parked reads and writes no tab id. */
export function lazyOwner(make: () => Owner): Owner {
  let made: Owner | null = null;
  const get = (): Owner => (made ??= make());
  return {
    get tabId() {
      return get().tabId;
    },
    claim: (stored, now) => get().claim(stored, now),
  };
}

/** A UUID, or a random id of the same use where crypto.randomUUID is missing (a page that is not secure). */
export function randomId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** This tab's id: kept in sessionStorage so a reload of the same tab is still the same owner. 'native' in the apps (one window). */
export function tabIdentity(native: boolean): string {
  if (native) return 'native';
  try {
    const stored = sessionStorage.getItem(TAB_KEY);
    if (stored) return stored;
    const id = randomId();
    sessionStorage.setItem(TAB_KEY, id);
    return id;
  } catch {
    return randomId();
  }
}

/** navigator.locks, or null where the browser has none (it needs a secure page). */
export function browserLocks(): LockManagerLike | null {
  const nav = typeof navigator === 'undefined' ? null : (navigator as { locks?: LockManagerLike });
  return nav?.locks && typeof nav.locks.request === 'function' ? nav.locks : null;
}
