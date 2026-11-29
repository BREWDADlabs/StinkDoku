// A restore that is interrupted: a crash is injected after each of the five steps (adopt, verify, flush, nav,
// delete). Running restore again, in the same session or after a relaunch, must end in the same final state.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { levelPuzzle } from '../../core/levels';
import { generate } from '../../core/puzzle';
import { launchGame } from '../boot';
import { openTab, playMatch, runningGame, see, type Disk, type Seen, type Tab } from './parkedKit';
import { RESTORE_STEPS, type RestoreStep } from './parked';
import { startCampaign } from '../levelFlow';

const SOLO = levelPuzzle(12);
const MATCH = generate(6, 4242);
const tick = (ms: number): void => void vi.advanceTimersByTime(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

/** A parked game with a match played over it, in a tab whose restore crashes after `step`. */
async function crashAfter(step: RestoreStep): Promise<{ disk: Disk; before: Seen; tab: Tab }> {
  const first = runningGame(SOLO, tick);
  const before = see(first.tab);
  expect((await first.tab.parking.park()).ok).toBe(true);
  first.tab.store.dispose();
  first.tab.parking.dispose();
  let armed = true; // the crash happens once
  const tab = openTab(first.disk, {
    afterStep(done) {
      if (done !== step || !armed) return;
      armed = false;
      throw new Error(`crash after ${step}`);
    },
  });
  playMatch(tab, MATCH, tick);
  return { disk: first.disk, before, tab };
}

describe('a crash after each restore step', () => {
  it('names the five steps in order', () => {
    expect(RESTORE_STEPS).toEqual(['adopt', 'verify', 'flush', 'nav', 'delete']);
  });

  it.each(RESTORE_STEPS.slice(0, 4))('after "%s": the key is kept, and a relaunch ends in the parked state', async (step) => {
    const { disk, before, tab } = await crashAfter(step);
    const text = disk.parked;
    expect(await tab.parking.restore()).toEqual({ status: 'failed' });
    expect(String(tab.errors[0])).toContain(`crash after ${step}`);
    expect(disk.parked, 'still recoverable').toBe(text);
    tab.store.dispose();
    tab.parking.dispose();
    // The app is opened again: the boot path finds the key and restores it.
    const again = openTab(disk);
    expect(await launchGame(again.store, again.nav, again.parking)).toEqual({ kind: 'parked' });
    expect(see(again)).toEqual(before);
    expect(again.store.held.peek()).toBe(true);
    expect(disk.parked).toBeNull();
    expect(again.errors).toEqual([]);
  });

  it.each(RESTORE_STEPS)('after "%s": running restore again in the same session ends in the parked state', async (step) => {
    const { disk, before, tab } = await crashAfter(step);
    await tab.parking.restore();
    const second = await tab.parking.restore();
    expect(second.status).toBe(step === 'delete' ? 'none' : 'restored');
    expect(see(tab)).toEqual(before);
    expect(tab.store.held.peek()).toBe(true);
    expect(disk.parked).toBeNull();
    // And once more: nothing left to do, nothing changes.
    expect(await tab.parking.restore()).toEqual({ status: 'none' });
    expect(see(tab)).toEqual(before);
  });

});

describe('after the last step', () => {
  it('after "delete" and a relaunch: the key is gone and the normal save holds the restored board', async () => {
    const { disk, before, tab } = await crashAfter('delete');
    await tab.parking.restore();
    expect(disk.parked).toBeNull();
    expect(see(tab)).toEqual(before); // the game was fully back before the crash
    tab.store.dispose();
    tab.parking.dispose();
    // From here it is an ordinary relaunch with no parked key: the game resumes from the normal save,
    // which keeps the board, puffs, hints and whole seconds (and, as always, not the undo stack).
    const again = openTab(disk);
    expect(await launchGame(again.store, again.nav, again.parking)).toEqual({ kind: 'resume', mode: 'campaign', level: 12 });
    await startCampaign(again.store, 12); // what Home's Resume button does
    const now = see(again);
    expect(now.play?.marks).toEqual(before.play?.marks);
    expect(now.play?.puffs).toBe(before.play?.puffs);
    expect(now.play?.hintsUsed).toBe(before.play?.hintsUsed);
    expect(now.elapsedMs).toBe(Math.floor(before.elapsedMs / 1000) * 1000);
    expect(now.level).toBe(12);
  });

  it('restoring the same snapshot twice gives the same state (adopt is idempotent)', async () => {
    const first = runningGame(SOLO, tick);
    await first.tab.parking.park();
    const text = first.disk.parked as string;
    playMatch(first.tab, MATCH, tick);
    await first.tab.parking.restore();
    const once = see(first.tab);
    first.disk.parked = text; // the same snapshot again, as if the delete had never happened
    tick(5000);
    expect((await first.tab.parking.restore()).status).toBe('restored');
    expect(see(first.tab)).toEqual(once);
  });
});
