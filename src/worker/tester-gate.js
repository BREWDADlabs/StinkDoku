// POST /api/v1/tester/check { code } -> { ok: true | false }
//
// Answers whether `code` is today's tester code (UTC day), made from the TESTER_CODE_SECRET Worker secret
// (src/worker/tester-code.js). The app opens its hidden tester menu only on `ok: true`.
//
// No device credential is needed: the menu is reached from Settings on any install, including one that has never
// gone online, and registering an online identity only to check a code would create server data for nothing. The
// code itself is the credential, and guesses are limited per client address (`tester-code:<ip>` on RL_REGISTER,
// five a minute), so a 23-million-code space that changes daily cannot be searched.
//
// Without the secret (or with one shorter than 16 characters) every answer is 503 tester_disabled, so the menu
// never opens. Yesterday's code is refused: a code is good for its own UTC day only.

import { json, jsonError, nowMs, readJson } from './util.js';
import { sha256Hex, timingSafeEqual } from './auth.js';
import { allow, clientKey } from './ratelimit.js';
import { testerCode, testerSecret } from './tester-code.js';

const MAX_CODE_LENGTH = 64;

export async function testerCheckRoute(request, env) {
  const secret = testerSecret(env);
  if (!secret) return jsonError('tester_disabled', 503, request);
  if (!(await allow(env.RL_REGISTER, `tester-code:${clientKey(request)}`))) return jsonError('rate_limited', 429, request);

  const parsed = await readJson(request, 1024);
  if (parsed.error) return parsed.error;
  const raw = parsed.body && typeof parsed.body.code === 'string' ? parsed.body.code.trim().toLowerCase() : '';
  if (!raw || raw.length > MAX_CODE_LENGTH) return json({ ok: false }, 200, request);

  const today = new Date(nowMs(env)).toISOString().slice(0, 10);
  // Compared as equal-length digests so the time taken says nothing about how much of the code was right.
  const [typed, expected] = await Promise.all([sha256Hex(raw), testerCode(secret, today).then(sha256Hex)]);
  return json({ ok: timingSafeEqual(typed, expected) }, 200, request);
}
