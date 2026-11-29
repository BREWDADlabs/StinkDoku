import { env, SELF, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { createInvite } from '../../src/worker/challenges.js';
import worker from '../../src/worker/index.js';

const BASE = 'https://example.com/api/v1';

async function createRoom() {
  return SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then((r) => r.json());
}
async function openSocket(roomCode) {
  const res = await SELF.fetch(`${BASE}/h2h/rooms/${roomCode}/ws`, { headers: { Upgrade: 'websocket' } });
  if (res.status !== 101) throw new Error(`upgrade failed: ${res.status}`);
  const ws = res.webSocket;
  ws.accept();
  return ws;
}
function nextMessage(ws, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error(`timeout waiting for ${type}`)); }, 3000);
    function onMessage(event) {
      const data = JSON.parse(event.data);
      if (!type || data.type === type) { clearTimeout(timer); ws.removeEventListener('message', onMessage); resolve(data); }
    }
    ws.addEventListener('message', onMessage);
  });
}

describe('room-code room that nobody opens a socket to', () => {
  it('has its lobby alarm armed at creation and is cleaned up when it fires', async () => {
    const { roomCode } = await createRoom();
    const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
    const alarm = await runInDurableObject(stub, (instance) => instance.ctx.storage.getAlarm());
    expect(typeof alarm).toBe('number');
    await runInDurableObject(stub, async (instance) => {
      const state = await instance.ctx.storage.get('state');
      state.deadlines.lobby = Date.now() - 1;
      await instance.ctx.storage.put('state', state);
    });
    await runDurableObjectAlarm(stub);
    const left = await runInDurableObject(stub, (instance) => instance.ctx.storage.get('state'));
    expect(left).toBeUndefined();
  });
});

describe('late close of a superseded socket in a room-code room', () => {
  it('does not start the 30 second grace for a player who reconnected', async () => {
    const { roomCode } = await createRoom();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const ws1 = await openSocket(roomCode);
    const w1 = nextMessage(ws1, 'welcome');
    ws1.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
    await w1;
    const ws2 = await openSocket(roomCode);
    const w2 = nextMessage(ws2, 'welcome');
    ws2.send(JSON.stringify({ type: 'hello', deviceId: b.deviceId, deviceKey: b.deviceKey }));
    await w2;
    // Player a reconnects on a new socket while the old one is still open.
    const ws1b = await openSocket(roomCode);
    const w1b = nextMessage(ws1b, 'welcome');
    ws1b.send(JSON.stringify({ type: 'hello', deviceId: a.deviceId, deviceKey: a.deviceKey }));
    await w1b;
    const stub = env.ROOM.get(env.ROOM.idFromName(roomCode));
    // The old socket's close event arrives late.
    await runInDurableObject(stub, async (instance) => {
      const old = instance.ctx.getWebSockets().find((socket) => {
        const attachment = socket.deserializeAttachment();
        return attachment && attachment.slot === 'p1' && socket !== instance.ctx.getWebSockets().filter((s) => (s.deserializeAttachment() || {}).slot === 'p1').pop();
      });
      expect(old).toBeTruthy();
      await instance.handleClose(old);
      const state = await instance.ctx.storage.get('state');
      expect(state.players.p1.connected).toBe(true);
    });
  });
});

describe('scheduled invitation purge', () => {
  it('deletes invitation rows older than the keep time and keeps fresh ones', async () => {
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const c = await createDevice(env, 'Wobbly Firesneeze 77');
    const now = Date.now();
    // Fresh first: storing an invitation also purges, so the old row goes in last and only the cron can remove it.
    await createInvite(env, a.playerId, c.playerId, 'NEWONE', 6, now);
    await createInvite(env, a.playerId, b.playerId, 'OLDONE', 6, now - 60 * 60_000);
    expect((await env.DB.prepare('select count(*) as c from h2h_invites').first()).c).toBe(2);
    expect(typeof worker.scheduled).toBe('function');
    await worker.scheduled({ cron: '*/15 * * * *' }, env, { waitUntil() {} });
    const rows = await env.DB.prepare('select room_code from h2h_invites order by room_code').all();
    expect(rows.results.map((r) => r.room_code)).toEqual(['NEWONE']);
  });
});
