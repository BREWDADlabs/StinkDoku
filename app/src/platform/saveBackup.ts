// Android backup of the save. Android backs up an app's files to the player's Google account and restores them on a
// new phone or after a reinstall. The file Capacitor's Preferences use also holds the server credential, which must
// not be copied to another phone (two phones would then be the same server device), so that file is kept out of
// backups (android/app/src/main/res/xml). Instead, the app's own plugin keeps a copy of the save, without the
// credential, in a second file that is backed up, and the copy is read back when the phone starts with no save.
// iOS and the web do nothing here.
import { call, plugin, platform } from './nativeBridge';
import { SAVE_KEY } from './saveTypes';

/** Keys that are never copied: the server credential, the "this device is linked" flag and the API override. */
const NOT_COPIED = new Set(['stinky-dragons-device-v1', 'stinky-synced', 'stinky-identity-lost', 'stinky-api-base', 'stinky-dragons-epoch-v1']);

/** How long after the last change the copy is written, so a burst of saves writes once. */
export const BACKUP_DELAY_MS = 2000;

type BackupPlugin = {
  backupSave?: (options: { data: string }) => Promise<unknown>;
  restoreSave?: () => Promise<{ data?: unknown } | undefined>;
};

export interface SaveCopy {
  v: 1;
  keys: Record<string, string>;
}

const backupPlugin = (): BackupPlugin | null => {
  if (platform !== 'android') return null;
  const p = plugin<BackupPlugin>('GameServices');
  return p && typeof p.backupSave === 'function' && typeof p.restoreSave === 'function' ? p : null;
};

/** True for a key whose value goes into the copy. Unreadable leftovers ("-corrupt") are not copied either. */
export const isCopied = (key: string): boolean => !NOT_COPIED.has(key) && !key.endsWith('-corrupt');

/** The copy of `values`, without the keys that are never copied. */
export function makeCopy(values: Iterable<[string, string]>): SaveCopy {
  const keys: Record<string, string> = {};
  for (const [key, value] of values) if (isCopied(key)) keys[key] = value;
  return { v: 1, keys };
}

/**
 * The restored save without the old phone's sync baseline (`syncedStats`, `progressUpdatedAt`). The restored phone
 * registers as a new device, and a sync sends only the stats gained since that baseline, then takes the server's
 * totals: with the old baseline, a save of 100 games of which 95 were synced would become 5 games. With no baseline
 * the first sync sends the whole save, as after a lost identity (progressSync identityReset). Unreadable text is left
 * as it is (loading the save keeps it under "-corrupt").
 */
function withoutSyncBaseline(text: string): string {
  try {
    const save: unknown = JSON.parse(text);
    if (!save || typeof save !== 'object' || Array.isArray(save)) return text;
    const syncedStats = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
    return JSON.stringify({ ...save, syncedStats, progressUpdatedAt: 0 });
  } catch {
    return text;
  }
}

/** Reads the copy back (on a phone that starts with no save). Null when there is none or it cannot be read. */
export async function readCopy(): Promise<Record<string, string> | null> {
  const p = backupPlugin();
  if (!p || !p.restoreSave) return null;
  const answer = await call(() => p.restoreSave!());
  const text = answer && typeof (answer as { data?: unknown }).data === 'string' ? (answer as { data: string }).data : null;
  if (!text) return null;
  try {
    const copy = JSON.parse(text) as Partial<SaveCopy>;
    if (copy.v !== 1 || !copy.keys || typeof copy.keys !== 'object') return null;
    const keys: Record<string, string> = {};
    for (const [key, value] of Object.entries(copy.keys)) {
      if (isCopied(key) && typeof value === 'string') keys[key] = key === SAVE_KEY ? withoutSyncBaseline(value) : value;
    }
    return Object.keys(keys).length ? keys : null;
  } catch {
    return null;
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Writes the copy now, from `snapshot()`, and drops a write that was waiting ("Delete my data" uses this). */
export function writeCopyNow(snapshot: () => Iterable<[string, string]>): void {
  const p = backupPlugin();
  if (!p) return;
  if (timer) clearTimeout(timer);
  timer = null;
  void call(() => p.backupSave!({ data: JSON.stringify(makeCopy(snapshot())) }));
}

/** Writes the copy soon, from `snapshot()` at that moment. Several calls in a row write once. */
export function scheduleCopy(snapshot: () => Iterable<[string, string]>): void {
  const p = backupPlugin();
  if (!p) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void call(() => p.backupSave!({ data: JSON.stringify(makeCopy(snapshot())) }));
  }, BACKUP_DELAY_MS);
}
