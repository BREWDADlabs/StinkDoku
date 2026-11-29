// Dev only: the test clock of a local server.
//
//   POST /api/v1/dev/clock { "offsetMs": 541000 }  ->  { "offsetMs": 541000, "now": <server time> }
//
// The browser suite app/e2e/challenge*.spec.ts moves the server's clock with it so that an
// invitation runs out while a pop-up is open. It exists only when `ALLOW_TEST_CLOCK` is "true",
// which is set by the vitest config and by that suite's own local `wrangler dev`, never in
// wrangler.toml. Without the switch this answers null and the caller's normal 404 follows.

import { json, jsonError, nowMs, readJson, setTestClockOffset } from './util.js';

export const DEV_CLOCK_PATH = '/api/v1/dev/clock';

export async function devClockRoute(request, env) {
  if (!env || env.ALLOW_TEST_CLOCK !== 'true') return null;
  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, '') !== DEV_CLOCK_PATH || request.method !== 'POST') return null;
  const parsed = await readJson(request);
  if (parsed.error) return parsed.error;
  const offsetMs = setTestClockOffset(env, parsed.body ? parsed.body.offsetMs : undefined);
  if (offsetMs === null) return jsonError('bad_offset', 400, request);
  return json({ offsetMs, now: nowMs(env) }, 200, request);
}
