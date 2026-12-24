// Campaign-progress sync.
//
//   GET    /api/v1/progress        → { progress|null, updatedAt }
//   PUT    /api/v1/progress {progress} → { progress, updatedAt }
//   DELETE /api/v1/progress        → { reset:true, updatedAt, r }  (clears the whole player's copy)
//
// The server is a dumb-but-correct store: it merges the incoming blob into the
// player's stored blob with the SAME rules the client uses (`src/shared/progress.js`),
// so a device that has been offline simply catches up on reconnect and nothing is
// lost. Stats arrive as a gain from the new client (marked `delta: true`) and as whole
// totals from older builds; see `gainFromTotals` below.

import { json, jsonError, nowMs, readJson } from './util.js';
import { requireDevice } from './auth.js';
import { alignLinkedMark } from './progressMarks.js';
import { guardIncoming, guardStored } from './progress-guard.js';
import { nextStamp, readCopy, writeCopy } from './progress-cas.js';
import { clearedExtras, COUNT_LEN, mergeProgress, normalizeProgress, STAT_SUM_KEYS } from '../shared/progress.js';

// A synced campaign carries one small entry per completed level (about 30 bytes each),
// so the default 8 KB body cap in readJson() would be passed after roughly 270 levels
// and every later sync would fail with 413. The cap for this route covers the whole
// range of levels the server stores; entries above MAX_SYNC_LEVEL are dropped.
export const MAX_SYNC_LEVEL = 10000;
const PROGRESS_BODY_LIMIT = 512 * 1024;
// No level takes eleven days, and an unbounded time would let one entry grow without limit. A stored copy over this size is
// refused (10,000 real levels come to about 430 KB with times of this size, so a real player stays well below it).
export const MAX_LEVEL_SECONDS = 1_000_000;
export const MAX_STORED_BYTES = 400 * 1024;

function capLevels(progress) {
  for (const key of Object.keys(progress.levels)) {
    const entry = progress.levels[key];
    if (Number(key) > MAX_SYNC_LEVEL) delete progress.levels[key];
    else if (entry.seconds != null && entry.seconds > MAX_LEVEL_SECONDS) entry.seconds = MAX_LEVEL_SECONDS;
  }
  return progress;
}

// ---- Stats are sent as a delta, so a repeated request must not be added twice ----
//
// A device sends "games, flames, time and dragons gained since my last sync". If the server
// applies that but the reply never arrives (a timeout, the app closed), the device sends the
// same gain again, and adding it again would double the player's stats.
//
// Each sync therefore carries `seq`: how many replies this device has applied. The stored
// copy remembers, per device, the last `seq` it saw and the gain it added for it (`_sync`,
// kept in the stored JSON only and never sent to clients). A request with the same `seq`
// is a repeat: only what it has gained beyond the remembered amount is added. A request
// with no `seq` (an older build) is added as it is.
const MAX_SYNC_DEVICES = 24;

function applySyncSeq(sync, deviceId, seq, incoming) {
  if (!Number.isInteger(seq) || seq < 0) return;
  const last = sync[deviceId];
  if (last && last.seq === seq && last.delta) {
    for (const key of STAT_SUM_KEYS) {
      const already = Number(last.delta[key]) || 0;
      const now = incoming.stats[key];
      incoming.stats[key] = Math.max(0, now - already);
      last.delta[key] = Math.max(already, now);
    }
    // The dragon counts of the optional extras are gains too, and are counted once the same way.
    if (incoming.extras) {
      const seen = Array.isArray(last.delta.counts) ? last.delta.counts : Array(COUNT_LEN).fill(0);
      const sent = incoming.extras.counts;
      incoming.extras.counts = sent.map((now, i) => Math.max(0, now - (Number(seen[i]) || 0)));
      last.delta.counts = sent.map((now, i) => Math.max(Number(seen[i]) || 0, now));
    }
    return;
  }
  if (!last && Object.keys(sync).length >= MAX_SYNC_DEVICES) {
    for (const key of Object.keys(sync)) delete sync[key];
  }
  const delta = {};
  for (const key of STAT_SUM_KEYS) delta[key] = incoming.stats[key];
  if (incoming.extras) delta.counts = [...incoming.extras.counts];
  sync[deviceId] = { seq, delta };
}

// ---- Old builds send their whole totals, not the gain ----
//
// A current client marks its request `delta: true`: its stats are the gain since its last reply. Older builds send
// their full totals on each sync, and adding those totals again would double the player's stats on every sync,
// without limit. A request without the mark is therefore read as totals: only what it has beyond the stored totals
// is added.
function gainFromTotals(storedStats, incoming) {
  for (const key of STAT_SUM_KEYS) incoming.stats[key] = Math.max(0, incoming.stats[key] - storedStats[key]);
}

// A gain no real play explains is dropped whole: a device whose own totals were already inflated would otherwise put
// them back. The reply then carries the stored totals, which that device adopts. A player with nothing stored yet may
// bring a whole offline history, so the first sync has a much wider limit.
const GAIN_LIMIT = { games: 200, stars: 600, wins: 1800, totalTime: 720000 };
const FIRST_SYNC_LIMIT = { games: 5000, stars: 15000, wins: 45000, totalTime: 18000000 };

function dropImplausibleGain(storedStats, incoming) {
  const limit = storedStats.games > 0 ? GAIN_LIMIT : FIRST_SYNC_LIMIT;
  // A dragon cannot have been placed more often than a game is won (each win places one of each, so the same limit).
  if (incoming.extras && incoming.extras.counts.some((n) => n > limit.wins)) incoming.extras.counts = Array(COUNT_LEN).fill(0);
  if (!STAT_SUM_KEYS.some((key) => incoming.stats[key] > limit[key])) return;
  for (const key of STAT_SUM_KEYS) incoming.stats[key] = 0;
}

function parseProgress(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// GET /api/v1/progress
export async function getProgressRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  const row = await env.DB.prepare('select progress, progress_updated_at from players where id = ?')
    .bind(auth.device.player_id).first();
  const stored = guardStored(parseProgress(row && row.progress), now, row && row.progress_updated_at);
  return json({
    progress: stored ? normalizeProgress(stored) : null,
    updatedAt: (row && row.progress_updated_at) || 0,
  }, 200, request);
}

// Two requests of one player can overlap (two devices, or a retry racing the original). Each reads the stored copy,
// merges, and writes, so the second write could replace the first with a copy that lacks it. The write therefore
// says which copy it was made from (its `progress_updated_at` and length in characters): if the row changed meanwhile, nothing is
// written, the stored copy is read again and the same request is merged into it. After SAVE_ATTEMPTS misses the
// answer is 409 `conflict`, and the app's sync scheduler sends the same request again a few seconds later.
const SAVE_ATTEMPTS = 4;

// One try: null when the row changed under us (try again), else the response to give.
async function trySave(request, env, device, body, now) {
  const row = await readCopy(env, device.player_id);
  const stored = guardStored(parseProgress(row && row.progress), now, row && row.progress_updated_at);

  const sync = stored && stored._sync && typeof stored._sync === 'object' ? stored._sync : {};
  const delta = capLevels(normalizeProgress(body.progress));
  alignLinkedMark(delta, stored);
  const storedStats = normalizeProgress(stored || {}).stats;
  if (body.delta === true) applySyncSeq(sync, device.id, body.seq, delta);
  else gainFromTotals(storedStats, delta);
  dropImplausibleGain(storedStats, delta);

  // Strictly later than the copy being replaced, so "the row is still the one I read" cannot hold by accident.
  const at = nextStamp(now, row && row.progress_updated_at);
  const merged = mergeProgress(stored, delta, { reset: true });
  merged.updatedAt = at;
  const text = JSON.stringify({ ...merged, _sync: sync, ...(stored && stored._linked ? { _linked: stored._linked } : {}) });
  if (text.length > MAX_STORED_BYTES) return jsonError('progress_too_large', 413, request);
  if (!(await writeCopy(env, device.player_id, row, text, at))) return null;
  return json({ progress: merged, updatedAt: at }, 200, request);
}

// PUT /api/v1/progress { progress }
export async function putProgressRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;

  const parsed = await readJson(request, PROGRESS_BODY_LIMIT);
  if (parsed.error) return parsed.error;
  const incoming = parsed.body ? parsed.body.progress : null;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    return jsonError('bad_progress', 400, request);
  }
  guardIncoming(incoming, now); // once: normalizeProgress copies, so a retry sees the same clean body
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
    const answer = await trySave(request, env, auth.device, parsed.body, now);
    if (answer) return answer;
  }
  return jsonError('conflict', 409, request);
}

// DELETE /api/v1/progress — reset the whole PLAYER's synced campaign progress,
// i.e. for every linked device. The client resets its LOCAL progress
// too; clearing the server copy here stops a later sync from restoring the old
// totals (the merge only ever raises unlocks / adds stats).
export async function deleteProgressRoute(request, env, now = nowMs(env)) {
  const auth = await requireDevice(request, env, now);
  if (auth.response) return auth.response;
  // The emptied copy keeps a reset mark `r` (and the settings). A device that has not
  // heard of this reset sends an older mark with its next sync, and the merge then
  // drops what it sends instead of putting the old progress back (src/shared/progress.js).
  // Like a save, the write is conditional on the copy it was made from (a save that lands in between is not erased by a
  // reset built from the older copy); it reads again and retries, then answers 409 `conflict`.
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
    const row = await readCopy(env, auth.device.player_id);
    const before = normalizeProgress(guardStored(parseProgress(row && row.progress), now) || {});
    // The pictures, lessons, badges and dragon counts go with the progress; the two layout preferences stay, like the settings.
    const emptied = normalizeProgress({ c: before.c, r: now, settings: before.settings, settingsUpdatedAt: before.settingsUpdatedAt, updatedAt: now, extras: before.extras ? clearedExtras(before.extras) : undefined });
    const at = nextStamp(now, row && row.progress_updated_at);
    if (await writeCopy(env, auth.device.player_id, row, JSON.stringify(emptied), at)) return json({ reset: true, updatedAt: at, r: now }, 200, request);
  }
  return jsonError('conflict', 409, request);
}
