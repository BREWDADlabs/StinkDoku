// Loading and saving the device data. Rules that keep players' progress safe:
//  (a) nothing is written until storage.init() has finished loading;
//  (b) a stored value that fails to parse is copied to `<key>-corrupt` and never rewritten at load time;
//      the game starts fresh in memory without throwing;
//  (c) a non-empty device credential is never replaced unless the server said `bad_auth`;
//  (d) web uses the raw localStorage keys and native uses Preferences (the storage adapter does this);
//  (e) syncedStats and race[date] are never dropped by a write (except an explicit progress reset);
//  and: unknown fields are kept, and a save written by the old client (test/legacy) is copied once to
//  `stinky-dragons-v2-backup` before this client's first write to it.
import { CAMPAIGN_VERSION, resetOldCampaign } from '../core/progress';
import {
  BACKUP_KEY,
  DEVICE_KEY,
  EXTRAS_KEY,
  SAVE_KEY,
  SETTINGS_KEY,
  corruptKey,
  defaultExtras,
  defaultSave,
  defaultSettings,
  type DeviceCreds,
  type Extras,
  type SaveV2,
  type Settings,
} from './saveTypes';
import { mergeStale } from './saveMerge';
import { storage } from './storage';

export * from './saveTypes';
export { CAMPAIGN_VERSION };

type Rec = Record<string, unknown>;
const isRec = (x: unknown): x is Rec => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Reads a stored JSON object. Absent or null -> undefined. Unreadable -> backed up under -corrupt, then undefined. */
function readObject(key: string): Rec | undefined {
  const raw = storage.get(key);
  if (raw === null || raw === undefined || raw === '') return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null) return undefined;
    if (isRec(value)) return value;
  } catch {
    /* fall through to the backup */
  }
  keepCorruptCopy(key, raw);
  return undefined;
}

/** Keeps the unreadable text under `<key>-corrupt` (never overwriting an earlier copy). The original stays. */
function keepCorruptCopy(key: string, raw: string): void {
  if (!storage.isReady()) return;
  if (storage.get(corruptKey(key)) === null) storage.set(corruptKey(key), raw);
}

const canWrite = (): boolean => storage.isReady();
/** The stored save text as this tab last read or wrote it: if the stored text differs, another tab has written. */
let known: string | null = null;

// ---- the campaign save ----------------------------------------------------------------------
export function loadSave(): SaveV2 {
  known = storage.get(SAVE_KEY);
  return { ...defaultSave(), ...(readObject(SAVE_KEY) ?? {}) } as SaveV2;
}

/** Before the first write ever, keeps one copy of the save as it was found (the old client may have written it). */
function backupOnce(): void {
  const original = storage.get(SAVE_KEY);
  if (original !== null && storage.get(BACKUP_KEY) === null) storage.set(BACKUP_KEY, original);
}

/** Never lets a write drop syncedStats or a race date that the stored save has. */
function guarded(next: SaveV2): SaveV2 {
  const stored = readObject(SAVE_KEY) as Partial<SaveV2> | undefined;
  if (!stored) return next;
  const out = { ...next };
  if (!out.syncedStats && stored.syncedStats) out.syncedStats = stored.syncedStats;
  if (stored.race && typeof stored.race === 'object') {
    out.race = { ...stored.race, ...(out.race ?? {}) };
  }
  return out;
}

/**
 * Writes the save. Returns false before storage has loaded, or when the device refused the write (it is full: the save
 * stays in memory, and the next write stores everything).
 * `reset: true` is for "Reset progress" and "Delete my data", which clear race history on purpose.
 */
export function writeSave(save: SaveV2, opts: { reset?: boolean } = {}): boolean {
  if (!canWrite()) return false;
  backupOnce();
  let next = opts.reset ? save : guarded(save);
  // Another tab on the same browser profile may have stored progress since this one last looked: never roll it back.
  const fresh = opts.reset ? null : storage.getFresh(SAVE_KEY);
  if (fresh && fresh !== known) {
    try {
      const other = JSON.parse(fresh) as unknown;
      if (isRec(other)) next = mergeStale(next, other as Partial<SaveV2>);
    } catch {
      /* unreadable: the normal write goes on, the damaged text is kept by the load path */
    }
  }
  const text = JSON.stringify(next);
  const ok = storage.set(SAVE_KEY, text);
  if (ok) known = text; // a refused write leaves the stored text as it was, and this tab's view of it
  return ok;
}

const isUnstamped = (save: SaveV2): boolean => save.campaignVersion === undefined || save.campaignVersion === null;

/** True when the extras file exists: only this app writes it (the old web client never did), so this app has run here before. */
function thisAppRanHere(): boolean {
  const extras = readObject(EXTRAS_KEY);
  return extras !== undefined && Object.keys(extras).length > 0;
}

/** Loads the save and applies the one-time campaign-version reset (the same rule as the old client). */
export function openSave(): SaveV2 {
  const save = loadSave();
  if (isUnstamped(save) && thisAppRanHere()) {
    // Reset progress and Delete my data in builds up to 1.0.3 wrote a save with no stamp. This app has run on this
    // device (the old web client never writes the extras), so it is such a save, not an old-campaign one: keep it.
    save.campaignVersion = CAMPAIGN_VERSION;
    writeSave(save);
  } else if (resetOldCampaign(save)) writeSave(save);
  return save;
}

// ---- settings -------------------------------------------------------------------------------
export function loadSettings(): Settings {
  const stored = readObject(SETTINGS_KEY) ?? {};
  const settings = { ...defaultSettings(), ...stored } as Settings & Rec;
  // `vibration` was renamed to `haptics`, and the boolean `dark` became a `theme`: an old save keeps its choice.
  if (stored.haptics === undefined && stored.vibration !== undefined) settings.haptics = Boolean(stored.vibration);
  if (stored.theme === undefined) settings.theme = stored.dark ? 'dark' : 'system';
  delete settings.vibration;
  delete settings.dark;
  return settings;
}

export function writeSettings(settings: Settings): boolean {
  if (!canWrite()) return false;
  return storage.set(SETTINGS_KEY, JSON.stringify(settings));
}

// ---- the online device credential -------------------------------------------------------------
/** The stored credential, or null when absent or unreadable. */
export function loadCreds(): DeviceCreds | null {
  const raw = storage.get(DEVICE_KEY);
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return isRec(value) ? (value as DeviceCreds) : null;
  } catch {
    keepCorruptCopy(DEVICE_KEY, raw);
    return null;
  }
}

/**
 * Saves the credential. A non-empty stored credential (any text, even unreadable) is only replaced by a
 * DIFFERENT device when the server said `bad_auth`; the same device (a new nickname, say) may update it.
 */
export function saveCreds(next: DeviceCreds, opts: { replaceBecause?: 'bad_auth' } = {}): boolean {
  if (!canWrite()) return false;
  const existing = storage.get(DEVICE_KEY);
  if (existing && existing.trim() !== '' && opts.replaceBecause !== 'bad_auth') {
    const current = loadCreds();
    if (!current || current.deviceId !== next.deviceId) return false;
  }
  storage.set(DEVICE_KEY, JSON.stringify(next));
  return true;
}

/** Removes the credential, only after `bad_auth` or an explicit Delete my data. */
export function clearCreds(reason: 'bad_auth' | 'delete-data'): boolean {
  if (!canWrite() || (reason !== 'bad_auth' && reason !== 'delete-data')) return false;
  storage.remove(DEVICE_KEY);
  return true;
}

// ---- this client's own data -------------------------------------------------------------------
export function loadExtras(): Extras {
  const stored = readObject(EXTRAS_KEY) ?? {};
  const base = defaultExtras();
  return { ...base, ...stored, prefs: { ...base.prefs, ...(isRec(stored.prefs) ? stored.prefs : {}) } } as Extras;
}

export function writeExtras(extras: Extras): boolean {
  if (!canWrite()) return false;
  return storage.set(EXTRAS_KEY, JSON.stringify(extras));
}
