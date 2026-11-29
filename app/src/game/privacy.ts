// The two privacy switches of Friends Live: "Show friends when I'm online" (off until the player turns it
// on) and "Let friends challenge me" (on). The server owns both (PUT /device/privacy, read back by GET /device);
// extras.prefs keeps a copy so the switches can be drawn at once. They are not among the settings that progress
// sync carries (progressSync.ts).
//
// A change is optimistic: the copy changes first, the route is called, and the copy becomes whatever the server
// answered. When the route fails the copy goes back and the player is told.
import { t } from '../brand/strings';
import { showToast } from '../brand/ui';
import type { Privacy, PrivacyChange } from '../platform/apiTypes';
import type { Extras } from '../platform/saveTypes';
import type { GameStore } from './store/types';

export type PrivacyKey = keyof Privacy;

export interface PrivacyDeps {
  /** True when this device is registered. A device that is not has nothing stored on the server to read. */
  hasCreds(): boolean;
  /** Registers this device first when it has no online identity yet. */
  ensureIdentity(): Promise<unknown>;
  /** GET /device. The two fields are missing on a server older than the switches. */
  get(): Promise<Partial<Privacy>>;
  /** PUT /device/privacy: answers the stored values after the change. */
  set(change: PrivacyChange): Promise<Privacy>;
}

/** The switches as they are drawn: online status off and challenges on until something else is known. */
export const privacyOf = (extras: Extras): Privacy => ({ showOnline: extras.prefs.showOnline === true, allowChallenges: extras.prefs.allowChallenges !== false });

const cache = (store: GameStore, patch: Partial<Privacy>): void => store.updateExtras((e) => ({ ...e, prefs: { ...e.prefs, ...patch } }));

/** Per store: the changes still on their way (so they are sent in order) and how many were ever made. */
const pending = new WeakMap<GameStore, { queue: Promise<unknown>; changes: number }>();
function stateOf(store: GameStore): { queue: Promise<unknown>; changes: number } {
  let state = pending.get(store);
  if (!state) pending.set(store, (state = { queue: Promise.resolve(), changes: 0 }));
  return state;
}

/** Flips one switch. True when the server stored it. */
export function setPrivacy(store: GameStore, deps: PrivacyDeps, key: PrivacyKey, value: boolean, say: (text: string) => void = showToast): Promise<boolean> {
  const state = stateOf(store);
  const before = privacyOf(store.extras.peek())[key];
  cache(store, { [key]: value });
  state.changes += 1;
  const mine = state.changes;
  const job = state.queue.then(async () => {
    try {
      await deps.ensureIdentity();
      const stored = await deps.set({ [key]: value } as PrivacyChange);
      // A newer tap is still on its way: its own answer will say what is stored.
      if (state.changes === mine) cache(store, { showOnline: stored.showOnline === true, allowChallenges: stored.allowChallenges !== false });
      return true;
    } catch {
      if (privacyOf(store.extras.peek())[key] === value) cache(store, { [key]: before }); // unless a newer tap changed it again
      say(t('privacy.failed'));
      return false;
    }
  });
  state.queue = job;
  return job;
}

/** Reads the stored switches when a screen shows them, so a change made on another device is seen here. */
export async function refreshPrivacy(store: GameStore, deps: PrivacyDeps): Promise<void> {
  if (!deps.hasCreds()) return;
  const state = stateOf(store);
  const seen = state.changes;
  try {
    const stored = await deps.get();
    if (state.changes !== seen) return; // the player flipped a switch meanwhile: that is the newer truth
    const patch: Partial<Privacy> = {};
    if (typeof stored.showOnline === 'boolean') patch.showOnline = stored.showOnline;
    if (typeof stored.allowChallenges === 'boolean') patch.allowChallenges = stored.allowChallenges;
    const now = store.extras.peek().prefs;
    if (Object.entries(patch).some(([k, v]) => now[k as PrivacyKey] !== v)) cache(store, patch);
  } catch {
    /* the copy stays as it is; the switches still work */
  }
}
