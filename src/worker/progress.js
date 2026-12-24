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
  const stored = parseProgress(row && row.progress);
  return json({
    progress: stored ? normalizeProgress(stored) : null,
    updatedAt: (row && row.progress_updated_at) || 0,
  }, 200, request);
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

  const row = await env.DB.prepare('select progress from players where id = ?')
    .bind(auth.device.player_id).first();
  const stored = parseProgress(row && row.progress);

  const sync = stored && stored._sync && typeof stored._sync === 'object' ? stored._sync : {};
  const delta = capLevels(normalizeProgress(incoming));
  alignLinkedMark(delta, stored);
  const storedStats = normalizeProgress(stored || {}).stats;
  if (parsed.body.delta === true) applySyncSeq(sync, auth.device.id, parsed.body.seq, delta);
  else gainFromTotals(storedStats, delta);
  dropImplausibleGain(storedStats, delta);

  const merged = mergeProgress(stored, delta, { reset: true });
  merged.updatedAt = now;
  const text = JSON.stringify({ ...merged, _sync: sync, ...(stored && stored._linked ? { _linked: stored._linked } : {}) });
  if (text.length > MAX_STORED_BYTES) return jsonError('progress_too_large', 413, request);
  await env.DB.prepare('update players set progress = ?, progress_updated_at = ? where id = ?')
    .bind(text, now, auth.device.player_id).run();
  return json({ progress: merged, updatedAt: now }, 200, request);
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
  const row = await env.DB.prepare('select progress from players where id = ?')
    .bind(auth.device.player_id).first();
  const before = normalizeProgress(parseProgress(row && row.progress) || {});
  // The pictures, lessons, badges and dragon counts go with the progress; the two layout preferences stay, like the settings.
  const emptied = normalizeProgress({ c: before.c, r: now, settings: before.settings, settingsUpdatedAt: before.settingsUpdatedAt, updatedAt: now, extras: before.extras ? clearedExtras(before.extras) : undefined });
  await env.DB.prepare('update players set progress = ?, progress_updated_at = ? where id = ?')
    .bind(JSON.stringify(emptied), now, auth.device.player_id).run();
  return json({ reset: true, updatedAt: now, r: now }, 200, request);
}
