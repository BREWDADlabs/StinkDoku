// Short shareable friend codes.
//
// Same unambiguous alphabet as room codes (no 0/O/1/I/L), so a code can be read
// aloud, typed from a screenshot, or written down without guessing. 31^6 ≈ 887 M
// codes, and the UNIQUE index on `players.friend_code` is the source of truth.
//
// Codes are assigned lazily: a player gets one the first time they open /friends,
// so no migration has to backfill them.

import { ROOM_ALPHABET } from './rooms.js';
import { randomCode } from './codes.js';

export const FRIEND_CODE_LENGTH = 6;
export const FRIEND_CODE_RE = new RegExp(`^[${ROOM_ALPHABET}]{${FRIEND_CODE_LENGTH}}$`);

export function randomFriendCode() {
  return randomCode(ROOM_ALPHABET, FRIEND_CODE_LENGTH);
}

// Upper-cases and keeps only code-alphabet characters so pasted codes such as
// "abc-def" or "ABC DEF" still work. Returns '' when nothing usable is left.
export function normalizeFriendCode(input) {
  return String(input == null ? '' : input)
    .toUpperCase()
    .split('')
    .filter((char) => ROOM_ALPHABET.includes(char))
    .join('')
    .slice(0, FRIEND_CODE_LENGTH);
}

export async function readFriendCode(env, playerId) {
  const row = await env.DB.prepare('select friend_code from players where id = ?').bind(playerId).first();
  return (row && row.friend_code) || null;
}

// Assigns a code if the player has none and returns the player's code. Safe to call
// concurrently: the guarded update plus the unique index mean a losing writer simply
// re-reads the winner's code. Throws only if the (astronomically unlikely) collision
// retries are exhausted.
export async function ensureFriendCode(env, playerId) {
  const existing = await readFriendCode(env, playerId);
  if (existing) return existing;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomFriendCode();
    try {
      await env.DB.prepare('update players set friend_code = ? where id = ? and friend_code is null')
        .bind(code, playerId)
        .run();
    } catch {
      continue; // this code belongs to another player — roll again
    }
    const after = await readFriendCode(env, playerId);
    if (after) return after;
  }
  throw new Error('friend_code_failed');
}

// Issues a brand-new code. Friendships are stored by player id, so rotating does not
// drop existing friends — it only stops a leaked code from being reused.
export async function rotateFriendCode(env, playerId) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomFriendCode();
    try {
      await env.DB.prepare('update players set friend_code = ? where id = ?').bind(code, playerId).run();
      return code;
    } catch {
      continue;
    }
  }
  throw new Error('friend_code_failed');
}
