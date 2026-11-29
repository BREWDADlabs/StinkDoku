import { env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import { challenge, inviteRow, newPlayer, pair, secondDevice, send, storeInvite } from './invite-kit.js';

// Simultaneous requests on one invitation. Each transition is one conditional UPDATE, so exactly
// one of two competing actions wins, and asking again never changes who won.
const PAIRS = 50;

async function manyInvites(count) {
  const made = [];
  for (let i = 0; i < count; i += 1) {
    const players = await pair();
    made.push({ ...players, code: await storeInvite(players) });
  }
  return made;
}

// Runs two competing requests at the same moment on every invitation, then replays both.
async function race(invites, left, right) {
  // Every second invitation sends the right-hand request first, so neither side always has the head start.
  const fire = async (invite, i) => {
    if (i % 2 === 0) return Promise.all([left(invite), right(invite)]);
    const [r, l] = await Promise.all([right(invite), left(invite)]);
    return [l, r];
  };
  const firsts = await Promise.all(invites.map(fire));
  const replays = await Promise.all(invites.map(fire));
  return invites.map((invite, i) => ({ invite, first: firsts[i], replay: replays[i] }));
}

async function expectOneWinner(outcomes) {
  const winners = { left: 0, right: 0 };
  for (const { invite, first, replay } of outcomes) {
    const statuses = first.map((res) => res.status);
    expect([...statuses].sort(), invite.code).toEqual([200, 409]);
    const won = first[statuses.indexOf(200)];
    const lost = first[statuses.indexOf(409)];
    expect(lost.body, invite.code).toEqual({ error: 'invite_conflict', state: won.body.state });
    expect((await inviteRow(invite.code)).state, invite.code).toBe(won.body.state);
    // The same two requests again: the same 200 and the same 409, byte for byte.
    expect(replay.map((res) => [res.status, res.text]), invite.code).toEqual(first.map((res) => [res.status, res.text]));
    winners[statuses[0] === 200 ? 'left' : 'right'] += 1;
  }
  return winners;
}

describe('two actions on one invitation at the same moment', () => {
  it(`accept against cancel, ${PAIRS} invitations: one 200 and one 409 each, and again on replay`, async () => {
    const invites = await manyInvites(PAIRS);
    const outcomes = await race(
      invites,
      (invite) => send(invite.recipient, 'accept', invite.code),
      (invite) => send(invite.challenger, 'cancel', invite.code),
    );
    const winners = await expectOneWinner(outcomes);
    expect(winners.left + winners.right).toBe(PAIRS);
  });

  it(`accept against decline, ${PAIRS} invitations: one 200 and one 409 each, and again on replay`, async () => {
    const invites = await manyInvites(PAIRS);
    const outcomes = await race(
      invites,
      (invite) => send(invite.recipient, 'accept', invite.code),
      (invite) => send(invite.recipient, 'decline', invite.code),
    );
    const winners = await expectOneWinner(outcomes);
    expect(winners.left + winners.right).toBe(PAIRS);
  });

  it('cancel first, by a hair: the accept loses and stays lost', async () => {
    const [invite] = await manyInvites(1);
    const cancel = send(invite.challenger, 'cancel', invite.code);
    const accept = send(invite.recipient, 'accept', invite.code);
    await expectOneWinner([{ invite, first: await Promise.all([cancel, accept]), replay: await Promise.all([send(invite.challenger, 'cancel', invite.code), send(invite.recipient, 'accept', invite.code)]) }]);
  });
});

describe('two devices of one player', () => {
  it('accepting at once both get 200 with the same room', async () => {
    const invites = await manyInvites(10);
    for (const invite of invites) invite.other = await secondDevice(invite.recipient);
    const outcomes = await Promise.all(invites.map((invite) => Promise.all([send(invite.recipient, 'accept', invite.code), send(invite.other, 'accept', invite.code)])));
    outcomes.forEach((both, i) => {
      for (const res of both) {
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ state: 'accepted', roomCode: invites[i].code, n: 6 });
      }
    });
  });

  it('one accepts and the other declines later: the decline is told it lost', async () => {
    const [invite] = await manyInvites(1);
    const other = await secondDevice(invite.recipient);
    expect((await send(invite.recipient, 'accept', invite.code)).status).toBe(200);
    const late = await send(other, 'decline', invite.code);
    expect(late.status).toBe(409);
    expect(late.body).toEqual({ error: 'invite_conflict', state: 'accepted' });
  });
});

describe('creating the same challenge at the same moment', () => {
  it('two devices of the challenger get one room and one invitation', async () => {
    for (let round = 0; round < 10; round += 1) {
      const { challenger, recipient } = await pair();
      const other = await secondDevice(challenger);
      const [a, b] = await Promise.all([challenge(challenger, recipient), challenge(other, recipient)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.body.roomCode).toBe(b.body.roomCode);
      const rows = (await env.DB.prepare('select room_code, state from h2h_invites where from_id = ?').bind(challenger.playerId).all()).results;
      expect(rows).toEqual([{ room_code: a.body.roomCode, state: 'pending' }]);
    }
  });

  it('two friends challenging each other end in one room, both in it', async () => {
    for (let round = 0; round < 10; round += 1) {
      const { challenger, recipient } = await pair();
      const [a, b] = await Promise.all([challenge(challenger, recipient), challenge(recipient, challenger)]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.body.roomCode).toBe(b.body.roomCode);
      const rows = (await env.DB.prepare('select room_code, state from h2h_invites where from_id in (?, ?)').bind(challenger.playerId, recipient.playerId).all()).results;
      expect(rows).toEqual([{ room_code: a.body.roomCode, state: 'accepted' }]);
    }
  });

  it('a stranger cannot join in: only the two players of an invitation can act on it', async () => {
    const [invite] = await manyInvites(1);
    const stranger = await newPlayer();
    for (const event of ['accept', 'decline', 'defer', 'shown', 'cancel']) {
      const res = await send(stranger, event, invite.code);
      expect(res.status, event).toBe(404);
      expect(res.body, event).toEqual({ error: 'no_challenge' });
    }
    expect((await inviteRow(invite.code)).state).toBe('pending');
  });
});
