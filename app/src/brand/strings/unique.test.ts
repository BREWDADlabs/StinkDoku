import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('string keys', () => {
  it('are written once across all the strings files (a repeat silently overrides the first)', () => {
    const dir = resolve(process.cwd(), 'app/src/brand/strings');
    const seen = new Map<string, string>();
    const repeats: string[] = [];
    for (const file of readdirSync(dir).filter((f) => /^en.*\.ts$/.test(f) && !f.endsWith('.test.ts'))) {
      for (const m of readFileSync(resolve(dir, file), 'utf8').matchAll(/^\s+'([^']+)':/gm)) {
        const key = m[1] as string;
        if (seen.has(key)) repeats.push(`${key} (${seen.get(key)} and ${file})`);
        else seen.set(key, file);
      }
    }
    expect(repeats).toEqual([]);
  });
});
