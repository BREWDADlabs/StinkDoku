import { describe, it, expect } from 'vitest';
import { challenge, pair, send, setSwitches } from './invite-kit.js';
import { spyD1 } from './live-kit.js';

// A challenger who cancels an invitation that a HIDDEN friend already declined is answered
// `200 canceled`, exactly like a cancel that worked (docs/FRIENDS_PROTOCOL.md section 3.8). The two
// answers must also cost the same database work, or the time they take would tell them apart.
const normalized = (sql, code) => sql.map((text) => text.replace(code, 'ROOM'));

async function cancelUnderSpy({ declinedFirst, visible = false }) {
  const { challenger, recipient } = await pair();
  if (visible) await setSwitches(recipient, { showOnline: true });
  const code = (await challenge(challenger, recipient)).body.roomCode;
  if (declinedFirst) expect((await send(recipient, 'decline', code)).status).toBe(200);
  const spy = spyD1();
  try {
    const res = await send(challenger, 'cancel', code);
    // Every statement the request caused, in the Worker and in the room, and those about the invitation alone.
    const own = spy.sql.filter((text) => /h2h_invites|show_online/.test(text));
    return { status: res.status, text: res.text, sql: normalized(own, code), all: normalized(spy.sql, code) };
  } finally {
    spy.restore();
  }
}

describe('cancel: a real cancel and a hidden friend\'s "not now" cannot be told apart', () => {
  it('the same status, the same bytes and the same D1 statements in the same order', async () => {
    const real = await cancelUnderSpy({ declinedFirst: false });
    const hiddenDeclined = await cancelUnderSpy({ declinedFirst: true });
    expect(real.status).toBe(200);
    expect(hiddenDeclined.status).toBe(200);
    expect(hiddenDeclined.text).toBe(real.text);
    expect(real.text).toBe(JSON.stringify({ state: 'canceled' }));
    expect(real.sql).toHaveLength(3); // the conditional update, the row read, the privacy read
    expect(hiddenDeclined.sql).toEqual(real.sql);
    expect(hiddenDeclined.all).toEqual(real.all);
  });

  it('a retried cancel does the same three statements too', async () => {
    const { challenger, recipient } = await pair();
    const code = (await challenge(challenger, recipient)).body.roomCode;
    await send(challenger, 'cancel', code);
    const spy = spyD1();
    try {
      expect((await send(challenger, 'cancel', code)).body).toEqual({ state: 'canceled' });
      expect(spy.sql.filter((text) => /h2h_invites|show_online/.test(text))).toHaveLength(3);
    } finally {
      spy.restore();
    }
  });

  it('a visible friend\'s "not now" is still told as it is', async () => {
    const visibleDeclined = await cancelUnderSpy({ declinedFirst: true, visible: true });
    expect(visibleDeclined.status).toBe(409);
    expect(JSON.parse(visibleDeclined.text)).toEqual({ error: 'invite_conflict', state: 'declined' });
  });
});
