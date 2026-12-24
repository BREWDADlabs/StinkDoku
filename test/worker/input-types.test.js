// C5.1: JSON fields that are not strings never reach a query. HTTP routes answer 400/401, a WebSocket hello closes 4001 bad_auth.
import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { adminNicknameResetRoute } from '../../src/worker/admin.js';
import { verifyDeviceCredentials } from '../../src/worker/auth.js';
import { openRoom, pause } from './challenge-room-kit.js';
import { mkDevice, newRoom } from './break-room-kit.js';

const BASE = 'https://example.com/api/v1';
const BAD = [{ bad: 1 }, ['x'], 12, true, null];
let n = 0;
const ip = () => `10.83.${Math.floor(++n / 250)}.${n % 250}`;

describe('C5.1 HTTP fields', () => {
  it('POST /h2h/challenge with a non-string friendId is 400 bad_friend', async () => {
    const d = await mkDevice();
    for (const friendId of [['00000000-0000-4000-8000-000000000001'], { a: 1 }, 5, null]) {
      const res = await SELF.fetch(`${BASE}/h2h/challenge`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Device ${d.deviceId}.${d.deviceKey}`, 'cf-connecting-ip': ip() },
        body: JSON.stringify({ friendId }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe('bad_friend');
    }
  });
  it('admin reset with a non-string deviceId is 400, never a thrown TypeError', async () => {
    for (const deviceId of [['00000000-0000-4000-8000-000000000001'], { a: 1 }, 7]) {
      const res = await adminNicknameResetRoute(new Request(`${BASE}/admin/nicknames/reset`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-token': 't', 'cf-connecting-ip': ip() }, body: JSON.stringify({ deviceId }),
      }), { ...env, ADMIN_TOKEN: 't' });
      expect(res.status).toBe(400);
    }
  });
  it('verifyDeviceCredentials takes only two strings', async () => {
    const d = await mkDevice();
    expect(await verifyDeviceCredentials(env, d.deviceId, d.deviceKey)).toMatchObject({ player_id: d.playerId });
    for (const bad of BAD) {
      expect(await verifyDeviceCredentials(env, bad, d.deviceKey)).toBeNull();
      expect(await verifyDeviceCredentials(env, d.deviceId, bad)).toBeNull();
    }
    expect(await verifyDeviceCredentials(env, 'x'.repeat(500), d.deviceKey)).toBeNull();
  });
  it('an Authorization header with odd credentials is 401', async () => {
    const res = await SELF.fetch(`${BASE}/progress`, { headers: { Authorization: 'Device a.b', 'cf-connecting-ip': ip() } });
    expect(res.status).toBe(401);
  });
});

describe('C5.1 WebSocket hello', () => {
  it('room: a hello with non-string credentials gets bad_auth and close 4001', async () => {
    const code = await newRoom();
    for (const bad of BAD) {
      const s = await openRoom(code);
      s.say({ type: 'hello', deviceId: bad, deviceKey: 'x' });
      expect((await s.waitClosed()).code).toBe(4001);
      expect(s.ofType('error')[0].code).toBe('bad_auth');
      const t = await openRoom(code);
      t.say({ type: 'hello', deviceId: 'a', deviceKey: bad });
      expect((await t.waitClosed()).code).toBe(4001);
    }
  });
  it('quick match: a hello with non-string credentials gets bad_auth and close 4001', async () => {
    for (const bad of BAD) {
      const res = await SELF.fetch(`${BASE}/h2h/quickmatch/ws`, { headers: { Upgrade: 'websocket', 'cf-connecting-ip': ip() } });
      const ws = res.webSocket; const frames = []; let close = null;
      ws.addEventListener('message', (e) => frames.push(JSON.parse(e.data)));
      ws.addEventListener('close', (e) => { close = e.code; });
      ws.accept();
      ws.send(JSON.stringify({ type: 'hello', deviceId: bad, deviceKey: ['y'] }));
      await pause(150);
      expect(frames.some((f) => f.code === 'bad_auth')).toBe(true);
      expect(close).toBe(4001);
    }
  });
});
