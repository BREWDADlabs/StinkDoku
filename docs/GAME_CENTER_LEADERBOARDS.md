# Game Center leaderboards

The iOS app can post four scores to Apple's Game Center leaderboards. This file says what the app sends, what has to exist in App Store Connect (ASC) for those scores to land, and how to create it there.

The boards are a bonus beside the game's own leaderboards. The server's leaderboards (everyone and friends, with filtered dragon nicknames) stay the authoritative ones; Game Center scores are reported by the client.

## 1. What is in the app

| Part | Where |
|---|---|
| Native plugin | `ios/App/App/GameServicesPlugin.swift`: `restoreSession`, `submitScore`, `showLeaderboards` (beside `isAvailable`, `signIn`, `signOut`, `getFriends`, `getIdentity`). Every method resolves and never rejects. The Android plugin has the same methods as stubs that answer "unavailable", so the JavaScript contract is the same on both platforms. |
| Board table and pure helpers | `app/src/platform/leaderboardBoards.ts` (ids, sort, ranges, units) |
| Queue and sending | `app/src/platform/leaderboards.ts`: validates a score, keeps a small pending queue in the storage key `stinky-leaderboards-v1`, retries at the next launch, when Game Center becomes available and when the app resumes |
| When scores are sent | `app/src/game/leaderboardWatch.ts` |
| The Settings row | `app/src/game/settings/AccountSection.tsx`: a "Game Center leaderboards" row that opens Apple's Game Center sheet |
| Game Center capability | `ios/App/App/App.entitlements` |

Rules the code keeps: it never blocks play and never throws; it does nothing on the web, on Android, or until the player has signed in to Game Center from Settings on this device. The web app shows no leaderboards row at all.

Apple shows each player's **Game Center alias and avatar** on these boards, not the StinkDoku dragon nickname. The in-app row says so.

Tests: `app/src/platform/leaderboards.test.ts` pins the ids, the sort orders and the ranges, checks that this file names every id with its range, and checks that both native plugins have the three methods.

## 2. The four boards

This is what the app sends. The ids and ranges are in code; change them here only together with `leaderboardBoards.ts`.

| # | Reference name | Leaderboard ID (= vendor id, **cannot be edited later**) | Type | Score the app sends (integer) | Score format | Sort | Submission | Score range |
|---|---|---|---|---|---|---|---|---|
| 1 | `Daily Race` | `com.brewdadlabs.stinkdoku.daily` | **Recurring** | **elapsed centiseconds including penalties** (`adjustedMs` / 10, rounded; real time + 10 s per hint + 5 s per mistake) | **Elapsed time, to the hundredth of a second** (API enum `ELAPSED_TIME_CENTISECOND`; ASC has no millisecond format) | **Ascending** (lower is better) | **Best score** | 1 … 360 000 (0.01 s … 1 h) |
| 2 | `Best Race Streak` | `com.brewdadlabs.stinkdoku.streak.best` | Classic | best daily-race streak, in days | Integer | **Descending** | Best score | 1 … 10 000 |
| 3 | `Head-to-Head Wins` | `com.brewdadlabs.stinkdoku.h2h.wins` | Classic | lifetime head-to-head race wins | Integer | **Descending** | Best score | 1 … 1 000 000 |
| 4 | `Dragon Flames` | `com.brewdadlabs.stinkdoku.stars.total` | Classic | total flames from **first clears only**: the best stars per campaign level, summed (max 3 per level; replaying cannot pad it) | Integer | **Descending** | Best score | 1 … 100 000 |

A score outside its range is dropped by the app (Apple would reject it). The game measures time in milliseconds; the daily board is in centiseconds because ASC offers no millisecond format, so the app divides by 10 before sending (`toBoardUnits`).

### Where each value comes from

| Board | Value | Sent by (`leaderboardWatch.ts`) |
|---|---|---|
| `.daily` | the server's result of the Daily Race, `adjustedMs` (`src/shared/scoring.js`: elapsed time plus penalties). Not sent when the server set the run aside for review (`flagged`). | `afterRace`, after `/daily/submit` |
| `.streak.best` | the server's `bestStreak` (race streak), from `/daily/submit` and `GET /device` | `afterRace`, and `syncAll` at launch and after a Game Center sign-in |
| `.h2h.wins` | the server's head-to-head record `h2h.wins` from `GET /device` | `syncAll` at launch and after a Game Center sign-in |
| `.stars.total` | best stars per cleared level, summed: `levelStarsTotal(save.levels)`. This is **not** `stats.stars`, which also grows on every replay, so the board number can be lower than the Flames count on the Stats screen. | `syncAll`, and whenever the saved levels change (`watchLeaderboards`) |

The daily board is recurring, one instance per UTC day. The app only submits a daily time on the day it was earned: a queued time from an earlier UTC day is dropped, not posted to today's board. A queued score that keeps failing is dropped after 12 failed tries or 30 days. "Not signed in" and "not available" do not count as a try.

## 3. What has to exist in App Store Connect

Creating leaderboards in ASC changes nothing in the app, and the app's scores go nowhere until the boards exist: a score sent to a board that does not exist fails quietly and stays queued. Whether the boards exist cannot be read from this repository; look in the console.

**Leaderboard ids are permanent.** A vendor id cannot be edited after the board is created, so check each id against the table above before saving. Apple renames console labels and API enums from time to time: verify each one in the live console or API, do not guess.

### 3.1 Each board

- Reference name, leaderboard ID, score format, sort order, submission type and score range as in the table of section 2.
- **Daily Race recurrence:** every 1 day, first instance starting at **00:00 UTC** (the game's day is the UTC day). API fields: `recurrenceStartDate` (ISO 8601, `…T00:00:00Z`), `recurrenceDuration` `P1D`, `recurrenceRule` (an iCalendar RRULE for daily; verify the form the API accepts).
- **Localization:** English (U.S.) (`en-US`), with these names:

| Board | Name shown to players | Score suffix |
|---|---|---|
| Daily Race | `Daily Race` | none (the elapsed-time format shows the time) |
| Best Race Streak | `Best Race Streak` | singular `day`, plural `days` |
| Head-to-Head Wins | `Head-to-Head Wins` | singular `win`, plural `wins` |
| Dragon Flames | `Dragon Flames` | singular `flame`, plural `flames` |

- No images are required. Descriptions must not mention children, families or kids.

### 3.2 In the console

1. App Store Connect → My Apps → StinkDoku → **Features → Game Center → Leaderboards → ＋**.
2. Choose *Classic* or *Recurring*; enter the **Reference Name** and the **Leaderboard ID**.
3. Score format, **Score Submission Type = Best Score**, sort order, score range; for the daily board set the daily recurrence.
4. **Add Language → English (U.S.)** and enter the display name.
5. Save, then add the leaderboards to the app version that will ship (the version page's Game Center section). They go live only when that version is released.
6. Boards must exist before a TestFlight or App Store build can post to them. Test with a **sandbox Game Center account** signed in on a device (Settings → sign in, then Settings → Game Center leaderboards); two accounts are needed to see friends-only results.

### 3.3 Through the API

`tools/asc-gc-leaderboards.mjs` prints the requests as a dry run and sends nothing by default:

```bash
node tools/asc-gc-leaderboards.mjs            # dry run: prints the requests, sends nothing
```

The requests, in order:

1. `POST /v1/gameCenterLeaderboards`: `attributes` {`referenceName`, `vendorIdentifier`, `defaultFormatter`, `submissionType`, `scoreSortType`, `scoreRangeStart`, `scoreRangeEnd`, plus the recurrence fields for the daily board}; `relationships.gameCenterDetail` is the app's Game Center detail (`17a359bd-dcfb-44fe-8a52-59346a616846`).
2. `POST /v1/gameCenterLeaderboardLocalizations`: {`locale: "en-US"`, `name`}, linked to the new leaderboard.
3. `POST /v1/gameCenterLeaderboardReleases`: links the leaderboard to the Game Center detail so it ships with the version (`live` flips on the App Store release).

The script writes only when **both** `--apply` is passed **and** `ASC_WRITE_OK=yes` is set, and even then it refuses while its draft still holds a placeholder (`<...>`) or disagrees with the app. **Its draft is not the table of section 2**: it still has the daily board in milliseconds with a range of 3 600 000 and the names "Best Daily Streak" and "Dragon Stars". Bring `BOARDS` in the script in line with section 2 before using it to write. The script reads an App Store Connect API key from `~/.appstoreconnect/private_keys/`; the key is never printed.

### 3.4 The test board with the misspelled id

The account holds one unreleased test board: reference "StinkDoku", vendor id **`stibkdoku`** (a typo), leaderboard id `5d1dc23e-d1f8-4fd4-b894-5d92627e7eb6`. Its vendor id cannot be edited, the app never posts to it, and it should be deleted while it is still unreleased: in the console (Game Center → Leaderboards → that board → Delete) or with `DELETE /v1/gameCenterLeaderboards/5d1dc23e-d1f8-4fd4-b894-5d92627e7eb6` (the script's `--delete-typo`).

## 4. Things to know before shipping the boards

- **Aliases, not nicknames.** Game Center shows the player's Game Center alias and avatar to other players. The game's own boards show only the filtered dragon nickname. In-app friends-only standings are possible (`GKLeaderboard.loadEntries(for: .friendsOnly, …)`), but every board is still visible in Apple's Game Center app.
- **Scores are client-reported.** Hints and mistakes are reported by the client, so a modified client can post any time. Use the server leaderboard when a ranking has to be trusted.
- **Store answers.** Game Center aliases are Apple's, not user content of this game: the privacy and age-rating answers stay "no user-generated content, no chat".
