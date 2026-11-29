import { describe, it, expect } from 'vitest';
import transitions from '../fixtures/invite-transitions.json';
import { inviteRow, pair, secondDevice, send, setSwitches, storeInvite } from './invite-kit.js';

// The invitation state machine (docs/FRIENDS_PROTOCOL.md section 4), executed from
// test/fixtures/invite-transitions.json row by row. The fixture is the rule book (its `howToRun` says what a row means); nothing here says which
// answer is right.

// One answer of the fixture against one response, then against what is stored.
async function expectAnswer(label, res, wanted, code, ids) {
  expect(res.status, `${label} status ${res.text}`).toBe(wanted.status);
  if (wanted.error !== undefined) expect(res.body.error, `${label} error`).toBe(wanted.error);
  if (wanted.state !== undefined) expect(res.body.state, `${label} state`).toBe(wanted.state);
  if (wanted.status === 200 && wanted.state === 'accepted') expect(res.body.roomCode, `${label} room`).toBe(code);
  const stored = await inviteRow(code);
  expect(stored.state, `${label} stored state`).toBe(wanted.stored !== undefined ? wanted.stored : wanted.state);
  if ('resolvedBy' in wanted) expect(stored.resolved_by, `${label} resolved_by`).toBe(wanted.resolvedBy === null ? null : ids[wanted.resolvedBy]);
}

async function runRow(row) {
  const { challenger, recipient } = await pair();
  const visible = row.recipientVisible !== undefined ? row.recipientVisible : transitions.defaults.recipientVisible;
  await setSwitches(recipient, { showOnline: visible });
  const ids = { challenger: challenger.playerId, recipient: recipient.playerId };
  const devices = { challenger, recipient };
  const code = await storeInvite({
    challenger, recipient, state: row.state, resolvedBy: row.resolvedBy ? ids[row.resolvedBy] : null, expired: row.expired === true,
  });
  const before = await inviteRow(code);

  await expectAnswer(`${row.id} first`, await send(devices[row.actor], row.event, code), row.first, code, ids);
  if (row.retry) {
    // "The same player (any of their devices)": the retry comes from a second device.
    const other = await secondDevice(devices[row.actor]);
    await expectAnswer(`${row.id} retry`, await send(other, row.event, code), row.retry, code, ids);
  }
  if (row.competitor) {
    const rival = devices[row.competitor.actor];
    await expectAnswer(`${row.id} competitor`, await send(rival, row.competitor.event, code), row.competitor, code, ids);
  }
  return { code, before, after: await inviteRow(code) };
}

describe('invite-transitions.json: the 25 state x event rows', () => {
  for (const row of transitions.rows) it(row.id, () => runRow(row));
});

describe('invite-transitions.json: expired invitations', () => {
  for (const row of transitions.expired) {
    it(row.id, async () => {
      const { before, after } = await runRow(row);
      expect(after, 'an expired invitation is never written to').toEqual(before);
    });
  }
});

describe('invite-transitions.json: closed invitations after their expiry time', () => {
  for (const row of transitions.terminalPastExpiry) it(row.id, () => runRow(row));
});

describe('invite-transitions.json: the same state reached by somebody else', () => {
  for (const row of transitions.otherActor) it(row.id, () => runRow(row));
});

describe('invite-transitions.json: the wrong player for the event', () => {
  for (const row of transitions.wrongRole) {
    it(row.id, async () => {
      const { before, after } = await runRow(row);
      expect(after).toEqual(before);
    });
  }
});

describe('invite-transitions.json: a recipient who is hidden, and one who is not', () => {
  for (const row of transitions.hiddenRecipient) it(row.id, () => runRow(row));
});

describe('the fixture is run completely', () => {
  it('every list of rows in the file has a describe block above', () => {
    const lists = Object.keys(transitions).filter((key) => Array.isArray(transitions[key]) && typeof transitions[key][0] === 'object');
    expect(lists.sort()).toEqual(['expired', 'hiddenRecipient', 'otherActor', 'rows', 'terminalPastExpiry', 'wrongRole']);
  });
});
