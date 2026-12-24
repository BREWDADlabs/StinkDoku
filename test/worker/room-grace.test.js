// C3.10: one grace timer per player; a draw when both are gone; legacy rooms with one shared `grace` still work.
import { runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { fire, openRoom, patchState, roomOf, settled } from './challenge-room-kit.js';
import { matchRows, roomState, toPlaying, twoPlayers } from './break-room-kit.js';

const graceBy = async (code) => (await roomState(code)).graceBy || {};
const graceOf = async (code) => (await roomState(code)).deadlines.grace;

// One player's own timer runs out: its time moves into the past and the room's alarm runs.
async function expireGrace(code, slot) {
  await patchState(code, (state) => { state.graceBy[slot] = Date.now() - 1; state.deadlines.grace = Math.min(...Object.values(state.graceBy)); });
  await runDurableObjectAlarm(roomOf(code));
  await settled(code);
}

describe('C3.10 grace timers', () => {
  it("the other player opening a second tab does not clear the dropped player's timer", async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ctx.sb.hangUp();
    expect(Object.keys(await graceBy(ctx.code))).toEqual(['p2']);
    const tab = await openRoom(ctx.code);
    tab.hello(ctx.a);
    await tab.waitFor('welcome');
    await settled(ctx.code);
    expect(Object.keys(await graceBy(ctx.code))).toEqual(['p2']);
    await expireGrace(ctx.code, 'p2');
    const rows = await matchRows(ctx.code);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reason: 'disconnect' });
    expect(rows[0].winner).not.toBeNull();
  });
  it('the dropped player coming back clears only their own timer', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ctx.sa.hangUp();
    await ctx.sb.hangUp();
    expect(Object.keys(await graceBy(ctx.code)).sort()).toEqual(['p1', 'p2']);
    const back = await openRoom(ctx.code);
    back.hello(ctx.a);
    await back.waitFor('state');
    expect(Object.keys(await graceBy(ctx.code))).toEqual(['p2']);
  });
});

describe('C3.10 grace verdicts', () => {
  it('both players gone when both timers have run out is a draw', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ctx.sa.hangUp();
    await ctx.sb.hangUp();
    await patchState(ctx.code, (state) => { state.graceBy.p1 = Date.now() - 2; state.graceBy.p2 = Date.now() - 1; state.deadlines.grace = state.graceBy.p1; });
    await runDurableObjectAlarm(roomOf(ctx.code));
    await settled(ctx.code);
    const rows = await matchRows(ctx.code);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ winner: null, reason: 'disconnect' });
    expect((await roomState(ctx.code)).phase).toBe('finished');
  });
  it('S3-2: one timer ran out while the other player is still inside their own grace: the one who is still there in time wins', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ctx.sa.hangUp();
    await ctx.sb.hangUp();
    await expireGrace(ctx.code, 'p1'); // p2 still has most of its 30 s
    const rows = await matchRows(ctx.code);
    expect(rows).toHaveLength(1);
    expect(rows[0].winner).not.toBeNull();
    expect(rows[0].reason).toBe('disconnect');
  });
  it('one player gone: the one who stayed wins', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ctx.sa.hangUp();
    await expireGrace(ctx.code, 'p1');
    expect((await ctx.sb.waitFor('game_over'))[0]).toMatchObject({ reason: 'disconnect', winner: 'p2' });
  });
  it('the opponent is told the end of the dropped player\'s grace', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ctx.sb.hangUp();
    const status = ctx.sa.ofType('opponent_status').at(-1);
    expect(status).toMatchObject({ connected: false });
    expect(status.graceEndsAt).toBe((await graceBy(ctx.code)).p2);
    expect(await graceOf(ctx.code)).toBe(status.graceEndsAt);
  });
});

describe('C3.10 rooms saved with the shared grace timer', () => {
  const legacy = async (ctx) => {
    await ctx.sb.hangUp();
    await patchState(ctx.code, (state) => { delete state.graceBy; state.deadlines.grace = Date.now() + 20_000; });
  };
  it('expiry gives the win to the connected player', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await legacy(ctx);
    await fire(ctx.code, 'grace');
    expect((await ctx.sa.waitFor('game_over'))[0]).toMatchObject({ reason: 'disconnect', winner: 'p1' });
  });
  it('the dropped player returning clears the shared timer', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await legacy(ctx);
    const back = await openRoom(ctx.code);
    back.hello(ctx.b);
    await back.waitFor('state');
    expect(await graceOf(ctx.code)).toBeUndefined();
  });
  it('a second drop keeps the first player\'s shared timer as their own', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await legacy(ctx);
    const shared = await graceOf(ctx.code);
    await ctx.sa.hangUp();
    const by = await graceBy(ctx.code);
    expect(by.p2).toBe(shared);
    expect(by.p1).toBeGreaterThan(Date.now());
  });
});
