// Nicknames that are safe to show to other players.
//
// Players get an assigned name: a combination of `Adjective DragonWord NN` from
// the fixed lists below, and no other name. Typed nicknames would be allowed only
// when `env.ALLOW_CUSTOM_NICKNAMES === 'true'` (it is "false" in wrangler.toml);
// such a name is normalized (leetspeak, punctuation) and checked against the
// blocklist. Migration 0011 holds a copy of both word lists.
//
// The server is the source of truth; the client only does UX validation.

import { containsBlocked } from './blocklist.js';

export const ADJECTIVES = [
  'Puffy', 'Snorty', 'Sneezy', 'Wobbly', 'Grumpy', 'Sleepy', 'Sparkly', 'Farty',
  'Bubbly', 'Stinky', 'Happy', 'Zippy', 'Chubby', 'Sneaky', 'Wiggly', 'Burpy',
  'Giggly', 'Dizzy', 'Cuddly', 'Smiley', 'Fuzzy', 'Squishy', 'Bouncy', 'Cheeky',
  'Drowsy', 'Feisty', 'Peppy', 'Snoozy', 'Tiny', 'Brave', 'Silly', 'Perky',
  'Nosey', 'Mighty',
];

export const DRAGON_WORDS = [
  'Snortwing', 'Flufftail', 'Puffsnout', 'Gigglefang', 'Wobbleclaw', 'Sparkhorn',
  'Grumblescale', 'Sneezewing', 'Stinkbreath', 'Burpfire', 'Dizzywing',
  'Noodlefang', 'Cuddleclaw', 'Snoresnout', 'Belchwing', 'Rumbletail', 'Puffpaw',
  'Wigglefang', 'Snifflesnout', 'Happyclaw', 'Twinkletooth', 'Slumberwing',
  'Fizzlefang', 'Chompsnout', 'Blinkwing', 'Thimbleclaw', 'Squishywing',
  'Bumblesnout', 'Munchkinclaw', 'Popsiclewing', 'Tootsiehorn', 'Waffleclaw',
  'Nibbletail', 'Dozywing',
];

const PRESET_RE = /^([A-Za-z]+) ([A-Za-z]+) (\d{2})$/;
const LEET_MAP = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's' };

// One preset nickname, e.g. "Puffy Snortwing 42".
export function generateNickname(random = Math.random) {
  const adjective = ADJECTIVES[Math.floor(random() * ADJECTIVES.length)];
  const dragon = DRAGON_WORDS[Math.floor(random() * DRAGON_WORDS.length)];
  const digits = Math.floor(random() * 100);
  return `${adjective} ${dragon} ${String(digits).padStart(2, '0')}`;
}

// `count` distinct preset nicknames (default 6, as offered by GET /nicknames/options).
export function nicknameOptions(count = 6, random = Math.random) {
  const options = new Set();
  let guard = 0;
  while (options.size < count && guard++ < count * 50) options.add(generateNickname(random));
  return [...options];
}

// True when `name` is exactly `Adjective DragonWord NN` using the fixed lists.
export function isPresetNickname(name) {
  const match = PRESET_RE.exec(String(name == null ? '' : name).trim());
  if (!match) return false;
  return ADJECTIVES.includes(match[1]) && DRAGON_WORDS.includes(match[2]);
}

/**
 * The name strangers see. A typed (custom) nickname is shown only to the player and their friends; everyone else sees
 * a preset-style name that is fixed for the player (derived from their id), so a typed name never reaches a stranger.
 */
export function publicNickname(playerId, nickname) {
  if (isPresetNickname(nickname)) return String(nickname).trim();
  let h = 2166136261;
  for (const ch of String(playerId == null ? '' : playerId)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const adjective = ADJECTIVES[h % ADJECTIVES.length];
  const dragon = DRAGON_WORDS[Math.floor(h / ADJECTIVES.length) % DRAGON_WORDS.length];
  return `${adjective} ${dragon} ${String(Math.floor(h / 7919) % 100).padStart(2, '0')}`;
}

/** The players whose own (possibly typed) nickname `viewerId` may see: themselves and their friends. */
export async function friendIdsOf(env, viewerId) {
  if (!viewerId) return new Set();
  const { results } = await env.DB.prepare('select friend_id from friends where player_id = ?').bind(viewerId).all();
  return new Set([viewerId, ...results.map((r) => r.friend_id)]);
}

// Lower-case, map leetspeak digits/symbols to letters, drop everything else.
export function normalizeForBlocklist(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .replace(/[013457@$]/g, (c) => LEET_MAP[c])
    .replace(/[^a-z0-9]/g, '');
}

export function validateCustomNickname(name) {
  const collapsed = String(name == null ? '' : name).trim().replace(/\s+/g, ' ');
  if (collapsed.length < 3 || collapsed.length > 16) return { ok: false };
  if (!/^[A-Za-z0-9 ]+$/.test(collapsed)) return { ok: false };
  if (containsBlocked(normalizeForBlocklist(collapsed), collapsed.split(' ').map(normalizeForBlocklist))) return { ok: false };
  return { ok: true, nickname: collapsed };
}

// Returns { ok: true, nickname } or { ok: false }.
export function validateNickname(name, { allowCustom = false } = {}) {
  const trimmed = String(name == null ? '' : name).trim();
  if (isPresetNickname(trimmed)) return { ok: true, nickname: trimmed };
  if (allowCustom) return validateCustomNickname(trimmed);
  return { ok: false };
}
