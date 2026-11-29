import { env, SELF, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { createDevice } from '../../src/worker/auth.js';
import { mergePlayers } from '../../src/worker/link.js';
import { createInvite, purgeStaleInvites, pendingInvites } from '../../src/worker/challenges.js';

const BASE = 'https://example.com/api/v1';
function fakeSocket() {
  let attachment = { slot: null, deviceId: null };
  return { send() {}, close() {}, serializeAttachment: (v) => { attachment = v; }, deserializeAttachment: () => attachment };
}
const hello = (d) => JSON.stringify({ type: 'hello', deviceId: d.deviceId, deviceKey: d.deviceKey });

describe('merging two players while one is in a match room', () => {
  it('moves the seat and the active-room row to the surviving player', async () => {
    const code = (await (await SELF.fetch(`${BASE}/h2h/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json()).roomCode;
    const target = await createDevice(env, 'Puffy Snortwing 42');
    const joining = await createDevice(env, 'Snorty Chompsnout 11');
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    await runInDurableObject(stub, (room) => room.webSocketMessage(fakeSocket(), hello(joining)));
    expect((await env.DB.prepare('select player_id from active_rooms where room_code = ?').bind(code).first()).player_id).toBe(joining.playerId);

    await mergePlayers(env, target.playerId, joining.playerId);

    const row = await env.DB.prepare('select player_id from active_rooms where room_code = ?').bind(code).first();
    expect(row.player_id).toBe(target.playerId);
    const state = await runInDurableObject(stub, (room) => room.ctx.storage.get('state'));
    expect(state.players.p1.playerId).toBe(target.playerId);
    // so "Delete my data" can still find and end the room for the merged player
    expect(await stub.endForPlayer(target.playerId)).toMatchObject({ ok: true });
  });
});

describe('challenge invites are cleaned up', () => {
  it('rows are removed ten minutes after they ran out, whatever their state; newer ones stay', async () => {
    const a = await createDevice(env, 'Puffy Snortwing 42');
    const b = await createDevice(env, 'Snorty Chompsnout 11');
    const now = 1_800_000_000_000;
    await createInvite(env, a.playerId, b.playerId, 'AAAAAA', 6, now - 30 * 60_000); // ran out 21 minutes ago
    await createInvite(env, a.playerId, b.playerId, 'BBBBBB', 6, now - 60_000);      // will be joined
    await env.DB.prepare("update h2h_invites set consumed_at = ?, state = 'accepted', resolved_by = ? where room_code = ?").bind(now, b.playerId, 'BBBBBB').run();
    await createInvite(env, a.playerId, b.playerId, 'CCCCCC', 6, now - 30_000);      // still open
    // One open invite per pair and direction: the same challenge again is refused by the index (the route then answers CCCCCC).
    await expect(createInvite(env, a.playerId, b.playerId, 'DDDDDD', 6, now)).rejects.toThrow(/UNIQUE/);
    const left = (await env.DB.prepare('select room_code from h2h_invites where from_id = ? order by room_code').bind(a.playerId).all()).results.map((r) => r.room_code);
    expect(left).toEqual(['BBBBBB', 'CCCCCC']);
    expect((await pendingInvites(env, b.playerId, now)).map((i) => i.roomCode)).toEqual(['CCCCCC']);
    await purgeStaleInvites(env, now + 20 * 60_000);
    expect((await env.DB.prepare('select count(*) as c from h2h_invites where from_id = ?').bind(a.playerId).first()).c).toBe(0);
  });
});

describe('migration 0008', () => {
  it('adds the indexes the delete and merge queries need', async () => {
    const names = (await env.DB.prepare("select name from sqlite_master where type = 'index'").all()).results.map((r) => r.name);
    for (const name of ['idx_devices_player', 'idx_h2h_matches_winner', 'idx_h2h_invites_from']) expect(names).toContain(name);
  });
});
