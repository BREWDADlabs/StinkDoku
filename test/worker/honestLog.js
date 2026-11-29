// A move log as a current app sends it with a race result: every dragon placed in order, plus the hints taken and
// the wrong dragons tried, so the server's replay counts the same hints and mistakes the test reports. A result
// without a log (an old app) is flagged off the leaderboard, so tests that rank results send one.
export function honestLog(dragons, hints = 0, mistakes = 0) {
  const n = dragons.length;
  const log = [];
  let t = 1000;
  for (let i = 0; i < hints; i += 1) log.push([(t += 100), -1, 'h']);
  for (let i = 0; i < mistakes; i += 1) log.push([(t += 100), (dragons[0] + 1) % n, 'd']); // row 0, a wrong column
  dragons.forEach((col, row) => log.push([(t += 1000), row * n + col, 'd']));
  return log;
}
