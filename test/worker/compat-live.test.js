// What the released apps (v1.0.1-53 and v1.0.3-56: liveClient.ts is the same file in both) really send on the live socket:
// the text `ping` every 15 s (answered by the runtime without waking the hub) and the 16-byte frame {"type":"renew"} once per
// renewS (hello says 180 s). On an app resume it sends one `ping` and, only if a renewal is due, one `renew`. Nothing else.
import { afterEach, describe, it, expect } from 'vitest';
import { FRAME_LIMIT } from '../../src/worker/hub-flood.js';
import { newPlayer } from './invite-kit.js';
import { connect, idle } from './live-kit.js';

const RENEW = '{"type":"renew"}'; // liveClient.ts sayRenew()

describe('the live socket limits leave what an old app sends alone', () => {
  const opened = [];
  const open = async (player) => { const socket = await connect(player); opened.push({ player, socket }); return socket; };
  afterEach(async () => {
    for (const { player, socket } of opened.splice(0)) {
      if (!socket.closed()) socket.ws.close(1000, 'done');
      await idle(player);
    }
  });

  it('sends a renew frame about 250 times smaller than the frame limit', () => {
    expect(RENEW.length).toBe(16);
    expect(FRAME_LIMIT / RENEW.length).toBeGreaterThan(250);
  });

  it('is not closed by a resume burst: many pings (the runtime answers them) and a due renew', async () => {
    const player = await newPlayer();
    const socket = await open(player);
    // Ten quick app switches in a row, each a ping, and the first one finds a renewal due.
    for (let i = 0; i < 10; i += 1) socket.ws.send('ping');
    socket.ws.send(RENEW);
    await idle(player);
    expect(socket.closed()).toBeNull();
    expect(socket.frames.filter((frame) => frame === 'pong').length).toBeGreaterThan(0);
  });

  it('is not closed by hundreds of pings, which never reach the hub code or its flood count', async () => {
    const player = await newPlayer();
    const socket = await open(player);
    for (let i = 0; i < 300; i += 1) socket.ws.send('ping');
    await idle(player);
    expect(socket.closed()).toBeNull();
  });

  it('is not closed by the worst renew pace a client can reach: one a second for ten seconds (the server ignores the repeats)', async () => {
    const player = await newPlayer();
    const socket = await open(player);
    for (let i = 0; i < 10; i += 1) socket.ws.send(RENEW);
    await idle(player);
    expect(socket.closed()).toBeNull();
  });

  it('is not closed when a reconnect after a resume sends its first renew right after the hello', async () => {
    const player = await newPlayer();
    const first = await open(player);
    const second = await open(player); // the reconnect opens a second socket before the first is gone
    second.ws.send('ping');
    second.ws.send(RENEW);
    first.ws.send(RENEW);
    await idle(player);
    expect(second.closed()).toBeNull();
    expect(first.closed()).toBeNull();
  });
});
