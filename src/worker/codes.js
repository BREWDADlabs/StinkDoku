// Random short codes (room, friend and link codes) drawn evenly from a code alphabet.
//
// A random byte has 256 values. `byte % 31` would favor the first 8 symbols of a 31-symbol alphabet slightly, because
// 256 is not a multiple of 31. So bytes at or above the largest multiple of the alphabet size (248 for 31 symbols) are
// dropped and fresh ones drawn: each kept byte maps to every symbol equally often.

/** The first byte value dropped for the 31-symbol code alphabet: 8 x 31 = 248. */
export const CODE_BYTE_LIMIT = 256 - (256 % 31);

const cryptoBytes = (count) => crypto.getRandomValues(new Uint8Array(count));

/** A code of `length` symbols from `alphabet` (at most 256 symbols). `randomBytes(count)` returns a Uint8Array. */
export function randomCode(alphabet, length, randomBytes = cryptoBytes) {
  const size = alphabet.length;
  const limit = 256 - (256 % size);
  let code = '';
  while (code.length < length) {
    for (const byte of randomBytes(length - code.length)) {
      if (byte < limit) code += alphabet[byte % size];
    }
  }
  return code;
}
