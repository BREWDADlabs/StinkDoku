// Room codes + creation, shared by the HTTP route and the Matchmaker.
//
// Codes are 6 characters from a 31-symbol alphabet with no ambiguous characters
// (no 0/O/1/I/L).

import { generate } from '../shared/puzzle.js';
import { poolBoard, poolCount, poolId } from '../shared/h2hPool.js';
import { randomCode } from './codes.js';

export const ROOM_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

export function randomRoomCode() {
  return randomCode(ROOM_ALPHABET, 6);
}

// The size of a quick-match room and of a challenge from the Friends screen: head-to-head races are 9x9 unless the host picks.
export const QUICK_MATCH_SIZE = 9;

// A random board of size n. 8x8 and 9x9 boards come ready-made (h2hPool.js, one long string, never parsed): making one
// takes up to 30 ms, more than the 10 ms of CPU a Free-plan request gets. Smaller sizes are generated on the spot.
// `seed` for a pool board is its permanent id (see poolId), above 2^32 so it never clashes with an older random seed.
export function pickBoard(n, avoidRegions = null) {
  const count = poolCount(n);
  if (count > 0) {
    // A rematch must not repeat the board just played; a few draws are plenty (the pool is thousands of boards).
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const index = crypto.getRandomValues(new Uint32Array(1))[0] % count;
      const board = poolBoard(n, index);
      if (avoidRegions && board.regionsText === avoidRegions && count > 1) continue;
      return { seed: poolId(n, index), regions: board.regions, solution: board.solution };
    }
  }
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const puzzle = generate(n, seed);
  return { seed, regions: puzzle.regions, solution: puzzle.solution };
}

// Creates + initialises a room (retrying on the rare code collision) and
// returns the code. `challenge: { hostId, guestId }` (player ids) makes it a friend challenge's
// room, which seats only those two (challenge-room.js); without it the room takes anybody.
export async function createRoom(env, n = 6, { challenge } = {}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomRoomCode();
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    const info = await stub.info();
    if (info.initialized) continue;
    const { seed, regions, solution } = pickBoard(n);
    await stub.init({ code, n, seed, regions, solution, challenge });
    return code;
  }
  throw new Error('room_code_collision');
}
