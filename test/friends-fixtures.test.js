import { describe, it, expect } from 'vitest';
import transitions from './fixtures/invite-transitions.json';
import privacy from './fixtures/privacy-matrix.json';

// The two Friends Live contract fixtures are complete and well formed. The Worker tests run them row by row
// (docs/FRIENDS_PROTOCOL.md); this test only guards the files themselves.
const STATES = ['pending', 'deferred', 'accepted', 'declined', 'canceled'];
const EVENTS = ['defer', 'accept', 'decline', 'cancel', 'shown'];
const OPEN = ['pending', 'deferred'];
const ROLES = ['challenger', 'recipient'];
const RECIPIENT_EVENTS = ['defer', 'accept', 'decline', 'shown'];

function checkAnswer(answer, label) {
  expect([200, 409, 410, 404], label).toContain(answer.status);
  if (answer.status === 200) {
    expect(STATES, label).toContain(answer.state);
    expect(answer.error, label).toBeUndefined();
  }
  if (answer.status === 409) {
    expect(answer.error, label).toBe('invite_conflict');
    expect(['accepted', 'declined', 'canceled'], label).toContain(answer.state);
  }
  if (answer.status === 410) {
    expect(answer.error, label).toBe('invite_expired');
    expect(answer.state, label).toBe('expired');
  }
  if (answer.status === 404) expect(answer.error, label).toBe('no_challenge');
}

describe('invite-transitions.json', () => {
  it('names the states, the events and who may send each event', () => {
    expect(transitions.states).toEqual(STATES);
    expect(transitions.events).toEqual(EVENTS);
    expect(transitions.derivedStates).toEqual(['expired']);
    for (const event of EVENTS) {
      expect(transitions.actorOf[event]).toBe(RECIPIENT_EVENTS.includes(event) ? 'recipient' : 'challenger');
    }
    expect(transitions.targetOf).toEqual({ defer: 'deferred', accept: 'accepted', decline: 'declined', cancel: 'canceled', shown: null });
  });

  it('has exactly one row for each of the 5 states x 5 events', () => {
    expect(transitions.rows).toHaveLength(25);
    const ids = transitions.rows.map((row) => `${row.state}:${row.event}`);
    const wanted = STATES.flatMap((state) => EVENTS.map((event) => `${state}:${event}`));
    expect([...ids].sort()).toEqual([...wanted].sort());
    expect(new Set(transitions.rows.map((row) => row.id)).size).toBe(25);
  });

  it('gives every row a first, a retry and a competitor answer', () => {
    for (const row of transitions.rows) {
      expect(row.actor, row.id).toBe(transitions.actorOf[row.event]);
      expect([null, ...ROLES], row.id).toContain(row.resolvedBy);
      for (const key of ['first', 'retry', 'competitor']) {
        expect(row[key], `${row.id} ${key}`).toBeTypeOf('object');
        checkAnswer(row[key], `${row.id} ${key}`);
        expect([200, 409], `${row.id} ${key}`).toContain(row[key].status);
      }
      expect(EVENTS, row.id).toContain(row.competitor.event);
      expect(row.competitor.actor, row.id).toBe(transitions.actorOf[row.competitor.event]);
      expect(row.competitor.actor, `${row.id}: the competitor is the other player`).not.toBe(row.actor);
    }
  });

  it('answers a retry exactly as the first time', () => {
    for (const row of transitions.rows) expect(row.retry, row.id).toEqual(row.first);
    for (const row of transitions.expired) expect(row.retry, row.id).toEqual(row.first);
  });

  it('moves only open invites, only to the target of the event, and never backwards', () => {
    for (const row of transitions.rows) {
      const target = transitions.targetOf[row.event];
      const open = OPEN.includes(row.state);
      if (open) {
        expect(row.first.status, row.id).toBe(200);
        expect(row.first.state, row.id).toBe(target === null ? row.state : target);
      } else {
        // A terminal state never changes, whatever is asked and whoever asks.
        expect(row.first.state, row.id).toBe(row.state);
        expect(row.competitor.state, row.id).toBe(row.state);
        const isRetry = row.state === target && row.resolvedBy === row.actor;
        expect(row.first.status, row.id).toBe(isRetry ? 200 : 409);
      }
      // Once the state is terminal the other player's action loses, unless it is that player's own retry.
      if (!OPEN.includes(row.first.state)) {
        const theirRetry = transitions.targetOf[row.competitor.event] === row.first.state && row.first.resolvedBy === row.competitor.actor;
        expect(row.competitor.status, row.id).toBe(theirRetry ? 200 : 409);
        expect(row.competitor.state, row.id).toBe(row.first.state);
      }
    }
  });

  it('has the derived expired state for every event on both open states', () => {
    expect(transitions.expired).toHaveLength(10);
    const ids = transitions.expired.map((row) => `${row.state}:${row.event}`);
    expect([...ids].sort()).toEqual(OPEN.flatMap((state) => EVENTS.map((event) => `${state}:${event}`)).sort());
    for (const row of transitions.expired) {
      expect(row.expired, row.id).toBe(true);
      for (const key of ['first', 'retry', 'competitor']) {
        checkAnswer(row[key], `${row.id} ${key}`);
        expect(row[key].status, `${row.id} ${key}`).toBe(410);
        expect(row[key].stored, `${row.id} ${key}: nothing is written`).toBe(row.state);
      }
    }
  });

  it('keeps terminal states terminal after the expiry time, and treats another actor or role as not a retry', () => {
    expect(transitions.terminalPastExpiry.length).toBeGreaterThanOrEqual(3);
    for (const row of transitions.terminalPastExpiry) {
      expect(OPEN, row.id).not.toContain(row.state);
      checkAnswer(row.first, row.id);
      expect(row.first.status, row.id).not.toBe(410);
      expect(row.first.state, row.id).toBe(row.state);
    }
    for (const row of transitions.otherActor) {
      expect(row.first.status, row.id).toBe(409);
      expect(row.resolvedBy, row.id).not.toBe(row.actor);
    }
    // A hidden recipient's "not now" looks like a plain cancel to the challenger; a visible one's is a 409.
    const hidden = transitions.hiddenRecipient.find((row) => row.recipientVisible === false);
    const visible = transitions.hiddenRecipient.find((row) => row.recipientVisible === true);
    expect(hidden).toMatchObject({ state: 'declined', event: 'cancel', actor: 'challenger', first: { status: 200, state: 'canceled', stored: 'declined' } });
    expect(hidden.first).toEqual(transitions.rows.find((row) => row.id === 'pending:cancel').first.status === 200 ? { status: 200, state: 'canceled', stored: 'declined' } : null);
    expect(hidden.retry).toEqual(hidden.first);
    expect(visible).toMatchObject({ state: 'declined', event: 'cancel', first: { status: 409, state: 'declined' } });
    expect(transitions.wrongRole.map((row) => row.event).sort()).toEqual([...EVENTS].sort());
    for (const row of transitions.wrongRole) {
      expect(row.actor, row.id).not.toBe(transitions.actorOf[row.event]);
      expect(row.first, row.id).toEqual({ status: 404, error: 'no_challenge', stored: row.state });
    }
  });
});

describe('privacy-matrix.json', () => {
  const IDS = ['list-state', 'challenge-response', 'response-timing', 'shown-event', 'deferred-event', 'declined-event', 'accepted', 'challenges-off'];

  it('has its 8 rows, each with a visible and a hidden column', () => {
    expect(privacy.rows.map((row) => row.id)).toEqual(IDS);
    for (const row of privacy.rows) {
      expect(row.what, row.id).toBeTypeOf('string');
      expect(['response', 'event', 'timing'], row.id).toContain(row.kind);
      expect(row.visible, row.id).toBeTypeOf('object');
      expect(row.hidden, row.id).toBeTypeOf('object');
      expect(Object.keys(row.hidden).length, row.id).toBeGreaterThan(0);
    }
  });

  it('rows marked identical really are, and a hidden player leaks no activity', () => {
    const by = Object.fromEntries(privacy.rows.map((row) => [row.id, row]));
    for (const row of privacy.rows) if (row.byteIdentical) expect(row.hidden, row.id).toEqual(row.visible);
    for (const id of ['challenge-response', 'response-timing', 'accepted', 'challenges-off']) expect(by[id].byteIdentical, id).toBe(true);
    // Same JSON shape, but always null for a hidden friend.
    expect(Object.keys(by['list-state'].hidden)).toEqual(Object.keys(by['list-state'].visible));
    expect(Object.values(by['list-state'].hidden)).toEqual([null, null, null]);
    expect(by['list-state'].visible).toEqual({ connected: 'online', inMatch: 'match', offline: null });
    for (const id of ['shown-event', 'deferred-event', 'declined-event']) {
      expect(by[id].visible.relayed, id).toBe(true);
      expect(by[id].hidden.relayed, id).toBe(false);
    }
    expect(by.accepted.hidden.relayed).toBe(true);
    expect(by['challenges-off'].hidden).toMatchObject({ challengeable: false, challengeStatus: 403, challengeError: 'challenges_off' });
  });
});
