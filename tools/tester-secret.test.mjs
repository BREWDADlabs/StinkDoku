// The tester menu code must not be computable from the public source. The old client derived it from a salt that
// shipped in the app; the code now comes from the TESTER_CODE_SECRET Worker secret and only the server checks it.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
// The frozen copy of the old rule (test/legacy is never shipped); it gives the old salt without writing it here.
import { DAILY_SALT as OLD_SALT, dailyCode as oldDailyCode } from '../test/legacy/js/gate.js';

const ROOT = resolve(import.meta.dirname, '..');
const SELF = relative(ROOT, import.meta.filename);

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (/\.(ts|tsx|js|mjs|cjs|json|html|sh)$/.test(name)) out.push(path);
  }
  return out;
}
const scanned = [...files(join(ROOT, 'app/src')), ...files(join(ROOT, 'tools'))]
  .map((path) => ({ path: relative(ROOT, path), text: readFileSync(path, 'utf8') }))
  .filter((f) => f.path !== SELF);

describe('the app and the tools hold no way to compute the tester code', () => {
  it('scans a real tree', () => {
    expect(scanned.length).toBeGreaterThan(100);
    expect(OLD_SALT.length).toBeGreaterThan(16);
  });

  it('no file contains the old public salt', () => {
    expect(scanned.filter((f) => f.text.includes(OLD_SALT)).map((f) => f.path)).toEqual([]);
  });

  it('no file holds the old derivation or imports the old rule', () => {
    const old = [/DAILY_SALT/, /\bdailyCode\b/, /checkTesterPassword/, /legacy\/js\/gate/];
    expect(scanned.filter((f) => old.some((re) => re.test(f.text))).map((f) => f.path)).toEqual([]);
  });

  it('the app never imports the server rule or names its secret', () => {
    const app = scanned.filter((f) => f.path.startsWith('app/src/'));
    expect(app.filter((f) => /src\/worker\/tester-|testerCode\(|TESTER_CODE_SECRET|HMAC/.test(f.text)).map((f) => f.path)).toEqual([]);
  });
});

describe('tools/tester-code.mjs', () => {
  const run = (env, args = []) =>
    spawnSync(process.execPath, [join(ROOT, 'tools/tester-code.mjs'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  const SECRET = 'a-test-only-tester-secret-0123456789';

  it('refuses to run without TESTER_CODE_SECRET and prints no code', () => {
    const r = run({});
    expect(r.status).not.toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toContain('TESTER_CODE_SECRET');
  });

  it('prints the server code for the day, never the secret, and not the old public code', async () => {
    const { testerCode } = await import(/* @vite-ignore */ pathToFileURL(join(ROOT, 'src/worker/tester-code.js')).href);
    const r = run({ TESTER_CODE_SECRET: SECRET }, ['2026-11-28']);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(await testerCode(SECRET, '2026-11-28'));
    expect(r.stdout.trim()).not.toBe(oldDailyCode('2026-11-28'));
    expect(r.stdout + r.stderr).not.toContain(SECRET);
  });
});
