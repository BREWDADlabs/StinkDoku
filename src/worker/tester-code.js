// The daily code that opens the hidden tester menu (seven taps on the version line in Settings).
//
// The code is made from the TESTER_CODE_SECRET Worker secret and the UTC date, so it cannot be worked out from the
// public source. Only the server checks it (POST /api/v1/tester/check, src/worker/tester-gate.js); the app holds no
// copy of the rule. `tools/tester-code.mjs` prints today's code for the owner, reading the secret from the
// environment. No imports: the Worker and Node both run it (WebCrypto HMAC-SHA256).

// 64 short words; a code is three of them plus a two-digit number, e.g. ember-cloud-claw-47.
export const WORDS = [
  'ember', 'cloud', 'claw', 'puff', 'scale', 'flame', 'wing', 'den', 'stinky', 'dragon', 'gas', 'cozy', 'nest', 'rock', 'moss', 'fern',
  'pond', 'reed', 'ash', 'coal', 'spark', 'smoke', 'storm', 'frost', 'snow', 'rain', 'dune', 'cave', 'peak', 'glen', 'vale', 'brook',
  'creek', 'sand', 'clay', 'jade', 'ruby', 'amber', 'onyx', 'pearl', 'opal', 'topaz', 'coral', 'maple', 'birch', 'cedar', 'pine', 'oak',
  'elm', 'fig', 'plum', 'pear', 'lime', 'mint', 'sage', 'basil', 'thyme', 'honey', 'cocoa', 'toast', 'waffle', 'pickle', 'noodle', 'pepper',
];

/** A secret shorter than this counts as missing: the menu then never opens. */
export const MIN_SECRET_LENGTH = 16;

/** The secret from the Worker environment, or null when it is missing or too short. */
export function testerSecret(env) {
  const value = env && typeof env.TESTER_CODE_SECRET === 'string' ? env.TESTER_CODE_SECRET.trim() : '';
  return value.length >= MIN_SECRET_LENGTH ? value : null;
}

/** The tester code for one UTC day (YYYY-MM-DD) under `secret`: HMAC-SHA256(secret, "tester-code.v1.<day>") as words. */
export async function testerCode(secret, day) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`tester-code.v1.${day}`)));
  const word = (i) => WORDS[mac[i] % WORDS.length];
  const num = (((mac[3] << 8) | mac[4]) % 90) + 10;
  return `${word(0)}-${word(1)}-${word(2)}-${num}`;
}
