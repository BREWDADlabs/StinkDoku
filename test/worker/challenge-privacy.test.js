import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import privacy from '../fixtures/privacy-matrix.json';
import { createChallengeRoute } from '../../src/worker/challenges.js';
import { hubSeam } from '../../src/worker/notify.js';
import { BASE, challenge, inviteRow, listOf, pair, recordPushes, send, setSwitches } from './invite-kit.js';

// The rows of test/fixtures/privacy-matrix.json that the invitation routes decide. The friends
// list row (`list-state`) is checked in friends-presence.test.js.
const rowOf = (id) => privacy.rows.find((row) => row.id === id);
const COLUMNS = { visible: true, hidden: false };

// A pair whose recipient is in the given column of the matrix.
async function pairIn(column, switches = {}) {
  const players = await pair();
  await setSwitches(players.recipient, { showOnline: COLUMNS[column], ...switches });
  return players;
}

const sameButForTheCode = (text, code) => text.replace(code, 'ROOM00');

describe('privacy-matrix.json: what the challenge route gives away', () => {
  it('challenge-response: the same status, keys and bytes for a visible and a hidden friend', async () => {
    const row = rowOf('challenge-response');
    const texts = {};
    for (const column of Object.keys(COLUMNS)) {
      const { challenger, recipient } = await pairIn(column);
      const res = await challenge(challenger, recipient);
      expect(res.status, column).toBe(row[column].status);
      expect(Object.keys(res.body), column).toEqual(row[column].bodyKeys);
      texts[column] = sameButForTheCode(res.text, res.body.roomCode);
    }
    expect(texts.hidden === texts.visible).toBe(row.byteIdentical);
  });

  it('challenges-off: refused the same way for a visible and a hidden friend', async () => {
    const row = rowOf('challenges-off');
    const texts = {};
    for (const column of Object.keys(COLUMNS)) {
      const { challenger, recipient } = await pairIn(column, { allowChallenges: !('challengeable' in row[column]) || row[column].challengeable });
      const res = await challenge(challenger, recipient);
      expect(res.status, column).toBe(row[column].challengeStatus);
      expect(res.body.error, column).toBe(row[column].challengeError);
      texts[column] = res.text;
    }
    expect(texts.hidden === texts.visible).toBe(row.byteIdentical);
  });

  it('response-timing: the push runs in ctx.waitUntil, on the same path for both', async () => {
    const row = rowOf('response-timing');
    const seen = {};
    const original = hubSeam.deliver;
    let release;
    // A hub that never answers until the test lets it: the response must not wait for it.
    hubSeam.deliver = () => new Promise((resolve) => { release = resolve; });
    try {
      for (const column of Object.keys(COLUMNS)) {
        const { challenger, recipient } = await pairIn(column);
        const waited = [];
        const request = new Request(`${BASE}/h2h/challenge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Device ${challenger.deviceId}.${challenger.deviceKey}` },
          body: JSON.stringify({ friendId: recipient.playerId }),
        });
        const res = await createChallengeRoute(request, env, { waitUntil: (work) => waited.push(work) });
        expect(res.status, column).toBe(200);
        seen[column] = { push: waited.length > 0 ? 'ctx.waitUntil' : 'none', count: waited.length };
        expect(seen[column].push, column).toBe(row[column].push);
        release();
        await Promise.all(waited);
      }
    } finally {
      hubSeam.deliver = original;
    }
    expect(JSON.stringify(seen.hidden) === JSON.stringify(seen.visible)).toBe(row.byteIdentical);
  });
});

describe('privacy-matrix.json: what the challenger is told about the recipient', () => {
  const EVENT_ROWS = { 'shown-event': ['shown', 'shown'], 'deferred-event': ['defer', 'deferred'], 'declined-event': ['decline', 'declined'], accepted: ['accept', 'accepted'] };

  for (const [id, [event, status]] of Object.entries(EVENT_ROWS)) {
    for (const column of Object.keys(COLUMNS)) {
      it(`${id}, recipient ${column}`, async () => {
        const row = rowOf(id);
        const { challenger, recipient } = await pairIn(column);
        const code = (await challenge(challenger, recipient)).body.roomCode;
        const pushes = await recordPushes(async () => {
          expect((await send(recipient, event, code)).status).toBe(200);
        });
        const told = pushes.filter((push) => push.to === challenger.playerId && push.type === 'invite_status');
        expect(told.length > 0).toBe(row[column].relayed);
        if (row[column].relayed) expect(told).toEqual([{ to: challenger.playerId, type: 'invite_status', roomCode: code, status }]);
        // The list the challenger can ask for says no more than the pushes do.
        const outgoing = (await listOf(challenger)).body.outgoing;
        expect(outgoing).toHaveLength(1);
        expect(outgoing[0].status).toBe(row[column].relayed ? status : 'sent');
        expect(Object.keys(outgoing[0]).sort()).toEqual(['createdAt', 'expiresAt', 'n', 'roomCode', 'status', 'toId', 'toNickname']);
      });
    }
  }

  it('a retry of shown does not tell the challenger twice', async () => {
    const { challenger, recipient } = await pairIn('visible');
    const code = (await challenge(challenger, recipient)).body.roomCode;
    await send(recipient, 'shown', code);
    const shownAt = (await inviteRow(code)).shown_at;
    expect(shownAt).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const pushes = await recordPushes(async () => { await send(recipient, 'shown', code); });
    expect(pushes).toEqual([]);
    expect((await inviteRow(code)).shown_at).toBe(shownAt);
  });
});

describe('pushes of the invitation routes', () => {
  it('create tells the recipient, and the recipients of invitations it canceled', async () => {
    const { challenger, recipient } = await pairIn('hidden');
    const pushes = await recordPushes(async () => { await challenge(challenger, recipient); });
    const list = (await listOf(recipient)).body.challenges;
    expect(pushes).toEqual([{ to: recipient.playerId, type: 'invite', invite: list[0] }]);
    expect(Object.keys(list[0]).sort()).toEqual(['createdAt', 'expiresAt', 'fromId', 'fromNickname', 'n', 'roomCode', 'shownAt', 'state']);
  });

  it('accept and decline close the pop-up on the recipient\'s own devices; cancel closes it for the recipient', async () => {
    for (const [event, actor, state] of [['accept', 'recipient', 'accepted'], ['decline', 'recipient', 'declined'], ['cancel', 'challenger', 'canceled']]) {
      const players = await pairIn('hidden');
      const code = (await challenge(players.challenger, players.recipient)).body.roomCode;
      const pushes = await recordPushes(async () => { await send(players[actor], event, code); });
      expect(pushes, event).toContainEqual({ to: players.recipient.playerId, type: 'invite_gone', roomCode: code, state });
      // Asking again changes nothing, so nothing is pushed again.
      expect(await recordPushes(async () => { await send(players[actor], event, code); }), event).toEqual([]);
    }
  });
});
