// S2-a: a room saved by this branch must stay safe for main's Worker after a rollback. Main arms the alarm at the smallest
// number in state.deadlines, but only consumes these keys; any other number would re-arm a past time and spin the alarm.
import { describe, it, expect } from 'vitest';
import { patchState } from './challenge-room-kit.js';
import { openRoom } from './challenge-room-kit.js';
import { roomState, toPlaying, twoPlayers } from './break-room-kit.js';

const MAIN_KEYS = new Set(['lobby', 'start', 'match', 'grace', 'cleanup']);
// main's scheduleAlarm: the earliest numeric deadline
const mainAlarmAt = (deadlines) => Math.min(...Object.values(deadlines).filter((t) => typeof t === 'number'));
const unknownKeys = (deadlines) => Object.keys(deadlines).filter((key) => typeof deadlines[key] === 'number' && !MAIN_KEYS.has(key));

describe('S2-a rollback safety of the grace timers', () => {
  it('a drop writes only deadline keys that main consumes, and `grace` is the earliest drop', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ctx.sa.hangUp();
    await ctx.sb.hangUp();
    const { deadlines } = await roomState(ctx.code);
    expect(unknownKeys(deadlines)).toEqual([]);
    expect(typeof deadlines.grace).toBe('number');
    expect(mainAlarmAt(deadlines)).toBe(deadlines.grace);
  });
  it('after one player returns the key is the other player\'s time; after both return there is none', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    await ctx.sa.hangUp();
    await new Promise((r) => setTimeout(r, 20));
    await ctx.sb.hangUp();
    const both = await roomState(ctx.code);
    const back = await openRoom(ctx.code); back.hello(ctx.a); await back.waitFor('state');
    const one = await roomState(ctx.code);
    expect(one.deadlines.grace).toBe(both.graceBy.p2);
    const back2 = await openRoom(ctx.code); back2.hello(ctx.b); await back2.waitFor('state');
    const none = await roomState(ctx.code);
    expect(none.deadlines.grace == null).toBe(true);
    expect(unknownKeys(none.deadlines)).toEqual([]);
    await patchState(ctx.code, () => {});
  });
});
