// Judges timed lookups of the race board table (tools/race-table.test.mjs). A request is allowed about 10 ms, so a
// lookup must be far below that. The judgement is made on the average and on the 99th percentile, not on the slowest
// single lookup: a shared CI machine stalls for a few milliseconds now and then, whatever the code does, and one such
// stall must not fail a run. A slowdown in the code shows in both numbers: it hits every lookup, or a share of them.
export const MAX_AVERAGE_MS = 0.1;
export const MAX_P99_MS = 5;

/** `samples` are lookup times in ms. Returns { ok, problems }. */
export function judgeLookups(samples) {
  if (!samples.length) throw new Error('no lookups to judge');
  const sorted = [...samples].sort((a, b) => a - b);
  const average = samples.reduce((sum, v) => sum + v, 0) / samples.length;
  const p99 = sorted[Math.ceil(sorted.length * 0.99) - 1];
  const problems = [];
  if (!(average < MAX_AVERAGE_MS)) problems.push(`the average lookup takes ${average.toFixed(4)} ms, over ${MAX_AVERAGE_MS} ms`);
  if (!(p99 < MAX_P99_MS)) problems.push(`the 99th percentile lookup takes ${p99.toFixed(3)} ms, over ${MAX_P99_MS} ms`);
  return { ok: problems.length === 0, problems };
}
