# Which requests wake the Worker

Static files are free and unlimited on Cloudflare; a request the Worker handles counts against 100,000 a day on the Free plan (`docs/RESOURCE_BUDGET.md`). This file says which paths run the Worker, why the routing is set up the way it is, and which dashboard numbers show whether it works. The savings named here are **modeled**; only a deployed Worker's metrics can confirm them (section 4).

## 1. Request paths

| Path | Served by | Worker request? | D1 | R2 |
|---|---|---|---|---|
| `/`, JS, CSS, art, icons, static pages | static asset | no | no | no |
| `/scenes/<bundled>.webp` (the pictures shipped with the app) | static asset; the Worker does not run | no | no | no |
| `/scenes/manifest.json` | the Worker, every time it is asked: it merges the shipped list with the uploaded list (`uploaded-index.json` in R2). `Cache-Control: public, max-age=300`, so a device that has it from the last 5 minutes does not ask again | yes | no | 1 read per request that reaches the Worker |
| `/scenes/<uploaded>.png` (a picture only in R2) | not an asset, so the request falls through to the Worker (asset first, then R2); the picture list is not read for a plain image | yes | no | 1 read per download |
| `/api/*` | the Worker | yes | yes | no |
| `/scene-upload`, `/android-tester*`, `/tester*` | the Worker | yes | no | upload writes |

Config: `run_worker_first` in `wrangler.toml` is `["/api/*", "/scenes/manifest.json", "/scene-upload", "/android-tester*", "/tester*"]`. `/scenes/*` is **not** in it, on purpose. Cloudflare's rules: a path in `run_worker_first` always invokes the Worker and counts against the daily quota (429 once it is used up); static asset requests are free and unlimited; a request that matches no asset goes to the Worker's `fetch` handler by default (which is how R2-only pictures still work). `app/src/platform/sceneRouting.test.ts` fails if `/scenes/*` is listed.

Room creation, rematches, quick match and challenge rooms are `/api/*` requests like any other, but they do not generate their 8x8 and 9x9 boards: those come from a ready-made pool inside the Worker bundle (a substring lookup; `docs/BOARD_POOL.md`), so a room creation stays far under the 10 ms CPU limit. A rematch never repeats the board just played.

## 2. What the routing saves (modeled)

`docs/RESOURCE_BUDGET.md` is measured with `/scenes/*` going through the Worker and the picture list asked for twice per launch with no caching. In that model, at 100 concurrent players (1,200 daily players) the Worker handles 23,171 requests a day, and pictures and picture lists are about 10,400 of them (3,600 launch picture lists, 6,600 win pictures, about 240 for new players), about **45%**. With the routing above the 6,600 win pictures of bundled scenes do not reach the Worker, and each launch asks for the picture list at most once per five minutes. The budget document's own estimate for this is about 39 down to about 25 Worker requests per player-hour, which would take the Worker-request meter at 500 concurrent players from about 116% to about 70%. None of this is observed.

D1 reads are not affected: scenes never touch D1.

## 3. What is tested, and what cannot be

- **Vitest** (`npm run verify`): a bundled picture is served; an uploaded picture is served from R2 after the asset lookup misses; the picture list carries `public, max-age=300`; a new upload appears in the list on the next uncached request; creating a 9x9 room and two rematches deals three different pool boards (`test/worker/room-sizes.test.js`); `wrangler.toml` lists only the picture list, not `/scenes/*` (`app/src/platform/sceneRouting.test.ts`).
- **End to end on a local server** (`wrangler dev`, two browsers, `app/e2e/h2h.spec.ts`): a room is 9x9 by default and both players get the same board; a rematch deals a different board; choosing 7x7 gives a 7x7 board; the Share code button shows while the host is alone and goes when the friend joins.
- **What a local server cannot show:** `wrangler dev` logs every request, asset or not, so it does not tell whether a bundled picture woke the Worker. The tests run the Worker code directly and do not exercise the platform's asset-first routing. Only the deployed metrics of section 4 can.
- **Not measurable from the repository:** actual Workers request counts and R2 operation counts, CPU time of a room creation on Cloudflare, and the number of objects in the R2 bucket.

## 4. Dashboard metrics that confirm (or refute) the savings

In the Cloudflare dashboard, for the Worker `stinky-dragons`. Compare like with like: the same window on the same weekday, and note the deploy time.

1. **Workers & Pages → stinky-dragons → Metrics → Requests** (total per day). Compare with the number of devices active that day (`devices.last_seen_at` in D1). The meter to watch is the 100,000 a day quota.
2. **Requests by route**, or **Observability → Workers Logs** filtered on URL path: the count of `/scenes/*` invocations. The only `/scenes/` paths seen should be `/scenes/manifest.json` and R2-only picture names; a bundled picture name (`<name>.webp`) appearing means the routing is not in effect (for example a preview or an old version still serving).
3. **Metrics → CPU time** (p50 and p99). Check room creation and `/scenes/manifest.json`. The Free limit is 10 ms; room creation should be well under it because boards are not generated.
4. **Metrics → Errors**, in particular any `Exceeded CPU` (error 1102) and 429 responses.
5. **R2 → stinkdoku-scenes → Metrics:** Class B operations per day (the picture-list read and picture downloads; the free tier is 10 million a month) and Class A (uploads only).
6. **D1 → stinkdoku → Metrics:** rows read per day (limit 5 million) and rows written (limit 100,000).
7. **Worker versions / Deployments:** which version served the traffic, and that `startup_time_ms` printed by `wrangler deploy` is far under 1 s.

How to read it: the routing works if `/scenes/*` invocations for bundled picture names are zero; the caching works if `/scenes/manifest.json` requests per launch are below one; a CPU problem in room creation shows as 1102 errors or a p99 CPU time near 10 ms.

## 5. One consequence to know

The picture list is cached for up to five minutes by devices and browsers. A picture uploaded through the password page shows in the list on the next request that is not served from a device's cache, so allow up to five minutes, or reload with the browser cache bypassed to see it at once. Pictures that ship with the app are unaffected.
