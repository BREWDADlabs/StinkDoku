// The quick-match socket can be opened by anyone before they say who they are, so it has its own limits: on the size of
// a message, on how many messages a socket may send in a short time, and on how many sockets one address may hold open
// before saying hello. Over a limit the socket is closed with a standard close code.
import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { MATCHMAKER_LIMITS } from '../../src/worker/matchmaker.js';

const URL_WS = 'https://example.com/api/v1/h2h/quickmatch/ws';

async function open(ip) {
  const headers = { Upgrade: 'websocket' };
  if (ip) headers['cf-connecting-ip'] = ip;
  const res = await SELF.fetch(URL_WS, { headers });
  expect(res.status).toBe(101);
  const ws = res.webSocket;
  ws.accept();
  return ws;
}

/** Resolves with the close code, or null if the socket is still open after `ms`. */
function closed(ws, ms = 2000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    ws.addEventListener('close', (event) => { clearTimeout(timer); resolve(event.code); });
  });
}

describe('quick-match socket limits', () => {
  it('chooses limits well above what a real queue sends', () => {
    // A real client sends one hello (about 150 bytes), a ping every 15 s and maybe a cancel.
    expect(MATCHMAKER_LIMITS.messageBytes).toBeGreaterThanOrEqual(1024);
    expect(MATCHMAKER_LIMITS.messagesPerWindow).toBeGreaterThanOrEqual(10);
    expect(MATCHMAKER_LIMITS.socketsPerAddress).toBeGreaterThanOrEqual(4);
  });

  it('closes a socket that sends a message over the size limit (1009)', async () => {
    const ws = await open('198.51.100.1');
    const code = closed(ws);
    ws.send(JSON.stringify({ type: 'ping', pad: 'x'.repeat(MATCHMAKER_LIMITS.messageBytes) }));
    expect(await code).toBe(1009);
  });

  it('closes a socket that sends too many messages too fast (1008)', async () => {
    const ws = await open('198.51.100.2');
    const code = closed(ws);
    for (let i = 0; i <= MATCHMAKER_LIMITS.messagesPerWindow; i += 1) ws.send(JSON.stringify({ type: 'ping', t: i }));
    expect(await code).toBe(1008);
  });

  it('keeps a socket that pings at a normal pace open', async () => {
    const ws = await open('198.51.100.3');
    const code = closed(ws, 800);
    ws.send(JSON.stringify({ type: 'ping', t: 1 }));
    ws.send(JSON.stringify({ type: 'ping', t: 2 }));
    expect(await code).toBeNull();
    ws.close(1000, 'done');
  });

  it('refuses one socket more than the limit from an address that has not said hello (1008), but not other addresses', async () => {
    const ip = '198.51.100.4';
    const held = [];
    for (let i = 0; i < MATCHMAKER_LIMITS.socketsPerAddress; i += 1) held.push(await open(ip));
    const extra = await open(ip);
    expect(await closed(extra)).toBe(1008);
    const other = await open('198.51.100.5');
    expect(await closed(other, 500)).toBeNull();
    for (const ws of [...held, other]) ws.close(1000, 'done');
  });
});
