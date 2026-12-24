import { afterEach, describe, it, expect } from 'vitest';
import { newPlayer } from './invite-kit.js';
import { connect, idle, socketCount } from './live-kit.js';

describe('a live socket cannot flood the hub', () => {
  const opened = [];
  const open = async (player) => { const socket = await connect(player); opened.push({ player, socket }); return socket; };
  afterEach(async () => {
    for (const { player, socket } of opened.splice(0)) {
      if (!socket.closed()) socket.ws.close(1000, 'done');
      await idle(player);
    }
  });

  it('closes a socket that sends a frame over the size limit with 1009', async () => {
    const player = await newPlayer();
    const socket = await open(player);
    socket.ws.send(JSON.stringify({ type: 'renew', pad: 'x'.repeat(5000) }));
    expect(await socket.waitClosed()).toMatchObject({ code: 1009 });
    await idle(player);
    expect(await socketCount(player)).toBe(0);
  });

  it('closes a socket that sends more than 20 messages in 10 seconds with 4009', async () => {
    const player = await newPlayer();
    const socket = await open(player);
    for (let i = 0; i < 60; i += 1) socket.ws.send('{"type":"unknown"}');
    expect(await socket.waitClosed()).toMatchObject({ code: 4009 });
    await idle(player);
  });

  it('leaves a quiet socket alone', async () => {
    const player = await newPlayer();
    const socket = await open(player);
    for (let i = 0; i < 10; i += 1) socket.ws.send('{"type":"unknown"}');
    await idle(player);
    expect(socket.closed()).toBeNull();
  });
});
