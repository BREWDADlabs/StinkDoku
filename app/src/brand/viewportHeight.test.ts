// The full screen height. `dvh` (the height without the browser's own bars) needs iOS 15.4 or a recent Android
// WebView. Where it is missing, a declaration that uses it is dropped; inside a custom property the whole value is then
// invalid and the board is 0 x 0. So the stylesheets never use `dvh` directly: they use var(--vh-full), which is 100vh
// everywhere and 100dvh where the browser supports it (one rule in tokens.css).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? cssFiles(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : []));
}
const withoutComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('full screen height', () => {
  it('no stylesheet uses dvh except the one place that defines --vh-full', () => {
    const offenders = cssFiles('app/src').flatMap((file) =>
      withoutComments(readFileSync(file, 'utf8'))
        .split('\n')
        .filter((line) => /\d+dvh/.test(line) && !/--vh-full:\s*100dvh/.test(line))
        .map((line) => `${file}: ${line.trim().slice(0, 80)}`),
    );
    expect(offenders).toEqual([]);
  });

  it('--vh-full is 100vh by default and 100dvh only where the browser supports dvh', () => {
    const tokens = withoutComments(readFileSync('app/src/brand/tokens.css', 'utf8'));
    expect(tokens).toMatch(/:root\s*{[^}]*--vh-full:\s*100vh/);
    expect(tokens).toMatch(/@supports\s*\(height:\s*100dvh\)\s*{\s*:root\s*{\s*--vh-full:\s*100dvh;?\s*}\s*}/);
  });
});
