// The one storage slot of the parked game, and the two keys its text is moved to when it is not restored:
// -corrupt for text that cannot be read, -stale for a game that was older than the normal save.
import { PARKED_CORRUPT_KEY, PARKED_KEY, PARKED_STALE_KEY, readBacking, removeChecked, setChecked } from '../../platform/storage';

/** The one slot the snapshot lives in. Every call goes to the device's storage itself, never to a memory copy. */
export interface ParkedSlot {
  read(): Promise<string | null>;
  /** False when the value did not get stored. May also throw (a full disk). */
  write(text: string): Promise<boolean>;
  /** False when the key is still there. */
  remove(): Promise<boolean>;
  /** Moves unreadable text out of the slot, keeping it for recovery. */
  setAside(text: string): Promise<boolean>;
  /** Moves a readable game that must not be restored (the normal save is newer) out of the slot, keeping it. */
  setStale(text: string): Promise<boolean>;
}

export const realSlot: ParkedSlot = {
  read: () => readBacking(PARKED_KEY),
  write: (text) => setChecked(PARKED_KEY, text),
  remove: () => removeChecked(PARKED_KEY),
  async setAside(text) {
    // An earlier copy is never overwritten (the same rule as the other -corrupt keys).
    if ((await readBacking(PARKED_CORRUPT_KEY)) === null && !(await setChecked(PARKED_CORRUPT_KEY, text))) return false;
    return removeChecked(PARKED_KEY);
  },
  async setStale(text) {
    // One copy, the latest: it is kept only so a report of a lost game can be looked into.
    if (!(await setChecked(PARKED_STALE_KEY, text))) return false;
    return removeChecked(PARKED_KEY);
  },
};
