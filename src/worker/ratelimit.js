// Workers Rate Limiting bindings.
//
// Each limiter is declared in wrangler.toml with its limit and period:
//   RL_DEVICE     every signed-in call, per device (30 / 60 s); also every scene-upload request that
//                 carries a session cookie, keyed `scene-session:<ip>` (`unknown` without an IP)
//   RL_REGISTER   POST /device per client IP (5 / 60 s); also password, admin-token and tester-code
//                 tries, keyed `scene:<ip>`, `admin:<ip>` and `tester-code:<ip>` (`unknown` without an IP)
//   RL_FRIENDS    friend adds and platform      RL_CHALLENGE  challenges per device, and
//                 friend syncs, per device                    room creation keyed `room:<ip>`
//   RL_LINK_CODE  link codes per device
//   RL_LINK_JOIN  link redeems and Game Center claims per device
//   RL_DELETE     "Delete my data" per device   RL_TESTER     tester sign-ups per client IP
//   RL_LIVE       live socket tickets per device (6 / 60 s)
//   RL_REGISTER_IP POST /device per client address (120 / 60 s); RL_ROOM_IP POST /h2h/rooms per client address (120 / 60 s)
//   RL_PUBLIC     public reads and failed sign-in lookups per client address (600 / 10 s, weighted per target;
//                 see public-limits.js). The binding may be absent: the code lets everything through then.
//
// `allow(binding, key)` returns true when the request may proceed. A limiter that is missing or failing lets the
// request through, so an outage of the limiter never takes the game down. A missing binding (some test setups) is
// logged once; every failure of a present binding is logged, without the key, which can hold a client address.

let warnedMissing = false;

export async function allow(binding, key) {
  if (!binding || typeof binding.limit !== 'function') {
    if (!warnedMissing) {
      warnedMissing = true;
      console.warn('ratelimit: binding missing; allowing all requests');
    }
    return true;
  }
  try {
    const result = await binding.limit({ key });
    return !result || result.success !== false;
  } catch (error) {
    console.error(`ratelimit: limit() failed (${(error && error.message) || error}); allowing`);
    return true;
  }
}

/**
 * The client address a guess limit is keyed on. Cloudflare always sends `cf-connecting-ip`; without it (a local server,
 * or a request that did not come through Cloudflare) every such request shares one key, so the limit still applies.
 */
// The limiters of POST /device and POST /h2h/rooms per client address. They have their own bindings (120 a minute, wide
// enough for a class or a carrier network of new players); RL_REGISTER (5) and RL_CHALLENGE (10) stay what they were for
// password, admin-token and tester-code guesses and for per-device challenges. A Worker deployed before the new
// bindings exist falls back to the old, stricter ones.
export const registerLimiter = (env) => (env && (env.RL_REGISTER_IP || env.RL_REGISTER)) || undefined;
export const roomLimiter = (env) => (env && (env.RL_ROOM_IP || env.RL_CHALLENGE)) || undefined;

export function clientKey(request) {
  return ipKey(request.headers.get('cf-connecting-ip'));
}

// The first four groups of an IPv6 address (its /64 prefix), or null when the text is not an IPv6 address.
function ipv6Prefix(ip) {
  const text = ip.split('%')[0].toLowerCase();
  if (!/^[0-9a-f:.]+$/.test(text) || (text.match(/::/g) || []).length > 1) return null;
  const [head, tail] = text.split('::');
  const take = (part) => (part ? part.split(':') : []);
  const front = take(head);
  const back = take(tail);
  if (front.length + back.length > 8 || (tail === undefined && front.length !== 8)) return null;
  const groups = [...front, ...Array(8 - front.length - back.length).fill('0'), ...back];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, ''));
}

/**
 * The key a per-address limit counts on. An IPv4 address is its own key. A home or mobile connection owns a whole /64 of
 * IPv6 addresses, so counting each full address would give one connection endless fresh allowances; an IPv6 address is
 * therefore keyed on its /64 prefix. An IPv4-mapped address (::ffff:a.b.c.d) is the IPv4 address. No address gives `unknown`.
 */
export function ipKey(ip) {
  if (!ip) return 'unknown';
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped) return mapped[1];
  if (!ip.includes(':')) return ip;
  const prefix = ipv6Prefix(ip);
  return prefix ? `${prefix.join(':')}::/64` : ip;
}

const REGISTER_PER_MINUTE = 5; // the limit of RL_REGISTER in wrangler.toml
let registerTurn = 0;

// The key POST /device is limited by: the client IP, five registrations a minute. A local server
// started for a browser test suite may raise that with `TEST_REGISTER_PER_MINUTE` (never in
// wrangler.toml, so production always gets the plain IP and its five): the registrations are then
// dealt in turn over several keys of five each. Anything but a whole number from 6 to 500 is ignored.
export function registerKey(env, ip) {
  const raw = env ? env.TEST_REGISTER_PER_MINUTE : undefined;
  ip = ipKey(ip);
  const wanted = raw == null || raw === '' ? NaN : Number(raw);
  if (!Number.isInteger(wanted) || wanted <= REGISTER_PER_MINUTE || wanted > 500) return ip;
  const keys = Math.ceil(wanted / REGISTER_PER_MINUTE);
  registerTurn = (registerTurn + 1) % keys;
  return `${ip}#${registerTurn}`;
}
