# Resource budget on Cloudflare Free

What the game costs on Cloudflare's Free plan: the cost of each player action, measured against a local Worker, and a model that turns those costs into a day at 25, 100, 250 and 500 concurrent players. Two kinds of traffic are costed separately, so the share of each can be seen: the **existing game** (launches, wins, the Daily Race, leaderboards, friends, head-to-head rooms) and **Friends Live** (the live socket, the three ways a friend challenge ends, a player who chose to be seen, and a hundred sockets reconnecting at once).

**The short answer** is in section 7. The tables between `<!-- budget:... -->` markers are written by `node tools/budget/report.mjs` from the measured file `tools/budget/unit-costs.json`; a test (`tools/budget/model.test.mjs`) fails if they are edited by hand or go stale.

**How current the numbers are.** `unit-costs.json` records the day it was measured (`measuredOn`). The file in the repository was measured with 6x6 matches (section 3), with the leaderboard queries as they were before migration 0010 (`docs/LEADERBOARD_READS.md`), and with every win picture fetched through the Worker (`docs/REQUEST_PATHS.md`). The Worker has since moved on in all three, so D1 rows read and Worker requests are lower today than these tables say, and a 9x9 match costs more. `node tools/budget/measure.mjs` measures the Worker as it is, and `node tools/budget/report.mjs` then rewrites every table.

## 1. How it was measured

- `src/worker/budget.js` counts what Cloudflare meters. It is **off** unless `env.BUDGET_TRACE === '1'`, which is never in `wrangler.toml`. When off, the Worker passes on the same `env` object, the Durable Objects are exactly their base classes, and the dev route `GET /api/v1/dev/budget` answers the normal `404` (`test/worker/budget.test.js`).
- `node tools/budget/measure.mjs` starts its own local `wrangler dev` (port 8792, state folder `.wrangler/budget`, `--var BUDGET_TRACE:1`) and plays scripted sessions through the real routes with plain `fetch` and `WebSocket`, the same requests the client sends (`tools/budget/sessions.mjs`). Before and after each action it reads and resets the counters. It takes about a quarter of an hour, because a finished room cleans itself up five minutes after the match and that is measured too. Nothing remote is touched.
- The leaderboard queries were measured three times, with 0, 300 and 1,200 players already in today's results (seeded straight into the local database), because their cost depends on that number.
- **Friends Live** is played by `tools/budget/sessions-live.mjs` and `measure-live.mjs`: a ticket, the live socket with the ticket as its second subprotocol, the invitation routes and the room socket whose `hello` says `auto`, as the client sends them. Players that the API's limits make impractical to create (five registrations a minute per address, ten friend adds a minute per device) are seeded into the local database like the racers (`seed-live.mjs`): the hundred players of the reconnect storm, a hidden player with 20 friends, a visible player with 20 friends, and a visible player with one. The two players of the challenge rows are registered through the API.
- The measuring server runs with `LIVE_LEASE_S=120` and `LIVE_RENEW_S=10`, for one reason: the hub ignores a `renew` that comes sooner than half of `LIVE_RENEW_S` after the socket opened, so with the production value a renewal could only be measured after 90 seconds. The setting changes the time written into the lease and nothing a connection, a renewal or a close reads or writes.
- The script stops with an error if an alarm runs in a row where none is expected, so a cost cannot land in the wrong row unnoticed.

### What is measured, and what is not

| Number | Where it comes from | How far to trust it |
|---|---|---|
| Worker requests | Counted at the Worker entry, by route | Exact for the scripted requests. Static files do not reach the Worker and are not counted, which matches the Free rule. `/scenes/*` **does** reach the Worker (`run_worker_first`) and is counted. |
| D1 rows read and written | `meta.rows_read` and `meta.rows_written` of every statement, as local D1 reports them | Local D1 is the same SQLite engine, so these should match production closely, but they are the local engine's numbers, not Cloudflare's bill. Index entries are included in rows written. The one cascading delete ("Delete my data") reports only 2 rows written; whether production counts the cascaded rows is **not verified**. |
| Durable Object requests | Counted inside the objects: each `fetch`, each RPC call, each alarm, incoming socket messages divided by 20 | Follows the published rule. Socket closes are not billed as requests and are not counted as such. |
| Durable Object rows written | One per key for every `storage.put` and `storage.delete`, one per `setAlarm` | Follows the published rule ("each `setAlarm` is one row written", "deletes are rows written"). `deleteAlarm` and `deleteAll` are counted separately and **not** included; Cloudflare does not say how it bills them. |
| Durable Object rows read | One per key for every `storage.get` | Follows the published rule for the key-value calls. |
| Durable Object duration | **Not measured. Modeled.** | See below. |
| CPU time per request (10 ms limit) | **Not measured** | Local wall time says nothing about production CPU time. The race submit and the leaderboard sort the day's results in SQLite, which is D1 time, not Worker CPU. |
| Subrequests per request (50 limit) | Read from the code, not counted | The busiest request is "Delete my data": one D1 batch plus one RPC per live room. Nothing in the game comes near 50. |
| R2 operations | **Not measured** | Each `/scenes/manifest.json` request reads one R2 object (the uploaded-scenes index); an uploaded picture is one more read. R2 has its own Free allowance (10 million reads a month). |
| Rate-limit bindings | Not metered on Free | |

**Duration.** Cloudflare bills a Durable Object for wall-clock time while it runs code or sits in memory unable to hibernate, at 128 MB. That cannot be read locally. The table's "DO awake" column is a model with two measured parts: the wall time spent inside object handlers (local wall time, a few milliseconds per event, **not** billed duration), plus 10 seconds for every socket a `MatchRoom` or `Matchmaker` accepts, because both arm a 10-second "no hello" `setTimeout` on each accept and a pending timer keeps the object from hibernating (overlapping timers of one object are counted once). In the measured match the two players connected within the same second, so their two timers count as about 10 seconds; players who connect further apart cost up to 20. Real billing rounds and accounts in ways this cannot see.

## 2. Free limits per day

| Meter | Free limit per day | What counts |
|---|---|---|
| Worker requests | 100,000 | Every request the Worker handles. Static asset requests do not count. 10 ms CPU and 50 subrequests per request. |
| Durable Object requests | 100,000 | HTTP requests, each RPC call, each alarm, incoming socket messages at 20 to 1. Auto-response pings are free. |
| Durable Object duration | 13,000 GB-s | 128 MB while the object runs code or cannot hibernate; nothing while it hibernates. |
| Durable Object SQLite storage | 5,000,000 rows read, 100,000 rows written | Every `get`, `put`, `delete` and `setAlarm`. |
| D1 | 5,000,000 rows read, 100,000 rows written | Queries fail for the rest of the day when exceeded. |

## 3. Unit costs (measured)

> **Board size.** The two match rows below are measured on a **6x6** board with 60 marks per player. Head-to-head, quick match and friend challenges default to **9x9** (a room's host may choose 6x6 to 9x9). A 9x9 match has 81 squares instead of 36, so it sends more marks and writes more Durable Object rows than these rows show. **The 9x9 cost is not measured**: every match figure in this document, and every total built from it, is the 6x6 figure and understates a 9x9 match. Change the scripted match in `tools/budget/sessions.mjs` to 9x9 and run `tools/budget/measure.mjs` before relying on the match totals.

One row per player action. A match row is the whole room, both players together.

<!-- budget:units -->
| Action | Worker requests | DO requests | DO rows written | DO rows read | DO awake, s | D1 rows read | D1 rows written |
|---|---|---|---|---|---|---|---|
| First launch and first online use (web): picture list, name choices, register | 4 | 0 | 0 | 0 | 0 | 0 | 6 |
| Change nickname (random name, save) | 2 | 0 | 0 | 0 | 0 | 3 | 1 |
| Returning launch (web): picture list, progress sync | 3 | 0 | 0 | 0 | 0 | 4 | 1 |
| Level win: progress sync, win picture (web) | 2 | 0 | 0 | 0 | 0 | 4 | 1 |
| Daily practice win: progress sync, win picture (web) | 2 | 0 | 0 | 0 | 0 | 4 | 1 |
| Add a friend by code | 1 | 0 | 0 | 0 | 0 | 3 | 6 |
| Open Friends (list and challenges), one friend | 2 | 0 | 0 | 0 | 0 | 18 | 2 |
| Live socket, the first connection a player ever makes (hidden): ticket, upgrade, hello, lease | 2 | 1 | 1 | 1 | 0 | 11 | 2 |
| Live socket connects (hidden player): ticket, upgrade, hello, lease | 2 | 1 | 1 | 1 | 0 | 12 | 1 |
| Live socket keep-alive ping (answered by the runtime) | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Live socket renew: device check and lease | 0 | 0.05 | 0 | 0 | 0.01 | 5 | 1 |
| A second socket of the same player connects (another device, or a reconnect that overlaps) | 2 | 1 | 1 | 1 | 0 | 12 | 1 |
| A live socket closes while another of the player is open | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| The last live socket of a player closes (hidden) | 0 | 0 | 0 | 0 | 0 | 3 | 1 |
| Live socket connects (hidden player with 20 friends) | 2 | 1 | 1 | 1 | 0 | 51 | 1 |
| The last live socket closes (hidden player with 20 friends) | 0 | 0 | 0 | 0 | 0.01 | 3 | 1 |
| A visible player with 1 friend connects (0 of the friends connected) | 2 | 1 | 1 | 1 | 0.01 | 16 | 1 |
| A visible player's last socket closes (1 friend) (0 of the friends connected) | 0 | 0 | 0 | 0 | 0.01 | 6 | 1 |
| A visible player with 20 friends connects (0 of the friends connected) | 2 | 1 | 1 | 1 | 0 | 73 | 1 |
| A visible player's last socket closes (20 friends) (0 of the friends connected) | 0 | 0 | 0 | 0 | 0.01 | 25 | 1 |
| A visible player with 1 friend connects (1 of the friends connected) | 2 | 2 | 1 | 1 | 0 | 17 | 1 |
| A visible player's last socket closes (1 friend) (1 of the friends connected) | 0 | 1 | 0 | 0 | 0.01 | 7 | 1 |
| A visible player with 20 friends connects (1 of the friends connected) | 2 | 2 | 1 | 1 | 0 | 74 | 1 |
| A visible player's last socket closes (20 friends) (1 of the friends connected) | 0 | 1 | 0 | 0 | 0.01 | 26 | 1 |
| A visible player with 20 friends connects (5 of the friends connected) | 2 | 6 | 1 | 1 | 0 | 78 | 1 |
| A visible player's last socket closes (20 friends) (5 of the friends connected) | 0 | 5 | 0 | 0 | 0.01 | 30 | 1 |
| A visible player with 20 friends connects (20 of the friends connected) | 2 | 21 | 1 | 1 | 0.01 | 93 | 1 |
| Open Friends (list and challenges), 20 friends, all connected and hidden | 2 | 0 | 0 | 0 | 0 | 113 | 0 |
| A visible player's last socket closes (20 friends) (20 of the friends connected) | 0 | 20 | 0 | 0 | 0.01 | 45 | 1 |
| Friend challenge, declined: sent, pop-up shown, "Not now", the challenger then cancels | 5 | 7.05 | 5 | 7 | 10.01 | 29 | 11 |
| Friend challenge, canceled: sent, pop-up shown, the challenger cancels | 4 | 7.05 | 5 | 7 | 10 | 25 | 11 |
| Friend challenge to a win: sent, shown, accepted, the room starts by itself, 6x6, 60 marks each (both players) | 5 | 22.3 | 138 | 132 | 10.12 | 40 | 22 |
| Mass reconnect: 100 sockets drop and 100 players connect again at once | 200 | 100 | 100 | 100 | 15 | 1,300 | 200 |
| Mass reconnect, new socket before the old one closes (100 players) | 200 | 100 | 100 | 100 | 9.16 | 1,000 | 100 |
| Friend challenge: send, friend opens Friends, friend joins (no match) | 4 | 6 | 4 | 3 | 0 | 43 | 6 |
| Room-code match, 6x6, 60 marks each, to a win (both players) | 3 | 16.4 | 134 | 133 | 10.07 | 4 | 11 |
| Quick match: both queue and are paired (no match) | 2 | 4.1 | 2 | 2 | 10.02 | 4 | 0 |
| Quick match: the queue alarm 60 s after the first player queued | 0 | 1 | 0 | 0 | 0 | 0 | 0 |
| Daily Race: today, start, submit (0 raced before) | 3 | 0 | 0 | 0 | 0 | 11 | 8 |
| Leaderboard, everyone (top 50) (1 raced before) | 1 | 0 | 0 | 0 | 0 | 10 | 0 |
| Leaderboard, friends (1 raced before) | 1 | 0 | 0 | 0 | 0 | 10 | 0 |
| Open Friends (list and challenges) (1 raced before) | 2 | 0 | 0 | 0 | 0 | 33 | 0 |
| Delete my data | 1 | 1 | 0 | 0 | 0 | 18 | 2 |
| Room cleanup five minutes after a match (four rooms), per room | 0 | 2 | 0 | 1 | 0.01 | 6 | 2 |
| Daily Race: today, start, submit (300 raced before) | 3 | 0 | 0 | 0 | 0 | 614 | 6 |
| Leaderboard, everyone (top 50) (301 raced before) | 1 | 0 | 0 | 0 | 0 | 2,117 | 0 |
| Leaderboard, friends (301 raced before) | 1 | 0 | 0 | 0 | 0 | 920 | 0 |
| Open Friends (list and challenges) (301 raced before) | 2 | 0 | 0 | 0 | 0 | 335 | 0 |
| Daily Race: today, start, submit (1200 raced before) | 3 | 0 | 0 | 0 | 0 | 2,416 | 6 |
| Leaderboard, everyone (top 50) (1201 raced before) | 1 | 0 | 0 | 0 | 0 | 8,424 | 0 |
| Leaderboard, friends (1201 raced before) | 1 | 0 | 0 | 0 | 0 | 3,623 | 0 |
| Open Friends (list and challenges) (1201 raced before) | 2 | 0 | 0 | 0 | 0 | 1,236 | 0 |
<!-- /budget:units -->

Notes on the rows:
- **Launch (web).** Once per session, the first time a win picture is needed (or the scrapbook is opened), the web client asks for `/scenes/manifest.json` twice (the bundled list and the origin's list are the same URL on the web), and the service worker fetches `/scenes/*` network-first. Both go through the Worker. The model counts them at every launch. The phone apps read the bundled list from the app itself, so they send one of the two. Not in the measurement: a picture uploaded to R2 that a device has not seen yet is downloaded once per device (up to three per session), one more Worker request each.
- **Level win and daily practice win** are the same requests: one progress sync and one win picture. The practice board is made on the device.
- **Last seen.** `requireDevice` writes `devices.last_seen_at` when the device's last write is over a minute old. Whether a measured action included that write is only a matter of timing, so it is taken out of every row and counted as its own line in the model.
- **Room-code match.** 148 incoming socket messages: 120 marks, 24 pings (one per 15 s for three minutes), two `hello`, two `ready`. The room writes its whole state on every mark, so Durable Object rows written are about one per mark.
- **Quick match** is the pairing only; the match that follows costs the same as a room-code match. The queue alarm fires 60 seconds after the first player queued, whether or not anyone is still waiting.
- **Friend challenge: send, friend opens Friends, friend joins** is the flow of the released v106 client, which has no live socket (it joins through the legacy `DELETE /friends/challenges/:code`); the match that follows costs the same as a room-code match. It is what "existing traffic" means for challenges.
- **Friend challenge to a win** is the Friends Live flow, both players with their live sockets open: the challenge, the push, `shown`, `accept`, both room sockets with `auto`, the countdown the room starts by itself, and the same 60 marks and 12 pings each as the room-code match. It costs 6 Durable Object requests, 4 storage rows and 11 D1 rows written more than a room-code match: the invitation row and its transitions, the pushes to the two hubs, and the room's own alarm and `playing` flag. Declined and canceled challenges still make a room (10 seconds awake for its one accepted socket) and end it.
- **Rooms tell the hubs.** A room tells each player's hub when a match starts and ends (one RPC each, with no D1 read for a hidden player). Of the room-code match's 16.4 Durable Object requests 2 are these calls, as is 1 of a room cleanup's 2 and the 1 of "Delete my data".
- **Live socket rows.** A `ping` and a close beside another socket of the same player cost nothing at all. A renewal is one socket message (a twentieth of a request), 5 rows read and 1 written. A connection is the ticket request and the upgrade, one hub request, one storage row (the used-ticket list) and one lease row; the very first connection of a player writes 2 rows (the presence row and its key). The last close writes the lease once more.
- **A visible player** pays one more read statement on connect and on the last close (who to tell), and one Durable Object request for each friend who holds a live socket and is told (measured with 0, 1, 5 and 20 of 20 friends connected: exactly 0, 1, 5 and 20 requests).
- **Mass reconnect.** A hundred hidden players with no friends: all sockets dropped and reconnected at once costs 2 Worker requests, 1 hub request, 1 storage row, 13 D1 rows read and 2 written per player (the lease to 0 and the new lease). When the new socket opens before the old one closes it is 10 read and 1 written: no lease 0 is written.
- **Not measured:** a friends list longer than 20, a visible player's match start and end (costed in the model like that player's last close), a `friend` event caused by switching "show online", a challenge deferred during a race, a 5x5 or 7x7 match, a rematch in the same room, a reconnect during a match, device linking, Game Center sign-in, and the scene upload page. The Daily Race was run in 15.5 seconds, the shortest time the server does not flag.

Four actions read more D1 rows the more players have already raced today, because their queries go through every result of the day. Fitted to the three measurements:

<!-- budget:growth -->
| Action | D1 rows read, with R players already raced today |
|---|---|
| Daily Race (start to submit) | 12 + 2 x R |
| Leaderboard, everyone | 5 + 7.01 x R |
| Leaderboard, friends | 10 + 3.01 x R |
| Open Friends | 33 + 1 x R |
<!-- /budget:growth -->

## 4. The model per player-hour

**Everything in this table is an assumption about how people play. None of it is measured.** To try other values, change `ASSUMPTIONS` in `tools/budget/model.mjs` and run `node tools/budget/report.mjs`.

<!-- budget:assumptions -->
| Assumption | Value | Meaning |
|---|---|---|
| `hoursPerConcurrent` | 6 | Given: daily player-hours = concurrent players x 6. |
| `hoursPerPlayerPerDay` | 0.5 | A player plays half an hour a day, so daily players = player-hours x 2. |
| `launchesPerHour` | 3 | Sessions of 20 minutes: three launches per player-hour, all counted as web launches (the dearer kind). |
| `levelWinsPerHour` | 10 | A level takes about 6 minutes. |
| `signedInGapsPerHour` | 12 | Signed-in requests more than a minute apart per player-hour; each writes last_seen once. |
| `friendsOpensPerHour` | 1 | The Friends screen is opened once per player-hour. |
| `friendAddsPerHour` | 0.05 | One friend added per 20 player-hours. |
| `nicknameChangesPerHour` | 0.02 | One name change per 50 player-hours. |
| `matchesPerPlayerHour` | 0.5 | Each player plays one head-to-head match every two hours of play; a match has two players. |
| `quickShare` | 0.25 | A quarter of matches come from quick match. |
| `challengeShare` | 0.25 | A quarter of matches come from a friend challenge; the rest are room codes. |
| `raceShare` | 0.4 | Four in ten daily players run the Daily Race. |
| `globalBoardViewsPerRace` | 1 | Each racer opens the leaderboard for everyone once. |
| `friendsBoardViewsPerRace` | 0.5 | Half of the racers also open the friends leaderboard. |
| `practiceWinsPerPlayer` | 0.5 | Half of the daily players finish the daily practice board. |
| `newPlayerShare` | 0.1 | One in ten daily players is new and registers. |
| `deleteShare` | 0.002 | Two in a thousand daily players delete their data. |
| `liveConnectionsPerHour` | 4 | Friends Live. Four live connections per player-hour (three launches and one reconnect). |
| `friendsPerPlayer` | 5 | Friends Live. A player has five friends; a connection reads about two rows per friend. |
| `visibleShare` | 0.25 | Friends Live. One player in four turns on "Show friends when I am online" (it is off by default). |
| `connectedFriendsPerVisible` | 1 | Friends Live. When a visible player comes or goes, one of their friends holds a live socket and is told. |
| `declinesPerChallengeMatch` | 0.5 | Friends Live. For every two challenges that become a match, one more is answered "Not now". |
| `cancelsPerChallengeMatch` | 0.25 | Friends Live. For every four challenges that become a match, one more is called off by the challenger. |
<!-- /budget:assumptions -->

The six "Friends Live" lines are used only by section 6. How the model uses the others: daily player-hours = concurrent x 6; daily players = player-hours / 0.5; racers = daily players x 0.4. Actions whose cost grows with the racers so far are costed at half of the day's racers (the average over the day). Each match is counted once per room.

Average cost of one player-hour of the existing game (it rises with the tier because of the leaderboard queries):

<!-- budget:per-hour -->
| Per player-hour | 25 concurrent | 100 concurrent | 250 concurrent | 500 concurrent |
|---|---|---|---|---|
| Worker requests | 38.62 | 38.62 | 38.62 | 38.62 |
| Durable Object requests | 5.3 | 5.3 | 5.3 | 5.3 |
| Durable Object duration, GB-s (modeled) | 0.4 | 0.4 | 0.4 | 0.4 |
| Durable Object rows read | 33.81 | 33.81 | 33.81 | 33.81 |
| Durable Object rows written | 33.88 | 33.88 | 33.88 | 33.88 |
| D1 rows read | 677 | 2,372 | 5,762 | 11,412 |
| D1 rows written | 37.55 | 37.55 | 37.55 | 37.55 |
<!-- /budget:per-hour -->

Every line of one day at 100 concurrent players (600 player-hours, 1,200 daily players, 480 racers, 150 matches):

<!-- budget:lines-100 -->
| Line | Times a day | Worker requests | DO requests | DO rows written | D1 rows read | D1 rows written |
|---|---|---|---|---|---|---|
| Launches | 1,800 | 5,400 | 0 | 0 | 7,200 | 1,800 |
| Level wins | 6,000 | 12,000 | 0 | 0 | 24,000 | 6,000 |
| Daily practice wins | 600 | 1,200 | 0 | 0 | 2,400 | 600 |
| Last-seen writes | 7,200 | 0 | 0 | 0 | 0 | 7,200 |
| New players | 120 | 480 | 0 | 0 | 0 | 720 |
| Nickname changes | 12 | 24 | 0 | 0 | 36 | 12 |
| Friends screen opens | 600 | 1,200 | 0 | 0 | 163,859 | 0 |
| Friends added | 30 | 30 | 0 | 0 | 90 | 180 |
| Daily Races | 480 | 1,440 | 0 | 0 | 236,496 | 3,840 |
| Leaderboard views, everyone | 480 | 480 | 0 | 0 | 809,851 | 0 |
| Leaderboard views, friends | 240 | 240 | 0 | 0 | 175,750 | 0 |
| Matches played | 150 | 450 | 2,460 | 20,100 | 600 | 1,650 |
| Room cleanups | 150 | 0 | 300 | 0 | 900 | 300 |
| Quick match pairings | 37.5 | 75 | 154 | 75 | 150 | 0 |
| Quick match queue alarms | 37.5 | 0 | 37.5 | 0 | 0 | 0 |
| Friend challenges | 37.5 | 150 | 225 | 150 | 1,613 | 225 |
| Delete my data | 2.4 | 2.4 | 2.4 | 0 | 43.2 | 4.8 |
| **Total** |  | **23,171** | **3,179** | **20,325** | **1,422,987** | **22,532** |
<!-- /budget:lines-100 -->

## 5. Existing traffic alone

<!-- budget:tiers-existing -->
| Meter | Free limit a day | 25 concurrent | 100 concurrent | 250 concurrent | 500 concurrent |
|---|---|---|---|---|---|
| Worker requests | 100,000 | 5,793 (5.8%) | 23,171 (23%) | 57,929 (58%) | 115,857 (116%) |
| Durable Object requests | 100,000 | 795 (0.8%) | 3,179 (3.2%) | 7,947 (7.9%) | 15,893 (16%) |
| Durable Object duration, GB-s (modeled) | 13,000 | 60.4 (0.5%) | 242 (1.9%) | 604 (4.6%) | 1,208 (9.3%) |
| Durable Object rows read | 5,000,000 | 5,072 (0.1%) | 20,288 (0.4%) | 50,719 (1%) | 101,438 (2%) |
| Durable Object rows written | 100,000 | 5,081 (5.1%) | 20,325 (20%) | 50,813 (51%) | 101,625 (102%) |
| D1 rows read | 5,000,000 | 101,477 (2%) | 1,422,987 (28%) | 8,642,869 (173%) | 34,237,077 (685%) |
| D1 rows written | 100,000 | 5,633 (5.6%) | 22,532 (23%) | 56,330 (56%) | 112,659 (113%) |
| **Tightest meter** |  | **Worker requests, 5.8%** | **D1 rows read, 28%** | **D1 rows read, 173%** | **D1 rows read, 685%** |
<!-- /budget:tiers-existing -->

## 6. With Friends Live added (measured)

Friends Live is costed from the measured rows of section 3, with the six Friends Live assumptions of section 4. Two of its costs depend on the friends list, so they are fitted lines (F = friends the player has, C = friends who hold a live socket at that moment):

<!-- budget:live-fit -->
| Friends Live event | D1 rows read | Durable Object requests |
|---|---|---|
| A hidden player connects (ticket and socket) | 9.95 + 2.05 x F | 1 |
| A hidden player's last socket closes | 3 + 0 x F | 0 |
| A renewal | 5 | 0.05 |
| Added when the player is visible, on connect | 3.05 + 0.95 x F + 1 x C | 0 + 0 x F + 1 x C |
| Added when the player is visible, on the last close | 2 + 1 x F + 1 x C | 0 + 0 x F + 1 x C |
<!-- /budget:live-fit -->

The lines of one day of Friends Live at 100 concurrent players, lease 240 s / renew 180 s (600 player-hours, 2,400 connections, 12,000 renewals, 37.5 challenge matches):

<!-- budget:live-lines-100 -->
| Line | Times a day | Worker requests | DO requests | DO rows written | D1 rows read | D1 rows written |
|---|---|---|---|---|---|---|
| Live connections (ticket, socket, hello, lease) | 2,400 | 4,800 | 2,400 | 2,400 | 48,505 | 2,400 |
| Lease renewals | 12,000 | 0 | 600 | 0 | 60,000 | 12,000 |
| Last closes (lease to 0) | 2,400 | 0 | 0 | 0 | 7,200 | 2,400 |
| Visible players: friends told on connect | 600 | 0 | 600 | 0 | 5,274 | 0 |
| Visible players: friends told on last close | 600 | 0 | 600 | 0 | 4,800 | 0 |
| Visible players: friends told on match start and end (not measured, costed as a last close) | 150 | 0 | 150 | 0 | 1,200 | 0 |
| Friend challenges played to a win (the whole match) | 37.5 | 188 | 836 | 5,175 | 1,500 | 825 |
| Friend challenges answered "Not now" | 18.75 | 93.75 | 132 | 93.75 | 544 | 206 |
| Friend challenges called off | 9.38 | 37.5 | 66.09 | 46.88 | 234 | 103 |
| **Total** |  | **5,119** | **5,385** | **7,716** | **129,257** | **17,934** |
<!-- /budget:live-lines-100 -->

How the model counts it:
- Per player-hour: 4 connections and 4 last closes (an assumption, section 4), and 3600 / `LIVE_RENEW_S` renewals. That is the most renewals there can be (a socket that is open the whole hour); four sockets of fifteen minutes each renew a little less often.
- **D1 rows written by the socket are 8 + renewals per player-hour** (4 opens, 4 last closes, the renewals): 28 at the default lease, 20 at 360 / 300, 14 at 660 / 600. The last close writes the lease too, which a count of opens and renewals alone ("4 + renewals") misses.
- **D1 rows read**: a connection reads about 10 rows plus 2 per friend (the ticket's sign-in, the device check, the `hello` lists), a renewal 5, a last close 3. With one friend and nobody visible that is 4 x 12 + 20 x 5 + 4 x 3 = 160 rows per player-hour at the default lease (2 of each connection's 12 rows are the ticket request's sign-in). With the model's five friends and one player in four visible it is about 212.
- A match that comes from a friend challenge is counted once, as the Friends Live flow's whole match, and taken out of the existing game's "Matches played" and "Friend challenges" lines. So the table below is what Friends Live **adds**: the day with Friends Live minus the day without.
- Not measured, and said so in the table: a visible player's match start and end, costed like that player's last close.

What Friends Live adds per player-hour, at each lease setting:

<!-- budget:live-per-hour -->
| Added per player-hour | lease 240 / renew 180 s | lease 360 / renew 300 s | lease 660 / renew 600 s |
|---|---|---|---|
| Worker requests | 8.09 | 8.09 | 8.09 |
| Durable Object requests | 7.57 | 7.17 | 6.87 |
| Durable Object duration, GB-s (modeled) | 0.08 | 0.07 | 0.07 |
| Durable Object rows read | 4.08 | 4.08 | 4.08 |
| Durable Object rows written | 4.23 | 4.23 | 4.23 |
| D1 rows read | 212 | 172 | 142 |
| D1 rows written | 28.83 | 20.83 | 14.83 |
<!-- /budget:live-per-hour -->

What Friends Live adds in a day, lease 240 s / renew 180 s:

<!-- budget:friends-live-alone -->
| Meter | Free limit a day | 25 concurrent | 100 concurrent | 250 concurrent | 500 concurrent |
|---|---|---|---|---|---|
| Worker requests | 100,000 | 1,214 (1.2%) | 4,856 (4.9%) | 12,141 (12%) | 24,281 (24%) |
| Durable Object requests | 100,000 | 1,136 (1.1%) | 4,545 (4.5%) | 11,361 (11%) | 22,723 (23%) |
| Durable Object duration, GB-s (modeled) | 13,000 | 11.9 (0.1%) | 47.61 (0.4%) | 119 (0.9%) | 238 (1.8%) |
| Durable Object rows read | 5,000,000 | 612 (0%) | 2,447 (0%) | 6,117 (0.1%) | 12,234 (0.2%) |
| Durable Object rows written | 100,000 | 635 (0.6%) | 2,541 (2.5%) | 6,352 (6.4%) | 12,703 (13%) |
| D1 rows read | 5,000,000 | 31,874 (0.6%) | 127,495 (2.5%) | 318,736 (6.4%) | 637,473 (13%) |
| D1 rows written | 100,000 | 4,324 (4.3%) | 17,297 (17%) | 43,242 (43%) | 86,484 (86%) |
| **Tightest meter** |  | **D1 rows written, 4.3%** | **D1 rows written, 17%** | **D1 rows written, 43%** | **D1 rows written, 86%** |
<!-- /budget:friends-live-alone -->

A paper estimate beside the measurement (`friendsLiveDay` in `tools/budget/model.mjs`: 4 connections and 3600 / `LIVE_RENEW_S` renewals per player-hour, counting only the requests and writes a connection and a renewal must make). It has no D1 reads, no last-close write, and no fan-out to friends, which is where the two columns part:

<!-- budget:live-estimate -->
| Meter, a day at 100 concurrent | Paper estimate | Measured and modeled |
|---|---|---|
| Worker requests | 4,800 | 4,856 |
| Durable Object requests | 3,000 | 4,545 |
| Durable Object duration, GB-s (modeled) | 0 | 47.61 |
| Durable Object rows read | 0 | 2,447 |
| Durable Object rows written | 2,400 | 2,541 |
| D1 rows read | 0 | 127,495 |
| D1 rows written | 14,400 | 17,297 |
<!-- /budget:live-estimate -->

**The friends list** (`GET /friends` with `GET /friends/challenges`): 18 rows read for a player with one friend, 113 for a player with 20 friends who are all connected and hidden, so about 5 rows per friend plus the "raced today" query of section 3 (1 row per racer of the day). The list alone, without the challenges request, reads 7 rows per friend for visible friends in a room (`docs/FRIENDS_PROTOCOL.md` section 3.4).

Existing traffic plus Friends Live, lease 240 s / renew 180 s:

<!-- budget:tiers-live-240 -->
| Meter | Free limit a day | 25 concurrent | 100 concurrent | 250 concurrent | 500 concurrent |
|---|---|---|---|---|---|
| Worker requests | 100,000 | 7,007 (7%) | 28,028 (28%) | 70,069 (70%) | 140,138 (140%) |
| Durable Object requests | 100,000 | 1,931 (1.9%) | 7,723 (7.7%) | 19,308 (19%) | 38,616 (39%) |
| Durable Object duration, GB-s (modeled) | 13,000 | 72.31 (0.6%) | 289 (2.2%) | 723 (5.6%) | 1,446 (11%) |
| Durable Object rows read | 5,000,000 | 5,684 (0.1%) | 22,734 (0.5%) | 56,836 (1.1%) | 113,672 (2.3%) |
| Durable Object rows written | 100,000 | 5,716 (5.7%) | 22,866 (23%) | 57,164 (57%) | 114,328 (114%) |
| D1 rows read | 5,000,000 | 133,350 (2.7%) | 1,550,482 (31%) | 8,961,606 (179%) | 34,874,550 (697%) |
| D1 rows written | 100,000 | 9,957 (10%) | 39,829 (40%) | 99,572 (100%) | 199,143 (199%) |
| **Tightest meter** |  | **D1 rows written, 10%** | **D1 rows written, 40%** | **D1 rows read, 179%** | **D1 rows read, 697%** |
<!-- /budget:tiers-live-240 -->

Lease 360 s / renew 300 s:

<!-- budget:tiers-live-360 -->
| Meter | Free limit a day | 25 concurrent | 100 concurrent | 250 concurrent | 500 concurrent |
|---|---|---|---|---|---|
| Worker requests | 100,000 | 7,007 (7%) | 28,028 (28%) | 70,069 (70%) | 140,138 (140%) |
| Durable Object requests | 100,000 | 1,871 (1.9%) | 7,483 (7.5%) | 18,708 (19%) | 37,416 (37%) |
| Durable Object duration, GB-s (modeled) | 13,000 | 71.38 (0.5%) | 286 (2.2%) | 714 (5.5%) | 1,428 (11%) |
| Durable Object rows read | 5,000,000 | 5,684 (0.1%) | 22,734 (0.5%) | 56,836 (1.1%) | 113,672 (2.3%) |
| Durable Object rows written | 100,000 | 5,716 (5.7%) | 22,866 (23%) | 57,164 (57%) | 114,328 (114%) |
| D1 rows read | 5,000,000 | 127,350 (2.5%) | 1,526,482 (31%) | 8,901,606 (178%) | 34,754,550 (695%) |
| D1 rows written | 100,000 | 8,757 (8.8%) | 35,029 (35%) | 87,572 (88%) | 175,143 (175%) |
| **Tightest meter** |  | **D1 rows written, 8.8%** | **D1 rows written, 35%** | **D1 rows read, 178%** | **D1 rows read, 695%** |
<!-- /budget:tiers-live-360 -->

Lease 660 s / renew 600 s:

<!-- budget:tiers-live-660 -->
| Meter | Free limit a day | 25 concurrent | 100 concurrent | 250 concurrent | 500 concurrent |
|---|---|---|---|---|---|
| Worker requests | 100,000 | 7,007 (7%) | 28,028 (28%) | 70,069 (70%) | 140,138 (140%) |
| Durable Object requests | 100,000 | 1,826 (1.8%) | 7,303 (7.3%) | 18,258 (18%) | 36,516 (37%) |
| Durable Object duration, GB-s (modeled) | 13,000 | 70.69 (0.5%) | 283 (2.2%) | 707 (5.4%) | 1,414 (11%) |
| Durable Object rows read | 5,000,000 | 5,684 (0.1%) | 22,734 (0.5%) | 56,836 (1.1%) | 113,672 (2.3%) |
| Durable Object rows written | 100,000 | 5,716 (5.7%) | 22,866 (23%) | 57,164 (57%) | 114,328 (114%) |
| D1 rows read | 5,000,000 | 122,850 (2.5%) | 1,508,482 (30%) | 8,856,606 (177%) | 34,664,550 (693%) |
| D1 rows written | 100,000 | 7,857 (7.9%) | 31,429 (31%) | 78,572 (79%) | 157,143 (157%) |
| **Tightest meter** |  | **D1 rows written, 7.9%** | **D1 rows written, 31%** | **D1 rows read, 177%** | **D1 rows read, 693%** |
<!-- /budget:tiers-live-660 -->

Each lease setting's tightest meter per tier, and the setting to use. "Recommended" is the shortest lease (the freshest presence) that keeps every meter under 70 percent:

<!-- budget:lease-pick -->
| Concurrent players | Lease 240 / 180 s | Lease 360 / 300 s | Lease 660 / 600 s | Recommended LIVE_LEASE_S / LIVE_RENEW_S |
|---|---|---|---|---|
| 25 | D1 rows written 10% | D1 rows written 8.8% | D1 rows written 7.9% | 240 / 180 |
| 100 | D1 rows written 40% | D1 rows written 35% | D1 rows written 31% | 240 / 180 |
| 250 | D1 rows read 179%, D1 rows written 100% | D1 rows read 178%, D1 rows written 88% | D1 rows read 177%, D1 rows written 79% | none fits (660 / 600 is the least over) |
| 500 | D1 rows read 697%, D1 rows written 199% | D1 rows read 695%, D1 rows written 175% | D1 rows read 693%, D1 rows written 157% | none fits (660 / 600 is the least over) |
<!-- /budget:lease-pick -->

## 7. Safe operating limit

<!-- budget:limits -->
| Traffic | Highest tier with every meter under 70% | Most concurrent players under 70% | Most concurrent players under 100% | Meter that gives out first |
|---|---|---|---|---|
| Existing game alone | 100 | 158 | 189 | D1 rows read |
| Existing game + Friends Live, lease 240 / renew 180 s | 100 | 153 | 184 | D1 rows read |
| Existing game + Friends Live, lease 360 / renew 300 s | 100 | 154 | 185 | D1 rows read |
| Existing game + Friends Live, lease 660 / renew 600 s | 100 | 155 | 186 | D1 rows read |
<!-- /budget:limits -->

Read with the assumptions of section 4 in mind:

- **Highest tier where every meter stays under 70 percent: 100 concurrent players**, for the existing game alone and with Friends Live at any of the three lease settings. At 100 the tightest meter is D1 rows read at 28 percent (existing alone) or D1 rows written at 40 percent (with Friends Live at the default lease).
- **Safe operating limit with Friends Live: about 153 concurrent players** at the default lease (every meter under 70 percent); the existing game alone reaches about 158. The first meter reaches 100 percent at about 184 (189 without Friends Live).
- **What gives out first is D1 rows read, and it is the existing game, not Friends Live.** At 250 concurrent the existing game reads 8.6 million D1 rows a day against 5 million allowed (173 percent); at 500 it is 685 percent. Friends Live adds 0.3 million at 250 (6 percent of the limit), which is why it moves the safe limit by only five players. When that limit is passed, D1 queries fail for the rest of the day, and every signed-in route starts with a D1 read, so the Daily Race, leaderboards, friends, progress sync and joining a match all stop until midnight UTC. Solo play goes on.
- **At 500 concurrent three more meters of the existing game are over on their own:** Worker requests 116 percent, D1 rows written 113 percent, Durable Object rows written 102 percent. So 500 concurrent does not fit Free, with or without Friends Live.
- **The meter Friends Live leans on is D1 rows written:** 17 percent of the limit at 100 concurrent and 43 percent at 250, at the default lease, on top of the existing game's 23 and 56. At 250 the total is 100 percent with lease 240 / renew 180, 88 percent with 360 / 300 and 79 percent with 660 / 600. So even the longest lease does not bring 250 under 70 percent by itself.
- **Recommended `LIVE_LEASE_S` / `LIVE_RENEW_S` per tier:**
  - 25 concurrent: 240 / 180 (the default). D1 rows written 10 percent.
  - 100 concurrent, and up to the safe limit of about 153: 240 / 180. D1 rows written 40 percent at 100. Nothing longer is needed.
  - 250 concurrent: 660 / 600, and it still does not fit: D1 rows read is at 177 percent because of the existing game, and D1 rows written at 79 percent. It needs the leaderboard queries made flat and the existing game's own writes cut (section 8).
  - 500 concurrent: no setting fits.
- Durable Object requests, duration and rows read are nowhere near their limits at any tier (Durable Object requests 39 percent at 500 with Friends Live).

What the limit would be if the four growing queries of section 3 read a fixed number of rows instead (a what-if from the same model, **not measured**; section 8 says how, and `docs/LEADERBOARD_READS.md` is the change that does it):

<!-- budget:limits-flat -->
| Traffic | Highest tier with every meter under 70% | Most concurrent players under 70% | Most concurrent players under 100% | Meter that gives out first |
|---|---|---|---|---|
| Existing game alone | 250 | 302 | 431 | Worker requests |
| Existing game + Friends Live, lease 240 / renew 180 s | 100 | 175 | 251 | D1 rows written |
| Existing game + Friends Live, lease 360 / renew 300 s | 100 | 199 | 285 | D1 rows written |
| Existing game + Friends Live, lease 660 / renew 600 s | 100 | 222 | 318 | D1 rows written |
<!-- /budget:limits-flat -->

## 8. The cheapest fixes

The savings are estimates worked out from the measured rows, **not measurements**. Fix 1 is in the Worker (`docs/LEADERBOARD_READS.md`, migration 0010) and the picture part of fix 3 is too (`docs/REQUEST_PATHS.md`); the unit costs in this document are from before both. Fixes 2 and 4 are not built.

**1. The leaderboard and rank queries (the single biggest cost).** With R players already raced today, one view of the leaderboard for everyone reads about 7 x R rows. The counters show where they go (measured with 1,203 results in the table): the top-50 query 3,609 rows, the total 2,406, the viewer's own rank 2,406. Submitting a race reads 2 x R (its rank), the friends leaderboard 3 x R, and even opening the Friends screen reads 1 x R (its "raced today" query). Because every racer does this and R grows through the day, the total grows with the square of the players.
- The top-50 query sorts by the ranked time (time plus penalties), which is computed, so the index on `(date, flagged, elapsed_ms)` cannot give the order: every result of the day and its player row is read and sorted. Storing the ranked time in its own column at submit, with an index that starts `(date, flagged, ranked time)`, would let it read about the 50 rows it returns and their players. This needs a migration.
- The total and the rank each join `players` only to leave out banned players, which doubles their rows. Counting from the index alone, and keeping the day's total in one counter row written with the submit, would make the total one row and the rank about half of R at worst.
- The Friends screen's "raced today" query starts from the day's results instead of from the player's few friends. Written to start from `friends` (SQLite keeps the written order for `CROSS JOIN`), it would read about two rows per friend. No migration.
- Caching the leaderboard for a minute does **not** help at this size: there are fewer views in a day than minutes.
- The second table of section 7 is the model with these four queries made flat: the safe limit for the existing game alone rises from about 158 to about 302 concurrent, and the next meter to give out is Worker requests. With Friends Live the next meter is D1 rows written instead, and the safe limit is about 175 concurrent at the default lease, 199 at 360 / 300 and 222 at 660 / 600; then the longer leases are worth having.

**2. Match play: the room writes its whole state on every mark.** Measured for one match: 129 `put` and 5 `setAlarm` for 120 marks, so one Durable Object row written per mark plus 14 for the rest (two `hello`, `ready`, the countdown, the start, the finish, two closes and their alarms). Under the assumptions this is 51 percent of the Free rows written at 250 concurrent and 102 percent at 500, so existing match play fits through 250 and is over at 500.
- **Batching A:** write dragons and wrong tries at once (they decide puffs and the winner); keep claws in memory and write them with the next dragon or the next ping (the client pings every 15 s). About 12 dragon writes, at most 24 ping writes and the 14 others: about 50 rows a match instead of 134, a saving of about 60 percent. If the room is put to sleep between a claw and the next ping, a player who reconnects could miss up to 15 s of their own claws; the referee's decisions are not affected.
- **Batching B:** do not store claws in the room at all (it needs only dragons and puffs to referee; the client keeps its own claws and puts them back after a reconnect). About 26 rows a match, a saving of about 80 percent. This changes what a reconnect sends, so it needs a client change too.
- **Do not batch with a timer.** A pending `setTimeout` keeps the room from hibernating, so the whole match would be billed as duration: about 23 GB-s for a three-minute match against about 1.3 now. At 750 matches a day that is over the 13,000 GB-s limit.
- The two 10-second "no hello" timers are the reason a match costs about 1.3 GB-s at all. That is 9 percent of the limit at 500 concurrent, so it is not worth changing.
- `MatchRoom` (`src/worker/room.js`) does none of this batching: it writes its state on every mark.

**3. Worker requests (116 percent at 500).** Of about 39 per player-hour, 20 are level wins and 9 are launches. In the measured rows each win sends a progress sync and fetches the win picture through the Worker, network first, although a picture file never changes. Serving a picture without the Worker halves the requests of a win, and asking for the picture list once a session instead of twice saves one request a launch. Estimated: about 39 Worker requests per player-hour down to about 25.

**4. D1 rows written (113 percent at 500, and the meter Friends Live leans on).** Per player-hour the existing game writes about 37 rows: 12 last-seen writes, 10 progress syncs for level wins, 6 for the Daily Race, 3 for launches, 3 for matches, and the rest. `devices.last_seen_at` is rewritten whenever it is over a minute old; once every 15 minutes would cut that line from 12 to about 4.

## 9. What fails first, and how

One rule: solo play never depends on any of this.

1. **D1 write quota reached.** Lease writes are skipped silently (dots fade, nothing breaks); creating a challenge answers `503 friends_resting` and the app says "Friend challenges are resting until tomorrow"; room codes still work.
2. **Durable Object quota reached or sockets refused.** The live client backs off (1 s to 30 s, then 5 minutes), stops after 20 failures an hour, and the Friends and waiting screens use the fallback polling.
3. **Kill switch.** Worker variable `LIVE_MODE = ws | poll | off`, returned by the ticket route, so live features can be turned down without an app release.
4. **Reconnect storms** (a deploy drops every socket). Jittered back-off spreads reconnects over 30 s; the ticket route is rate limited per device. Measured: a hundred players reconnecting in the same instant, with no spreading at all, were all served; it cost 200 Worker requests, 100 hub requests, 1,300 D1 rows read and 200 written (section 3).

These four are Friends Live's behaviors, and their tests are listed in section 10. For the existing game this measurement adds one fact to the order: the first limit reached is **D1 rows read**, before any write limit. Read from the code, not tested here: every signed-in route begins with a D1 read in `requireDevice`, so once D1 refuses queries those routes answer `500 server_error` through the Worker's error boundary until the next UTC day, while the game itself, served as static files, keeps working for solo play.

## 10. Where each failure behavior is tested

Every failure behavior of section 9 has a test:

| Behavior | Tested by |
|---|---|
| A forced D1 quota error: lease writes are skipped without an error reaching the player, `POST /h2h/challenge` answers `503 friends_resting`, room codes still work | Server: `test/worker/live-degrade.test.js`. The app's message "Friend challenges are resting until tomorrow", with the board put back: `app/src/game/live/challengeSend.test.ts` |
| A refused socket: the client backs off 1 s to 30 s, then 5 minutes, stops after 20 failures in an hour, and the screens fall back to polling | `app/src/platform/liveClientBackoff.test.ts` (the waits and the stop), `app/src/game/live/inboxPolling.test.ts` (the screens polling after it). Server: a hub that cannot be reached or cannot read D1 answers a plain `503 live_unavailable` and opens nothing (`test/worker/live-degrade.test.js`) |
| `LIVE_MODE=off` and `LIVE_MODE=poll` are obeyed: no socket, and for `off` no polling either | Server: `test/worker/live-degrade.test.js` (no ticket, `503 live_off`, the rest of the API untouched). Client: `app/src/platform/liveClient.test.ts`, `app/src/game/live/inboxPolling.test.ts` |
| 100 simultaneous reconnects: all are served or refused cleanly, the ticket rate limit holds, no lease is left wrong | In the test runtime: `test/worker/live-degrade.test.js` and `test/worker/live-ticket.test.js`. **End to end: `node tools/budget/storm.mjs`**, real sockets through the Worker routes of a local `wrangler dev` to a hundred hubs, with the leases read from the local database after each step. It exits with an error unless every reconnect was served or refused cleanly, every player with a socket holds a live lease and every other lease is 0, an overlapping reconnect wrote no lease 0, and one device got exactly six tickets in a minute and `429` after that. It needs a local server and about a minute, so it is not part of `npm test`; `measure.mjs` runs the same steps on every measurement and writes the outcome into `unit-costs.json`, where `tools/budget/live.test.mjs` checks it (the recorded run: 100 of 100 served both times, 6 tickets given and 4 refused) |
