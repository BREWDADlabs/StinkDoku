# Friends Live protocol

Friends Live is the live part of Friends: a friend can be seen online (only if they chose that), a challenge pops up on the friend's screen, and the match starts by itself once both players are in the room. This file is the contract between the Worker and the client: the data, the routes, the socket frames, and what the client does around them. Where a rule is also in a fixture, the fixture wins and nothing else may restate it:

- `test/fixtures/invite-transitions.json`: the invitation state machine, row by row (section 4).
- `test/fixtures/privacy-matrix.json`: what a friend can learn (section 5).
- `app/src/game/live/parkedFields.ts`: which game fields are in a parked snapshot (section 9).

Sections 1 to 8 are the server (data, routes, the invitation state machine, privacy, the live socket, challenge rooms) and what the challenger is told. Sections 9 to 13 are the client (the parked game, the live socket client and its inbox, the pop-up, the Friends screen). Section 14 is the two-client test suite. Each section names the files that implement it.

**The v106 client** is the client that was released before Friends Live and knows none of it. It is still installed on players' devices, so every route and frame it uses keeps answering as it expects (sections 3.9, 7.2 and 14.3).

Not covered by any automated test: the live socket handshake and a whole challenge inside the iOS and Android app shells (section 11).

## 1. Conventions

- Base path `/api/v1`. Bodies are JSON (`Content-Type: application/json`), at most 8192 bytes (`413 payload_too_large`), bad JSON is `400 bad_json`.
- Sign-in: `Authorization: Device <deviceId>.<deviceKey>` (`requireDevice`). Missing or wrong: `401 bad_auth`. Every route below needs it unless it says otherwise.
- Errors: `{ "error": "<code>" }` with the status given. `409` and `410` answers of the invitation routes also carry `"state"`.
- Times are milliseconds since 1970 (server clock, `nowMs(env)`), ids are UUIDs, room codes match `ROOM_CODE_RE` (6 characters).
- Roles: the **challenger** is `h2h_invites.from_id`, the **recipient** is `to_id`. Both are player ids, so a second device of the same player is the same actor.
- **D1 first, then notify.** A route commits its D1 change, answers, and pushes to hubs inside `ctx.waitUntil`. A push is never awaited by the response and may be lost; clients re-read on every connect, reconnect and return to the foreground.

## 2. Data (migration 0009)

| Table | Columns added or used |
|---|---|
| `players` | `show_online INTEGER NOT NULL DEFAULT 0`, `allow_challenges INTEGER NOT NULL DEFAULT 1` |
| `presence` | `player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE`, `lease_until INTEGER NOT NULL` |
| `h2h_invites` | existing `room_code` (primary key), `from_id`, `to_id`, `n`, `created_at`, `expires_at`, `consumed_at`; new `state TEXT NOT NULL DEFAULT 'pending'`, `resolved_by TEXT` (player id, or null when nobody or the room did it), `shown_at INTEGER`, `updated_at INTEGER` |
| index | `CREATE UNIQUE INDEX idx_h2h_invites_open ON h2h_invites(from_id, to_id) WHERE state IN ('pending','deferred')` |
| `active_rooms` | existing `player_id`, `room_code`, `updated_at`; new `playing INTEGER NOT NULL DEFAULT 1`. A row with `playing = 1` means "in a match". A row with `playing = 0` only lets "delete my data" and a merge find the room (section 6, "What `match` means") |

Constants: invite lifetime `INVITE_TTL_MS = 540000` (9 minutes; the room lobby lives 10). Rows are deleted (any state) once `expires_at <= now - 600000`; a request for a deleted or unknown code is `404 no_challenge`. `consumed_at` is still written (to `updated_at`) when a row becomes `accepted`, so nothing that reads it breaks.

Implemented in `migrations/0009_friends_live.sql`, `src/worker/visibility.js` and `src/worker/privacy.js`:

- **Rows written before 0009.** A row with `consumed_at` set becomes `accepted` with `resolved_by = to_id` and `updated_at = consumed_at` (before 0009 an invite was marked used only when its recipient joined). Before 0009 one pair could have several unused invites in one direction; of those only the newest (`created_at`, then `room_code`) stays `pending`, the older ones become `canceled` with `resolved_by = null`, expired ones included, so the unique index can be created. Nothing is deleted by the migration.
- **`visibility.js`** is the only Worker file that names `show_online` (a test reads every file in `src/worker/` and fails otherwise). It exports `visibleTo(env, viewerId, subjectId)` and, for the owner's own switches, `readPrivacy(env, playerId)` and `writePrivacy(env, playerId, change)`.
- **Merging two players** (`mergePlayers`) re-keys invitations with `update or ignore`: an open invite of the joining player that would collide with one the surviving player already has (same friend, same direction) is not moved and is removed with the joining player.

Worker variables: `LIVE_MODE` = `ws` | `poll` | `off` (default `ws`), `LIVE_LEASE_S` (default 240), `LIVE_RENEW_S` (default 180). Rate limit `RL_LIVE`: 6 a minute per device.
How they are read (`liveSettings` in `src/worker/live.js`): a missing `LIVE_MODE` is `ws`; a value that is none of the three (a typing mistake) is treated as `off`, so the kill switch fails towards off. The two times must be whole seconds from 10 to 3600 with `LIVE_RENEW_S` smaller than `LIVE_LEASE_S`; otherwise 240 and 180 are used.

## 3. HTTP routes

| Method and path | Purpose |
|---|---|
| `POST /live/ticket` | Get a socket ticket and the live settings |
| `GET /live/ws` | Open the live socket (WebSocket upgrade) |
| `PUT /device/privacy` | Change the two privacy switches |
| `GET /device` | The player's own record; includes `showOnline`, `allowChallenges` |
| `GET /friends` | The friends list; each friend has `state`, `challengeable`; `requests` lists incoming friend requests |
| `POST /friends` | Add by code: sends a friend request (or accepts theirs, when they asked first) |
| `POST /friends/requests/:id/accept` | The player asked accepts (`:id` is the asker) |
| `POST /friends/requests/:id/decline` | The player asked declines; the asker is not told |
| `POST /friends/platform` | Verified Game Center friends who play: each gets a friend request, nobody is befriended |
| `POST /h2h/challenge` | Create an invitation |
| `GET /friends/challenges` | Open invitations in and out |
| `POST /friends/challenges/:code/accept` | Recipient accepts |
| `POST /friends/challenges/:code/decline` | Recipient says not now |
| `POST /friends/challenges/:code/defer` | Recipient's app is busy (race or match) |
| `POST /friends/challenges/:code/shown` | Recipient's app put the pop-up on screen |
| `DELETE /h2h/challenge/:code` | Challenger cancels |
| `DELETE /friends/challenges/:code` | Legacy (v106 client): same as accept |

### 3.1 `POST /live/ticket`

Request: no body. Limited by `RL_LIVE` per device.

`200`:
```json
{ "mode": "ws", "ticket": "live1.<playerId>.<deviceId>.<exp>.<nonce>.<sig>", "expiresAt": 1763424030000, "renewS": 180, "leaseS": 240 }
```
- When `LIVE_MODE` is `poll` or `off` the body is `{ "mode": "poll" }` or `{ "mode": "off" }` with no ticket. `poll`: the client uses fallback polling only (section 10). `off`: no live features at all, no polling.
- Ticket: `exp` is the expiry in ms (`now + 30000`); `nonce` is 16 random bytes, base64url; `sig = base64url(HMAC-SHA256(TOKEN_SECRET, "live1.<playerId>.<deviceId>.<exp>.<nonce>"))`, compared in constant time. Only base64url characters, hyphens and dots, which are legal in a subprotocol value. A ticket is used once; every connection attempt asks for a new one.
- Errors, in this order: `401 bad_auth`, `403 banned`, `429 rate_limited` (also when the mode is `poll` or `off`), `500 server_error` when `TOKEN_SECRET` is not configured.
- The answer carries `Cache-Control: no-store`.
- The signature is compared as text, so a signature has exactly one accepted spelling.
- The ticket is never logged and never placed in a URL (`test/worker/live-log.test.js` spies on every `console` method of the Worker and the hub through connects, refusals and errors).

### 3.2 `GET /live/ws`

Request headers: `Upgrade: websocket` and `Sec-WebSocket-Protocol: sd-live, <ticket>` (the browser sends this for `new WebSocket(url, ['sd-live', ticket])`). No `Authorization` header (browsers cannot set one on a socket) and **no query string**.

Checked in this order, each refusal is a normal JSON response and no upgrade (a browser reports every one of them as close code 1006):

| Check | Answer |
|---|---|
| `LIVE_MODE` is not `ws` | `503 live_off` |
| not a WebSocket upgrade | `426 upgrade_required` |
| the URL has a query string | `400 no_query` |
| the header is not exactly two values, the first `sd-live` | `401 bad_ticket` |
| ticket malformed, signature wrong, or `exp <= now` | `401 bad_ticket` |
| (in the hub) nonce already used | `401 bad_ticket` |
| (in the hub) the device no longer exists, belongs to another player, or the player is banned | `401 bad_ticket` |
| the hub cannot be reached, or it cannot read D1 for the `hello` | `503 live_unavailable` |

Then the Worker forwards the request, unchanged, to `env.HUB.idFromName(playerId)`. The hub reads the ticket from the same header and checks signature and expiry again (so nothing but a signed ticket opens a socket, whatever calls the hub), then the nonce, then the device. It answers `101` with the header `Sec-WebSocket-Protocol: sd-live`. It never echoes the ticket. A refused attempt that got as far as the nonce check has used the ticket up.

### 3.3 `PUT /device/privacy`

Request: `{ "showOnline"?: boolean, "allowChallenges"?: boolean }`. At least one of the two keys; each of the two that is present must be a JSON boolean, anything else (also a body that is not a JSON object) is `400 bad_privacy`. Other keys are ignored. Errors: `401 bad_auth`, `400 bad_json`. A banned player may still change their own switches.
`200`: `{ "showOnline": false, "allowChallenges": true }` (the stored values after the change). When `showOnline` really changed (the stored value is different from before), the player's hub is told inside `ctx.waitUntil` (`friendChanged(playerId, { showOnline })`, best effort) so friends get a `friend` event. Saving the value it already had tells nobody.
`GET /device` returns the same two fields beside its other ones. Defaults: `showOnline: false`, `allowChallenges: true`.

### 3.4 `GET /friends`

Each friend carries, after the fields the v106 client reads:
- `state`: `"online"` | `"match"` | `null`. `null` whenever `visibleTo(viewer, friend)` is false. Otherwise `"match"` if the friend has an `active_rooms` row with `playing = 1`, else `"online"` if `presence.lease_until > now`, else `null`.
- `challengeable`: `friend.allow_challenges = 1` (a setting, not activity, so it does not go through `visibleTo`).

`visibleTo(viewer, subject)` (`src/worker/visibility.js`) is true only when `subject.show_online = 1`, the two are friends, and the subject is not banned. It is the only code that reads `show_online`.

Implementation (`src/worker/friends.js`):
- The two keys come after the seven the v106 client reads (`id`, `nickname`, `streak`, `bestStreak`, `playedToday`, `source`, `vsMe`).
- `state` for the whole list is one statement, `visibleStates(env, viewerId, now)` in `visibility.js`: the list form of `visibleTo`, with the same three conditions, so the list costs one more statement and not one per friend. A test checks that it agrees with `visibleTo` friend by friend. Measured: 4 rows read per friend who is visible and active, 2 per hidden friend, plus 1.
- A lease counts while `lease_until > now`; at `lease_until` and after, and at 0, the state is `null`.
- `match` wins over the lease: a visible friend with a playing row in `active_rooms` reads `match` even with no live lease (see section 6 for when a row is playing).

### 3.4.1 Friend requests (migration 0012)

Adding a friend asks the other player. `POST /friends { code }` writes a `friend_requests` row and answers `{ requested: true, friend: { nickname } }` (the public name only). When the other player had already asked, it accepts their request instead and answers `{ added: true, friend: { id, nickname } }`. It is idempotent; asking yourself is `409 self_code`; asking a friend is `409 already_friends`; the friend caps and `RL_FRIENDS` stay. A platform match (`POST /friends/platform`) writes a request with source `platform` and never a friendship, however often both sides sync; it answers `{ linked: 0, requested }`.

A platform match goes only to an identity the server verified (migration 0013 and after): a friend hash is looked up in `platform_identities`, the Game Center accounts claimed with Apple's signature (`POST /link/platform`), stored as `sha256("gc-team:" + teamPlayerID)`. The app hashes its Game Center friends' team player ids the same way. The `selfHash` a client sends is stored in `device_platforms` but nobody is matched on it, so claiming another player's hash gets you nothing. Play Games gives the server no identity to verify, so an Android sync asks nobody. Apps that send the older `sha256("ios:" + gamePlayerID)` friend hashes still get `200 { linked: 0, requested: 0 }`. `POST /friends/platform` has the `RL_FRIENDS` limit too (`429 rate_limited`).

A decline is remembered for 30 days (`DECLINE_MEMORY_MS`, table `friend_declines`): in that time neither an add by code nor a platform sync writes a request from the same asker to the player who declined. The player who declined can still ask the asker. A player holds at most 50 open requests (`MAX_INCOMING_REQUESTS`); a request past that is not written. In both cases an add by code answers the usual `{ requested: true, friend: { nickname } }`, so the asker cannot tell a decline or a full list from a request that is waiting. Accepting removes any remembered decline between the two, and linking devices moves remembered declines to the merged player.

`GET /friends` carries `requests: [{ id, nickname }]`, newest first, at most 50: the requests waiting for the viewer, without banned askers. `nickname` is the asker's public name (`publicNickname`), because the asker is not a friend yet. Accepting writes the friendship both ways with the request's source and removes the requests between the two; declining removes the request. Removing a friend also removes any request between the two, so only a new request that is accepted brings the friendship back. It also cancels every open challenge between the two, in both directions (`state = 'canceled'`, `resolved_by` null), in the same batch; then `invite_gone` (`state: "canceled"`) goes to each recipient and each room gets `endLobbyForHost(challengerId)` (section 7), so an ex-friend can no longer accept or join. Linking devices moves open requests to the merged player.

A pending request is not a friendship: it gives the asker no `state`, no list entry and no challenge (`visibleTo` and `visibleStates` read `friends` only), and the asker is never told whether it was accepted or declined except by the friend appearing.

Apps released before requests (v106 and later builds up to this change) read any `200` from `POST /friends` as an add: they show "{name} added!" with the public name, then reload a list that does not have the new friend yet. They have no way to accept a request; their player sees it once on a new app, or asks back by code (which accepts it).

### 3.5 `POST /h2h/challenge`

Request: `{ "friendId": "<uuid>", "n"?: 5 | 6 | 7 }` (`n` defaults to 6).
`200`: `{ "roomCode": "ABC234" }` and nothing else. The bytes and the code path are the same whether the friend is connected, in a match, offline, visible or hidden.

Steps:
1. `401 bad_auth`, `403 banned`, `429 rate_limited` (`RL_CHALLENGE`), `400 bad_friend` (not a UUID), `403 not_friends`.
2. Friend has `allow_challenges = 0`: `403 challenges_off`.
3. **Crossing invite.** If an open, unexpired invite from the friend to this player exists, run `accept` on it as this player and answer `{ roomCode }` of that room. No new invite. If that accept does not answer `200` (the friend canceled a moment ago, the room left its lobby), start again at step 3; the invite is no longer open, so the next round makes a new one.
4. **Same invite again.** If an open, unexpired invite from this player to the friend exists, answer its `{ roomCode }` (whatever `n` the repeat asked for).
5. Otherwise create a challenge room (section 7) and, in one D1 batch:
   - delete rows past their retention;
   - set every other open invite of this challenger to `canceled` with `resolved_by = null`. "Other" means every open row of the challenger except an unexpired one to this same friend: expired rows to this friend are closed here (they still hold the unique slot), an unexpired one is left so that two creates racing each other meet at the index instead of canceling each other;
   - insert the new row (`state = 'pending'`, `expires_at = now + INVITE_TTL_MS`) **unless an open, unexpired invite from the friend to this player exists by now** (`insert ... select ... where not exists`). D1 runs writes one after the other, so of two friends challenging each other at the same moment exactly one insert lands; the other inserts nothing and starts again at step 3, where it accepts the invite that landed. That request's other open invites were canceled by its batch all the same: it is joining a room now.
   If the insert hits the unique index (two creates of the same challenge raced), the whole batch is undone; start again at step 3, where step 4 answers the winner's `roomCode`.
   After three rounds without an answer: `500 room_error`. A room made in step 5 and then not used (the request ended in step 3 or 4 of a later round) is left to its own lobby timer.
6. A D1 quota error anywhere (Cloudflare's "exceeded D1's free tier daily row read/write limit"): `503 friends_resting`. Room creation failure: `500 room_error`.
7. In `ctx.waitUntil`: push `invite` to the recipient's hub and `invite_gone` (`state: "canceled"`) to the recipient of each invite canceled in step 5. A request that ended in step 3 pushes what `accept` pushes; one that ended in step 4 pushes nothing.

### 3.6 `GET /friends/challenges`

`200`:
```json
{
  "challenges": [ { "roomCode": "ABC234", "n": 6, "fromId": "<uuid>", "fromNickname": "Zippy", "createdAt": 0, "expiresAt": 0, "state": "pending", "shownAt": null } ],
  "outgoing":   [ { "roomCode": "DEF567", "n": 6, "toId": "<uuid>", "toNickname": "Momo", "createdAt": 0, "expiresAt": 0, "status": "sent" } ]
}
```
- `challenges`: invites to this player with `state` in (`pending`, `deferred`), `expires_at > now`, challenger not banned, newest first, at most 20. The first five keys are what the v106 client reads.
- `outgoing`: this player's own invite that is still worth showing (at most one, the newest: `expires_at > now` and state not `canceled`). `status` is `sent` | `shown` | `deferred` | `declined` | `accepted`. When `visibleTo(challenger, recipient)` is false, `status` is `sent` for every state except `accepted`. Otherwise, the first that fits: `accepted`; `declined`; `shown` when `shown_at` is set (also on a `deferred` row: a pop-up that came up after the recipient's match is the newer fact); `deferred`; `sent`. The stored `state` and `shown_at` are not in an `outgoing` entry.
- Clients treat `outgoing` and every key after the first five as optional, so they also work against a Worker that answers `{ challenges }` only.

### 3.7 Recipient actions: `POST /friends/challenges/:code/{accept|decline|defer|shown}`

No body. `:code` not a room code, no such row, or the caller is not the recipient: `404 no_challenge`.

| Action | `200` body |
|---|---|
| `accept` | `{ "state": "accepted", "roomCode": "ABC234", "n": 6 }` |
| `decline` | `{ "state": "declined" }` |
| `defer` | `{ "state": "deferred" }` |
| `shown` | `{ "state": "pending" }` or `{ "state": "deferred" }` (the state is not changed; `shown_at` is set once) |

Lost a race: `409 { "error": "invite_conflict", "state": "<accepted|declined|canceled>" }`. Open but past `expires_at`: `410 { "error": "invite_expired", "state": "expired" }`. The exact answer for every state and event is section 4.

`accept` has one more check after its `UPDATE` changed a row: the room itself must still take the guest (`ROOM.guestAccepted()`, section 7: the room is in its lobby **and** its lobby deadline has not passed, even if the alarm for that deadline has not run yet), else `410 invite_expired`. The same call starts the host's 20-second wait for the guest. The row stays `accepted` in that case (state never moves backwards); a retry then answers `200` and the room socket reports `no_room`, which the client already treats as "restore my game".

Pushes (in `ctx.waitUntil`): to the challenger `invite_status` (through the privacy rule, section 5); to the recipient's own hub `invite_gone` after accept and decline, so the pop-up closes on their other devices. A push is sent only by the request that changed the row: a retry and a lost race push nothing, and `shown` tells the challenger only the first time (when it set `shown_at`). An accept that answers `410` because the room left its lobby pushes `invite_gone` to the recipient and nothing to the challenger. The `visibleTo` read for a gated `invite_status` also runs inside `ctx.waitUntil`.

### 3.8 Challenger action: `DELETE /h2h/challenge/:code`

No body. Not the challenger of that row, or no row: `404 no_challenge`. `200 { "state": "canceled" }`, `409` and `410` as above.
Whenever the row exists and the caller is its challenger, whatever the answer (`200`, `409` with any state, `410`), the route also calls `ROOM.endLobbyForHost(challengerId)` (section 7): the host is leaving. So the room of a challenge that a visible friend declined, or that ran out, does not stay until its lobby timer (`test/worker/challenge-leave-after.test.js`). The room ends itself only while it is a lobby, whether or not the challenger ever opened a socket to it: everyone seated gets `game_over abandoned`, and the room is gone (`no_room`, close `4004`, for a guest who was joining). From the countdown on the call does nothing, so a cancel never ends or forfeits a match. The check and the ending are one step inside the room, so a countdown cannot begin between them. Push: `invite_gone` (`state: "canceled"`) to the recipient, only when this request canceled the row.
**Privacy exception:** if the row is `declined` and `visibleTo(challenger, recipient)` is false, the answer is `200 { "state": "canceled" }` (the stored state stays `declined`). A `409 declined` would reveal that a hidden player is there (fixture rows `hiddenRecipient`).
**Same work, so the same time.** Every `200 canceled` runs the same three statements in the same order before it answers: the conditional `UPDATE`, one read of the row, and the `visibleTo` read. A cancel that worked does the two reads although it does not need their answers (`test/worker/cancel-timing.test.js` compares the statement lists of a real cancel and of a hidden friend's "not now").

### 3.9 Legacy `DELETE /friends/challenges/:code`

The v106 client calls this when it joins a challenge. It runs `accept`. `200`: `{ "dismissed": true, "state": "accepted", "roomCode": "ABC234" }`. Every `409`, `410` and `404` of accept is answered as the old `404 no_challenge`. Because it is accept, calling it again answers the same `200` (the v106 client ignores the answer and opens the room).

## 4. Invitation state machine

Stored states: `pending`, `deferred`, `accepted`, `declined`, `canceled`. `expired` is derived and never stored: `state in ('pending','deferred') and expires_at <= now`. A terminal row (`accepted`, `declined`, `canceled`) is never "expired"; it answers after `expires_at` exactly as before it.

| Event | Who | From | To |
|---|---|---|---|
| create | challenger | none | `pending` |
| `defer` | recipient | `pending` | `deferred` (not consumed, still deliverable) |
| `shown` | recipient | `pending`, `deferred` | unchanged; sets `shown_at` if it is null |
| `accept` | recipient | `pending`, `deferred` | `accepted` |
| `decline` | recipient | `pending`, `deferred` | `declined` |
| `cancel` | challenger, or the room closing (`resolved_by = null`) | `pending`, `deferred` | `canceled` |

One statement per transition; `meta.changes = 1` means it happened:
```sql
update h2h_invites set state = ?, resolved_by = ?, updated_at = ?
where room_code = ? and <to_id or from_id> = ? and state in (<from states>) and expires_at > ?
```
(`defer` uses `state = 'pending'`; `shown` is `set shown_at = coalesce(shown_at, ?)` with the same `where`.)

When it changes 0 rows the route reads the row once (`where room_code = ? and <owner column> = ?`) and answers the first line that fits:

| Row | Answer |
|---|---|
| no row | `404 no_challenge` |
| `pending` or `deferred` with `expires_at <= now` | `410 invite_expired`, `state: "expired"` (this comes before the retry lines: an expired `deferred` row answers `410` to `defer` too) |
| `defer`, and the row is `deferred` and not expired | retry: `200` (`shown` never gets here: its update matches every open, unexpired row) |
| `accepted`, `declined` or `canceled`, it is the state this event produces **and** `resolved_by` is this player | retry: `200`, same body as the first time |
| `accepted`, `declined` or `canceled` otherwise (reached by anyone else, or a different state than asked) | `409 invite_conflict` with that `state` |

`resolved_by` follows a player through a merge (`mergePlayers` re-keys it), so a retry after linking devices is still a retry.

So in an accept against cancel race one side gets `200` and the other `409`, and both get the same answers again however often they retry. Nothing moves a state backwards.

### The 25 rows

Generated from the fixture; the fixture is the truth. The rows are run with a recipient who is visible (`defaults.recipientVisible` in the fixture): they show the state machine itself. For a hidden recipient, which is what a new player is, the one answer that differs is the challenger's cancel of a `declined` invite (`hiddenRecipient` rows, section 3.8). Setup for each row: the invite is stored in the state on the left, produced by its natural author (`pending`: nobody; `deferred`, `accepted`, `declined`: the recipient; `canceled`: the challenger). **First**: the event's owner sends it. **Retry**: the same player sends it again. **Competitor**: then the other player sends their competing action (`cancel` against a recipient event, `accept` against `cancel`).

| Stored | Event | First | Retry | Competitor |
|---|---|---|---|---|
| pending | defer | 200 deferred | 200 deferred | cancel: 200 canceled |
| pending | accept | 200 accepted | 200 accepted | cancel: 409 accepted |
| pending | decline | 200 declined | 200 declined | cancel: 409 declined |
| pending | cancel | 200 canceled | 200 canceled | accept: 409 canceled |
| pending | shown | 200 pending | 200 pending | cancel: 200 canceled |
| deferred | defer | 200 deferred | 200 deferred | cancel: 200 canceled |
| deferred | accept | 200 accepted | 200 accepted | cancel: 409 accepted |
| deferred | decline | 200 declined | 200 declined | cancel: 409 declined |
| deferred | cancel | 200 canceled | 200 canceled | accept: 409 canceled |
| deferred | shown | 200 deferred | 200 deferred | cancel: 200 canceled |
| accepted | defer | 409 accepted | 409 accepted | cancel: 409 accepted |
| accepted | accept | 200 accepted | 200 accepted | cancel: 409 accepted |
| accepted | decline | 409 accepted | 409 accepted | cancel: 409 accepted |
| accepted | cancel | 409 accepted | 409 accepted | accept: 200 accepted |
| accepted | shown | 409 accepted | 409 accepted | cancel: 409 accepted |
| declined | defer | 409 declined | 409 declined | cancel: 409 declined |
| declined | accept | 409 declined | 409 declined | cancel: 409 declined |
| declined | decline | 200 declined | 200 declined | cancel: 409 declined |
| declined | cancel | 409 declined | 409 declined | accept: 409 declined |
| declined | shown | 409 declined | 409 declined | cancel: 409 declined |
| canceled | defer | 409 canceled | 409 canceled | cancel: 200 canceled |
| canceled | accept | 409 canceled | 409 canceled | cancel: 200 canceled |
| canceled | decline | 409 canceled | 409 canceled | cancel: 200 canceled |
| canceled | cancel | 200 canceled | 200 canceled | accept: 409 canceled |
| canceled | shown | 409 canceled | 409 canceled | cancel: 200 canceled |

Further fixture rows: `expired` (every event on an expired `pending` and an expired `deferred` row is `410`, first, retry and competitor, and writes nothing), `terminalPastExpiry`, `otherActor` (a row canceled by the room is `409 canceled` for the challenger's own cancel: same state, other author), `wrongRole` (`404 no_challenge`), and `hiddenRecipient` (the privacy exception of section 3.8).

### Implementation

`src/worker/invites.js` (the rows and `applyEvent`), `src/worker/challenges.js` (the routes), `src/worker/notify.js` (the hub seam).

- The transition statement is the one above with `returning` added, so the row that changed comes back from the same statement (the accept body needs `n`, the pushes need both player ids). `accept` also sets `consumed_at`.
- **The hub seam.** Every push in this document goes through `notify(env, ctx, playerId, message)`. It runs `hubSeam.deliver(env, playerId, frame)` inside `ctx.waitUntil` and swallows its failure. `message` is a frame, or a function that returns a frame or `null` (used for the `visibleTo` gate). `hubSeam.deliver` is `PlayerHub.push`. The other hub calls (`closeAll`, `dropDevice`, `reconnect`, `friendChanged`) go through `tellHub(env, ctx, playerId, method, ...args)` in the same file, which is best effort in the same way.
- `ctx` is the third argument of the invitation routes; a missing `ctx` (a direct call in a test) only means nothing is registered with `waitUntil`.

## 5. Privacy matrix

What friend A can learn about B. `visible` means B has `show_online = 1`; hidden is the default. Rows and expected values are in `test/fixtures/privacy-matrix.json`.

| Fixture id | What | B visible | B hidden |
|---|---|---|---|
| `list-state` | `state` in `GET /friends` and in `friend` events | `online`, `match` or `null` | always `null`, same JSON shape |
| `challenge-response` | `POST /h2h/challenge` | `{ roomCode }` | byte-identical `{ roomCode }` |
| `response-timing` | when the hub push runs | in `ctx.waitUntil` | the identical path |
| `shown-event` | `invite_status shown` to A | sent | never sent |
| `deferred-event` | `invite_status deferred` to A | sent | never sent |
| `declined-event` | `invite_status declined` to A | sent | never sent; A sees "No answer" when `expiresAt` passes |
| `accepted` | B accepts | `invite_status accepted`, A's room gets its second player | the same (accepting is B's own choice to appear) |
| `challenges-off` | B has `allow_challenges = 0` | `challengeable: false`, `403 challenges_off` | the same (a setting, not activity) |

Also: a hidden player's connect, disconnect, match start and match end send no `friend` event and cause no extra D1 read. A hidden player still receives every invitation while `allow_challenges = 1`. `GET /friends/challenges` `outgoing.status` and the cancel answer follow the same rule (sections 3.6 and 3.8).

## 6. The live socket (`PlayerHub`)

Implemented in `src/worker/live.js` (ticket and the two routes), `src/worker/hub.js` (the object) and the presence queries of `src/worker/visibility.js`.

One hub per player (`idFromName(playerId)`), SQLite-backed, WebSocket Hibernation API, **no alarm and no timer, ever** (a test proves `setAlarm` is never called). It keeps only its sockets (each with an attachment `{ playerId, deviceId, openedAt, renewedAt, seen }`) and one storage key `nonces` (`{ [nonce]: exp }`, read and written once per connection, expired entries pruned in the same write). `seen` is a copy of "this player chose to be seen", refreshed by every lease write; it only lets the hub skip work for a hidden player and is never the reason an event is sent (the fan-out query checks the real switch). All truth is in D1.

Frames are JSON text with a `type`, except the keep-alive, which is the literal text `ping` answered by the literal text `pong` through `setWebSocketAutoResponse` (it never wakes the hub). Frames over 4096 bytes, frames that are not JSON and unknown types are ignored without an answer.

### Client to hub

| Frame | When | Effect |
|---|---|---|
| `ping` (plain text) | every 25 s | `pong`; records the socket's last-seen time (auto-response timestamp) |
| `{ "type": "renew" }` | every `renewS` seconds | Checks in D1 that the device still exists, belongs to this player, and the player is not banned; if not, every socket of that device is closed with `4001`. Sets `presence.lease_until = now + leaseS * 1000`. Closes (`4008`) the player's other sockets that were last heard over 60 s ago ("last heard" is the newer of the socket's opening and its last `ping`). No reply. A `renew` that arrives less than half of `renewS` after the socket opened or last renewed is ignored, so repeating it cannot spend database writes. If D1 cannot be read for the device check, the socket is kept and the next `renew` asks again. |

Everything else a client does goes through the HTTP routes (D1 first).

### Hub to client

| Frame | Sent to | Meaning |
|---|---|---|
| `{ "type": "hello", "mode": "ws", "renewS": 180, "leaseS": 240, "serverTime": 0, "invites": [...], "outgoing": [...], "friends": [ { "id": "<uuid>", "state": "online" } ] }` | the new socket, first frame | `invites` and `outgoing` are exactly the arrays of `GET /friends/challenges` (the same function builds both). `friends` lists only friends whose state is not `null`. The client rebuilds its inbox and friend states from this on every connect. |
| `{ "type": "invite", "invite": { ...as in challenges[] } }` | recipient | A new invitation. |
| `{ "type": "invite_gone", "roomCode": "ABC234", "state": "canceled" }` | recipient (all devices) | That invitation is no longer open (`canceled`, `accepted`, `declined`). Close its pop-up. |
| `{ "type": "invite_status", "roomCode": "DEF567", "status": "shown" }` | challenger | `shown`, `deferred`, `declined` (only when the recipient is visible), `accepted` (always). |
| `{ "type": "friend", "id": "<uuid>", "state": "online" }` | friends of a visible player that hold a live lease, at most 40 per change | `state` is `online`, `match` or `null`. Sent on first open, last close, match start, match end and a change of `show_online`. |
| `{ "type": "reconnect" }` | every socket, before close `4003` | The player was merged into another; get a new ticket. |

### Close codes

| Code | Meaning | Client |
|---|---|---|
| `1000`, `1001`, `1006`, `1012` | normal close, page gone, network or refused handshake, hub restarted | reconnect with back-off (1 s doubling to 30 s with jitter; after 20 failures in an hour stop and use fallback polling) |
| `4001` | device deleted, unlinked, moved to another player, or player banned | fetch one fresh ticket and try once; if that also ends in `4001` or `401`, stop |
| `4003` | merged, after `reconnect` | fetch a fresh ticket and connect at once |
| `4008` | this socket was silent for over 60 s and a sibling renewed | reconnect normally |

### Presence

- **Every** socket open writes `presence.lease_until = now + leaseS * 1000` (not only the first: a reconnect that overlaps the old socket then starts with a full lease instead of whatever the old socket's last `renew` left). `renew` extends it. A close that leaves no socket writes `lease_until = 0`. While one socket is left (a second device, or the new socket of an overlapping reconnect) a close writes nothing, so no lease 0 is ever written for a connected player.
- `friend` events go out on the **first** open and the **last** close only, and only if the player is visible.
- Hidden players get the lease too (internal; only `visibleStates` and `audienceOf` in `visibility.js` read it, each with the rule of `visibleTo`) but send nothing. The lease write itself answers whether the player is visible (`returning` a sub-select), so a hidden player's connect and disconnect run no statement beyond the lease write, and their match start and end run none at all.
- A lease write that fails (the daily D1 write allowance is used up, or the player row is gone) is swallowed: the socket works, pushes arrive, the player just does not show as online. No `friend` event is sent on a failed write.
- With no `renew` (a phone that silently lost its network) nothing is written and nothing is scheduled: the lease simply runs out.
- **What `match` means.** `match` is an `active_rooms` row with `playing = 1`.
  - *Friend challenge rooms:* countdown or playing, nothing else. The row is written with `playing = 0` at `hello` (so "delete my data" and a merge still find the room, and friends see `online`), set to 1 when a countdown begins, and back to 0 when the match ends or a countdown is called off (section 7). Each is one `UPDATE` on a transition the room makes anyway; nothing is written on a timer. The five minutes a finished room is kept are not `match`.
  - *Room-code and quick-match rooms:* the row is written without the column, so it is 1 from `hello` until the room is cleaned up, lobby and the five minutes after the match included. That is on purpose: these rooms behave exactly as the v106 client knows them. Narrowing them too would mean passing the same flag from `handleHello`, and the tests that seat one player in a room-code lobby and expect `match` would have to start a real match instead.
- **Known limit.** A match change of a player who has no live socket at that moment sends no event (the hub would have to read D1 to learn whether the player is visible, and a hidden player must cost nothing). A visible player whose socket was down when their match ended is corrected on the friend's next `hello` or list load.

### Hub RPC (called by Worker routes, `MatchRoom` and other hubs)

No method returns anything: an answer could tell the caller whether the player is connected.

| Method | Caller | Effect |
|---|---|---|
| `fetch(request)` | `GET /live/ws` | ticket check, nonce check, device check, `hello` data, accept, lease, `hello`, `friend` events if first and visible |
| `push(frameOrFrames)` | invitation routes (`hubSeam.deliver`), other hubs | sends each frame to every socket. Not queued behind the hub's other work, so two hubs telling each other cannot wait on each other. |
| `friendChanged(playerId)` | `MatchRoom`, whenever a player's `active_rooms` row starts or stops being a playing one. Room-code and quick-match rooms: the first `hello` of a player (not a reconnect) and the room's cleanup. Challenge rooms: countdown begins, match ends, countdown called off (`setPlaying` in `challenge-room.js`); not at `hello` and not at cleanup | if the player has a socket and may be seen: recomputes the state and sends `friend` events. Otherwise nothing, with no D1 read. |
| `friendChanged(playerId, { showOnline })` | `PUT /device/privacy`, when the value changed | `false`: `friend … null` to the friends holding a live lease. `true`: the current state, unless it is `null`. |
| `closeAll()` | delete my data (before the rows are deleted), ban | closes every socket with `4001`, lease 0, and `friend … null` to friends if the player could be seen |
| `dropDevice(deviceId)` | unlink a device | closes that device's sockets with `4001`; if none is left, lease 0 and `friend` events as for a last close |
| `reconnect()` | player merge (`mergePlayers`, for the joining player) | sends `reconnect`, closes every socket with `4003` |

A socket the hub closes itself stops counting at once, before the peer has answered the close.

## 7. Match-start protocol (friend challenges only)

Implemented in `src/worker/challenge-room.js` (the rules), `src/worker/room.js` (`MatchRoom`, which calls them) and `src/worker/rooms.js` (`createRoom`). Tests: `test/worker/challenge-room*.test.js`.

Accepting an invitation and being connected to a playable match are two things. The accept route answers `200` when the invitation is the guest's and the room can still take them; the **room** then starts the match only when it has both players on a socket.

`createRoom(env, n, { challenge: { hostId, guestId } })` (player ids) stores `challenge` in the room state; `POST /h2h/challenge` passes the challenger and the friend. Rooms made by `POST /h2h/rooms` and by quick match never have it: every frame they send and every rule they follow is the plain `MatchRoom` protocol (they do not send `challenge`, `auto` or `reason`, and never start by themselves, whatever a client says in `hello`).

### 7.1 Frames

The plain `MatchRoom` protocol, with these additions. All of them are extra keys or extra uses of frames the v106 client already ignores or handles.

| Frame | Change in a challenge room |
|---|---|
| client `hello` | The client adds `auto: true` in a room it opened for a friend challenge, as its host or its guest (`{ "type": "hello", "deviceId": "…", "deviceKey": "…", "auto": true }`); in a room-code or quick-match room its `hello` has no such key (it would be ignored there anyway). The v106 client never sends the key. The room stores what the **latest** `hello` of a player said, so a player who comes back with an updated app counts as automatic from then on. |
| `welcome` | gains `"challenge": true`. Example: `{ "type": "welcome", "roomCode": "ABC234", "you": { "slot": "p1", "nickname": "Zippy" }, "phase": "lobby", "players": [...], "challenge": true }` |
| entries of `players` (in `welcome` and `lobby`) | gain `"auto": boolean`: `{ "slot": "p1", "nickname": "Zippy", "connected": true, "ready": false, "auto": true }` |
| `lobby` | may carry `"reason"`: `"not_connected"` (a countdown was called off, 7.3) or `"guest_missing"` (the guest accepted and has not connected, 7.5). Without `reason` it is the plain list of players. |
| `room_full`, close `4002` | also sent to any player who is neither the host nor the guest, even when a seat is free. |

Slots are given in order of arrival (`p1` first), so the guest is `p1` when they connect before the host. `you.slot` in `welcome` says which one a client is.

### 7.2 The start rule

In phase `lobby`, as soon as **both seats are filled, both players are connected and both said `auto`**, the room starts the 3-second countdown itself: the usual `{ "type": "countdown", "startsAt": 0, "n": 6, "regions": [...] }` to both, then `{ "type": "start", "startedAt": 0 }`. It is checked after every `hello` (a first one and a reconnect), right after that `hello`'s `welcome` and `lobby` frames. No `ready` is needed and the client shows no Ready button.

- A `ready` message in such a room is harmless: in the lobby it is stored (the `lobby` frame shows `ready: true`) and starts nothing; during the countdown and the match it is ignored without an answer.
- **A player without `auto` (the v106 client).** If either seated player did not say `auto`, nothing starts by itself and the room behaves like a room-code room for both: each client sees `auto: false` on a player, shows the Ready button and sends `ready`; when both are ready the countdown starts; a drop during that countdown does not call it off (the match starts and the 30-second reconnect window of a running match applies). The client therefore keeps its Ready button for this case.
- A rematch still needs both `rematch` votes; its countdown follows 7.3 like the first one.

### 7.3 A player missing at the start

Applies to a room that starts by itself (both `auto`). A match never starts with one player missing.

- **A drop during the countdown calls it off at once.** The room goes back to `lobby` and sends, to whoever is connected: `{ "type": "lobby", "players": [...], "reason": "not_connected" }`, with `connected: false` on the player who dropped. No `start` follows that `countdown`. **Client rule: a `lobby` frame with `reason: "not_connected"` cancels the countdown on screen**; show "{name} lost connection, waiting…" with Leave. (A `lobby` frame without that reason during a countdown changes nothing; room-code rooms send those.)
- **The end of the countdown checks again.** If a player is not connected at that moment (a close the room never heard of), the same thing happens: `lobby`, the same frame, no `start`.
- **The countdown starts again** when the start rule holds again: the returning player gets `welcome` with `phase: "lobby"`, both get `lobby` (no reason), then both get a new `countdown` with a new `startsAt` (a full 3 seconds).
- **How long the room waits.** The lobby after a called-off countdown lasts 60 seconds from the call-off (`REJOIN_MS`); every call-off starts the 60 seconds again. Then the room ends: `{ "type": "game_over", "reason": "abandoned", "winner": null }` to whoever is connected, and the room is gone.
- A player who opens a second socket before the first one closed (a reconnect that overlaps) is not dropped when the older socket closes. This is so in every phase of a challenge room.
- No match is recorded for a called-off countdown, and friends stop seeing `match` (section 6).

### 7.4 The host cancels or leaves in the lobby

`DELETE /h2h/challenge/:code` (section 3.8) calls the room's `endLobbyForHost(playerId)`.

| Room is | What happens |
|---|---|
| a lobby (also the lobby after a called-off countdown) | Everyone seated gets `{ "type": "game_over", "reason": "abandoned", "winner": null }`. The room's storage is deleted. It does not matter whether the host ever opened a socket to the room. |
| in `countdown`, `playing` or `finished` | Nothing. The RPC answers `{ ok: false }`. A cancel never forfeits a match; to give up a running match the client sends `forfeit` on the room socket. |

What a guest who was on their way in sees, depending on how far they got:

| Guest | Sees |
|---|---|
| has not opened the room socket yet | the upgrade is refused: HTTP `404 { "error": "no_room" }` (a browser reports close `1006`) |
| socket open, `hello` not yet answered | `{ "type": "error", "code": "no_room" }`, then close `4004` |
| already seated | `game_over abandoned` |

In all three the client restores the parked game. `endForPlayer` (delete my data) still ends a lobby for any seated player, and in a challenge room it does the same as the lobby timer (7.6). For a room that is not a challenge `endLobbyForHost` ends the lobby only for a player who sits in it, like `endForPlayer`.

### 7.5 The guest accepted but never connects

`accept` calls the room's `guestAccepted()` after its D1 update. In a challenge room whose guest is not connected, the room notes a deadline 20 seconds ahead (`GUEST_WAIT_MS`, `state.deadlines.guest`, on the room's one alarm: no timer of its own and no extra alarm).

- The guest connects in time: the deadline is dropped, nothing is sent, the start rule applies.
- The 20 seconds pass: the room sends the host `{ "type": "lobby", "players": [ ...the host alone... ], "reason": "guest_missing" }`. The host shows "{name} did not make it" with Leave (section 8). Every later `lobby` frame carries `reason: "guest_missing"` until the guest connects, so a host who opens the room socket after the 20 seconds learns it from the first `lobby` frame.
- The guest connects after all: the reason is gone from the next `lobby` frame and the countdown starts.
- The lobby timer is untouched by all of this and still ends the room (7.6).

The other way round (the guest is in the room and the host is not) has no frame of its own: the guest sees the host missing from `players`, or with `connected: false`, and waits until the lobby timer or leaves.

### 7.6 The lobby timer and the invitation

- A challenge room sets its alarm when it is created, so it ends 10 minutes later even if nobody ever opened a socket to it (a room-code room sets its alarm only when a player drops or a countdown starts). A host still waiting then gets `game_over abandoned`.
- When a challenge room's lobby ends without a match (the lobby timer, or `endForPlayer`), the room closes its invitation: `update h2h_invites set state = 'canceled', resolved_by = null, updated_at = ? where room_code = ? and state in ('pending','deferred')`, and pushes `invite_gone` (`state: "canceled"`) to the recipient if that changed a row. `endLobbyForHost` does not run it: the cancel route has settled the row before it calls the room.

**Accept in the last second.** The invitation lives 9 minutes and the lobby 10, so an accept in time normally leaves the guest a minute to connect. The three orders, each tested:

| Order | Accept answers | Room |
|---|---|---|
| invitation ran out (`expires_at <= now`), lobby still there | `410 invite_expired`; the row stays open and expired | untouched, no 20-second wait is started |
| invitation in time, lobby deadline passed but its alarm has not run yet | `410 invite_expired` (the room refuses in `guestAccepted`); the row stays `accepted` | ends when the alarm runs |
| lobby alarm ran first | `409 invite_conflict`, `state: "canceled"` (the room closed the invitation) | gone |
| invitation in time, lobby alive | `200`; the guest connects and the countdown starts | lobby |

In no order is the guest sent into a room that is gone.

### 7.7 Room RPC for challenge rooms

| Method | Caller | Effect |
|---|---|---|
| `init({ …, challenge })` | `createRoom` | stores `challenge` when it names two different player ids |
| `guestAccepted()` | the accept route | `{ ok }`: whether the room is a lobby whose deadline has not passed; starts the 20-second wait in a challenge room whose guest is not connected |
| `endLobbyForHost(playerId)` | the cancel route | `{ ok }`: ends the room if it is a lobby (7.4) |
| `rekeyPlayer(oldId, newId)` | player merge | also moves `challenge.hostId` and `challenge.guestId` |

A player merged into another before ever opening the room is not known to it under the new id. Before refusing a player the room reads the invitation row once (`mergePlayers` re-keys it) and, if the player is its challenger or recipient, takes those two ids as its players.

### 7.8 Client rules

- Every `hello` in a room opened by a friend challenge carries `auto: true` (host and guest, also after a reconnect). Room-code and quick-match rooms get the plain `hello`.
- Host: after `invite_status accepted` (or the guest appearing in `lobby`), show "{name} is joining…". On `lobby` with `reason: "guest_missing"` show "{name} did not make it" with Leave. The server sends this; the client needs no 20-second timer of its own.
- Any `players` entry with `auto: false`: show the Ready button and send `ready`, as in a room-code room.
- `countdown` then `lobby` with `reason: "not_connected"`: the countdown is off (7.3). The next `countdown` is a new one.
- Host leaves or cancels in the lobby: `DELETE /h2h/challenge/:code` (section 3.8). During the countdown or the match that call does nothing to the room; leaving then is `forfeit`.
- Guest: park, `accept`, then open the room socket with `auto: true`. `410` or `409` from accept: "That challenge ran out", restore. `no_room` (HTTP `404`, or close `4004`) or `game_over abandoned` before a match: restore.

## 8. What the challenger sees

| Situation | What triggers it | Text (visible friend) | Text (hidden friend) |
|---|---|---|---|
| Invite stored | `200` from `POST /h2h/challenge` | "Challenge sent to {name}." | same |
| Friend's list `state` is `null` | the friends list at the time of sending | adds "They are not in the game right now. They will see it if they open it in the next 9 minutes." | same sentence (hidden always looks like this) |
| Pop-up on screen | `invite_status shown` | "{name} is looking at your challenge." | no change (never sent) |
| Recipient busy | `invite_status deferred` | "{name} is in a match. They will see it after." | no change |
| Recipient tapped Not now | `invite_status declined` | "{name} said maybe later." | no change |
| Recipient's socket dropped before answering | nothing | no change (nothing is claimed) | no change |
| Expired | the device clock passes `expiresAt` | "No answer. Try again later?" | same |
| Accepted | `invite_status accepted`, or the guest in `lobby` | "{name} is joining…" then the countdown | same |
| Accepted, but the guest is not in the room 20 s later | room frame `lobby` with `reason: "guest_missing"` (section 7.5) | "{name} did not make it" with Leave | same |
| The guest dropped during the countdown | room frame `lobby` with `reason: "not_connected"` (section 7.3) | "{name} lost connection, waiting…" with Leave; the countdown starts again when they are back | same |

"Delivered to a socket" is never shown. With the socket down the same statuses arrive through `GET /friends/challenges` `outgoing[0].status`. The strings go in `app/src/brand/strings/`.

## 9. Parked game snapshot

Storage key `stinky-dragons-parked-v1` through `platform/storage.ts`. One slot. Value (JSON):

```ts
interface ParkedGame {
  v: 1;
  id: string;                 // a new UUID per park
  createdAt: number;          // device time, ms
  roomCode: string | null;    // the match it was parked for; null until known (the challenger parks before the room exists)
  tabId: string;              // the owning tab (web); 'native' in the apps
  heartbeatAt: number;        // device time, ms; refreshed every 30 s by the owner only where navigator.locks is missing
  nav: Screen[];              // the whole screen stack
  saveMark: string;           // the mark of the normal save's entry for this board at park time, or 'none' (see "Stale guard" below)
  mode: 'campaign' | 'daily' | null; // the only modes that are parked; null when no board was open
  level: number | null;
  date: string | null;
  paused: boolean;            // the pause state before the interruption
  elapsedMs: number;          // the clock, stopped and synced first
  play: Play | null;          // the whole Play object with lastTap = null; null when no board was open (only the screen stack is kept)
  hint: Hint | null;          // the hint on screen
  losses: Record<number, number>;
  checksum: string;
}
```

- `checksum` is 8 lower-case hex characters: FNV-1a (32 bit) over the UTF-8 bytes of the canonical JSON of `{ mode, level, date, elapsedMs, play }`, where canonical means object keys sorted, `undefined` keys left out, no spaces.
- Which store fields are inside it and which are not, with reasons: `app/src/game/live/parkedFields.ts` (`PLAY_FIELDS`, `STORE_SIGNALS`, `OTHER_PARKED`). Its test fails when `Play` or `GameStore` gains a field that is not listed.
- Worst case (9x9, 120 undo steps, 120 redo steps) must stay under 64 KB.
- Park, restore, the hold, interrupted restores and the two-tab rule are described below. Web Lock name: `sd-parked`.

Implementation (`app/src/game/live/parked.ts`, `parkedSnapshot.ts`, `parkedOwner.ts`, store actions in `app/src/game/store/parkActions.ts`):

- **API.** `parking().park({ roomCode })` before an invitation is accepted or a challenge is sent; `parking().restore()` from the one exit hook; `parking().setRoom(code)` when the challenger learns the room code. Boot calls `restore()` before the launch decision.
- **`park` answers** `{ ok: true, id }` or `{ ok: false, reason }`:

| `reason` | Meaning | What the caller does |
|---|---|---|
| `timed` | A Daily Race or a match is running (also: a race is still on the server clock). The store is not touched at all, `pause` is never called. | `defer` the invitation |
| `finished` | The board was just won (its win is saved, the results are on screen). | Do not join; offer it again when the results are closed |
| `other-tab` | Another tab holds the lock (or a fresh heartbeat). | "You are in a match in another tab" |
| `occupied` | A readable parked game is already in the slot. It is never overwritten. | Call `restore()` first |
| `storage` | The snapshot could not be written, read back and compared (quota, a write that did nothing, a different or cut-short value). The game goes on as it was. | "Could not save your game, so the challenge was not joined" |

- **`restore` answers** `none`, `restored`, `superseded` (below), `timed` (a Daily Race is running: nothing touched, the game stays parked, restore again when the race is over), `other-tab` (not this tab's game, nothing touched) or `failed` (the key is kept, the error is in the in-memory error list, the next launch tries again). Steps, in order: `adopt`, `verify`, `flush`, `nav`, `delete`.
- **Reading a stored snapshot is strict.** It must parse, have every field above with the right type, and its game must match its own `checksum`. Anything else is never adopted. `restore` leaves such a key in place; the next `park` moves its text to `stinky-dragons-parked-v1-corrupt` (never overwriting an earlier copy) and then uses the slot.
- **The hold.** `store.held` is true from a successful park until the tap on the "Welcome back, tap to carry on" cover after the restore (`store.hold(false)`). While it is true the clock is stopped and every board action, `pause` and `resume` do nothing. `paused` keeps the snapshot's value throughout. A snapshot with no board holds nothing. The hold has a second, quiet use that never needs a tap (section 12.1, "Two kinds of hold").
- **Ownership.** With `navigator.locks` the owner holds `sd-parked` from park to the end of restore; a page reloaded during its own match (same tab id, kept in `sessionStorage`) waits up to 1.5 s for the lock of its old page. Without it, the snapshot's `tabId` and `heartbeatAt` decide: the owner rewrites `heartbeatAt` every 30 s, and another tab treats the key as owned until the heartbeat is 90 s old. In the apps the tab id is `native`.
- Measured worst case (9x9, 120 undo, 120 redo, a full hint, 50 loss counts): about 41 KB of JSON (limit 64 KB).

Stale guard (`app/src/game/live/parkedStale.ts`, `parkedSlot.ts`, `parkedRace.ts`):

- **The risk it closes.** A failed restore keeps the key for the next launch. If the player meanwhile carried on with the same board from the normal save, a later restore would write the older parked game over the newer progress.
- **`saveMark`.** Right after the `saveNow` flush at park time the snapshot records a mark of the normal save's in-progress entry for the parked board (`save.levels[level]` or `save.daily[date]`): 8 hex characters, FNV-1a over the canonical JSON of `{ puzzle, marks, hearts, hintsUsed, elapsed }` of that entry. It is `none` when the normal save does not hold the board in progress (a replay of a finished level, a tester jump above the unlocked level, a snapshot with no board). Stored text without `saveMark` is refused by the strict reader.
- **The rule at restore** (after the store's pending save is written, before `adopt`). Let `saved` be the mark of the entry now in the normal save and `own` the mark of the entry the snapshot itself writes when saved (its `play` and `elapsedMs` in the same five fields). The game is restored only when `saved == saveMark` **or** `saved == own`, **and** no live board of the same level or date has a saved form different from `own`. Otherwise the answer is `superseded`.
- **Why restore stays idempotent.** Step `flush` writes the normal save from the adopted snapshot. That write is a pure function of the snapshot, so the entry it leaves always has mark `own`. A crash between `flush` and `delete` is therefore followed by a restore, not by `superseded`; the restore's own write is never read as the player playing on. This also covers the one case where `saveMark` is `none` and the flush writes an entry anyway (a tester jump whose level was unlocked during the match).
- **`superseded`** (more marks, the level finished, the entry deleted or reset, a result synced in from another device): the board is **not** adopted and the normal save is not written. The parked text is moved to `stinky-dragons-parked-v1-stale` (one copy, the latest; a key the storage adapter owns, so "Delete my data" removes it), the slot is cleared, a hold left from the failed restore is ended, and only the screen stack is put back: the whole parked stack when it has no `play` screen or a solo board is live, otherwise the screens under `play` (never empty: `['home']`). At launch the usual launch decision then runs and resumes the newer game. If the text cannot be moved the answer is `failed` and the key is kept.
- **Launch order with a Daily Race** (`resumeRace` runs after boot and must not replace a just-restored game). Explicit and tested: (1) when the save holds a race started today and not finished, launch does not restore the parked game; (2) if `resumeRace` then resumes it, the race has the board, `restore` answers `timed` for as long as it runs, and the parked game is restored when `store.race` returns to null; (3) if the race does not resume (no network, another day's board), the parked game is restored at once; (4) with no race waiting, the parked game is restored at launch and the race step does nothing.
- **Known limit.** The mark is taken from the save the store holds. If the device refused the save write at park time (a full disk), the save on the device is older than the mark, and a restore after a relaunch answers `superseded` in favor of that older save. The parked text is still kept under `-stale`.

## 10. Fallback polling and the kill switch

- `mode: "ws"`: socket. While the socket is down **and** the Friends screen (or a challenge waiting screen) is open: `GET /friends` and `GET /friends/challenges` every 30 s, doubling to 120 s. Nothing is polled otherwise, and nothing at all runs in the background.
- `mode: "poll"`: no socket; the same polling.
- `mode: "off"`: no socket and no polling; friends show no state; room codes still work.
- `503 friends_resting` from `POST /h2h/challenge`: "Friend challenges are resting until tomorrow".

### The client

`app/src/platform/liveClient.ts` (the socket), `liveDeps.ts` (its limits and the real ticket route, socket and lifecycle), `app/src/game/live/inbox.ts` (the signals), `liveBoot.ts` (boot). Tests: `liveClient*.test.ts`, `inbox*.test.ts`, `liveBoot.test.ts`, all on a fake socket and a fake clock.

- **No credential, no connection.** Boot builds the inbox for every player, and opens the socket only when the device already has a credential. A credential made later in the same run (the Friends screen registers the device) opens the socket when a screen next calls `watch()`.
- **A connection counts as good at `hello`,** not at the socket's `open`: the waits start from 1 s again only then. The waits are 1, 2, 4, 8, 16, 30 s, each shortened by a random share of up to half (never lengthened), then 5 minutes plus up to 30 s. Every lost socket and every failed attempt is one failure, whatever the close code (4003 and the first 4001 excepted); 20 inside an hour stop the client (`stopped`).
- **Back in the foreground and `online`.** Each makes one attempt at once with a fresh ticket, also from `stopped` (the failures of the last hour still count, so a failing server gets one attempt per return, not a new series). `online` does nothing while the socket is up or the app is in the background.
- **Background.** For the first 20 s the socket stays open and the client holds exactly one timer, the close itself; `ping` and `renew` are not sent. Back within 20 s: a `ping` at once, the `renew` that came due at once, and the timers again. At 20 s the socket is closed (`1000`) and from then on there is no timer and no request until the app is back. A page that was frozen (the timer never ran) reconnects on return when 20 s have passed by the clock. A socket that was down, an attempt in flight and a waiting retry are all dropped the moment the app goes away.
- **`4001`.** One fresh ticket and one attempt. If that attempt ends in any way before its `hello` (4001 again, a refused handshake, a ticket error), the client stops for good (`stopped`, not restarted by foreground or `online`; only the next launch or a newly opened screen starts it). `401` or `403` from the ticket route stops it the same way. Note that the API client answers a `401 bad_auth` by registering a new device first, as it does for every route, so in that case the ticket is for the new device.
- **`reconnect` frame and `4003`.** A fresh ticket at once, not counted as a failure. The frame is not passed on to the inbox.
- **A silent socket.** A socket that has delivered nothing for 60 s (no `pong`, no frame) when a `ping` is due is closed by the client and counted as a failure. This is the client's half of the hub's 60-second rule.
- **`poll` and `off` are asked again** on a return to the foreground, at most once a minute, so the kill switch can be turned back to `ws` without a restart of the app.
- **A screen's own load goes into the inbox.** The Friends screen loads `GET /friends` and `GET /friends/challenges` once when it opens. It calls `mark()` before the load and `sync(lists, mark)` with the answer, which is taken exactly like a poll's answer, so the screen and the inbox cannot disagree. An event that arrived after `mark()` is newer than the load and wins: a `friend` event keeps that friend's state, an `invite` or `invite_gone` keeps the invitation list. With `mode: "off"` `sync` takes nothing.
- **The inbox** (`invites`, `outgoing`, `friends`, `status`, `foreground`) is rebuilt from every `hello`; a list that is missing or malformed counts as empty. One exception that only this device can know: the challenge it has just sent (`setOutgoing`) keeps its local `away` note when the server lists it, and when the server stops listing it (it expired) it is kept with `expiresAt` moved to now, so the waiting screen can say "No answer".
- **Fallback polling is a subscription.** `watch('friends')` (the Friends screen) and `watch('challenge')` (a challenger's waiting screen) return a stop function. Requests are made only while at least one is open AND the status is `connecting`, `waiting`, `poll` or `stopped` AND the app is in the foreground. The first request is 30 s after that became true (the screens load their own data when they open), then 60 s, then every 120 s; closing the screen or the socket coming back starts over at 30 s. A `challenge` watcher asks for `GET /friends/challenges` only; `GET /friends` is added while a `friends` watcher is open. `off` never polls.

## 11. Handshake decision

**Chosen: the ticket travels in the `Sec-WebSocket-Protocol` header** (`new WebSocket(url, ['sd-live', ticket])`, server answers `sd-live`). The alternative, the ticket as the first message, is not used (it is described at the end of this section).

Evidence: `app/e2e/live-handshake.spec.ts` (Playwright, against the local `wrangler dev` that `playwright.config.ts` starts; the request goes from the browser to the Worker's `liveSocketRoute` to the Durable Object `PlayerHub`), with real tickets (a registered device, `POST /live/ticket`, the real hub):

| Check | Chrome (installed Chrome, `channel: 'chrome'`) | WebKit (Playwright's WebKit build) |
|---|---|---|
| Socket opens with `['sd-live', <ticket>]` | pass | pass |
| `ws.protocol === 'sd-live'` | pass | pass |
| The hub's `hello` arrives as the first frame | pass | pass |
| The socket URL seen by the browser has no query and no ticket | pass | pass |
| Refused (never opens, close 1006): no protocol, `sd-live` alone, ticket alone, wrong ticket, forged signature, wrong protocol name, wrong order | pass (7 of 7) | pass (7 of 7) |
| The same ticket a second time is refused (close 1006) | pass | pass |
| Refused when a query string is added | pass | pass |

The tickets are real ones (`live1.<uuid>.<uuid>.<digits>.<base64url>.<base64url>`), so dots, hyphens and base64url characters are proven legal as a subprotocol in both engines.

Control (checked once by hand, not kept as a test): with the `Sec-WebSocket-Protocol: sd-live` answer removed from the hub, Chrome refuses the connection (close 1006) and WebKit opens it with `ws.protocol === ''`. So the answer header is required, and the client must treat `ws.protocol !== 'sd-live'` as a failed connection.

Not verified by this spec: the iOS and Android app shells (WKWebView and Android WebView). Playwright's WebKit is not Safari on a phone. If either shell fails, the fallback is: the ticket route also returns an opaque hub id (HMAC of the player id), the socket opens at `/live/ws/<hub id>`, and the ticket is the first message with a 10-second deadline.

The route has no test hook: it is always there and only a signed ticket opens it (sections 3.1 and 3.2).

## 12. The client around a challenge

`app/src/game/live/inviteFlow.ts` (when the pop-up opens, Join, Not now, the challenger's side, the exit hook), `matchExit.ts` (park first, put back), `InviteSheet.tsx` (mounted once in `App.tsx`), `ChallengeWait.tsx` (the waiting screen), `app/src/game/h2h/session.ts` and `state.ts`. Each rule below has a test.

### 12.1 When the pop-up opens

| The player is | What happens |
|---|---|
| in a pausable solo game (`campaign`, `daily`) or on any screen that is not a board | The sheet "{name} wants to race you!" opens with Join and Not now. `shown` is sent once, from the sheet itself when it is drawn. The solo clock is held while it is open (`store.hold`, not `paused`), behind a plain "Paused" cover (below). |
| in a Daily Race, from its start until its result is closed (`store.race` is set), also when the race is left running behind another screen; or in a match in `countdown` or `playing` | No sheet. `defer` is sent once per invitation. Nothing in the store is touched: no pause, no hold, no park. The invitation stays in the inbox and its sheet opens when that game is over, if it is still open. |
| in a match lobby, on a waiting screen, on a match result, or looking at the results of a board just won | Nothing is shown and nothing is sent (it is not a match, so `defer` would be untrue). The sheet opens when the player has moved on. |

- Nothing is shown and no `shown` or `defer` is sent while the app is in the background; an invitation that arrived then is handled when the app is back.
- One sheet at a time, in the order the inbox lists them. An invitation past its `expiresAt` (device clock) is not shown.
- The sheet closes by itself when its invitation leaves the inbox (`invite_gone`, or a `hello` without it), and the game goes on.
- **Not now** sends `decline` and leaves the game exactly as it was, pause state included, with no cover left to tap. Closing the sheet any other way (Escape, a tap beside it, the Android back button) is Not now.
- **Two kinds of hold.** `store.held` stops the clock in both; what differs is the cover and how it ends. The invitation flow says which one it is with its signal `holding`.
  - *Quiet* (`holding` true): the sheet is open, or a Join or a challenge is at work (park, accept or challenge request, opening the room). The board shows a cover that says "Paused" and has nothing to tap. It ends by itself, with the game exactly as it was: on Not now, when the invitation goes away, when the park is refused, and when the accept or the challenge fails and the parked game has been put back (restore answers `restored`, `none` or `superseded`). The player never left, so nothing asks them to come back.
  - *Welcome back* (`holding` false): a game that returns from the match screens (the exit hook of 12.3, also from a waiting screen that led to no match) or is restored at launch. One tap on "Welcome back, tap to carry on" ends it.
  - A game that was already waiting behind Welcome back when a sheet opened is quiet while the sheet is open and is behind Welcome back again after it: that tap is still owed. A restore that answers `failed` keeps its hold.

### 12.2 Join

1. `parking().park({ roomCode })`. Not ok: no `accept` is sent, the player is told, the game is untouched and the hold of the sheet is released.
   - `storage`: "Could not save your game, so the challenge was not joined". `other-tab`: "You are in a match in another tab". In both the invitation is **not** declined: it stays open for the challenger and in the Friends list, but its sheet does not come back by itself.
   - `occupied` (an older parked game is still in the slot, from a match that was never left properly): `restore()` first, as section 9 asks, then park again. The older game is then the one that is set aside for this match and comes back after it. If that restore fails, the join stops as for `storage`.
   - `finished` and `timed` when nothing timed is running and no results are on screen: the board in the store is only what a finished level, race or match left behind (the store keeps it until the next game starts). There is nothing to set aside, so the join goes on **with nothing parked**, and after the match the player lands on Home. While the results of a board just won are still on screen the sheet does not open at all (12.1), so the win flow always finishes first.
2. `POST …/accept`. `410`, or `404`: "That challenge ran out". `409` with `state: "canceled"`: "{name} called off the challenge". Any other `409`: "That challenge ran out". No network: "Dragons need internet for that.", and the invitation is kept. In every one of these the parked game is put back at once, and with no cover to tap (the quiet hold of 12.1 ends by itself).
3. The room socket with `auto: true`, and the match screens. `no_room` (the room never answers, or `error no_room` and close `4004`): "That challenge ran out". `game_over` before any match began: "The race was called off". Both end in the exit hook.

### 12.3 The one exit hook

`session.ts` ends every session in one place (`drop`), which calls `onExit({ roomCode, challenge, started })` once. Reached from: the result then Leave; a forfeit (the room answers `game_over`, then Leave); the opponent gone (`game_over disconnect`, then Leave); `game_over abandoned` during a match (result, then Leave) and before one (at once); Cancel on the waiting screen; Leave in the lobby or during a countdown; leaving the waiting screen any other way; the connection lost for good; a room that never answers; `no_room`; `room_full`; `no_match`; a new identity that could not be made. A result that is still on screen is not an exit yet.

The hook calls `parking().restore()` and handles each answer: `restored` (the game is back behind the Welcome back hold, on its own screens); `superseded` (the newer progress stays, the screens are where `restore` put them); `timed` (a Daily Race is running: the game stays parked and is restored once, when `store.race` is null again; no timer); `failed` (the key is kept, the error is in the in-memory error list, and the player reads "Your game is safe. It comes back the next time you open StinkDoku."); `none` and `other-tab` (nothing). It runs for room-code and quick-match sessions too, where it normally finds nothing.

- **`game_over` before any match board was opened is not a result.** The session ends with "The race was called off" and the board underneath is not marked finished. This also applies to room-code rooms.
- **The host's exit before the match** also calls `DELETE /h2h/challenge/:code` (once, answer ignored): Cancel, Leave, the Back button, a lost connection. After a match has begun it is not called.
- **Leaving the waiting screen** of a friend challenge (waiting, lobby or countdown) by any navigation leaves the session, so the parked game comes back. A room-code or quick-match room stays open when its screen is left.

### 12.4 The challenger

- Challenging from Friends: park the challenger's own game (same rules as 12.2, with `roomCode` null), `POST /h2h/challenge`, then `setRoom(code)`, the room socket with `auto: true`, and the waiting screen. A failed request puts the game back at once, with no cover to tap: `503 friends_resting` "Friend challenges are resting until tomorrow", `403 challenges_off` "{name} is not taking challenges right now", otherwise "Dragons need internet for that.". During a Daily Race or a match: "Finish your race first, then challenge a friend", and nothing is parked or sent.
- The waiting screen has no room code and no share button. Its lines are the table of section 8, read from the inbox's `outgoing` entry for this room and from the room's frames. The first line that fits: `guest_missing`; `not_connected`; a second player in `lobby` or status `accepted` ("{name} is joining…"); the device clock at or past `expiresAt` ("No answer. Try again later?"); `shown`; `deferred`; `declined`; otherwise "Challenge sent to {name}.".
- **What the device knows by itself.** The challenge answer is `{ roomCode }` only, so the client notes: status `sent`, `expiresAt` = its own clock plus 9 minutes (the server's value replaces it when a `hello` or a poll lists the challenge), and `away` = the friend had no `state` in the friends list when the challenge was sent, which adds "They are not in the game right now. They will see it if they open it in the next 9 minutes.". Nothing about delivery is ever stated or stored.
- The guest's waiting screen reads "Getting the race ready…" under "Waiting for {name}…".
- **Ready button.** It is hidden only while the room is a challenge room (`welcome` carried `challenge: true`) and every seated player has `auto: true`. In every other case (a v106 player in a seat, a Worker that does not send `challenge`, any room-code room) the lobby shows its Ready button; a challenge room still hides the room code there.
- The Friends screen calls `watch('friends')` while it is open, and opens the live socket once its first load has registered a new device.

### 12.5 One path for challenges

Sending and joining a challenge go through `inviteFlow.ts` only; no screen calls the challenge routes itself. Two consequences worth restating: the cover behind an open sheet is the quiet "Paused" cover of 12.1, never "Welcome back", and a failed accept or challenge leaves no cover to tap.

## 13. Friends screen, Home badge, Settings

`app/src/game/screens/Friends.tsx` and `FriendsParts.tsx`, `Home.tsx`, `Settings.tsx`, `app/src/game/settings/PrivacySwitches.tsx`, `app/src/game/privacy.ts`. These screens use the routes and frames above and add none. Each rule below has a test.

### 13.1 The friends list

- **One load, then the inbox.** The screen asks for `GET /friends` and `GET /friends/challenges` once when it opens, and again only after the player adds or removes a friend, makes a new code, or taps Try again. The answer goes into the inbox (section 10, `sync`). From then on each friend's state and the incoming challenges are read from the inbox's signals, so a `friend` event, an `invite` or an `invite_gone` redraws the screen with no request. `watch('friends')` is open exactly as long as the screen is, so the fallback polling of section 10 can only run then.
- **What a row says.** A dot and the word "Online" (`state: "online"`) or "In a match" (`state: "match"`), and nothing at all for `null`. No time, no "last seen", no "offline".
- **Order.** Friends whose state is `online` or `match` first (the two are not ranked against each other), then everyone by nickname, ignoring case.
- **`mode: "off"`.** No friend shows a state and the order is by name only; the incoming challenges are the ones the screen's own load returned.
- **The swords button** stays in the page and can be focused and tapped when it cannot be used: `aria-disabled="true"`, described (`aria-describedby`) by the reason, which a tap also shows as a toast. Reasons, the first that fits: `challengeable: false` "{name} is not taking challenges"; state `match` "{name} is in a match". A missing `challengeable` (a Worker that does not send it) counts as true. Nothing is sent for such a tap.
- **Incoming challenges** are the inbox's `invites` that have not passed `expiresAt` by the device clock. Tapping one is Join (12.2). An invitation whose sheet does not come back by itself (12.2, a park that failed) stays in this list.

### 13.2 The two switches

- "Show friends when I'm online" (off until the player turns it on) and "Let friends challenge me" (on). They are at the top of Friends and in Settings under "Friends and privacy". The server owns them; `extras.prefs.showOnline` and `extras.prefs.allowChallenges` (both optional) are a copy for drawing them. Missing keys read as off and on. The save and settings blobs do not hold them, and the switches are not part of the settings sync.
- **A tap is optimistic.** The copy changes at once, then `PUT /device/privacy` is sent with that one key (the device is registered first if it has no credential). The copy then becomes what the route answered. If the request fails the switch goes back and a toast says "Could not save that. Try again in a moment.". Taps are sent one after the other in the order they were made.
- **The stored values are read** (`GET /device`) each time the switches appear, when the device has a credential, so a change made on another device is seen. A device with no credential asks nothing. An answer that arrives after the player flipped a switch is dropped.
- **The one-time note.** The first time the Friends list is drawn, under the switches: "Your friends cannot see when you are online until you turn that on. They can still challenge you." It stays for that visit. `extras.friendsNoteSeen = true` (an optional key) is written then, so it is never shown again on this device. It is not shown to a player whose copy already says online status is on. "Reset progress" keeps `extras.prefs` only, so the note can appear once more after it.

### 13.3 Home

The "Play a friend" tile carries a count while the inbox holds invitations that have not passed `expiresAt`. The number itself is hidden from screen readers; the button's name is "Play a friend, 1 challenge waiting" or "Play a friend, {n} challenges waiting".

## 14. The two-client failure suite and its test switches

`app/e2e/challenge*.spec.ts` with `challengeKit.ts`, `challengeNet.ts` and `challengeLegacy.ts`. Run: `npx playwright test --project=challenge` (also part of `npm run e2e`). Two real Chrome contexts per case against a local Worker that `playwright.config.ts` starts for this suite alone: `wrangler dev` on port 8793 (state `.wrangler/challenge-e2e`) and a second one on 8794 with `LIVE_MODE=poll` (state `.wrangler/challenge-poll-e2e`). Both serve the built app and the API from one address. The project runs its cases one at a time (`workers: 1`), because one case moves the server's clock.

### 14.1 Test-only switches (never in `wrangler.toml`; `test/worker/dev-clock.test.js` checks the file)

| Variable | Set by | Effect |
|---|---|---|
| `ALLOW_TEST_CLOCK = "true"` | the vitest config and the suite's server on 8793 | `nowMs(env)` honors `NOW_OVERRIDE` and an offset set through `POST /api/v1/dev/clock { "offsetMs": <ms> }` (`src/worker/dev-clock.js`; answers `{ offsetMs, now }`, `400 bad_offset` for anything but a number within a day). Without the variable the route is the normal `404 not_found` and `nowMs` is `Date.now()`. The offset is kept in the module, which local workerd shares between the Worker and its Durable Objects. `MatchRoom` reads `Date.now()` directly, so room deadlines and alarms are not moved. |
| `TEST_REGISTER_PER_MINUTE = "100"` | the suite's two servers | `POST /device` is limited to five a minute per client address (`RL_REGISTER`). With this variable (a whole number n from 6 to 500) the registrations are dealt in turn over n / 5 keys (rounded up), five a minute each (`registerKey` in `src/worker/ratelimit.js`). Unset, the key is the plain address. Every case registers its own two new players through the API, so the per-device limits (`RL_DEVICE`, `RL_LIVE`, `RL_CHALLENGE`) are the production ones and are never reached. |

### 14.2 Behavior the cases pin down

- **The pop-up stays open when its invitation runs out.** Nothing closes it on a timer. Join then answers `410` and the player reads "That challenge ran out", with the game back and no cover to tap (case 4). The challenger's screen says "No answer. Try again later?" from its own clock.
- **The host leaving always ends the lobby** (section 3.8): also after a visible friend's "not now" (`409 declined`) and after the invitation ran out (`410`).
- **A challenge answered from a screen that is not the board** (case 13 answers it from Friends, where fallback polling runs): the level that was left through the Home button is parked with the screen stack it had, so after the match the player is back on Friends. Opening the level from Home again reads it from the normal save, as it always does when a level is left through Home (same squares, hints and clock; no undo stack, and no "Welcome back" cover).
- **A second tab** opens on the same level, read from the normal save. It is offered the same challenges. While the first tab is in its match the second neither restores nor overwrites the parked game, also after a reload, and a Join there is refused with "You are in a match in another tab" before any `accept` is sent (case 14).
- **Both players challenging each other at once** both act as host on their own screens; the room seats both and starts by itself (case 3).

### 14.3 The released v106 game against this Worker

`app/e2e/challenge-legacy.spec.ts`. The old game's files are extracted from the git commit that `app/e2e/challengeLegacy.ts` names (the folder the old game was served from; the spec needs that commit in the checkout's history) and handed to a real Chrome page by the test for every address that is not `/api/` or `/scenes/`; its service worker is blocked. Every request and both sockets of the old game go to the suite's Worker untouched. (The frozen copy in `test/legacy/` is the same `index.html` but lacks four of its modules, so it cannot be run by itself.) Covered: a room-code match between two old games; the current client challenging an old game (the old game joins through `DELETE /friends/challenges/:code`, answered `200 { dismissed: true, state: "accepted" }`); an old game challenging the current client (pop-up, Join, park and restore). In both challenge directions nothing starts by itself and **both** players get the Ready button. Not covered: the old game inside the iOS and Android app shells.

