import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The dev-only hook the parked-game Playwright spec uses (window.__sdDev, set in app/src/main.tsx) must never be in
// the built app that players get. `npm test` builds the app first (pretest), so app/dist is the current build.
describe('the built app', () => {
  it('does not contain the dev-only parking hook', () => {
    const assets = resolve(process.cwd(), 'app/dist/assets');
    expect(existsSync(assets), 'app/dist/assets exists (run npm run app:build)').toBe(true);
    const scripts = readdirSync(assets).filter((name) => name.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
    for (const name of scripts) expect(readFileSync(resolve(assets, name), 'utf8').includes('__sdDev'), name).toBe(false);
    expect(readFileSync(resolve(process.cwd(), 'app/src/main.tsx'), 'utf8')).toContain('__sdDev'); // the check is looking for the right name
  });
});
