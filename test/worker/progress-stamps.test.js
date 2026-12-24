// C3.9: a settings or preference stamp from a far-future clock cannot lock a setting; rows already poisoned recover.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';
const YEAR = 365 * 86400000;
let n = 0;
const mk = () => createDevice(env, `Stamp ${++n}`);
const call = (d, method, path, body) => SELF.fetch(`${BASE}${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}`, 'cf-connecting-ip': `10.82.${Math.floor(++n / 250)}.${n % 250}` },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const put = async (d, progress) => (await call(d, 'PUT', '/progress', { progress })).json();

describe('C3.9 settings and preference stamps', () => {
  it('a settings stamp a year ahead is clamped, so a normal-clock write after it wins', async () => {
    const d = await mk();
    const now = Date.now();
    const first = await put(d, { v: 1, settings: { theme: 'light' }, settingsUpdatedAt: now + YEAR });
    expect(first.progress.settingsUpdatedAt).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(first.progress.settings.theme).toBe('light');
    await new Promise((r) => setTimeout(r, 20));
    const second = await put(d, { v: 1, settings: { theme: 'dark' }, settingsUpdatedAt: Date.now() + 61_000 });
    expect(second.progress.settings.theme).toBe('dark');
  });
  it('a stamp a few seconds ahead (ordinary skew) is kept as sent', async () => {
    const d = await mk();
    const stamp = Date.now() + 5000;
    const body = await put(d, { v: 1, settings: { theme: 'dark' }, settingsUpdatedAt: stamp });
    expect(body.progress.settingsUpdatedAt).toBe(stamp);
  });
  it('the layout-preference stamp in extras is clamped too', async () => {
    const d = await mk();
    const body = await put(d, { v: 1, extras: { prefs: { leftHanded: true }, prefsUpdatedAt: Date.now() + YEAR } });
    expect(body.progress.extras.prefsUpdatedAt).toBeLessThanOrEqual(Date.now() + 60_000);
    const later = await put(d, { v: 1, extras: { prefs: { leftHanded: false }, prefsUpdatedAt: Date.now() + 30_000 } });
    expect(later.progress.extras.prefs.leftHanded).toBe(false);
  });
  it('a row poisoned before the fix reads back clamped to its own updatedAt and heals on the next write', async () => {
    const d = await mk();
    const now = Date.now();
    await env.DB.prepare('update players set progress = ?, progress_updated_at = ? where id = ?').bind(JSON.stringify({
      v: 1, settings: { theme: 'light' }, settingsUpdatedAt: now + YEAR, updatedAt: now,
      extras: { scenes: {}, lessons: [], badges: {}, counts: Array(10).fill(0), prefs: { leftHanded: true }, prefsUpdatedAt: now + YEAR },
    }), now, d.playerId).run();
    const got = await (await call(d, 'GET', '/progress')).json();
    expect(got.progress.settingsUpdatedAt).toBe(now);
    expect(got.progress.extras.prefsUpdatedAt).toBe(now);
    const body = await put(d, { v: 1, settings: { theme: 'dark' }, settingsUpdatedAt: now + 10 });
    expect(body.progress.settings.theme).toBe('dark');
    const row = JSON.parse((await env.DB.prepare('select progress from players where id = ?').bind(d.playerId).first()).progress);
    expect(row.settingsUpdatedAt).toBeLessThan(now + YEAR);
  });
  it('a row with a sane stamp is untouched on read', async () => {
    const d = await mk();
    const stamp = Date.now() - 5000;
    await put(d, { v: 1, settings: { theme: 'dark' }, settingsUpdatedAt: stamp });
    const got = await (await call(d, 'GET', '/progress')).json();
    expect(got.progress.settingsUpdatedAt).toBe(stamp);
  });
});
