import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('which requests wake the Worker', () => {
  const toml = readFileSync(resolve(process.cwd(), 'wrangler.toml'), 'utf8');
  const list = /^run_worker_first = \[(.*)\]$/m.exec(toml)?.[1] ?? '';

  it('only the merged picture list runs the Worker; bundled pictures are free static assets (they were 45% of Worker requests)', () => {
    expect(list).toContain('"/scenes/manifest.json"');
    expect(list).not.toContain('"/scenes/*"');
  });

  it('the API and the upload page still run the Worker first', () => {
    for (const path of ['"/api/*"', '"/scene-upload"']) expect(list).toContain(path);
  });
});
