import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

const BASE = 'https://example.com/api/v1';
let ip = 0;
async function newDevice() {
  ip += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.40.0.${ip}` },
    body: '{}',
  });
  return res.json();
}
async function put(device, progress) {
  const res = await SELF.fetch(`${BASE}/progress`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Device ${device.deviceId}.${device.deviceKey}` },
    body: JSON.stringify({ progress }),
  });
  return { status: res.status, body: await res.json() };
}
const rowOf = (device) => env.DB.prepare('select p.progress as progress from players p join devices d on d.player_id = p.id where d.id = ?').bind(device.deviceId).first();

describe('size of stored progress', () => {
  it('clamps an absurd level time so one entry stays small', async () => {
    const device = await newDevice();
    const res = await put(device, { c: 3, unlocked: 2, levels: { 1: { stars: 3, seconds: 9e15 } } });
    expect(res.status).toBe(200);
    expect(res.body.progress.levels['1'].seconds).toBeLessThanOrEqual(1_000_000);
  });

  it('refuses a sync that would leave a stored copy over 400 KB and leaves the stored copy as it was', async () => {
    const device = await newDevice();
    const levels = {};
    for (let n = 1; n <= 10000; n += 1) levels[n] = { stars: 3, seconds: 9_999_999_999_999 };
    await env.DB.prepare('update players set progress = ? where id = (select player_id from devices where id = ?)')
      .bind(JSON.stringify({ c: 3, unlocked: 10001, levels }), device.deviceId).run();
    const before = (await rowOf(device)).progress;
    expect(before.length).toBeGreaterThan(400 * 1024);
    const res = await put(device, { c: 3, unlocked: 2, levels: { 1: { stars: 1, seconds: 5 } } });
    expect(res.status).toBe(413);
    expect(res.body.error).toBe('progress_too_large');
    expect((await rowOf(device)).progress).toBe(before);
  });
});
