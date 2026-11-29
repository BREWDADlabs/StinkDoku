// Prints (and, only with a double opt-in, sends) the App Store Connect requests that create the Game Center
// leaderboards described in docs/GAME_CENTER_LEADERBOARDS.md.
//
//   node tools/asc-gc-leaderboards.mjs                 dry run: prints the requests, sends nothing (default)
//   node tools/asc-gc-leaderboards.mjs --apply         still a dry run unless ASC_WRITE_OK=yes is set
//   ASC_WRITE_OK=yes node tools/asc-gc-leaderboards.mjs --apply [--delete-typo]
//
// A leaderboard's vendor id can never be changed once it is created, so writing takes both the flag and the
// variable, and only the owner of the App Store Connect account should do it.
//
// Sending needs an App Store Connect API key, given in the environment (nothing about it is stored here):
//   ASC_KEY_ID       the key's id
//   ASC_ISSUER_ID    the issuer id of the account
//   ASC_KEY_FILE     the path of the private key file that belongs to that key id
// The key file is read only when a request is sent, and its contents are never printed.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

// The ids of this app's Game Center records (public store identifiers).
const DETAIL = '17a359bd-dcfb-44fe-8a52-59346a616846';          // gameCenterDetails id for app 6830932259
const TYPO_BOARD = '5d1dc23e-d1f8-4fd4-b894-5d92627e7eb6';        // vendor id "stibkdoku" (cannot be renamed)

const apply = process.argv.includes('--apply') && process.env.ASC_WRITE_OK === 'yes';
const deleteTypo = process.argv.includes('--delete-typo');

// The requests as drafted. Values in angle brackets are placeholders, and the enum names must be checked against the
// live API (see the doc); the apply step below refuses to send anything until both are settled.
const BOARDS = [
  { ref: 'Daily Race', id: 'com.brewdadlabs.stinkdoku.daily', formatter: 'ELAPSED_TIME_MILLISECOND', sort: 'ASC', start: '1', end: '3600000',
    recurrence: { recurrenceStartDate: '<next 00:00 UTC, ISO 8601>', recurrenceDuration: 'P1D', recurrenceRule: '<iCal RRULE, verify>' } },
  { ref: 'Best Daily Streak', id: 'com.brewdadlabs.stinkdoku.streak.best', formatter: 'INTEGER', sort: 'DESC', start: '1', end: '10000' },
  { ref: 'Head-to-Head Wins', id: 'com.brewdadlabs.stinkdoku.h2h.wins', formatter: 'INTEGER', sort: 'DESC', start: '1', end: '1000000' },
  { ref: 'Dragon Stars', id: 'com.brewdadlabs.stinkdoku.stars.total', formatter: 'INTEGER', sort: 'DESC', start: '1', end: '100000', optional: true },
];

const b64 = (b) => Buffer.from(b).toString('base64url');
/** A ten-minute ES256 token for the App Store Connect API, signed with the key named in the environment. */
function jwt() {
  const { ASC_KEY_ID: KID, ASC_ISSUER_ID: ISS, ASC_KEY_FILE: KEY } = process.env;
  if (!KID || !ISS || !KEY) throw new Error('set ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_FILE to send requests');
  const h = b64(JSON.stringify({ alg: 'ES256', kid: KID, typ: 'JWT' }));
  const n = Math.floor(Date.now() / 1000);
  const p = b64(JSON.stringify({ iss: ISS, iat: n, exp: n + 600, aud: 'appstoreconnect-v1' }));
  const sig = createSign('SHA256').update(h + '.' + p).sign({ key: readFileSync(KEY), dsaEncoding: 'ieee-p1363' });
  return h + '.' + p + '.' + b64(sig);
}
async function send(method, path, body) {
  const r = await fetch('https://api.appstoreconnect.apple.com' + path, {
    method, headers: { Authorization: 'Bearer ' + jwt(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  return { status: r.status, body: text.slice(0, 400) };
}

const plan = [];
for (const b of BOARDS) {
  plan.push({ label: `create leaderboard ${b.id}${b.optional ? ' (optional)' : ''}`, method: 'POST', path: '/v1/gameCenterLeaderboards',
    body: { data: { type: 'gameCenterLeaderboards', attributes: {
      referenceName: b.ref, vendorIdentifier: b.id, defaultFormatter: b.formatter, submissionType: 'BEST_SCORE', scoreSortType: b.sort,
      scoreRangeStart: b.start, scoreRangeEnd: b.end, ...(b.recurrence || {}) },
      relationships: { gameCenterDetail: { data: { type: 'gameCenterDetails', id: DETAIL } } } } },
    followUps: [
      { method: 'POST', path: '/v1/gameCenterLeaderboardLocalizations', body: (id) => ({ data: { type: 'gameCenterLeaderboardLocalizations', attributes: { locale: 'en-US', name: b.ref },
          relationships: { gameCenterLeaderboard: { data: { type: 'gameCenterLeaderboards', id } } } } }) },
      { method: 'POST', path: '/v1/gameCenterLeaderboardReleases', body: (id) => ({ data: { type: 'gameCenterLeaderboardReleases',
          relationships: { gameCenterDetail: { data: { type: 'gameCenterDetails', id: DETAIL } }, gameCenterLeaderboard: { data: { type: 'gameCenterLeaderboards', id } } } } }) },
    ] });
}

console.log(apply ? 'MODE: APPLY (writes to App Store Connect)' : 'MODE: DRY RUN — nothing is sent');
for (const step of plan) {
  console.log(`\n# ${step.label}\n${step.method} ${step.path}\n${JSON.stringify(step.body, null, 2)}`);
  for (const f of step.followUps) console.log(`then ${f.method} ${f.path}  (linked to the new leaderboard id)\n${JSON.stringify(f.body('<new leaderboard id>'), null, 2)}`);
}
if (deleteTypo) console.log(`\n# delete the typo'd test board\nDELETE /v1/gameCenterLeaderboards/${TYPO_BOARD}`);

if (apply) {
  // Vendor ids cannot be renamed once created, so nothing is sent while the plan still holds a placeholder
  // ("<...>") or disagrees with the app, and the run stops at the first request Apple refuses.
  const planText = JSON.stringify(plan.map((step) => step.body));
  if (/<[^>]*>/.test(planText)) {
    console.error('Refusing to apply: the plan still contains placeholder values ("<...>"). Fill them in first.');
    process.exit(2);
  }
  if (/ELAPSED_TIME_MILLISECOND/.test(planText)) {
    console.error('Refusing to apply: the Daily board must use ELAPSED_TIME_CENTISECOND, range 1..360000 (see app/src/platform/leaderboardBoards.ts).');
    process.exit(2);
  }
  for (const step of plan) {
    const r = await send(step.method, step.path, step.body);
    console.log(`${step.label}: ${r.status}`);
    if (r.status < 200 || r.status >= 300) { console.error('Stopping: App Store Connect refused this step.'); process.exit(1); }
    const id = (() => { try { return JSON.parse(r.body).data.id; } catch { return null; } })();
    if (id) for (const f of step.followUps) console.log(`  ${f.path}: ${(await send(f.method, f.path, f.body(id))).status}`);
  }
  if (deleteTypo) console.log(`delete typo board: ${(await send('DELETE', `/v1/gameCenterLeaderboards/${TYPO_BOARD}`)).status}`);
} else {
  console.log('\n(Dry run only. Writing needs --apply AND ASC_WRITE_OK=yes.)');
}
