// Limits for the public reads (no sign-in) and for failed credential lookups, on one binding: RL_PUBLIC.
//
// A Workers rate limit binding has ONE limit and a period of 10 or 60 seconds, so the binding is declared once, wide
// (wrangler.toml: 600 per 10 seconds), and each target takes more of it per request ("weight"). A target's allowance is
// then the wide limit divided by its weight, per 10 seconds, keyed on the client address (an IPv6 address on its /64):
//
//   target         per 10 s   weight   what it guards
//   daily-today       300        2     GET /daily/today
//   daily-board       300        2     GET /daily/leaderboard
//   bad-auth          120        5     a sign-in lookup that found no such device (counted after the lookup: it turns a
//                                   flood of wrong credentials into 429s, it does not save the D1 read)
//   room-ws           120        5     a room WebSocket upgrade
//   scene-miss        600        1     a picture lookup that reaches the uploaded-picture bucket
//
// The numbers are the intended per-minute figures taken as a burst allowance for any 10 seconds, so a school or a
// home behind one address is never limited by ordinary play (60 players opening the app at once use 60 of 300).
//
// It fails open, always: no binding (code shipped before the binding) or a limiter that throws lets the request through.
import { allow, clientKey } from './ratelimit.js';

export const PUBLIC_WEIGHTS = Object.freeze({ 'daily-today': 2, 'daily-board': 2, 'bad-auth': 5, 'room-ws': 5, 'scene-miss': 1 });

// True when the request may go on.
export async function publicAllow(env, target, request) {
  const weight = PUBLIC_WEIGHTS[target];
  if (!weight) return true;
  const key = `pub:${target}:${clientKey(request)}`;
  const binding = env ? env.RL_PUBLIC : undefined;
  for (let unit = 0; unit < weight; unit += 1) {
    if (!(await allow(binding, key))) return false;
  }
  return true;
}
