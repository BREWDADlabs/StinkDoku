// C1.6: `ready` in a finished room is a rematch vote (a new board), never a replay. Replays what a released client
// (1.0.1 - 1.0.4) sends: it reconnects (hello with only deviceId and deviceKey), is shown the lobby, and presses Ready.
import { runInDurableObject } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { openRoom, pause, patchState, roomOf } from './challenge-room-kit.js';
import { matchRows, roomState, toPlaying, twoPlayers } from './break-room-kit.js';

const clearRate = (code) => runInDurableObject(roomOf(code), (room) => room.messageTimes.clear());

async function finishedRoom() {
  const ctx = await twoPlayers();
  await toPlaying(ctx);
  const first = ctx.sa.last('countdown').regions.join('');
  ctx.sb.say({ type: 'forfeit' });
  await ctx.sa.waitFor('game_over');
  await clearRate(ctx.code);
  return { ctx, first };
}

describe('C1.6 ready in a finished room', () => {
  it('two ready votes start a countdown on a NEW board and count a new match', async () => {
    const { ctx, first } = await finishedRoom();
    ctx.sa.say({ type: 'ready' }); ctx.sb.say({ type: 'ready' });
    await ctx.sa.waitFor('countdown', 2);
    expect(ctx.sa.ofType('countdown').at(-1).regions.join('')).not.toBe(first);
    expect((await roomState(ctx.code)).matchNo).toBe(1);
  });
  it('ready from one side and rematch from the other still meet', async () => {
    const { ctx } = await finishedRoom();
    ctx.sa.say({ type: 'ready' }); ctx.sb.say({ type: 'rematch' });
    await ctx.sb.waitFor('countdown', 2);
    expect(ctx.sa.ofType('error')).toEqual([]);
  });
  it('old client flow: both reconnect into the finished room, see welcome (lobby), press Ready, get a countdown, then play', async () => {
    const { ctx, first } = await finishedRoom();
    const a2 = await openRoom(ctx.code); a2.hello(ctx.a); await a2.waitFor('welcome');
    const b2 = await openRoom(ctx.code); b2.hello(ctx.b); await b2.waitFor('welcome');
    a2.say({ type: 'ready' }); b2.say({ type: 'ready' });
    await a2.waitFor('countdown');
    expect(a2.ofType('error')).toEqual([]);
    expect(a2.last('countdown').regions.join('')).not.toBe(first);
    expect(b2.ofType('countdown')).toHaveLength(1);
    // the lobby frame after Ready still arrives, as the old screen expects
    expect(a2.ofType('lobby').length).toBeGreaterThan(0);
  });
  it('a single Ready waits for the other player and starts nothing', async () => {
    const { ctx } = await finishedRoom();
    ctx.sa.say({ type: 'ready' });
    await pause(120);
    expect(ctx.sa.ofType('countdown')).toHaveLength(1);
    expect((await roomState(ctx.code)).phase).toBe('finished');
    expect(await matchRows(ctx.code)).toHaveLength(1);
  });
});

describe('S3-7 a room that was finished when the Worker changed', () => {
  it('a player whose Ready was recorded by the earlier code (ready flag, no vote) counts as having voted', async () => {
    const { ctx } = await finishedRoom();
    await patchState(ctx.code, (state) => { state.players.p1.ready = true; delete state.rematchVotes; });
    ctx.sb.say({ type: 'ready' });
    await ctx.sa.waitFor('countdown', 2);
    expect(ctx.sb.ofType('error')).toEqual([]);
  });
});
