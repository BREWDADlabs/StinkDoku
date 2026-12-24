// C1.5: a forfeit in the countdown records nothing; draws are capped per pair.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { roomOf } from './challenge-room-kit.js';
import { matchRows, toPlaying, twoPlayers } from './break-room-kit.js';
import { mayRecordWin, MAX_WINS_PER_HOUR } from '../../src/worker/room-limits.js';

const clearRate = (code) => runInDurableObject(roomOf(code), (room) => room.messageTimes.clear());

describe('C1.5 a match that never started is not recorded', () => {
  it('a forfeit in the countdown writes no row, but both players are told game_over with the winner', async () => {
    const ctx = await twoPlayers();
    ctx.sa.say({ type: 'ready' }); ctx.sb.say({ type: 'ready' });
    await ctx.sa.waitFor('countdown'); await ctx.sb.waitFor('countdown');
    ctx.sb.say({ type: 'forfeit' });
    const over = await ctx.sa.waitFor('game_over');
    expect(over[0]).toMatchObject({ reason: 'forfeit', winner: 'p1' });
    await ctx.sb.waitFor('game_over');
    expect(await matchRows(ctx.code)).toEqual([]);
  });
  it('a forfeit in a rematch countdown does not reuse the previous start time and writes no second row', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    ctx.sb.say({ type: 'forfeit' });
    await ctx.sa.waitFor('game_over');
    await clearRate(ctx.code);
    ctx.sa.say({ type: 'rematch' }); ctx.sb.say({ type: 'rematch' });
    await ctx.sa.waitFor('countdown', 2);
    ctx.sb.say({ type: 'forfeit' });
    await ctx.sa.waitFor('game_over', 2);
    const rows = await matchRows(ctx.code);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ winner: expect.any(String), reason: 'forfeit' });
  });
  it('a forfeit in a running match is still recorded as a win', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    ctx.sb.say({ type: 'forfeit' });
    await ctx.sa.waitFor('game_over');
    expect((await matchRows(ctx.code)).filter((r) => r.winner)).toHaveLength(1);
  });
});

describe('C1.5 draws', () => {
  it('a draw with no seat ids is allowed, and with seats it counts the pair per hour', async () => {
    expect(await mayRecordWin(env, null, Date.now())).toBe(true);
    const now = Date.now();
    const pair = [`draw-a-${now}`, `draw-b-${now}`];
    expect(await mayRecordWin(env, null, now, pair)).toBe(true);
    for (let i = 0; i < MAX_WINS_PER_HOUR; i += 1) {
      await env.DB.prepare(
        'insert into h2h_matches (id, room_code, n, seed, p1, p2, winner, reason, started_at, ended_at) values (?, ?, 6, 1, ?, ?, null, ?, ?, ?)'
      ).bind(crypto.randomUUID(), 'DRAWRM', pair[0], pair[1], 'timeout', now - 1000, now - 500).run();
    }
    expect(await mayRecordWin(env, null, now, pair)).toBe(false);
    expect(await mayRecordWin(env, null, now, [`other-${now}`, `other2-${now}`])).toBe(true);
  });
  it('wins are still capped per winner', async () => {
    const now = Date.now();
    const id = `winner-${now}`;
    for (let i = 0; i < MAX_WINS_PER_HOUR; i += 1) {
      await env.DB.prepare(
        'insert into h2h_matches (id, room_code, n, seed, p1, p2, winner, reason, started_at, ended_at) values (?, ?, 6, 1, ?, ?, ?, ?, ?, ?)'
      ).bind(crypto.randomUUID(), 'WINRM', id, 'x', id, 'forfeit', now - 1000, now - 500).run();
    }
    expect(await mayRecordWin(env, id, now)).toBe(false);
  });
});
