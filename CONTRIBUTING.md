# Contributing

Thank you for looking at the code.

StinkDoku is a small project with firm opinions, so please read this before you spend time on a change.

- **Changes from outside are welcome, but they may be ignored.** There is no promise that an issue or pull request
  will get an answer, a review or a merge. Opening an issue first is the best way to find out whether a change has
  a chance.
- **The art is private.** You cannot build or fully test the game from this repository alone (see "Art" in the
  README). On a pull request from a fork only the type check, the lint and a few tests run; a maintainer runs the
  rest.

## Rules a change must keep

- No ads. No tracking and no analytics. Nothing for sale.
- No free text between players: no chat, and every nickname is an assigned dragon name.
- The game is rated 4+ and has to stay that way.
- Shipped puzzles never change. The generator, the solver, the levels, the Daily and the hints
  (`app/src/core/{puzzle,solver,levels,daily,hints}.ts`, `src/worker/daily.js`) produce the same boards forever,
  because players' saved games depend on them. The frozen-board tests must pass untouched.
- No inline scripts and no raw HTML built from outside text. The content security policy is `script-src 'self'`.
- Every screen has to fit on small phones, on foldables in each posture and at large text sizes. The layout specs in
  `app/e2e/` check this.
- US spelling in text and comments.

## Before you open a pull request

```sh
npm ci
npm run typecheck
npm run lint
```

With the art present, also run `npm run verify` and `npm run e2e`.

A bug fix needs a test that fails without the fix. Keep a pull request to one subject.

## License of contributions

You keep the copyright in what you contribute. By opening a pull request you agree that your contribution is licensed
under the GNU Affero General Public License, version 3 only (`LICENSE`), like the rest of the code. Before a
significant change is merged, the owner may ask you to sign a contributor agreement.

Security problems: see `SECURITY.md`. Do not report them in public.
