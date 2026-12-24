// C7.2: "Delete my data" leaves nothing of the player in their hub object or in the seats of a live room.
import { env, SELF, runInDurableObject } from 'cloudflare:test';
import worker from '../../src/worker/index.js';
import { describe, it, expect } from 'vitest';
import { connect, hubOf } from './live-kit.js';
import { mkDevice, roomState, toPlaying, twoPlayers } from './break-room-kit.js';

const del = (d) => SELF.fetch('https://example.com/api/v1/device', { method: 'DELETE', headers: { Authorization: `Device ${d.deviceId}.${d.deviceKey}` } });
const hubKeys = (d) => runInDurableObject(hubOf(d), async (hub) => [...(await hub.ctx.storage.list()).keys()]);

describe('C7.2 hub purge', () => {
  it('deleting the player closes their live socket (4001) and empties the hub storage', async () => {
    const d = await mkDevice('Purge');
    const socket = await connect(d);
    expect(await hubKeys(d)).toContain('nonces');
    expect((await del(d)).status).toBe(200);
    expect((await socket.waitClosed()).code).toBe(4001);
    expect(await hubKeys(d)).toEqual([]);
    expect(await runInDurableObject(hubOf(d), (hub) => hub.ctx.storage.getAlarm())).toBeNull();
  });
  it('purge on a hub that holds nothing is a no-op, and a ban still only closes sockets (storage kept)', async () => {
    const d = await mkDevice('Purge');
    expect(await hubOf(d).purge()).toBeUndefined();
    const e = await mkDevice('Purge');
    await connect(e);
    await hubOf(e).closeAll();
    expect(await hubKeys(e)).toContain('nonces');
  });
});

describe('S3-3 the hub is purged only after the player is gone', () => {
  it('a delete whose database batch fails leaves the hub storage and the device alone', async () => {
    const d = await mkDevice('Purge');
    await connect(d);
    const failing = { ...env, DB: { prepare: (sql) => env.DB.prepare(sql), batch: async () => { throw new Error('D1 down'); } } };
    const ctx = { waitUntil() {}, passThroughOnException() {} };
    await worker.fetch(new Request('https://example.com/api/v1/device', { method: 'DELETE', headers: { Authorization: `Device ${d.deviceId}.${d.deviceKey}` } }), failing, ctx).catch(() => null);
    expect(await hubKeys(d)).toContain('nonces');
    expect(await env.DB.prepare('select count(*) as c from devices where id = ?').bind(d.deviceId).first()).toEqual({ c: 1 });
  });
});

describe('C7.2 room seats', () => {
  it('the deleted player\'s nickname is scrubbed from the seat, with their id', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    const nickname = (await roomState(ctx.code)).players.p1.nickname;
    expect(nickname).toBeTruthy();
    expect((await del(ctx.a)).status).toBe(200);
    await ctx.sb.waitFor('game_over');
    const state = await roomState(ctx.code);
    expect(state.players.p1.nickname).toBe('Dragon');
    expect(JSON.stringify(state)).not.toContain(ctx.a.playerId);
    expect(JSON.stringify(state)).not.toContain(nickname);
  });
});
