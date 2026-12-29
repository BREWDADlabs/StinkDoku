import { afterEach, describe, expect, it, vi } from 'vitest';
import { generate } from '../../core/puzzle';
import type { H2HClient, H2hHandlers } from '../../platform/h2hClient';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { createH2hSession, h2hState, idleState, type H2hDeps } from './session';

const PUZ = generate(6, 4242);

class FakeClient {
  url: string | null = null;
  sent: Record<string, unknown>[] = [];
  closed = false;
  constructor(public handlers: H2hHandlers) {}
  connect(url: string): void {
    this.url = url;
    this.closed = false;
  }
  send(m: Record<string, unknown>): boolean {
    this.sent.push(m);
    return true;
  }
  close(): void {
    this.closed = true;
  }
  serve(m: Record<string, unknown> & { type: string }): void {
    this.handlers.message?.(m);
  }
}

function setup(over: Partial<H2hDeps> = {}) {
  const clients: FakeClient[] = [];
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  const say = vi.fn();
  const deps: H2hDeps = {
    store,
    newClient: (h) => {
      const c = new FakeClient(h);
      clients.push(c);
      return c as unknown as H2HClient;
    },
    createRoom: vi.fn(async () => ({ roomCode: 'ABC234' })),
    ensureIdentity: vi.fn(async () => true),
    recover: vi.fn(async () => ({ deviceId: 'new' })),
    say,
    haptic: vi.fn(),
    ...over,
  };
  const session = createH2hSession(deps);
  return { session, clients, store, say, deps };
}
const last = (c: FakeClient[]): FakeClient => c.at(-1) as FakeClient;

afterEach(() => {
  h2hState.value = idleState();
});

async function playing() {
  const ctx = setup();
  await ctx.session.join('abc234');
  const c = last(ctx.clients);
  c.serve({ type: 'welcome', you: { slot: 1 }, players: [{ slot: 1, nickname: 'Me' }, { slot: 2, nickname: 'Zippy' }] });
  c.serve({ type: 'countdown', n: 6, regions: PUZ.regions });
  c.serve({ type: 'start', startedAt: 1 });
  return { ...ctx, c };
}

describe('the room size', () => {
  it('create asks for a 9x9 room unless a size is given, and passes the chosen size on', async () => {
    const a = setup();
    await a.session.create();
    expect(a.deps.createRoom).toHaveBeenCalledWith(9);
    const b = setup();
    await b.session.create(7);
    expect(b.deps.createRoom).toHaveBeenCalledWith(7);
  });
});

describe('rooms and the lobby', () => {
  it('create makes a room, connects to it and waits', async () => {
    const { session, clients } = setup();
    await session.create();
    expect(last(clients).url).toContain('/h2h/rooms/ABC234/ws');
    expect(h2hState.value).toMatchObject({ phase: 'waiting', roomCode: 'ABC234' });
  });
  it('join normalises the code, and refuses a short one', async () => {
    const { session, clients, say } = setup();
    await session.join('ab-c2');
    expect(clients).toHaveLength(0);
    expect(say).toHaveBeenCalledWith('Enter the 6-letter room code.');
    await session.join('abc-234');
    expect(last(clients).url).toContain('/h2h/rooms/ABC234/ws');
  });
  it('welcome and lobby give your seat, the players and the opponent name; Ready is sent', async () => {
    const { session, clients } = setup();
    await session.join('ABC234', 'Zippy');
    expect(h2hState.value.opponent.name).toBe('Zippy');
    const c = last(clients);
    c.serve({ type: 'welcome', you: { slot: 2 }, players: [{ slot: 1, nickname: 'Host Dragon' }, { slot: 2, nickname: 'Me' }] });
    expect(h2hState.value).toMatchObject({ phase: 'lobby', slot: 2 });
    expect(h2hState.value.opponent.name).toBe('Host Dragon');
    expect(session.ready()).toBe(true);
    expect(c.sent).toContainEqual({ type: 'ready' });
    session.leave(true);
    expect(session.ready()).toBe(false); // no room: nothing was sent
  });
  it('quick match: searching, then matched moves to the room; a bad room code gives up', async () => {
    const { session, clients, say } = setup();
    await session.quick();
    expect(h2hState.value.phase).toBe('searching');
    last(clients).serve({ type: 'matched', roomCode: 'abc234' });
    expect(clients[0]?.closed).toBe(true);
    expect(last(clients).url).toContain('/h2h/rooms/ABC234/ws');
    last(clients).serve({ type: 'matched', roomCode: 'x' });
    expect(h2hState.value.phase).toBe('idle');
    expect(say).toHaveBeenCalledWith('Could not join the match. Try again!');
  });
  it('no match, and a full room, end the search with a message', async () => {
    const a = setup();
    await a.session.quick();
    last(a.clients).serve({ type: 'no_match' });
    expect(a.say).toHaveBeenCalledWith('No dragons around. Try again!');
    const b = setup();
    await b.session.join('ABC234');
    last(b.clients).serve({ type: 'room_full' });
    expect(b.say).toHaveBeenCalledWith('That room is already full.');
  });
});

describe('the match', () => {
  it('the countdown and start put a 6x6 board in play, with no hints and no undo', async () => {
    const { store, c, session } = await playing();
    expect(h2hState.value.phase).toBe('playing');
    expect(store.mode.value).toBe('h2h');
    expect(store.play.value?.puzzle.solution).toEqual(PUZ.solution);
    expect(store.showHint()).toBeNull();
    store.tap(0);
    store.undo();
    expect(store.play.value?.marks[0]).toBe(1); // the undo did nothing
    expect(c.sent.some((m) => m.type === 'mark')).toBe(true);
    session.dispose();
  });
  it('mirrors a scratch and a placed dragon to the server, in order, once each', async () => {
    const { store, c, session } = await playing();
    const row0 = PUZ.solution[0] as number;
    store.tap(row0 === 0 ? 1 : 0);
    store.longPress(row0);
    const marks = c.sent.filter((m) => m.type === 'mark');
    expect(marks).toEqual([
      { type: 'mark', seq: 1, index: row0 === 0 ? 1 : 0, mark: 1 },
      { type: 'mark', seq: 2, index: row0, mark: 2 },
    ]);
    session.dispose();
  });
  it('a wrong dragon is sent as a placement, and the server\'s hearts win', async () => {
    const { store, c, session } = await playing();
    const wrong = (PUZ.solution[0] as number) === 0 ? 1 : 0;
    store.longPress(wrong);
    expect(c.sent).toContainEqual({ type: 'mark', seq: 1, index: wrong, mark: 2 });
    c.serve({ type: 'mark_result', seq: 1, index: wrong, mark: 0, ok: false, hearts: 1 });
    expect(store.play.value?.puffs).toBe(1);
    session.dispose();
  });
  it('shows the opponent\'s progress and connection', async () => {
    const { c, session } = await playing();
    c.serve({ type: 'opponent_progress', dragons: 3, hearts: 2 });
    c.serve({ type: 'opponent_status', connected: false });
    expect(h2hState.value.opponent).toMatchObject({ name: 'Zippy', dragons: 3, hearts: 2, connected: false });
    session.dispose();
  });
  it('a resync restores your marks and puffs mid-match', async () => {
    const ctx = setup();
    await ctx.session.join('ABC234');
    const marks = Array<number>(36).fill(0);
    marks[PUZ.solution[0] as number] = 2;
    last(ctx.clients).serve({ type: 'state', n: 6, regions: PUZ.regions, yourMarks: marks, yourHearts: 2, opponent: { dragons: 1, hearts: 3, connected: true } });
    expect(ctx.store.play.value).toMatchObject({ puffs: 2 });
    expect(ctx.store.play.value?.marks[PUZ.solution[0] as number]).toBe(2);
    expect(h2hState.value.opponent.dragons).toBe(1);
    ctx.session.dispose();
  });
});

describe('the end', () => {
  it('names the winner and the reason, and locks the board', async () => {
    const { c, store, session } = await playing();
    c.serve({ type: 'game_over', winner: 1, reason: 'out_of_hearts' });
    expect(h2hState.value.result).toEqual({ won: true, lost: false, draw: false, reason: 'Your opponent ran out of puff' });
    expect(store.play.value?.done).toBe(true);
    session.dispose();
  });
  it('a loss, a draw and the other reasons read naturally', async () => {
    const a = await playing();
    a.c.serve({ type: 'game_over', winner: 2, reason: 'solved' });
    expect(h2hState.value.result).toEqual({ won: false, lost: true, draw: false, reason: 'the other dragon tucked them all in first' });
    const b = await playing();
    b.c.serve({ type: 'game_over', winner: null, reason: 'timeout' });
    expect(h2hState.value.result).toEqual({ won: false, lost: false, draw: true, reason: 'time ran out' });
    a.session.dispose();
    b.session.dispose();
  });
  it('a rematch clears the last result and score, so nothing covers the new board', async () => {
    const { c, session } = await playing();
    c.serve({ type: 'opponent_progress', dragons: 6, hearts: 1 });
    c.serve({ type: 'game_over', winner: 2, reason: 'solved' });
    c.serve({ type: 'countdown', startsAt: 1, n: 6, regions: Array.from({ length: 36 }, (_, i) => Math.floor(i / 6)) });
    expect(h2hState.value).toMatchObject({ phase: 'countdown', result: null, opponent: { dragons: 0, hearts: 3 } });
    c.serve({ type: 'start', startedAt: 2 });
    expect(h2hState.value).toMatchObject({ phase: 'playing', result: null });
    session.dispose();
  });
  it('forfeit and rematch go to the server, and leaving says so', async () => {
    const { c, session, say } = await playing();
    session.forfeit();
    session.rematch();
    expect(c.sent).toContainEqual({ type: 'forfeit' });
    expect(c.sent).toContainEqual({ type: 'rematch' });
    session.leave();
    expect(c.closed).toBe(true);
    expect(say).toHaveBeenCalledWith('Left the match.');
    expect(h2hState.value.phase).toBe('idle');
  });
});

describe('when the connection goes wrong', () => {
  it('a room that never answers says it was not found; a lost match says the connection was lost', async () => {
    const a = setup();
    await a.session.join('ABC234');
    last(a.clients).handlers.failed?.({ reason: 'unreachable', code: 1006 });
    expect(a.say).toHaveBeenCalledWith('That room was not found. Check the code and try again.');
    const b = await playing();
    b.c.handlers.failed?.({ reason: 'lost', code: 1006 });
    expect(b.say).toHaveBeenCalledWith('The connection to the match was lost.');
  });
  it('after the result the room simply being gone changes nothing', async () => {
    const { c, session, say } = await playing();
    c.serve({ type: 'game_over', winner: 1, reason: 'solved' });
    c.handlers.failed?.({ reason: 'closed', code: 4004 });
    expect(h2hState.value.phase).toBe('over');
    expect(say).not.toHaveBeenCalledWith('That room was not found. Check the code and try again.');
    session.dispose();
  });
  it('bad_auth gets a new identity and joins again once; a second bad_auth gives a message', async () => {
    const { session, clients, deps, say } = setup();
    await session.join('ABC234');
    const c = last(clients);
    c.serve({ type: 'error', code: 'bad_auth' });
    await vi.waitFor(() => expect(deps.recover).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(c.url).toContain('/h2h/rooms/ABC234/ws');
    c.serve({ type: 'error', code: 'bad_auth' });
    expect(say).toHaveBeenCalledWith('Could not join the match. Try again!');
    expect(deps.recover).toHaveBeenCalledOnce();
  });
  it('a late tap ("bad_message") is ignored; other errors get a friendly line', async () => {
    const { session, clients, say } = setup();
    await session.join('ABC234');
    last(clients).serve({ type: 'error', code: 'bad_message' });
    expect(say).not.toHaveBeenCalled();
    last(clients).serve({ type: 'error', code: 'rate_limited' });
    expect(say).toHaveBeenCalledWith('Slow down a little!');
  });
});
