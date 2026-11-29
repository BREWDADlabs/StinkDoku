# Head-to-head board pool

Boards for 8x8 and 9x9 head-to-head rooms are made offline and shipped inside the Worker. Why: making one 9x9 board takes a median of about 7 ms (p90 18 ms, max 31 ms on a fast desktop machine) against the Workers Free limit of 10 ms CPU per request. Sizes 5 to 7 are generated on the spot (under 1 ms).

## What it is

- `src/shared/h2hPool.js` (generated; do not edit): one long string per size, fixed-width records, never parsed. Board `i` is the substring at `i * len`. A record is the color area of each square, the column of each row's dragon, and the logic tier. `src/shared/h2hPool.manifest.json` records version, counts, last candidate, tier mix and SHA-256. The pool holds **20,000 boards per size**.
- `tools/build-h2h-pool.mjs`: **deterministic.** Candidate `k` of size `n` comes from the seed `h2h-pool-<n>-<k>`; candidates are judged in increasing `k` whatever the number of threads or finish order; a board that repeats an earlier one (turned, flipped or with the areas renamed) is skipped; only boards that can be solved by logic alone are kept. Extending (`--count 50000`) only appends. Test: `tools/h2h-pool.test.mjs`.
- `tools/verify-pool.mjs`: checks every board (valid placement, one solution that equals the stored one, solvable by logic, stored tier correct, no repeats) and the manifest (count, SHA-256). Run in full: about 42 s for 40,000 boards. The Worker tests check a sample plus uniqueness of all (`test/worker/room-sizes.test.js`).
- **Ids:** a pool board's id is `10,000,000,000 + version * 1,000,000,000 + size * 10,000,000 + index`, stored in `h2h_matches.seed`. It is above 2^32, so it cannot be mistaken for a random 32-bit seed of a generated board, and it never changes meaning (boards are only appended; bump `POOL_VERSION` only if a validity rule changes).
- **Used by** `pickBoard` in `src/worker/rooms.js`: open rooms and challenge rooms (`createRoom`), rematches (never the same board twice in a row), and quick match (always 9x9). Daily and campaign boards do not come from the pool.

## Measurements (local)

| | 5,000 per size | 20,000 per size (shipped) |
|---|---|---|
| Boards verified (every one) | 10,000 | 40,000, 0 problems |
| Generation time | 18 s | 69 s (8 threads) |
| Candidates needed (8x8, 9x9) | 6,641, 6,820 | 26,231, 27,643 |
| Tier mix 0 / 1 / 2 / 3 (9x9) | 5 / 136 / 1,217 / 3,642 | 23 / 454 / 5,158 / 14,365 |
| Pool file | 802 KiB | 3,205 KiB |
| Worker bundle (`wrangler deploy --dry-run`, Total Upload) | 975.24 KiB (gzip 326.86) | 3,377.89 KiB (gzip 1,166.56), 5% of the 64 MiB limit |
| Startup, local `wrangler check startup`, active CPU (limit 1 s) | 7.6 ms | 4.6 to 9.5 ms over 4 runs |
| Heap added by loading the module (Node, V8; limit 128 MB per isolate) | 1.6 MB | 3.2 MB, about 2.5% |
| Choose + decode one board (Node, 100,000 picks; 8x8 / 9x9) | 0.60 / 0.69 µs | 0.66 / 0.75 µs |

The first 5,000 boards of each size are byte-identical in the 20,000 build.

## Not measured (and how to measure it)

- **Request CPU on Cloudflare.** Local timers inside workerd are frozen between I/O, so the selection can only be timed in Node (under 1 µs). The real figure is Workers **CPU time (p50/p99)** for room creation in the dashboard after a deploy, and `startup_time_ms` printed by `wrangler deploy`.
- **Memory inside workerd** (the Node number is a close proxy, not the same thing) and startup on Cloudflare's hardware.
- **Difficulty as players feel it.** The tier mix is measured (about 80% of boards need "reach" or "set" reasoning); nothing says how a person finds them. Selection is uniform; the tier is stored with each board so selection can use it later.

## Growing the pool to 50,000 per size

Linear projection: pool file about 8 MiB, Worker bundle about 8.2 MiB (13% of 64 MiB), heap about 8 MB, generation about 3 minutes, full verification about 2 minutes. Birthday arithmetic: a player doing 10 matches a week meets about 7 repeat boards a year at 20,000 boards and about 3 at 50,000. Decision rule: raise it only if the deployed startup and CPU numbers leave clear headroom. The next step after that is a private R2 bucket read through a Worker binding, not a public bucket and not static assets.
