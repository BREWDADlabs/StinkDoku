// What happens when things go wrong: a park that cannot be written leaves the game exactly as it was, and a
// restore that fails keeps the parked key for the next launch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlay, type Mark } from '../../core/board';
import { generate } from '../../core/puzzle';
import type { GameSnapshot } from '../store/types';
import { parkedOn, playMatch, runningGame, see, type Disk, type Tab } from './parkedKit';
import { buildSnapshot, checksumOf, readSnapshot } from './parkedSnapshot';

const MATCH = generate(6, 4242);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

const SOLO = generate(6, 77);
const running = (): { disk: Disk; tab: Tab } => runningGame(SOLO, tick);

/** A failed park: reported as a storage failure, nothing left in the slot, and the game as it was, clock running. */
async function expectParkFails(disk: Disk, tab: Tab): Promise<void> {
  const before = see(tab);
  const lastTap = tab.store.play.peek()?.lastTap;
  const result = await tab.parking.park();
  expect(result).toEqual({ ok: false, reason: 'storage' });
  expect(disk.parked).toBeNull();
  expect(see(tab)).toEqual(before);
  expect(tab.store.play.peek()?.lastTap).toEqual(lastTap);
  expect(tab.store.held.peek()).toBe(false);
  expect(tab.errors.length).toBe(1);
  tick(1000);
  expect(tab.store.elapsedMs.peek(), 'the clock runs again').toBe(before.elapsedMs + 1000);
  tab.store.tap(0);
  expect(see(tab).play).not.toEqual(before.play); // and the board takes input again
}

describe('a park that cannot be stored', () => {
  it('QuotaExceededError on write: park failed, game untouched', async () => {
    const { disk, tab } = running();
    disk.faults.writeThrows = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    await expectParkFails(disk, tab);
  });

  it('the write returns false: park failed, game untouched', async () => {
    const { disk, tab } = running();
    disk.faults.writeFalse = true;
    await expectParkFails(disk, tab);
  });

  it('the read-back differs (one mark changed in storage): park failed, game untouched', async () => {
    const { disk, tab } = running();
    disk.faults.garble = (text) => {
      const snap = JSON.parse(text) as { play: { marks: Mark[] } };
      snap.play.marks[0] = snap.play.marks[0] === 2 ? 0 : 2;
      return JSON.stringify(snap);
    };
    await expectParkFails(disk, tab);
  });

  it('the value is truncated in storage: park failed, game untouched', async () => {
    const { disk, tab } = running();
    disk.faults.garble = (text) => text.slice(0, Math.floor(text.length / 2));
    await expectParkFails(disk, tab);
  });

  it('a park after the fault is gone works', async () => {
    const { disk, tab } = running();
    disk.faults.writeFalse = true;
    expect((await tab.parking.park()).ok).toBe(false);
    disk.faults = {};
    expect((await tab.parking.park()).ok).toBe(true);
    expect(parkedOn(disk).play).toEqual(see(tab).play);
  });
});

/** A parked game with a match played over it. */
async function parkedGame(): Promise<{ disk: Disk; tab: Tab; before: ReturnType<typeof see>; text: string }> {
  const { disk, tab } = running();
  const before = see(tab);
  expect((await tab.parking.park()).ok).toBe(true);
  playMatch(tab, MATCH, tick);
  return { disk, tab, before, text: disk.parked as string };
}

describe('a restore that fails', () => {
  it('adopt throws: the parked key is kept, the error is recorded, and the next try restores', async () => {
    const { disk, tab, before, text } = await parkedGame();
    const adopt = tab.store.adopt;
    tab.store.adopt = () => {
      throw new Error('adopt blew up');
    };
    expect(await tab.parking.restore()).toEqual({ status: 'failed' });
    expect(disk.parked).toBe(text);
    expect(String(tab.errors[0])).toContain('adopt blew up');
    tab.store.adopt = adopt;
    expect((await tab.parking.restore()).status).toBe('restored');
    expect(see(tab)).toEqual(before);
    expect(disk.parked).toBeNull();
  });

  it('the stored snapshot does not match its checksum: nothing is adopted, key kept, error recorded', async () => {
    const { disk, tab } = await parkedGame();
    const snap = parkedOn(disk);
    (snap.play as { puffs: number }).puffs = 1 + ((snap.play?.puffs ?? 0) % 3);
    const tampered = JSON.stringify(snap);
    disk.parked = tampered;
    const during = see(tab);
    expect(await tab.parking.restore()).toEqual({ status: 'failed' });
    expect(disk.parked).toBe(tampered);
    expect(see(tab)).toEqual(during);
    expect(String(tab.errors[0])).toMatch(/checksum/i);
  });

  it('the live board differs from the snapshot after adopt: key kept, error recorded', async () => {
    const { disk, tab, text } = await parkedGame();
    const adopt = tab.store.adopt;
    tab.store.adopt = (snap: GameSnapshot) => adopt({ ...snap, elapsedMs: snap.elapsedMs + 1 }); // a faulty adopt
    expect(await tab.parking.restore()).toEqual({ status: 'failed' });
    expect(disk.parked).toBe(text);
    expect(String(tab.errors[0])).toMatch(/checksum/i);
  });

});

describe('a restore that cannot finish', () => {
  it('the key cannot be deleted: reported as failed, the game itself is back', async () => {
    const { disk, tab, before, text } = await parkedGame();
    disk.faults.removeFails = true;
    expect(await tab.parking.restore()).toEqual({ status: 'failed' });
    expect(disk.parked).toBe(text);
    expect(see(tab)).toEqual(before);
  });

  it('nothing parked: restore says so and changes nothing', async () => {
    const { tab } = running();
    const before = see(tab);
    expect(await tab.parking.restore()).toEqual({ status: 'none' });
    expect(see(tab)).toEqual(before);
    expect(tab.store.held.peek()).toBe(false);
  });
});

describe('an unreadable parked key', () => {
  it('is kept by restore, and set aside (not lost) by the next park', async () => {
    const { disk, tab } = running();
    disk.parked = '{"v":1,"id":"x","play":{"marks":[0,0';
    expect(await tab.parking.restore()).toEqual({ status: 'failed' });
    expect(disk.parked).toBe('{"v":1,"id":"x","play":{"marks":[0,0');
    expect((await tab.parking.park()).ok).toBe(true);
    expect(disk.aside).toBe('{"v":1,"id":"x","play":{"marks":[0,0');
    expect(parkedOn(disk).play).toEqual(see(tab).play);
  });

  it('a good parked game is never overwritten by another park', async () => {
    const { disk, tab } = running();
    expect((await tab.parking.park()).ok).toBe(true);
    const text = disk.parked;
    playMatch(tab, MATCH, tick);
    tab.store.startPlay({ mode: 'daily', puzzle: MATCH, date: '2026-11-18' });
    expect(await tab.parking.park()).toEqual({ ok: false, reason: 'occupied' });
    expect(disk.parked).toBe(text);
  });
});

describe('the size of a snapshot', () => {
  it('worst case (9x9, 120 undo steps, 120 redo steps) is under 64 KB', () => {
    const puzzle = generate(9, 99);
    const marks = (seed: number): Mark[] => Array.from({ length: 81 }, (_, i) => ((i + seed) % 3) as Mark);
    const play = { ...createPlay(puzzle), marks: marks(0), undo: Array.from({ length: 120 }, (_, i) => marks(i)), redo: Array.from({ length: 120 }, (_, i) => marks(i + 1)), hintsUsed: 3, elapsedMs: 35_999_750, secondWindUsed: true, relaxed: true, wrongs: 999 };
    const hint = { kind: 'step' as const, cells: [...Array(81).keys()], highlight: { rows: [...Array(9).keys()], cols: [...Array(9).keys()], regions: [...Array(9).keys()], cells: [...Array(81).keys()] }, technique: 'set' as const, textKey: 'hint.set', placement: false };
    const losses = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [1000 + i, 99]));
    const state = { mode: 'campaign', level: 1500, date: null, paused: true, elapsedMs: play.elapsedMs, play, hint, losses } as unknown as GameSnapshot;
    const snap = buildSnapshot(state, { id: crypto.randomUUID(), createdAt: Date.now(), roomCode: 'ABC234', tabId: crypto.randomUUID(), nav: ['home', 'levels', 'play', 'friends', 'h2h', 'settings', 'stats'], saveMark: 'ffffffff' });
    const text = JSON.stringify(snap);
    const bytes = new TextEncoder().encode(text).length;
    expect(bytes).toBeLessThan(64 * 1024);
    expect(bytes).toBeGreaterThan(30 * 1024); // the stacks really are in it
    expect(readSnapshot(text)?.checksum).toBe(checksumOf(state));
  });
});
