// Worker-side checks on a progress blob, kept out of src/shared/progress.js (shared with the clients).
//
// guardIncoming runs on what a device sends, guardStored on what was saved earlier (read from a row, or one side of a
// link merge). Both change the object they are given and return it.

const STAMP_SLACK_MS = 60_000;

const isStamp = (value) => typeof value === 'number' && Number.isFinite(value);

// A "last write wins" stamp from a device clock set far ahead would block every later write of that setting. A
// device's stamp counts up to a minute ahead of the server's clock (ordinary skew), no more.
function clampStamps(blob, limit) {
  if (isStamp(blob.settingsUpdatedAt) && blob.settingsUpdatedAt > limit) blob.settingsUpdatedAt = limit;
  const extras = blob.extras;
  if (extras && typeof extras === 'object' && isStamp(extras.prefsUpdatedAt) && extras.prefsUpdatedAt > limit) {
    extras.prefsUpdatedAt = limit;
  }
}

// Ids that name something every object already has. src/shared/progress.js looks ids up on plain objects, where
// `scenes.toString` finds Object.prototype's function, so such an id would be invented or blanked on a merge.
// No real picture, lesson or badge is named like this; they are dropped before the shared code sees them.
export const PROTOTYPE_IDS = new Set([
  '__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty', 'toLocaleString', 'isPrototypeOf',
  'propertyIsEnumerable',
]);

function dropPrototypeIds(extras) {
  if (!extras || typeof extras !== 'object') return;
  for (const field of ['scenes', 'badges']) {
    const map = extras[field];
    if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
    for (const id of Object.keys(map)) if (PROTOTYPE_IDS.has(id)) delete map[id];
  }
  if (Array.isArray(extras.lessons)) extras.lessons = extras.lessons.filter((id) => !PROTOTYPE_IDS.has(id));
}

export function guardIncoming(progress, now) {
  if (!progress || typeof progress !== 'object') return progress;
  clampStamps(progress, now + STAMP_SLACK_MS);
  dropPrototypeIds(progress.extras);
  return progress;
}

// A saved copy was last written at its own `updatedAt`, so no stamp in it can be later than that. Rows saved before
// the incoming clamp existed may hold a stamp from the far future; reading them with this heals them on the next write.
// `fallbackUpdatedAt` (the row's progress_updated_at) stands in when the blob has no updatedAt.
export function guardStored(blob, now, fallbackUpdatedAt = 0) {
  if (!blob || typeof blob !== 'object') return blob;
  const written = isStamp(blob.updatedAt) && blob.updatedAt > 0 ? blob.updatedAt : fallbackUpdatedAt;
  clampStamps(blob, written > 0 ? written : now + STAMP_SLACK_MS);
  dropPrototypeIds(blob.extras);
  return blob;
}
