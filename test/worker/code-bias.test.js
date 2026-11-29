import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomCode, CODE_BYTE_LIMIT } from '../../src/worker/codes.js';
import { ROOM_ALPHABET, ROOM_CODE_RE, randomRoomCode } from '../../src/worker/rooms.js';
import { FRIEND_CODE_RE, randomFriendCode } from '../../src/worker/friendcode.js';
import { LINK_CODE_RE, randomLinkCode } from '../../src/worker/link.js';

// A fake random source that hands out the given bytes in order, then repeats them.
function byteSource(bytes) {
  let next = 0;
  return (count) => {
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      out[i] = bytes[next % bytes.length];
      next += 1;
    }
    return out;
  };
}

// Bytes 248..255 come first; with `byte % 31` they would give the symbols H, G, F, E, D, C, B, A.
const REJECTED_FIRST = [255, 254, 253, 252, 251, 250, 249, 248, 30, 29, 28, 27, 26, 25, 24, 23];

describe('randomCode', () => {
  it('drops every byte at or above the largest multiple of the alphabet size', () => {
    expect(CODE_BYTE_LIMIT).toBe(248);
    const code = randomCode(ROOM_ALPHABET, 8, byteSource(REJECTED_FIRST));
    expect(code).toBe([30, 29, 28, 27, 26, 25, 24, 23].map((i) => ROOM_ALPHABET[i]).join(''));
  });

  it('never returns a symbol from a rejected byte', () => {
    const rejectedOnly = byteSource([248, 249, 250, 251, 252, 253, 254, 255, 5]);
    const code = randomCode(ROOM_ALPHABET, 6, rejectedOnly);
    expect(code).toBe(ROOM_ALPHABET[5].repeat(6));
  });

  it('gives every symbol the same share over every byte value', () => {
    // Each byte 0..255 once, many times over: a deterministic stand-in for a uniform source.
    const all = Array.from({ length: 256 }, (_, i) => i);
    const length = 248 * 40;
    const code = randomCode(ROOM_ALPHABET, length, byteSource(all));
    const counts = new Map();
    for (const char of code) counts.set(char, (counts.get(char) || 0) + 1);
    expect(counts.size).toBe(31);
    const expected = length / 31;
    for (const symbol of ROOM_ALPHABET) {
      expect(Math.abs(counts.get(symbol) - expected)).toBeLessThanOrEqual(1);
    }
  });
});

describe('code generators use rejection sampling', () => {
  afterEach(() => vi.restoreAllMocks());

  function feedCrypto(bytes) {
    const source = byteSource(bytes);
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
      array.set(source(array.length));
      return array;
    });
  }

  const expected = (length) => REJECTED_FIRST.slice(8).slice(0, length).map((i) => ROOM_ALPHABET[i]).join('');

  it('room codes', () => {
    feedCrypto(REJECTED_FIRST);
    const code = randomRoomCode();
    expect(code).toMatch(ROOM_CODE_RE);
    expect(code).toBe(expected(6));
  });

  it('friend codes', () => {
    feedCrypto(REJECTED_FIRST);
    const code = randomFriendCode();
    expect(code).toMatch(FRIEND_CODE_RE);
    expect(code).toBe(expected(6));
  });

  it('link codes', () => {
    feedCrypto(REJECTED_FIRST);
    const code = randomLinkCode();
    expect(code).toMatch(LINK_CODE_RE);
    expect(code).toBe(expected(8));
  });
});
