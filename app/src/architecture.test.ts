import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// Tests run from the repo root (npm test), so paths resolve from the working directory.
const SRC = resolve(process.cwd(), 'app/src') + sep;
const CORE = join(SRC, 'core');
const IMPORT = /\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/** Returns one message per import in a core/ source file that reaches outside core/. */
export function coreViolations(file: string, source: string): string[] {
  const problems: string[] = [];
  for (const match of source.matchAll(IMPORT)) {
    const spec = match[1] ?? '';
    if (!spec.startsWith('.')) {
      problems.push(`${file}: bare import "${spec}" (core/ imports only core/)`);
      continue;
    }
    const target = resolve(dirname(file), spec);
    if (target !== CORE && !target.startsWith(CORE + sep)) {
      problems.push(`${file}: "${spec}" leaves core/`);
    }
  }
  return problems;
}

function coreFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return coreFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('architecture', () => {
  it('core/ imports only core/', () => {
    const problems = coreFiles(CORE).flatMap((file) =>
      coreViolations(file, readFileSync(file, 'utf8')),
    );
    expect(problems).toEqual([]);
  });

  it('the check itself catches a reach outside core/', () => {
    const file = join(CORE, 'bad.ts');
    expect(coreViolations(file, "import x from '../brand/x';")).toHaveLength(1);
    expect(coreViolations(file, "import p from 'preact';")).toHaveLength(1);
    expect(coreViolations(file, "import r from './rng';")).toEqual([]);
  });
});
