// C2.1: room frames go only to seated sockets. An old client's flow (connect, hello, welcome, lobby) is unchanged.
import { describe, it, expect } from 'vitest';
import { openRoom, pause, settled } from './challenge-room-kit.js';
import { mkDevice, newRoom, roomState, seat, toPlaying, twoPlayers } from './break-room-kit.js';

describe('C2.1 room broadcasts reach seated sockets only', () => {
  it('a socket that never says hello receives nothing (no names, no board)', async () => {
    const code = await newRoom();
    const spy = await openRoom(code);
    const a = await mkDevice(); const b = await mkDevice();
    const sa = await seat(code, a); const sb = await seat(code, b);
    sa.say({ type: 'ready' }); sb.say({ type: 'ready' });
    await sa.waitFor('countdown');
    await pause(100);
    expect(spy.frames).toEqual([]);
    expect(sa.ofType('lobby').length).toBeGreaterThan(0);
    expect(sb.ofType('countdown')).toHaveLength(1);
  });
  it('old client flow: connect, hello, welcome, then the lobby frame, with a stranger socket open beside it', async () => {
    const code = await newRoom();
    await openRoom(code);
    const a = await mkDevice();
    const s = await openRoom(code);
    s.hello(a); // the old client sends only type, deviceId, deviceKey
    await s.waitFor('welcome');
    await s.waitFor('lobby');
    expect(s.frames.map((f) => f.type).slice(0, 2)).toEqual(['welcome', 'lobby']);
    expect(s.last('lobby').players).toHaveLength(1);
  });
  it('a seated player who reconnects on a second socket is never cut off and gets the state', async () => {
    const ctx = await twoPlayers();
    await toPlaying(ctx);
    const again = await openRoom(ctx.code);
    again.hello(ctx.a);
    await again.waitFor('welcome');
    await again.waitFor('state');
    await ctx.sa.hangUp();
    await pause(50);
    ctx.sb.say({ type: 'mark', index: 0, mark: 1, seq: 1 });
    await ctx.sb.waitFor('mark_result');
    await again.waitFor('opponent_progress');
    expect((await roomState(ctx.code)).players.p1.connected).toBe(true);
  });
  it('a socket in the pre-hello window can still say hello later and gets welcome and lobby', async () => {
    const ctx = await twoPlayers();
    const late = await openRoom(ctx.code);
    await pause(60);
    expect(late.frames).toEqual([]);
    late.hello(ctx.a);
    await late.waitFor('welcome');
    await settled(ctx.code);
    expect(late.ofType('lobby').length).toBeGreaterThan(0);
  });
});
