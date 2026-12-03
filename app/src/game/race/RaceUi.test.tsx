import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { toastMessage } from '../../brand/ui';
import { generate, todayUTC } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { setAccountServices, type AccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { createNav, type Nav } from '../nav';
import { fakeServices } from '../settings/fakeServices';
import { createGameStore } from '../store/store';
import { raceResult, raceSendFailed, raceSending, submitRace } from './controller';
import { RaceCard } from './RaceCard';
import { RaceDone } from './RaceDone';

const PUZ = generate(6, 777);
let host: HTMLElement;
let svc: AccountServices;
let nav: Nav;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  svc = fakeServices();
  const race = svc.race as unknown as Record<string, ReturnType<typeof vi.fn>>;
  race.today = vi.fn(async () => ({ date: todayUTC(), n: 6, regions: PUZ.regions, engine: 1, serverNow: Date.now() }));
  race.start = vi.fn(async (date: string) => ({ date, startToken: 't', startedAt: Date.now() }));
  setAccountServices(svc);
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
  raceResult.value = null;
  raceSendFailed.value = false;
  raceSending.value = false;
  vi.unstubAllGlobals();
});

async function mount(ui: () => preact.JSX.Element, save: SaveV2 = defaultSave()) {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  nav = createNav({ minimize: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav }}>{ui()}</GameCtx.Provider>, host);
  });
  return store;
}
const settle = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const press = (label: string): Promise<void> => act(() => ([...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement).click());

describe('race card', () => {
  it('Start asks "Ready to race?", then starts the clock and opens the board', async () => {
    const store = await mount(() => <RaceCard />);
    await press('Start Daily Race');
    await settle();
    expect(document.body.textContent).toContain('Ready to race?');
    expect(document.body.textContent).toContain('adds 10s');
    await press('I’m ready');
    await settle();
    expect(store.mode.value).toBe('race');
    expect(nav.current.value).toBe('play');
    store.dispose();
  });
  it('offers Resume for a race already started today, and says when it cannot', async () => {
    const save = defaultSave();
    save.race[todayUTC()] = { startedAt: 1, serverOffset: 0, marks: [], hearts: 3, hintsUsed: 0, mistakes: 0, done: false };
    await mount(() => <RaceCard />, save);
    expect(document.body.textContent).toContain('Resume today’s race');
    expect(document.body.textContent).not.toContain('Start Daily Race');
  });
  it('after the race it shows the result and a leaderboard button', async () => {
    const save = defaultSave();
    save.raceResult = { date: todayUTC(), elapsedMs: 61000, penaltyMs: 5000, adjustedMs: 66000, rank: 3, total: 40, streak: 2, flagged: false };
    save.race[todayUTC()] = { done: true };
    await mount(() => <RaceCard />, save);
    expect(document.body.textContent).toContain('Rank #3 of 40 today.');
    expect(document.body.textContent).toContain('1:06');
    await press('View leaderboard');
    await settle();
    expect(svc.race.leaderboard).toHaveBeenCalledWith(todayUTC(), 'global');
    expect(document.body.textContent).toContain('Zippy Emberpuff 12');
    expect(document.querySelector('.lb-row.me')?.textContent).toContain('Me Dragon');
  });
  it('Friends scope asks for the friends board; yesterday asks for the day before', async () => {
    const save = defaultSave();
    save.raceResult = { date: todayUTC(), elapsedMs: 1000, penaltyMs: 0, adjustedMs: 1000, rank: 1, total: 1, streak: 1, flagged: false };
    await mount(() => <RaceCard />, save);
    await press('View leaderboard');
    await settle();
    await press('Friends');
    await settle();
    expect(svc.race.leaderboard).toHaveBeenLastCalledWith(todayUTC(), 'friends');
    await press('Yesterday');
    await settle();
    expect((svc.race.leaderboard as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]).not.toBe(todayUTC());
  });
  it('offline it says so and starts nothing', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    await mount(() => <RaceCard />);
    await press('Start Daily Race');
    expect(toastMessage.value).toBe('Dragons need internet for the race.');
    expect(document.body.textContent).not.toContain('Ready to race?');
  });
});

describe('race result on the play screen', () => {
  it('is hidden until the result arrives, then shows it with a way back to Daily', async () => {
    const store = await mount(() => <RaceDone />);
    expect(document.body.textContent).not.toContain('Race complete!');
    store.startPlay({ mode: 'race', puzzle: PUZ, date: todayUTC() });
    raceResult.value = { date: todayUTC(), elapsedMs: 61000, penaltyMs: 0, adjustedMs: 61000, rank: 1, total: 5, streak: 3, flagged: false };
    await settle();
    expect(document.body.textContent).toContain('Race complete!');
    expect(document.body.textContent).toContain('Rank #1 of 5 today.');
    await press('Back to daily');
    expect(nav.current.value).toBe('daily');
    store.dispose();
  });
  it('has a Home button that goes straight to Home', async () => {
    const store = await mount(() => <RaceDone />);
    store.startPlay({ mode: 'race', puzzle: PUZ, date: todayUTC() });
    raceResult.value = { date: todayUTC(), elapsedMs: 61000, penaltyMs: 0, adjustedMs: 61000, rank: 2, total: 5, streak: 1, flagged: false };
    await settle();
    await press('Home');
    expect(nav.current.value).toBe('home');
    store.dispose();
  });
  it('a flagged result says it is under review', async () => {
    const store = await mount(() => <RaceDone />);
    store.startPlay({ mode: 'race', puzzle: PUZ, date: todayUTC() });
    raceResult.value = { date: todayUTC(), elapsedMs: 1000, penaltyMs: 0, adjustedMs: 1000, rank: 9, total: 9, streak: 1, flagged: true };
    await settle();
    expect(document.body.textContent).toContain('Your time is under review.');
    store.dispose();
  });
  it('when the result cannot be sent it says so, and Retry sends it again', async () => {
    const race = svc.race as unknown as Record<string, ReturnType<typeof vi.fn>>;
    race.submit = vi.fn(async () => Promise.reject({ code: 'network' }));
    race.sleep = vi.fn(async () => undefined);
    const store = await mount(() => <RaceDone />);
    store.startPlay({ mode: 'race', puzzle: PUZ, date: todayUTC() });
    store.setRace({ date: todayUTC(), startedAt: Date.now(), serverOffset: 0, token: 't', mistakes: 0, log: [], logOk: false });
    PUZ.solution.forEach((col, row) => store.longPress(row * 6 + col));
    await act(async () => void (await submitRace(store, svc.race)));
    expect(raceSendFailed.value).toBe(true);
    expect(document.body.textContent).toContain('Could not send your result.');
    race.submit = vi.fn(async () => ({ accepted: true, elapsedMs: 61000, penaltyMs: 0, adjustedMs: 61000, rank: 4, total: 9, streak: 1, bestStreak: 1, flagged: false }));
    await press('Retry');
    await settle();
    expect(race.submit).toHaveBeenCalledOnce();
    expect(document.body.textContent).not.toContain('Could not send your result.');
    expect(document.body.textContent).toContain('Rank #4 of 9 today.');
    store.dispose();
  });
});

/** A Back press, with the screen updating after it (a sheet it closed is gone before the next tap). */
let backed = false;
const back = (): Promise<boolean> => act(async () => { backed = nav.back(); }).then(() => backed);
/** The race result lives on the board screen only, as in the app. */
const OnBoard = (): preact.JSX.Element | null => (nav.current.value === 'play' ? <RaceDone /> : null);
/** The stack a player really has: Home, then Daily from its card, then the board of the race. */
const arrive = (): void => {
  nav.push('daily');
  nav.push('play');
};

describe('leaving the Daily screen: Back after a finished race', () => {
  it('after a finished race, Back to daily leaves Home underneath, so Back goes on to Home', async () => {
    const store = await mount(() => <OnBoard />);
    arrive();
    store.startPlay({ mode: 'race', puzzle: PUZ, date: todayUTC() });
    raceResult.value = { date: todayUTC(), elapsedMs: 61000, penaltyMs: 0, adjustedMs: 61000, rank: 1, total: 5, streak: 3, flagged: false };
    await settle();
    await press('Back to daily');
    expect(nav.current.value).toBe('daily');
    expect(nav.stack.value).toEqual(['home', 'daily']); // it was ['daily']: Back had nowhere to go, and did nothing (iOS, web) or left the app (Android)
    expect(await back()).toBe(true);
    expect(nav.current.value).toBe('home');
    store.dispose();
  });
});

describe('leaving the Daily screen: a slow answer never brings the board back', () => {
  it('a race start that answers after the player has gone Back does not bring the board over Home', async () => {
    let answer: (start: { date: string; startToken: string; startedAt: number }) => void = () => undefined;
    (svc.race as unknown as Record<string, ReturnType<typeof vi.fn>>).start = vi.fn(() => new Promise((resolve) => (answer = resolve as typeof answer)));
    const store = await mount(() => <RaceCard />);
    nav.push('daily');
    await press('Start Daily Race');
    await settle();
    await press('I’m ready'); // the start is on its way
    expect(await back()).toBe(true); // the first Back closes the Ready sheet
    expect(await back()).toBe(true); // the second goes Home
    expect(nav.current.value).toBe('home');
    answer({ date: todayUTC(), startToken: 't', startedAt: Date.now() }); // the slow answer arrives now
    await settle();
    expect(nav.current.value).toBe('home');
    expect(toastMessage.value).not.toBe('Go!'); // no "Go!" over Home either
    store.dispose();
  });
  it('a resume that answers after the player has gone Back does not bring the board over Home', async () => {
    const save = defaultSave();
    save.race[todayUTC()] = { startedAt: 1, serverOffset: 0, marks: [], hearts: 3, hintsUsed: 0, mistakes: 0, done: false };
    let answer: (board: unknown) => void = () => undefined;
    (svc.race as unknown as Record<string, ReturnType<typeof vi.fn>>).today = vi.fn(() => new Promise((resolve) => (answer = resolve)));
    const store = await mount(() => <RaceCard />, save);
    nav.push('daily');
    await press('Resume today’s race');
    expect(await back()).toBe(true);
    expect(nav.current.value).toBe('home');
    answer({ date: todayUTC(), n: 6, regions: PUZ.regions, engine: 1, serverNow: Date.now() });
    await settle();
    expect(nav.current.value).toBe('home');
    store.dispose();
  });
  it('a start that answers while the player is still on Daily opens the board, as before', async () => {
    const store = await mount(() => <RaceCard />);
    nav.push('daily');
    await press('Start Daily Race');
    await settle();
    await press('I’m ready');
    await settle();
    expect(nav.current.value).toBe('play');
    store.dispose();
  });
});
