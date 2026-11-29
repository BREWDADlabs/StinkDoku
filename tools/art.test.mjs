// The art is copied in from a separate repository (tools/art.mjs). These tests use small made-up folders, so they
// pass whether or not the real art is present.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyArt, hasArt, MISSING_ART_MESSAGE, readConfig } from './art.mjs';

const made = [];
function folder(files) {
  const dir = mkdtempSync(join(tmpdir(), 'art-test-'));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
afterEach(() => { while (made.length) rmSync(made.pop(), { recursive: true, force: true }); });

const config = { paths: ['app/static/art', 'app/static/favicon.ico'] };

describe('copying the art in', () => {
  it('copies the listed folders and files, and nothing else', () => {
    const source = folder({
      'app/static/art/manifest.json': '{}',
      'app/static/art/dragons/one.webp': 'picture',
      'app/static/favicon.ico': 'icon',
      'app/src/main.tsx': 'not art', // outside the listed paths: must never be copied over the code
    });
    const root = folder({ 'app/src/main.tsx': 'code' });
    expect(hasArt(root)).toBe(false);
    expect(copyArt(source, root, config)).toBe(3);
    expect(hasArt(root)).toBe(true);
    expect(readFileSync(join(root, 'app/static/art/dragons/one.webp'), 'utf8')).toBe('picture');
    expect(readFileSync(join(root, 'app/src/main.tsx'), 'utf8')).toBe('code');
  });

  it('stops when the source lacks a listed path, naming it', () => {
    const source = folder({ 'app/static/art/manifest.json': '{}' });
    expect(() => copyArt(source, folder({}), config)).toThrow(/has no app\/static\/favicon\.ico/);
  });
});

describe('the check the build runs first', () => {
  const tool = join(process.cwd(), 'tools/art.mjs');
  /** A folder holding a copy of the tool, so its own root has no art. */
  function bareCheckout() {
    const root = folder({ 'art.config.json': JSON.stringify(config) });
    mkdirSync(join(root, 'tools'));
    writeFileSync(join(root, 'tools/art.mjs'), readFileSync(tool));
    return root;
  }

  it('fails with a message that says the art is private and how to get it', () => {
    const root = bareCheckout();
    const run = spawnSync(process.execPath, [join(root, 'tools/art.mjs'), 'check'], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(MISSING_ART_MESSAGE);
    expect(MISSING_ART_MESSAGE).toMatch(/private repository/);
    expect(MISSING_ART_MESSAGE).toMatch(/npm run art/);
  });

  it('passes once the art has been fetched from a local folder', () => {
    const root = bareCheckout();
    const source = folder({ 'app/static/art/manifest.json': '{}', 'app/static/favicon.ico': 'icon' });
    execFileSync(process.execPath, [join(root, 'tools/art.mjs'), 'fetch'], { env: { ...process.env, STINKDOKU_ART_DIR: source }, stdio: 'ignore' });
    expect(existsSync(join(root, 'app/static/favicon.ico'))).toBe(true);
    expect(spawnSync(process.execPath, [join(root, 'tools/art.mjs'), 'check']).status).toBe(0);
  });
});

describe('art.config.json', () => {
  it('names the art repository, a ref and only paths inside the app and the native projects', () => {
    const real = readConfig();
    expect(real.repo).toMatch(/StinkDoku-art/);
    expect(real.ref).toBeTruthy();
    expect(real.paths.every((path) => /^(app\/static|android\/app\/src\/main\/res|ios\/App\/App)\//.test(path + '/'))).toBe(true);
  });

  it('the build script checks for the art before it builds', () => {
    const scripts = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
    expect(scripts['app:build'].startsWith('node tools/art.mjs check && ')).toBe(true);
  });
});
