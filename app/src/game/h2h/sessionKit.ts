// Fakes shared by the match session tests: a room socket the test drives by hand, and a session built on it.
import { generate } from '../../core/puzzle';
import type { H2HClient, H2hHandlers } from '../../platform/h2hClient';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { createH2hSession, type ExitInfo, type H2hDeps } from './session';

export const MATCH = generate(6, 4242);

export class FakeRoom {
  url: string | null = null;
  /** What the session asked the client to say in its hello. */
  options: { auto?: boolean } | undefined;
  sent: Record<string, unknown>[] = [];
  closed = false;
  constructor(public handlers: H2hHandlers) {}
  connect(url: string, options?: { auto?: boolean }): void {
    this.url = url;
    this.options = options;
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

export function sessionBench(over: Partial<H2hDeps> = {}) {
  const rooms: FakeRoom[] = [];
  const exits: ExitInfo[] = [];
  const said: string[] = [];
  const store =
    over.store ??
    createGameStore({
      persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
    });
  const deps: H2hDeps = {
    store,
    newClient: (h) => {
      const room = new FakeRoom(h);
      rooms.push(room);
      return room as unknown as H2HClient;
    },
    createRoom: async () => ({ roomCode: 'ABC234' }),
    ensureIdentity: async () => true,
    recover: async () => null,
    say: (text) => void said.push(text),
    onExit: (exit) => void exits.push(exit),
    ...over,
  };
  const session = createH2hSession(deps);
  return { session, rooms, exits, said, store, room: (): FakeRoom => rooms.at(-1) as FakeRoom };
}

export const seat = (slot: number, nickname: string, over: Record<string, unknown> = {}) => ({ slot, nickname, connected: true, ready: false, auto: true, ...over });

/** A challenge room with both players in it and its countdown running. */
export async function inCountdown(role: 'host' | 'guest' = 'host') {
  const bench = sessionBench();
  await bench.session.challenge('ABC234', 'Zippy', role);
  const room = bench.room();
  room.serve({ type: 'welcome', roomCode: 'ABC234', you: { slot: 1, nickname: 'Me' }, phase: 'lobby', players: [seat(1, 'Me'), seat(2, 'Zippy')], challenge: true });
  room.serve({ type: 'countdown', startsAt: 1, n: 6, regions: MATCH.regions });
  return { ...bench, room };
}

/** The same room with the match running. */
export async function inMatch(role: 'host' | 'guest' = 'host') {
  const bench = await inCountdown(role);
  bench.room.serve({ type: 'start', startedAt: 2 });
  return bench;
}
