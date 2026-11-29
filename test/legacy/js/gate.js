// Password gate for the hidden tester menu (7 taps on the version line in Settings).
// This is a speed bump, not security: the page source is public, so a determined person could read it.
// What it protects is the menu itself (jump-to-level test play, Daily Sudoku switch) from curious taps.
// The password rotates daily: it is derived from the UTC date and a salt that ships in this file, so it is a speed bump and
// a leaked code expires within a day or two. Run `dragonpass` (tools/install-dragonpass.sh) or `node tools/tester-code.mjs` for today's code.
// Pure module, no DOM.
export const DAILY_SALT = 'eea63a481b8403aaac968501';
// 64 short words; a daily code is three of them plus a two-digit number, e.g. ember-cloud-claw-47.
export const WORDS = [
  'ember', 'cloud', 'claw', 'puff', 'scale', 'flame', 'wing', 'den', 'stinky', 'dragon', 'gas', 'cozy', 'nest', 'rock', 'moss', 'fern', 'pond', 'reed', 'ash', 'coal', 'spark', 'smoke', 'storm', 'frost', 'snow', 'rain', 'dune', 'cave', 'peak', 'glen', 'vale', 'brook', 'creek', 'sand', 'clay', 'jade', 'ruby', 'amber', 'onyx', 'pearl', 'opal', 'topaz', 'coral', 'maple', 'birch', 'cedar', 'pine', 'oak', 'elm', 'fig', 'plum', 'pear', 'lime', 'mint', 'sage', 'basil', 'thyme', 'honey', 'cocoa', 'toast', 'waffle', 'pickle', 'noodle', 'pepper'];

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** Pure-JS SHA-256 of a string (UTF-8), as lowercase hex. Used because crypto.subtle is not guaranteed in every WebView. */
export function sha256Hex(text) {
  const bytes = [];
  for (const ch of unescape(encodeURIComponent(String(text)))) bytes.push(ch.charCodeAt(0));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(i >= 4 ? 0 : (bitLen >>> (i * 8)) & 0xff);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < bytes.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = (bytes[o + i * 4] << 24) | (bytes[o + i * 4 + 1] << 16) | (bytes[o + i * 4 + 2] << 8) | bytes[o + i * 4 + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }
  return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

const DAY_MS = 86400000;
const utcDay = ms => new Date(ms).toISOString().slice(0, 10);

/** The tester code for one UTC day (YYYY-MM-DD): three words and a two-digit number, derived from a salted SHA-256. */
export function dailyCode(day) {
  const h = sha256Hex(DAILY_SALT + day);
  const word = i => WORDS[parseInt(h.slice(i * 2, i * 2 + 2), 16) % WORDS.length];
  const num = (parseInt(h.slice(6, 10), 16) % 90) + 10;
  return word(0) + '-' + word(1) + '-' + word(2) + '-' + num;
}

/** True when the typed code is today's (UTC) or yesterday's, so a midnight rollover never locks a tester out. Trims and ignores case. */
export function checkTesterPassword(input, now = Date.now()) {
  const typed = String(input == null ? '' : input).trim().toLowerCase();
  if (!typed) return false;
  return typed === dailyCode(utcDay(now)) || typed === dailyCode(utcDay(now - DAY_MS));
}
