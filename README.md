# StinkDoku

A dragon logic puzzle for iPhone, iPad, Android and the web. No ads, no tracking, nothing for sale.

Made by **brewdad labs**.

## What it is

Place one dragon in every row, every column and every colored region, and never let two dragons touch, not even
diagonally. Every board has exactly one solution and can be solved by logic alone.

- A ten-board tutorial, then 3,240 graded levels that grow from 5×5 to 9×9, then endless 9×9 boards
- A Daily puzzle with a streak, and a Daily Race where everyone gets the same board and the server keeps the time
- Head-to-head races against a friend or a quick match, on the identical board
- Friends by 6-letter code, with a friends leaderboard
- Hints that explain their reasoning, undo, pause, statistics, dark mode, keyboard play, screen-reader support
- A picture reveal after a solo win
- Plays offline once installed; online features are optional

## Install on Android

There are two ways to get StinkDoku on Android. Both are the same game, and both are updated together.

- **Google Play:** [StinkDoku on Google Play](https://play.google.com/store/apps/details?id=com.brewdadlabs.stinkdoku).
- **GitHub:** download the APK from the [latest release](https://github.com/BREWDADlabs/StinkDoku/releases/latest) and open it on your phone. The first time, Android asks you to allow installs from your browser or file manager.

[Obtainium](https://github.com/ImranR98/Obtainium) and other apps that read GitHub releases can keep the APK up to date for you.
Add this repository to one of them and it will tell you when a new release is out.

The APK on GitHub and the Google Play version are signed with different keys, so you cannot switch between them without
uninstalling first.

## Why it exists

StinkDoku was made after ads ruined a favorite puzzle game. People shouldn't be monetized. So the game has rules it
does not break:

- No ads.
- No tracking and no analytics.
- Nothing for sale: no purchases, no subscriptions, no currency.
- No accounts and no personal data. A player is a random device id and an assigned dragon name; nobody types a name.
- No free text between players: no chat, anywhere.
- Rated 4+.

## How it is built

| Part | Where | What |
| --- | --- | --- |
| Client | `app/` | Preact and TypeScript, built by Vite into `app/dist`. `app/src/core` holds the rules (pure functions), `brand` the look and sound, `platform` storage, network and native bridges, `game` the screens and state, `sw` the service worker. |
| API | `src/worker/` | A Cloudflare Worker with D1 (SQLite), Durable Objects for live rooms, and R2 for extra reveal pictures. `src/shared/` holds rules the Worker shares with the client. |
| Native apps | `ios/`, `android/` | Capacitor wrappers around the same web build. |
| Tests | `test/`, `app/src/**/*.test.ts(x)`, `app/e2e/` | Vitest for the Worker (inside workerd) and the client (happy-dom); Playwright for end-to-end and layout checks. |
| Tools | `tools/` | Build helpers, the level and board generators' offline tools, the size check and the cost model. |
| Docs | `docs/` | Technical references: the live protocol, the puzzle proofs, level difficulty, device support, resource budget. |

## Art

**The art is not in this repository, and the game cannot be built or fully tested without it.** The dragons, scenes,
animations, icons, splash screens, music and sound live in a separate private repository. They are © brewdad labs, all
rights reserved, and are not covered by this repository's license (see "Licensing").

`art.config.json` names the art repository, the ref to use and the paths the art fills. `tools/art.mjs` copies the
art into those paths (they are git-ignored here) and the build checks for it first:

```sh
npm run art      # needs read access to the art repository (SSH), or:
STINKDOKU_ART_DIR=/path/to/art-checkout npm run art
```

Without the art, `npm run app:build` stops with a message that says so. What still works without it:
`npm run typecheck`, `npm run lint` and `npx vitest run tools/art.test.mjs`.

## Build and test

Needs Node 22 or later.

```sh
npm ci
npm run art                    # copy the art in (see above)
cp .dev.vars.example .dev.vars # local-only test secret for the API

npm run db:local               # create the local database
npm run dev                    # the game and the API at http://localhost:8787
npm run app:dev                # the client alone with hot reload (Vite)

npm run verify                 # type check, lint, build, all Vitest tests, bundle-size check
npm run e2e                    # Playwright (Chrome, plus WebKit for the live socket handshake)
```

Native apps:

```sh
npm run cap:sync   # build, then copy app/dist into the iOS and Android projects
npm run ios        # run in the iOS simulator
npm run android    # run in the Android emulator
```

The version and build number come from `package.json`; `npm run version:sync` copies them into the iOS project.

Secrets (the token secret, upload password and signing keys) are never in this repository. The Worker reads them from
Cloudflare secrets; locally they come from `.dev.vars`, which is git-ignored.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Outside changes are welcome but may be ignored.

Report security problems privately to **support@brewdadlabs.com** (see [SECURITY.md](SECURITY.md)).

## Licensing

The code in this repository is under the [GNU Affero General Public License, version 3 only](LICENSE)
(`AGPL-3.0-only`). You may use, study, change and share it under that license. If you run a changed version as a
service that other people can reach, you must publish your changes under the same license.

The dragons, the characters, the pictures, the animations, the icons, the music, the sound and the StinkDoku name
are **not** under this license. They are © brewdad labs, all rights reserved, and they are not in this repository
(see [LICENSE-ART.md](LICENSE-ART.md)). So this code cannot be built into a copy of the game without the owner's art.

Music and sound effects created by the owner, all rights reserved.

The Nunito font in `app/static/fonts` is under the SIL Open Font License.
