// End-to-end tests of the client. They run in Chrome against the built app (vite preview). Only local addresses
// and a preview deployment of the Worker are allowed: some specs create players and data.
// The Friends Live handshake spec (app/e2e/live-handshake.spec.ts) also runs in WebKit, and always against its own
// local Worker (wrangler dev on port 8791) with its own local database, where it registers test devices and asks
// for real socket tickets.
// The parked-game spec (app/e2e/parked.spec.ts) runs against the Vite dev server (port 5174): the hook it parks and
// restores through exists only there, never in the built app.
import { defineConfig } from '@playwright/test';

const OWN_WORKER = !process.env.E2E_URL || process.env.E2E_OWN_WORKER === '1';
const BASE = (OWN_WORKER ? undefined : process.env.E2E_URL) ?? 'http://127.0.0.1:4173';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$|^https:\/\/[a-z0-9-]*-?stinky-dragons\.randy-a03\.workers\.dev$/.test(BASE.replace(/\/$/, ''))) {
  throw new Error(`E2E_URL must be a local address or a *-stinky-dragons.randy-a03.workers.dev preview, not ${BASE}`);
}

// Google Chrome has no Linux ARM build, so a Linux ARM machine sets PW_BROWSER=chromium and uses Playwright's own Chromium.
const CHANNEL = process.env.PW_BROWSER === 'chromium' ? undefined : 'chrome';

const LIVE_URL = (process.env.LIVE_E2E_URL ?? 'http://127.0.0.1:8791').replace(/\/$/, '');
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(LIVE_URL)) throw new Error(`LIVE_E2E_URL must be a local address, not ${LIVE_URL}`);
const LIVE_PORT = new URL(LIVE_URL).port;

const appServer = {
  command: 'npm run app:build && npx vite preview --config app/vite.config.ts --port 4173 --host 127.0.0.1 --strictPort',
  url: 'http://127.0.0.1:4173',
  reuseExistingServer: true,
  timeout: 180_000,
};
// Its own state folder and inspector port, so it can run beside a `npm run dev` on 8787. The migrations are applied
// to that folder's local database first (local only: nothing remote is touched).
const LIVE_STATE = '.wrangler/live-e2e';
const liveServer = {
  command: `npx wrangler d1 migrations apply stinkdoku --local --persist-to ${LIVE_STATE} && npx wrangler dev --ip 127.0.0.1 --port ${LIVE_PORT} --inspector-port 9331 --persist-to ${LIVE_STATE} --show-interactive-dev-session=false`,
  url: `${LIVE_URL}/api/v1/health`,
  env: { CI: '1', WRANGLER_SEND_METRICS: 'false' }, // no questions asked by wrangler
  reuseExistingServer: true,
  timeout: 180_000,
};

// The two-client failure suite (app/e2e/challenge*.spec.ts) has two local Workers of its own, each with its
// own state folder. Both serve the built app and the API from one address. Test-only switches, passed here and never
// in wrangler.toml: ALLOW_TEST_CLOCK (the dev route that moves the server clock, so an invitation can run out),
// TEST_REGISTER_PER_MINUTE (every case registers two new players; production allows five a minute per address), and
// on the second server LIVE_MODE=poll (the socket is refused, so everything goes through fallback polling).
const challengeServer = (port: number, inspector: number, state: string, vars: string[]) => ({
  command: `npx wrangler d1 migrations apply stinkdoku --local --persist-to ${state} && npx wrangler dev --ip 127.0.0.1 --port ${port} --inspector-port ${inspector} --persist-to ${state} ${vars.map((v) => `--var ${v}`).join(' ')} --show-interactive-dev-session=false`,
  url: `http://127.0.0.1:${port}/api/v1/health`,
  env: { CI: '1', WRANGLER_SEND_METRICS: 'false' },
  reuseExistingServer: true,
  timeout: 180_000,
});
const challengeServers = [
  challengeServer(8793, 9333, '.wrangler/challenge-e2e', ['ALLOW_TEST_CLOCK:true', 'TEST_REGISTER_PER_MINUTE:100']),
  challengeServer(8794, 9334, '.wrangler/challenge-poll-e2e', ['LIVE_MODE:poll', 'TEST_REGISTER_PER_MINUTE:100']),
];
const CHALLENGE_SPECS = '**/challenge*.spec.ts';

// The friend-challenge and head-to-head specs (invite, h2h) skip unless E2E_URL names a local Worker. Without an
// E2E_URL of its own, this run gives them one: a Worker of its own on port 8795 (state folder .wrangler/worker-e2e),
// serving the built app and the API from one address. They run in their own project against that address; the rest
// of the suite keeps the Vite preview. An E2E_URL set from outside still points the whole suite at that address, as before.
const WORKER_URL = 'http://127.0.0.1:8795';
if (OWN_WORKER) {
  process.env.E2E_URL = WORKER_URL; // read by the specs themselves
  process.env.E2E_OWN_WORKER = '1'; // so the test workers, which load this file again, make the same choice
}
const WORKER_SPECS = ['**/invite.spec.ts', '**/h2h.spec.ts'];
const workerServer = challengeServer(8795, 9335, '.wrangler/worker-e2e', ['TEST_REGISTER_PER_MINUTE:100']);

// The compatibility spec (app/e2e/challenge-legacy.spec.ts) stays skipped unless OLD_CLIENT_DIR names the old game.
// test/legacy is not that game: it holds the old puzzle engine only (no puzzle.js, progress.js, scoring.js, scenes.js
// or icons), so the old page loads with an empty board. Point OLD_CLIENT_DIR at a full copy of the released v106 client to run it.

const DEV_URL = (process.env.DEV_E2E_URL ?? 'http://127.0.0.1:5174').replace(/\/$/, '');
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(DEV_URL)) throw new Error(`DEV_E2E_URL must be a local address, not ${DEV_URL}`);
const devServer = {
  command: `npx vite --config app/vite.config.ts --host 127.0.0.1 --port ${new URL(DEV_URL).port} --strictPort`,
  url: DEV_URL,
  reuseExistingServer: true,
  timeout: 120_000,
};

export default defineConfig({
  testDir: 'app/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: 0,
  use: { baseURL: BASE, headless: true, trace: 'retain-on-failure' },
  projects: [
    { name: 'chrome', testIgnore: OWN_WORKER ? [CHALLENGE_SPECS, ...WORKER_SPECS] : CHALLENGE_SPECS, use: { channel: CHANNEL } },
    ...(OWN_WORKER ? [{ name: 'worker', testMatch: WORKER_SPECS, workers: 1, use: { channel: CHANNEL, baseURL: WORKER_URL } }] : []),
    { name: 'webkit', testMatch: '**/live-handshake.spec.ts', use: { browserName: 'webkit' } },
    // One at a time: the cases share one server, and one of them moves that server's clock.
    { name: 'challenge', testMatch: CHALLENGE_SPECS, workers: 1, use: { channel: CHANNEL } },
  ],
  // Started one after the other, so the client builds never overlap (each wrangler dev builds the app as it starts).
  webServer: OWN_WORKER ? [appServer, liveServer, devServer, ...challengeServers, workerServer] : [liveServer, devServer, ...challengeServers],
});
