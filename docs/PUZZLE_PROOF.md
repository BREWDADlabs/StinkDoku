# Puzzle proof: what is checked, how, and what it found

The puzzle is the generator, the solver, the levels, the Daily and the hints. This file is the record of what has
been proved about them and which test keeps each proof true.

## 1. Shipped boards never change

Saves, progress and Daily races depend on every level number and every date giving the same board forever.

- `test/fixtures/shipped-boards.json` holds the exact board of every campaign level 1 to 3,250 and of every daily date
  from 2026-10-01 to 2028-12-31 (61 dates of the first daily, 762 of the fair daily that starts 2026-12-01), and the
  graded race board of every date from 2026-12-01 to 2027-12-31 (396 dates; section 5).
- `app/src/core/shipped.test.ts` regenerates all of them and compares each with the file, square for square. It runs in
  `npm run verify`, so a change that alters a shipped board cannot be merged.
- The fixture holds what released builds make: it was written from the generator source (`puzzle.ts`, `rng.ts`,
  `levels.ts`, the two campaign tables, `daily.ts`, `solver.ts`) as those builds ship it. Those files are frozen for
  that reason; code may be added beside the shipped paths (the graded race board was), never changed inside them.
- `node tools/make-shipped-fixture.mjs` checks the file against the code; `--write` rewrites it. Rewrite it only to add
  boards that did not exist before (more levels, later dates). If the test fails, the change is wrong, not the file.

A new generator may only apply to levels after 3,250 and to dates not yet played, behind a version field, and only
with the owner's yes.

## 2. Every board is fair

Checked for all 3,250 levels and for 4,383 daily dates (2025-01-01 to 2036-12-31; both daily engines):

| Check | How | Result |
| --- | --- | --- |
| Exactly one solution | The game's own counter, and a separate search that goes column by column, tests every pair of dragons and counts every solution (`allSolutions` in `app/src/core/shipped.ts`) | 3,250 of 3,250 levels; 4,383 of 4,383 dates |
| The stored solution is that one | compared with the separate search | all |
| No two dragons touch | every pair of neighboring rows | all |
| Every colored area is in one piece and not empty | flood fill from the area's first square | all |
| Solvable by logic alone, never a guess | `solve()` | all levels; all dates (the first daily too, although it never promised it) |
| The solver never places a wrong dragon or crosses out a real one | every step compared with the solution | all |
| Stored level scores and chain counts equal what the solver reports | `tools/campaign2.test.mjs` | all |
| Fair-daily board size follows the weekday | Mon-Tue 6, Wed-Thu 7, Fri-Sat 8, Sun 9 | all |

The first three rows and the area check run in `shipped.test.ts` on every verify, for every level and the frozen dates.

## 3. Difficulty, level by level

Measured with the solver: which techniques a board needs, how many "what if" (chain) steps, the longest run of forced
dragons inside one, and the weighted score.

Levels 1 to 250 (score never drops inside a board size; each new size starts easier, as designed):

| Size | Levels | Score first to last | Hardest technique |
| --- | --- | --- | --- |
| 5x5 | 1-25 | 5 to 55 | single 2, line 2, reach 21 |
| 6x6 | 26-60 | 28 to 73 | reach 32, set 3 (first set: level 58) |
| 7x7 | 61-105 | 36 to 85 | reach 18, set 27 (first set: level 79) |
| 8x8 | 106-160 | 45 to 101 | reach 1, set 54 |
| 9x9 | 161-250 | 54 to 120 | set 90 |

Levels 251 to 3,250 (all 9x9), per 250 levels:

| Levels | Chain steps mean (min-max) | Score mean (min-max) | Steps to solve |
| --- | --- | --- | --- |
| 251-500 | 0.1 (0-2) | 116 (54-180) | 30 |
| 501-750 | 0.9 (0-3) | 113 (57-192) | 28 |
| 751-1000 | 2.0 (1-4) | 125 (54-207) | 27 |
| 1001-1250 | 3.1 (2-8) | 143 (72-260) | 27 |
| 1251-1500 | 5.0 (3-8) | 177 (92-263) | 28 |
| 1501-1750 | 7.6 (5-13) | 227 (153-337) | 30 |
| 1751-2000 | 8.8 (7-13) | 255 (193-359) | 32 |
| 2001-2250 | 9.6 (8-15) | 272 (214-412) | 33 |
| 2251-2500 | 10.5 (9-21) | 293 (218-487) | 35 |
| 2501-2750 | 11.3 (10-20) | 311 (251-476) | 36 |
| 2751-3000 | 11.9 (9-22) | 324 (251-518) | 37 |
| 3001-3250 | 12.8 (9-23) | 341 (223-522) | 37 |

The first chain level is 409; the last chain-free level is 721. Inside each block
of ten the levels rise (mean chain steps 8.1 at a block's first level to 9.9 at its last, levels 1001 and up).

What stands out. All of it is in shipped levels, which are frozen, so none of it can be changed:

- **A step down at level 401.** Levels 251 to 400 score about 105 to 150. From level 401 every block of ten starts
  again near 60 (about as easy as level 165) and climbs to about 145. This is the block design
  (`tools/build-campaign-2.mjs`), but the first level of each block is a clear breather next to the level before it.
- **16 spikes**: levels far above the 20 around them (chain steps, neighbors' median in brackets): 2010 (15, 9),
  2226 (15, 10), 2444 (21, 10), 2458 (16, 10), 2501 (15, 11), 2570 (17, 11), 2629 (18, 11), 2718 (15, 11), 2750 (20, 11),
  2933 (22, 12), 2980 (21, 12), 3006 (20, 12), 3157 (20, 12), 3228 (23, 13). The hardest level of all is 3228.
- **2 dips**: 3053 and 3118 need 9 chain steps where their neighbors need 12 to 13.
- **39 boards appear twice** (78 levels; the same board square for square, never closer than 23 levels apart, the
  first pair is 595 and 725). Two different seeds can end on the same board because the random stream is one long
  cycle and the generator's retries can fall into step. The full list is found by comparing the entries of the fixture file.
- The 9x9 solutions repeat a little (2,896 different solutions in 3,090 boards), which is chance.

## 4. Hints

A hint is: a scratch that hides a real dragon square (clear it); or the next deduction from the board as the player
has it; or, on a board logic cannot finish (none is known), the old fallback.

Why the sentence is built from the deduction itself. With one fixed sentence per technique the words often name the
wrong thing. Counted over 250 levels played on hints alone, with fixed sentences:

| Hint | Sentence | Times shown | Times true |
| --- | --- | --- | --- |
| line | "This color only fits in this row..." | 1,117 | 385 (the rest were columns, or a row whose open squares are all one color) |
| set | "These colors need exactly these rows..." | 422 | 139 |
| reach | "...would leave another color with nowhere to go." | 2,791 | 1,987 (in 804 a row or column ran dry, not a color) |
| chain | "...would force dragons at 1 to n. Then ... has no place left" | 2,995 chain steps | 1,291 (the rest needed cross-outs between the dragons) |

What a hint does (`app/src/core/hints.ts`, `solver.ts` `nextStep`, `app/src/game/play/hintText.ts`):

- The sentence names the real line (row, column or color) and the real direction (colors shut in lines, or lines shut
  in colors); a set says how many colors it has; a reach names the line it runs dry and is drawn like a chain with no
  forced dragons.
- It starts from the squares the player has scratched out, so its reason can be seen on the board.
- For a chain it picks the one easiest to follow (dragons only, fewest forced). Under 4% of chain hints need
  cross-outs between the dragons, and those say so ("Play on and ... runs out of places").
- The dragon that speaks is the dragon of the color the sentence is about.
- Grading does not use any of this: the steps, scores and chain counts of `solve()` do not depend on the hint
  wording, which the frozen-board test and `tools/campaign2.test.mjs` prove. The solver decides which fair-daily
  board a date gets and which board an endless level gets, so its results must never change.

The proof is `app/src/core/hintJudge.ts`, a judge that shares nothing with the solver: it reads the board the player
sees and the hint's claim, checks the claim from the rules, and checks a "what if" by trying every way to finish the
board. `hintTruth.test.ts` walks campaign levels, dailies, the lesson boards and random boards from an empty board, a
half solved one, a heavily scratched one and one with scratches on real dragon squares, with the player wandering
between hints (right scratches, wrong scratches, dragons, undo). Every hint must be right, point at an open square,
say the sentence that forces it, have the right speaker, fit the panel (125 characters and two sentences at most) and
the hints must finish the board. The same judge, run by hand on 5 more seeds: 4,684 walks, 56,321 hints, no fault.
The longest hint sentence is 120 characters.

The coach (Tutorials 1 to 3, `app/src/core/coach.ts`): Tutorial 1 teaches rows and columns, 2 colored areas, 3 no
touching and scratching. `coach.test.ts` plays each by doing what the coach says, and 300 games where a learner taps
anything. Three things the tests hold because they are easy to get wrong: the coach praises a scratch only once it
is made; Tutorial 3's no-touching example is a square that only the touching rule rules out (not one the first
dragon's row already does); and a scratch on the next dragon's square does not leave the learner stuck.
The five Dragon School boards each need exactly their technique and are finished by following the pointer.

## 5. The Daily

- **One board per UTC date everywhere.** `dailyClock.test.ts`: the board, its size, today's date and the practice
  streak are the same in eight time zones (far east, far west, half-hour zones), on the days the clocks change, and
  in the last millisecond before midnight UTC and the first after. A device with a wrong clock plays a different
  date's practice board; the race always uses the server's date and board.
- **Server and client agree.** The Worker makes the race board with the game's own code, `raceDaily` in
  `app/src/core/daily.ts` (`test/worker/daily-same-function.test.js`), and the board of a date is stored the first
  time it is asked for, with the engine that made it (`engine_ver`: 1 the day's practice board, 2 the graded race
  board). A stored day never changes. The phone gets the race board from the server and finds the solution itself.
- **The streak cannot be padded.** Winning a day again counts once, on the device and on the server (one result per
  player per day; a repeated finish returns the saved result).
- **Edge cases the server handles:** a race started just before midnight UTC and finished just after keeps its
  streak; a player who stopped racing shows friends a streak of 0 once a day is missed; a move log whose times go
  backwards or past the finish (a phone correcting its clock), or that holds more than three hints (three hints, a
  restart, one more), is not refused, because a refused race could never be sent. A race keeps its hints across a
  restart, as it keeps its mistakes.
- **The race board is its own board from 2026-12-01.** For dates up to 2026-11-30 the race board is the practice
  board of the day, and practice is open first, so those races are on the honor system. From 2026-12-01 the race
  board is made from a different seed (`date#race#k`) and is never the day's practice board, in any colors
  (`boardShape`), so practice before the race shows nothing about the race. This needs nothing from the app:
  every released app takes the race board from the server. The ranked time is the server's clock; the too-fast limits
  (refused under 8 s, set aside under 15 s) stay.
- **The race board is graded from the same date.** Size by weekday as for the practice board (Mon-Tue 6, Wed-Thu 7, Fri-Sat 8,
  Sun 9). The board is the first attempt that needs no "what if" (chain) step and whose solver score is in the day's
  band (`GRADE_BAND`): Monday 20-43, Tuesday 46-70, Wednesday 24-49, Thursday 52-79, Friday 30-56, Saturday 60-88,
  Sunday 64-96. The bands are the 10th to 45th and the 50th to 85th points of the chain-free boards of each size, so
  the second day of a size is always harder than the first. About one attempt in four fits (mean 3.4 attempts, most
  20, over the frozen 396 dates).
- **Proved for the race board**, `shipped.test.ts` on every verify for 2026-12-01 to 2027-12-31: the frozen board,
  exactly one solution by the separate search, in its grade, not the practice board. The same
  checks run once over 2026-12-01 to 2036-12-31 (3,684 dates) found no fault and no board used twice.
- **The server never makes a race board while a player waits.** Making one costs about 150 ms of work for a Sunday
  9x9 and a request is allowed about 10 ms. The boards of 2026-12-01 to 2036-12-31 (3,684) are made ahead of time
  into `src/worker/raceBoards.js` by `node tools/make-race-table.mjs` (without `--write` it makes every one again and
  compares). A request looks the date up (`src/worker/race-board.js`, which imports the table and nothing else) and
  stores the row. Only a date outside the table is made on the spot: the 6x6 boards before 2026-12-01 (under a
  millisecond) and dates after 2036. `tools/race-table.test.mjs`: the table starts with the fixture's frozen boards
  character for character; every board has one solution, is in its grade and is used once; a sample past the fixture
  is made again and compared; a lookup averages under 0.1 ms; the server's only call to the generator comes after a
  lookup that found nothing. `test/worker/race-table.test.js`: requests for table dates are served and stored with
  a generator that refuses them.
- **The practice board is not graded.** It is made on the phone, and installed apps make the fair daily (first
  board logic can solve: about one day in five needs a chain, 2026-12-02 needs five chain steps). Changing it for a
  date changes it only on apps that know the new rule, so two phones would differ. The graded practice is built and
  off: set `PRACTICE_GRADED_FROM` in `daily.ts` to a date by which every player has an app with this code.

## 6. Play: undo, restart, resume, puffs, wins

- `app/src/game/store/fuzz.test.ts`: random legal and illegal play against the real store, checked move for move
  against a second statement of the rules (`fuzzModel.ts`). After every move: every placed dragon is a real one and
  touches no other; puffs stay from 0 to 3 and only go up by second wind or a new try; undo and redo never give back
  a puff, a hint or a mistake; the win is recorded exactly once, when and only when the board is solved; flames,
  games and dragons placed add up. 960 games on every verify; `FUZZ_ROUNDS=12` ran 5,760 games (about 460,000 moves).
- `app/src/game/board/inputFuzz.test.ts`: 1,000 random hands (presses, double presses in time and too slow, swipes,
  swipes that lose the pointer, keys, screen-reader activations) through the real gesture recognizer and input
  controller. Only a double press, the D key or a screen-reader activation ever places a dragon.
- `app/src/game/store/resume.test.ts`: a game left and reopened; saves as every released client wrote them (the
  save format differs between them by one optional field only); damaged saves.
- Cases those tests hold: dragons placed in an unfinished replay count in "Dragons placed"; a wrong dragon is saved
  at once (saved late, an app killed in that instant would give the puff back); a wrong dragon let off by relaxed
  play is remembered when the game is left (otherwise: switch relaxed play off, come back, three flames); a save
  whose dragons do not fit the level's board never puts dragons on wrong squares.
- By design, and worth knowing: a double-tap on a square that is already scratched takes the scratch off and puts it
  back (to place a dragon there, clear the scratch, wait a moment, then double-tap). Restart gives the hints back
  (outside a race).

## 7. Other boards

- The generator on random seeds: 26,000 boards (sizes 4 to 9) all have one solution, are well formed, are solved by
  logic, and come out the same every time for a seed.
- The head-to-head pool (`src/shared/h2hPool.js`): all 40,000 boards have one solution by the separate search.
- Levels past 3,250 (endless): 3,251 to 3,330 checked, all fair.

### A full round beyond the tests

Beyond what runs on every verify, one more full round on new seeds found nothing: the frozen boards match; 2,272
hint walks on two new seeds (28,188 hints) with no fault; 1,500 more random 9x9 boards all fair; 4,800 random games
and 1,000 random hands agree with the rules; the coach and lesson tests pass.

## 8. How to run the audits again

`npm run verify` runs every test named above. `node tools/make-shipped-fixture.mjs` checks the frozen boards against
the code. `node tools/audit-levels.mjs` prints the per-level table for levels 1 to 260. `FUZZ_ROUNDS=12 npx vitest run
app/src/game/store/fuzz.test.ts` runs more random games.
