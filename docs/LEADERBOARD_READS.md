# Leaderboard read cost

The Daily Race leaderboard used to read every result of the day on each view, so its cost grew with the square of the players and D1 rows read was the first Free limit the game would hit (`docs/RESOURCE_BUDGET.md`). Migration 0010 and `src/worker/board.js` make that cost nearly flat. This file says how, what it costs now, and what to keep in mind when changing it.

## How it works

- `migrations/0010_leaderboard_reads.sql` is additive only: two indexes, two counter tables, four triggers and a backfill. Nothing is dropped or altered, so a Worker or a client that knows nothing of it runs unchanged. The two update triggers fire only for the columns the counters depend on (`date, elapsed_ms, hints, mistakes, flagged`).
- `src/worker/board.js` holds every board query. The fast ones: the total and the viewer's rank for everyone come from the counters (a per-day total and counts per 3-second band of ranked time); the friends board starts from the friends list. Under `legacy` it also holds the queries from before 0010, unchanged. `leaderboard.js` and `daily.js` (`dailyRank`) call it. The Friends screen's "raced today" query in `friends.js` starts from the `friends` table.
- The top-50 statement for everyone is the same text as before 0010: with the index `idx_daily_results_board_adj` SQLite walks it in board order and stops after 50 rows.

### A database without 0010

The Worker may run against a database that does not have 0010 yet. The fast total and rank queries then fail with "no such table: daily_board_...". `orLegacy` in `board.js` catches exactly that kind of error ("no such table" or "no such index") and answers that request with the `legacy` query: same response, old read cost. Any other error is thrown. Nothing is remembered between requests, so the saving starts with the first request after 0010 is applied. The friends board and the "raced today" query need nothing from 0010.

So the migration and the Worker can be deployed in either order, but **the saving only starts once 0010 is applied**. `orLegacy` can be deleted once 0010 is applied everywhere the Worker runs (the comment on it says what goes with it). After that, a later migration can `DROP INDEX IF EXISTS idx_daily_results_board`, which saves one written row per race.

## What it costs

Measured in the local test runtime (D1 `meta.rows_read` and `rows_written`, whole request). Data: R results for the day, 2R + 20 players, about 1% banned, about 2% flagged, two other days of R results each, about six friends per player. "Before" is the same request on a database without 0010 (the `legacy` queries); "after" is with 0010. Signed-in numbers are the mean of four viewers and include the two rows the sign-in lookup reads.

| Request | R = 300 before | after | R = 1,200 before | after |
|---|---|---|---|---|
| Leaderboard, everyone, signed out | 1,465 | 127 | 5,826 | 136 |
| Leaderboard, everyone, signed in | 2,055 | 194 | 8,164 | 212 |
| Leaderboard, friends (before: the legacy queries without the sign-in lookup) | 910 | 59 | 3,535 | 70 |
| Race submit, whole request | 595 | 85 | 2,343 | 103 |
| of which the rank query | 589 | 79 | 2,337 | 97 |
| Friends screen "raced today" query (after: one viewer) | 299 | 6 | 1,172 | 9 |

The cost no longer grows with the day's results, apart from the bands below the viewer (one row per 3-second band).

Rows written per race submit: **4 before, 7 after** (the insert goes from 3 to 6: one more index entry, one totals row, one bucket row; the streak update stays 1). That is about 2,400 more a day at 250 concurrent players, on a meter that is already tight with Friends Live. Leaderboard and Friends screen requests write nothing.

### Responses

Byte-identical to the legacy queries on generated data with flagged rows, banned players and rows tied on one to four sort keys (everyone and friends, signed out and in, limits 1 to 100), and identical between a database with 0010 and one without. The one difference: rows tied on **all five** sort keys (same ranked time, raw time, mistakes, hints and submit millisecond) can come out in a different nickname order. On data built to be full of such ties, 83 nickname positions differed across 10 everyone-board responses, with every rank, time and total equal. The order changes when the index is created, not when the Worker is deployed (the top-50 statement is the same text), so Worker code cannot avoid it short of re-sorting in JavaScript. With real submit times such a tie needs two players to start and finish in the same milliseconds.

## Why the old queries were expensive

The index `idx_daily_results_board(date, flagged, elapsed_ms)` serves only `date = ? AND flagged = ?`. The sort expression (`ADJUSTED_SQL`, the time plus penalties) is not in it, so SQLite builds a temporary b-tree for ORDER BY, fetches the table row for every result (the index lacks hints, mistakes, submitted_at and player_id) and looks up `players` for every result (to leave out banned players). And even with a perfect sort, **count and rank stay at about 2R because of the players join**, so both had to change too.

Rows read by the legacy queries, R = 300 / 1,200 / 5,000 (the real `leaderboard.js` and `dailyRank` SQL on synthetic data: about 1% of players banned, about 2% of rows flagged, ties included):

| Request | Rows read |
|---|---|
| Leaderboard, everyone, signed in | 2,009 / 8,093 / 33,542 |
| Leaderboard, friends | 898 / 3,504 / 14,394 |
| Race rank | 585 / 2,359 / 9,781 |
| Friends screen "raced today" | 299 / 1,186 / 4,897 |

The variants that were measured for the everyone view, signed in (every response byte-identical to the legacy one):

| Variant | R = 300 / 1,200 / 5,000 |
|---|---|
| Expression index only, queries unchanged | 1,235 / 4,667 / 19,027 |
| Index + partial banned index + rewritten SQL | 549 / 1,960 / 7,708 |
| + trigger-kept per-day total | 257 / 781 / 2,818 |
| **+ trigger-kept 3-second bucket counts (the one that is built)** | **153 / 225 / 484** |

With the built variant the friends board reads about 60 rows at any R, the race rank 52 / 129 / 398, and the Friends screen 13 to 14 rows. Caching the top 50 in one row is not worth it (break-even at one view per race). The numbers in "What it costs" differ a little from these (194 / 212 against 153 / 225) because the generated data differs (number of banned players, spread of times); the shape is the same.

## Projected D1 rows read a day

The lines of `docs/RESOURCE_BUDGET.md` with the measured saving subtracted, refit linearly (about 3% error):

| Concurrent players | Legacy queries | With 0010 (with Friends Live in brackets) |
|---|---|---|
| 100 | 1.42M (28% of 5M) | 176k = 4% (304k = 6%) |
| 250 | 8.64M (173%) | 538k = 11% (857k = 17%) |
| 500 | 34.2M (685%) | 1.40M = 28% (2.04M = 41%) |

With D1 rows read out of the way, the tightest meter for the existing game alone is Worker requests (58% at 250, 116% at 500, as measured with every win picture going through the Worker; see `docs/REQUEST_PATHS.md`), and with Friends Live it is D1 rows written (40% at 100, 100% at 250, 199% at 500). The 70% safe limit moves from about 158 to about 302 concurrent players alone, and from 153 to about 175 with Friends Live.

## Risks

- The index and trigger expressions must match `ADJUSTED_SQL` exactly (10000 per hint, 5000 per mistake). If the penalties change, the index silently stops being used and the counters go wrong. Tests hold both (the query plan, the expressions, the counters against a GROUP BY); changing the penalties needs a new migration that rebuilds the index, the triggers and the counters.
- The banned-player correction costs about 1.5 reads per banned player per call: fine for a few bans.
- A trigger bug would fail race submits. The triggers also fire on "Delete my data" and device-link merges (the counters matched a brute-force GROUP BY after inserts, flag flips, deletes, a cascade delete and bans).
- The planner chose these plans with no ANALYZE statistics.

## Not verified

Remote D1 itself: its SQLite version (D1 blocks `sqlite_version()`), expression and partial indexes, triggers and cascade firing there, and whether remote `rows_read` and `rows_written` are counted like local ones. Concurrent-submit behavior. Real ban counts, spread of times and friends per player. Everything in the projection outside the four replaced lines is the budget document's assumptions, not measurements.

## Tests (`test/worker/`)

- `leaderboard-reads.test.js`: responses against the legacy queries (including ties, flagged, banned, race submit, Friends screen); counters against a GROUP BY after submits, flag flips, time changes, deletes, the "Delete my data" route, `mergePlayers` and a ban through the admin route; the plan of the top-50 statement names `idx_daily_results_board_adj` as a COVERING INDEX with no temporary b-tree; the migration's expressions equal `ADJUSTED_SQL`'s penalties and the 3-second band; rows read at R = 300 stay under 400 (everyone) and 150 (friends).
- `leaderboard-no-migration.test.js`: drops everything 0010 creates and gets the same responses from every touched route.
