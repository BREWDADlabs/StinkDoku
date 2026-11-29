// Friends client helpers.
//
// Pure helpers first (unit-tested without a DOM or network), then thin wrappers over
// the API. Nothing here is required to play: if the server is unreachable the caller
// shows a friendly message and the game carries on.

import { api, apiErrorMessage } from './api.js';

// Same unambiguous alphabet as room codes (no 0/O/1/I/L), so a code can be read
// aloud or typed from a screenshot without guessing.
export const FRIEND_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const FRIEND_CODE_LENGTH = 6;

// Upper-cases and keeps only code-alphabet characters ("abc-def" → "ABCDEF").
export function normalizeFriendCode(input) {
  return String(input == null ? '' : input)
    .toUpperCase()
    .split('')
    .filter((char) => FRIEND_CODE_ALPHABET.includes(char))
    .join('')
    .slice(0, FRIEND_CODE_LENGTH);
}

export function isFriendCode(value) {
  const code = String(value == null ? '' : value);
  return (
    code.length === FRIEND_CODE_LENGTH &&
    code.split('').every((char) => FRIEND_CODE_ALPHABET.includes(char))
  );
}

// 'ABC123' → 'ABC 123' — easier to read back to somebody out loud.
export function formatFriendCode(code) {
  const normalized = normalizeFriendCode(code);
  if (normalized.length !== FRIEND_CODE_LENGTH) return normalized;
  return `${normalized.slice(0, 3)} ${normalized.slice(3)}`;
}

// ---- optional platform sign-in -----------------------------------------

export const PLATFORM_LABELS = { ios: 'Game Center', android: 'Play Games' };

export function platformLabel(platform) {
  return PLATFORM_LABELS[platform] || 'your platform account';
}

// sha256('<platform>:<raw player id>') as lowercase hex.
//
// Only the hash is ever sent to the server, so a raw Game Center / Play Games player
// id never leaves the device. Returns null when WebCrypto is missing, so
// callers skip platform sync instead of throwing.
export async function platformHash(platform, rawId) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || !rawId) return null;
  try {
    const bytes = new TextEncoder().encode(`${platform}:${rawId}`);
    const digest = await subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

// Payload for POST /friends/platform, or null when hashing is unavailable.
export async function buildPlatformSync(platform, selfPlayerId, friendPlayerIds = []) {
  const selfHash = await platformHash(platform, selfPlayerId);
  if (!selfHash) return null;
  const hashes = [];
  for (const id of friendPlayerIds) {
    const hash = await platformHash(platform, id);
    if (hash) hashes.push(hash);
  }
  return { platform, selfHash, friendHashes: hashes };
}

// ---- API wrappers -------------------------------------------------------

export const friendsApi = {
  list: () => api.get('/friends'),
  add: (code) => api.post('/friends', { code: normalizeFriendCode(code) }),
  remove: (id) => api.del(`/friends/${encodeURIComponent(id)}`),
  rotateCode: () => api.post('/friends/code/rotate'),
  challenges: () => api.get('/friends/challenges'),
  dismissChallenge: (code) => api.del(`/friends/challenges/${encodeURIComponent(code)}`),
  challenge: (friendId, n = 6) => api.post('/h2h/challenge', { friendId, n }),
  syncPlatform: (payload) => api.post('/friends/platform', payload),
  friendsLeaderboard: (date, limit = 50) =>
    api.get(`/daily/leaderboard?date=${encodeURIComponent(date)}&scope=friends&limit=${limit}`),
  randomNickname: () => api.get('/nicknames/random', { auth: false }),
};

// Friendly text for the error codes the friends endpoints return.
export function friendErrorMessage(error) {
  switch (error && error.code) {
    case 'bad_code':
      return 'That code looks wrong — 6 letters and numbers, no 0, 1, O or L.';
    case 'no_code':
      return 'No dragon found with that code.';
    case 'already_friends':
      return 'You are already friends!';
    case 'self_code':
      return 'That is your own code!';
    case 'too_many_friends':
    case 'friend_list_full':
      return 'That friends list is full (100 dragons).';
    case 'rate_limited':
      return 'Slow down a moment, then try again.';
    case 'not_friends':
      return 'You can only challenge a friend.';
    case 'network':
      return error.message;
    default:
      return apiErrorMessage(error, 'Dragons could not do that right now.');
  }
}
