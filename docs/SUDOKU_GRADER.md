# Dragon Sudoku grader (`stinkdoku-grade`)

Developer tools for Dragon Sudoku, a Sudoku variant with one extra rule. Dragon Sudoku is not a mode of the game; these tools check and rate puzzle files for it offline. Nothing here runs in the app and nothing is served. The engine is `tools/sudoku/engine.mjs`; tests are `test/sudoku-grader.test.js` and `test/stinkcheck.test.js`.

**Rules being graded:** 9×9, standard 3×3 boxes. Every row, column and box holds 1-9 once. Digit **1 is the Dragon**: two 1s never touch, not even diagonally. Digits 2-9 may touch.

## Run it

```bash
stinkdoku-grade ~/Downloads/puzzles.csv
```

Works from any folder. Options: `--out <file>` (graded CSV path), `--keep-going` (write the graded file even if some lines failed), `--require-dragon` (leave out puzzles solvable without the Dragon rule), `--help`.

Output, next to the input file:
- `<name>.graded.csv` — every good puzzle in **play order** (tier, then score): `level,id,tier,score,hardest,needs_dragon_rule,dragon_steps,givens_count,source_tier,source_rating,steps,givens,solution`.
- `<name>.report.txt` — totals, every failed line with its reason, dropped puzzles, warnings, tier spread.

Exit code 0 = no failures, 1 = some lines failed (graded file not written unless `--keep-going`), 2 = usage error / unreadable file.

**Install (once per machine):** in the repository, `npm link`. That puts the commands `stinkdoku-grade` and `stinkcheck` (the `bin` entries of `package.json`) on the path, pointing at this checkout. Remove them with `npm unlink -g stinkdoku`. Without installing, run `node tools/grade-sudoku.mjs <file>` and `node tools/stinkcheck.mjs <file>`.

## Input format

UTF-8 CSV, header row, one puzzle per line, no quoting. For an example file, `node tools/make-sudoku-sample.mjs [count] [out] [--seed N]` writes generated puzzles in this format (50 by default, the same ones for the same seed).

| Column | Required | Rule |
|---|---|---|
| `id` | yes | unique and permanent; never changed or reused |
| `givens` | yes | 81 chars, row-major from top-left; `1`-`9` given, `0` (or `.`) empty |
| `solution` | yes | 81 chars of `1`-`9` |
| `tier` | no | your tier; copied to `source_tier`, not used for ordering |
| `rating` | no | your number; only a tiebreak inside equal tier + score |
| `needs_dragon_rule` | no | `1`/`0`; checked against the measured value (mismatch = warning) |
| `type` | no | lines whose type is not `sudoku` are skipped and listed |

## Checks (every line)

81-char grids · valid Sudoku solution · givens match the solution · Dragons apart in the solution · **exactly one solution under the full rules** (exhaustive search, independent of the grader) · duplicate ids. Any failure is listed in the report; nothing is fixed silently.

`needs_dragon_rule` is measured: 1 when the givens have more than one plain-Sudoku solution.

## Rating

Logic only, no guessing, cheapest technique first (`TECHNIQUES` in `tools/sudoku/engine.mjs`). Tier = the hardest technique needed; score = weighted count of steps.

| Tier | Techniques (weight) |
|---|---|
| 1 | naked single (1), hidden single (1), dragon touch (2) |
| 2 | locked candidates (3), dragon reach (4) |
| 3 | naked/hidden pair (5), triple (6), naked quad (7) |
| 4 | X-wing (8), swordfish (9), XY-wing (9) |
| 5 | contradiction (12): assuming a candidate breaks the board using singles + the Dragon rule |

Dragon techniques: **dragon touch** — cells touching a placed Dragon can't be a Dragon; **dragon reach** — a cell touching every remaining Dragon spot of a row, column or box can't be a Dragon (a Dragon there would leave that unit with none). Puzzles the techniques can't finish are **dropped** (valid, listed, left out). A soundness guard checks every placement and elimination against the solution key; a violation is reported as a grader error and the puzzle is left out.

**Limits:** the score is a solver-cost proxy, not measured player difficulty; the tiers have numbers, not names. Speed: about 0.3 ms per puzzle on a desktop machine (3,000 in 0.9 s).

## One-word command for any Sudoku CSV: `stinkcheck`

```bash
stinkcheck ~/path/to/file.csv
```

Works on any CSV with a header and columns for the givens and the solution (names in `tools/stinkcheck.mjs`). For each line it checks, with exhaustive search:
1. the solution is a valid Sudoku and the givens match it;
2. the puzzle has exactly one answer, under plain Sudoku rules or with the Dragon rule;
3. a digit whose cells never touch becomes the Dragon, renamed to 1 (the same puzzle with different labels);
4. the renamed puzzle is re-checked and graded.

Outputs next to the input: `<name>.stinkcheck.csv` (good puzzles, play order, with `needs_dragon_rule` and `dragon_digit`) and `<name>.stinkcheck.report.txt`. Options: `--require-dragon` (keep only puzzles that need the rule), `--out <file>`, `--limit <n>`.

**Limit:** only puzzles that already have one answer can pass. As a measure of what to expect: on a 320,010-line file of plain Sudoku puzzles, 22,450 were good (10,153 unique under plain Sudoku, which do not need the Dragon rule; 12,297 need it) and 297,560 failed, in about 100 s on a desktop machine.
