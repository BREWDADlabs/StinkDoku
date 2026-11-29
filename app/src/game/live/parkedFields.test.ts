import { Signal } from '@preact/signals';
import { describe, expect, it } from 'vitest';
import { generate } from '../../core/puzzle';
import type { GameStore } from '../store/types';
import { newDisk, openTab, parkedOn, playMatch } from './parkedKit';
import { createPlay, placeDragon, tapCell, undo, type Play } from '../../core/board';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { createGameStore } from '../store/store';
import { OTHER_PARKED, PLAY_FIELDS, STORE_SIGNALS, type FieldRule } from './parkedFields';

const PUZZLE = { n: 6, regions: Array<number>(36).fill(0), solution: [0, 2, 4, 1, 3, 5] };

/** A board that has been through every reducer that adds a key: a claw, an undo, and a wrong dragon in relaxed play. */
function fullPlay(): Play {
  let play: Play = { ...createPlay(PUZZLE), relaxed: true, forgiving: true };
  play = tapCell(play, 7, 1000);
  play = undo(play);
  play = placeDragon(play, 1); // wrong (row 0 has its dragon in column 0): sets `wrongs`
  return tapCell(play, 8, 2000); // leaves `lastTap` set
}

function newStore() {
  return createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
}

function checkRules(rules: Record<string, FieldRule>): void {
  for (const [key, rule] of Object.entries(rules)) {
    expect(['parked', 'derived'], key).toContain(rule.kind);
    const text = rule.kind === 'parked' ? rule.at : rule.reason;
    expect(text.trim().length, `${key} needs ${rule.kind === 'parked' ? 'a place in the snapshot' : 'a reason'}`).toBeGreaterThan(0);
    if (rule.kind === 'derived') expect(text.length, `${key}: say why in a sentence`).toBeGreaterThan(20);
  }
}

describe('parked-game field inventory', () => {
  it('lists every key of a real Play, and nothing that is not one', () => {
    const play = fullPlay();
    expect(play.wrongs).toBe(1);
    expect(play.lastTap).not.toBeNull();
    expect(Object.keys(PLAY_FIELDS).sort()).toEqual(Object.keys(play).sort());
    // A brand-new board has no key the inventory does not know either.
    for (const key of Object.keys(createPlay(PUZZLE))) expect(PLAY_FIELDS, key).toHaveProperty(key);
  });

  it('lists every signal of a real store, and nothing that is not one', () => {
    const store = newStore();
    const signals = Object.entries(store).filter(([, value]) => value instanceof Signal).map(([key]) => key);
    expect(signals.length).toBeGreaterThan(0);
    expect(Object.keys(STORE_SIGNALS).sort()).toEqual(signals.sort());
    store.dispose();
  });

  it('marks every field parked (with its place) or derived (with a reason)', () => {
    checkRules(PLAY_FIELDS);
    checkRules(STORE_SIGNALS);
    checkRules(OTHER_PARKED);
  });

  it('parks the whole board except the double-tap window, and the game position signals', () => {
    const notParked = Object.entries(PLAY_FIELDS).filter(([, rule]) => rule.kind !== 'parked').map(([key]) => key);
    expect(notParked).toEqual(['lastTap']);
    const parkedSignals = Object.entries(STORE_SIGNALS).filter(([, rule]) => rule.kind === 'parked').map(([key]) => key);
    expect(parkedSignals.sort()).toEqual(['date', 'elapsedMs', 'hint', 'level', 'mode', 'paused', 'play']);
    expect(Object.values(OTHER_PARKED).every((rule) => rule.kind === 'parked')).toBe(true);
  });
});

// The lists above are checked against what park and restore really do, so a wrong entry fails here.
const SOLO = generate(6, 77);
const MATCH = generate(6, 4242);

async function parkedGame() {
  const disk = newDisk();
  const tab = openTab(disk);
  tab.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 12 });
  tab.store.tap(4);
  tab.store.showHint();
  tab.store.pause();
  expect((await tab.parking.park()).ok).toBe(true);
  return { disk, tab };
}

const parkedKeys = (rules: Record<string, FieldRule>): string[] => Object.entries(rules).filter(([, rule]) => rule.kind === 'parked').map(([key]) => key);

describe('the inventory against a real park and restore', () => {
  it('every field marked parked is in the snapshot, and the one Play field that is not is null there', async () => {
    const { disk } = await parkedGame();
    const snap = parkedOn(disk) as unknown as Record<string, unknown>;
    for (const key of [...parkedKeys(STORE_SIGNALS), ...parkedKeys(OTHER_PARKED)]) expect(snap, key).toHaveProperty(key);
    const play = snap.play as Record<string, unknown>;
    for (const key of parkedKeys(PLAY_FIELDS)) if (key !== 'relaxed' && key !== 'forgiving' && key !== 'wrongs') expect(play, key).toHaveProperty(key);
    expect(play.lastTap).toBeNull();
    expect(snap.hint).not.toBeNull();
    expect(snap.paused).toBe(true);
  });

  it('every signal marked parked comes back after a match changed it', async () => {
    const { tab } = await parkedGame();
    const keys = parkedKeys(STORE_SIGNALS) as (keyof typeof STORE_SIGNALS)[];
    const play = tab.store.play.peek();
    tab.store.patchPlay((p) => ({ ...p, lastTap: null })); // the one Play field that is not parked
    expect(play?.lastTap).not.toBeNull();
    const before = Object.fromEntries(keys.map((key) => [key, JSON.stringify(tab.store[key].peek())]));
    playMatch(tab, MATCH, () => undefined);
    tab.store.elapsedMs.value += 7777;
    const changed = keys.filter((key) => JSON.stringify(tab.store[key].peek()) !== before[key]);
    expect(changed.sort()).toEqual([...keys].sort()); // the match really changed each of them
    expect((await tab.parking.restore()).status).toBe('restored');
    for (const key of keys) expect(JSON.stringify(tab.store[key].peek()), key).toBe(before[key]);
  });

  it('win and race are not in the snapshot because park refuses while either is set', async () => {
    const refusal = async (prepare: (store: GameStore) => void): Promise<unknown> => {
      const disk = newDisk();
      const tab = openTab(disk);
      tab.store.startPlay({ mode: 'campaign', puzzle: SOLO, level: 1 });
      prepare(tab.store);
      const result = await tab.parking.park();
      expect(disk.parked).toBeNull();
      return result;
    };
    expect(await refusal((store) => SOLO.solution.forEach((col, row) => store.longPress(row * SOLO.n + col)))).toEqual({ ok: false, reason: 'finished' });
    expect(await refusal((store) => store.setRace({ date: '2026-11-18', startedAt: 0, serverOffset: 0, token: null, mistakes: 0, log: [], logOk: true }))).toEqual({ ok: false, reason: 'timed' });
    expect(STORE_SIGNALS.win.kind).toBe('derived');
    expect(STORE_SIGNALS.race.kind).toBe('derived');
  });

  it('the derived signals a restore must reset are reset: no win, no race, and held only while the cover is up', async () => {
    const { tab } = await parkedGame();
    playMatch(tab, MATCH, () => undefined);
    await tab.parking.restore();
    expect(tab.store.win.peek()).toBeNull();
    expect(tab.store.race.peek()).toBeNull();
    expect(tab.store.held.peek()).toBe(true);
    tab.store.hold(false);
    expect(tab.store.held.peek()).toBe(false);
  });
});
