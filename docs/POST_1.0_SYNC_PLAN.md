# After 1.0: syncing the rest of what a player keeps

Status: a plan only. Nothing here is in 1.0 or build 52.

## What syncs today

Campaign progress (unlocked level, levels done with best stars and time, stats) and five settings (sound, haptics, shade,
color-blind patterns, theme). The rules are in `app/src/core/progress.ts`; the Worker uses its copy `src/shared/progress.js`.
Linking another device brings these, plus the nickname, friends, streak and leaderboard rows (those live on the server).
`privacy.html` lists exactly this set, and the link screens say so (build 52).

## What stays on each device, and what a player may expect instead

| Kept per device | Where | Likely expectation after a link |
|---|---|---|
| Scrapbook pictures (`extras.scenes`) | device extras | they come along |
| Lessons seen (`extras.lessons`) | device extras | they come along |
| Dragon "Placed N times" (`extras.dragonCounts`) | device extras | they come along |
| Left-handed layout, Relaxed play (`extras.prefs`) | device extras | they come along |
| Text size, tool, volume, music, motion | device extras | device-specific, may stay local |
| Badges (`extras.badges`) | device extras | they come along (decide with the scrapbook) |
| Show-online, allow-challenges | server-owned (`PUT /device/privacy`) | already shared; the local copy refreshes when Settings or Friends opens |
| Daily reminder | device | stays local, as the privacy page says |

## Proposed change

Add optional fields to the progress blob and merge them like the rest:

| Field | Merge rule |
|---|---|
| scenes | union; on a clash keep the earlier first-seen date and the lower level |
| lessons | union |
| badges | union; keep the earlier date |
| dragonCounts | sum of deltas since the last reply, as `stats` does (a baseline like `syncedStats`) |
| leftHanded, relaxed | last write wins, with the same `settingsUpdatedAt` stamp as the five settings |

Rules that must hold:
- `PROGRESS_VERSION` and `CAMPAIGN_VERSION` do not change (changing either wipes saved campaigns). New fields are optional, so an
  old client ignores them and an old blob has none.
- The Worker must know the fields before any client sends them (`normalizeProgress` drops what it does not know): deploy the
  Worker first, then ship the client. A client that sends the fields to an old Worker loses nothing locally; the Worker just
  ignores them.
- Pictures are not uploaded. Only the scene ids and the date and level they were first seen travel; the scene files are loaded
  from the scene bucket as today.
- Reset progress clears these on every device, as it clears levels and stats. Delete my data removes them with the blob.

## Work and order

1. Shared module (`src/shared/progress.js` and `app/src/core/progress.ts`): blob shape, normalize, merge, delta. Tests first,
   including the two copies agreeing on generated data.
2. Worker: accept and store the fields (the blob is JSON in D1, so no migration). Tests for old and new blobs together.
3. Client: map `extras` and the two prefs into the blob and back (`progressLocal.ts`), extend the sync trigger key, add the new
   baseline field to the save with a safe default.
4. Copy: update `link.joinBody` and `privacy.html` so they list the new set; update store text only if it names the set.
5. Verify with two devices linked on a preview Worker (the preview has its own database), then a normal release.

Estimate: 1.5 to 2 days with tests. Risk: the merge of counts and the reset path; both get property tests like the existing ones.

## Not planned

Daily-reminder time and the per-device sound and music volumes stay local.
