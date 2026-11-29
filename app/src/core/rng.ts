// Random-number helpers for the puzzle engine. Keep the arithmetic exactly as it is:
// the generator's output is frozen by golden fixtures and by players' saved boards.

/** Hashes any value (via String) to an unsigned 32-bit number (FNV-1a variant). */
export function hashString(x: unknown): number {
  let h = 2166136261;
  for (const ch of String(x)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Seeded PRNG (mulberry32). Returns a function giving numbers in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer in [0, n). */
export function randIndex(random: () => number, n: number): number {
  return Math.floor(random() * n);
}
