import { env, SELF, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';

const BASE = 'https://example.com/api/v1';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openQuick() {
  const res = await SELF.fetch(`${BASE}/h2h/quickmatch/ws`, { headers: { Upgrade: 'websocket' } });
  if (res.status !== 101) throw new Error(`upgrade failed: ${res.status}`);
  const ws = res.webSocket;
  ws.accept();
  return ws;
}

function nextMessage(ws, type) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error(`timeout waiting for ${type || 'any'}`)); }, 3000);
    function onMessage(event) {
      const data = JSON.parse(event.data);
      if (!type || data.type === type) { clearTimeout(timer); ws.removeEventListener('message', onMessage); resolve(data); }
    }
    ws.addEventListener('message', onMessage);
  });
}

async function queue(ws, device) {
  const queued = nextMessage(ws, 'queued');
  ws.send(JSON.stringify({ type: 'hello', deviceId: device.deviceId, deviceKey: device.deviceKey }));
  await queued;
}

const matchmakerStub = () => env.MATCHMAKER.get(env.MATCHMAKER.idFromName('global'));

// Drops sockets left queued by earlier tests (the Matchmaker is one global instance).
async function clearQueue() {
  await runInDurableObject(matchmakerStub(), async (instance) => {
    for (const socket of instance.queued()) {
      socket.serializeAttachment({ deviceId: null, playerId: null, nickname: null, queuedAt: null });
      try { socket.close(1000, 'test_reset'); } catch { /* ignore */ }
    }
  });
}

// Pretends this device's queued sockets have been waiting `ms` already.
async function backdate(deviceId, ms) {
  await sleep(50); // let handleHello finish arming the alarm
  await runInDurableObject(matchmakerStub(), async (instance) => {
    for (const socket of instance.queued()) {
      const attachment = socket.deserializeAttachment();
      if (attachment.deviceId === deviceId) socket.serializeAttachment({ ...attachment, queuedAt: Date.now() - ms });
    }
  });
}

describe('quick match', () => {
  it('pairs two distinct devices into the same initialised room', async () => {
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const ws1 = await openQuick();
    const matched1 = nextMessage(ws1, 'matched');
    await queue(ws1, a);

    const ws2 = await openQuick();
    const matched2 = nextMessage(ws2, 'matched');
    await queue(ws2, b);

    const first = await matched1;
    const second = await matched2;
    expect(first.roomCode).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    expect(first.roomCode).toBe(second.roomCode);
    const info = await env.ROOM.get(env.ROOM.idFromName(first.roomCode)).info();
    expect(info.initialized).toBe(true);
    // Quick match draws its board from the shared pool, 9x9 like every head-to-head race unless a host picks smaller.
    expect(info.n).toBe(9);
    const state = await runInDurableObject(env.ROOM.get(env.ROOM.idFromName(first.roomCode)), (instance) => instance.ctx.storage.get('state'));
    expect(state.seed).toBeGreaterThan(2 ** 32);
  });

  it('never pairs a device with itself', async () => {
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const ws1 = await openQuick();
    await queue(ws1, a);
    const ws2 = await openQuick();
    await queue(ws2, a);
    await sleep(60);
    // Count only this device's queued sockets (the global Matchmaker is shared).
    const stillQueued = await runInDurableObject(matchmakerStub(), async (instance) =>
      instance.queued().filter((socket) => socket.deserializeAttachment().deviceId === a.deviceId).length
    );
    expect(stillQueued).toBe(2);
  });

  it('times out with no_match', async () => {
    await clearQueue();
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const ws = await openQuick();
    const noMatch = nextMessage(ws, 'no_match');
    await queue(ws, a);
    await backdate(a.deviceId, 61_000);
    await runDurableObjectAlarm(matchmakerStub());
    expect((await noMatch).type).toBe('no_match');
  });

  it('gives each player their own full wait before no_match', async () => {
    // Same device on both sockets, so they never pair with each other.
    await clearQueue();
    const a = await createDevice(env, 'Puffy Snortwing 43');
    const early = await openQuick();
    const late = await openQuick();
    await queue(early, a);
    await queue(late, a);
    await sleep(50);
    // Only the first socket has waited 60 s.
    await runInDurableObject(matchmakerStub(), async (instance) => {
      const mine = instance.queued().filter((socket) => socket.deserializeAttachment().deviceId === a.deviceId);
      const attachment = mine[0].deserializeAttachment();
      mine[0].serializeAttachment({ ...attachment, queuedAt: Date.now() - 61_000 });
    });
    const earlyNoMatch = nextMessage(early, 'no_match');
    await runDurableObjectAlarm(matchmakerStub());
    expect((await earlyNoMatch).type).toBe('no_match');
    const state = await runInDurableObject(matchmakerStub(), async (instance, ctx) => ({
      queued: instance.queued().filter((socket) => socket.deserializeAttachment().deviceId === a.deviceId).length,
      alarm: await ctx.storage.getAlarm(),
    }));
    expect(state.queued).toBe(1);
    expect(state.alarm).not.toBeNull();
  });

  it('rejects a bad device key', async () => {
    const ws = await openQuick();
    const error = nextMessage(ws);
    ws.send(JSON.stringify({ type: 'hello', deviceId: 'nope', deviceKey: 'nope' }));
    expect(await error).toMatchObject({ type: 'error', code: 'bad_auth' });
  });
});
