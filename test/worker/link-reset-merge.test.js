import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

const BASE = 'https://example.com/api/v1';
let ip = 0;
async function newDevice() {
  ip += 1;
  const res = await SELF.fetch(`${BASE}/device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `10.20.0.${ip}` },
    body: '{}',
  });
  return res.json();
}
const auth = (d) => ({ Authorization: `Device ${d.deviceId}.${d.deviceKey}` });
async function req(method, path, device, body) {
  const res = await SELF.fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...auth(device) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const playerOf = async (d) => (await env.DB.prepare('select player_id from devices where id = ?').bind(d.deviceId).first()).player_id;
const stored = async (id) => JSON.parse((await env.DB.prepare('select progress from players where id = ?').bind(id).first()).progress);

function levels(n) {
  const out = {};
  for (let i = 1; i <= n; i += 1) out[i] = { stars: 2, seconds: 30 };
  return out;
}

describe('linking two players that each reset once', () => {
  it('keeps both histories and does not wipe either side on the next sync', async () => {
    const a = await newDevice();
    const b = await newDevice();
    const pa = await playerOf(a);
    const pb = await playerOf(b);
    // Different reset marks on the two players, each with progress made after its own reset.
    await env.DB.prepare('update players set progress = ? where id = ?')
      .bind(JSON.stringify({ r: 1000, unlocked: 3, levels: levels(2), stats: { games: 2, stars: 4, bestStreak: 1, totalTime: 60, wins: 2 } }), pa).run();
    await env.DB.prepare('update players set progress = ? where id = ?')
      .bind(JSON.stringify({ r: 2000, unlocked: 31, levels: levels(30), stats: { games: 30, stars: 60, bestStreak: 5, totalTime: 900, wins: 30 } }), pb).run();

    const { code } = (await req('POST', '/link/code', a)).body;
    expect((await req('POST', '/link/join', b, { code })).status).toBe(200);
    const afterLink = await stored(pa);
    expect(Object.keys(afterLink.levels)).toHaveLength(30);

    // Each device now syncs with the mark it last saw. Neither sync may drop the other side's levels.
    const syncA = await req('PUT', '/progress', a, { progress: { r: 1000, unlocked: 4, levels: { 3: { stars: 3, seconds: 20 } } } });
    expect(syncA.status).toBe(200);
    const syncB = await req('PUT', '/progress', b, { progress: { r: 2000, unlocked: 31, levels: levels(30) } });
    expect(syncB.status).toBe(200);
    const finalBlob = await stored(pa);
    expect(Object.keys(finalBlob.levels)).toHaveLength(30);
    expect(finalBlob.levels['3']).toEqual({ stars: 3, seconds: 20 });
    expect(finalBlob.unlocked).toBe(31);
  });
});
