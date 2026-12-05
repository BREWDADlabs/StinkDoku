import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A Worker version uploaded from the command line carries the Worker's own (production) database and storage. If Cloudflare's
// preview URLs were ever switched on for this Worker, such a version would answer from the internet with those bindings, so the
// configuration says plainly that preview URLs are off. (The setting takes effect at the next deploy.)
describe('wrangler.toml', () => {
  const text = readFileSync('wrangler.toml', 'utf8');
  it('turns preview URLs off', () => {
    expect(text).toMatch(/^preview_urls\s*=\s*false\s*$/m);
  });
  it('keeps the workers.dev address of the game', () => {
    expect(text).toMatch(/^workers_dev\s*=\s*true\s*$/m);
  });
});
