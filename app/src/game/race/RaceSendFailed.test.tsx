import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../platform/api';
import { setAccountServices } from '../accountServices';
import { generate, todayUTC } from '../../core/puzzle';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { createNav } from '../nav';
import { fakeServices } from '../settings/fakeServices';
import { createGameStore } from '../store/store';
import { raceResult, raceSendFailed, raceSending, submitRace, watchRaceResend } from './controller';
import { RaceDone } from './RaceDone';

// A send that fails says why: "when you are back online" only when the connection was the problem, and a refusal the
// server will repeat for ever offers no Retry, is not sent again by itself, and leaves the save as it was.
const PUZ = generate(6, 777);
let host: HTMLElement | null = null;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = null;
  setAccountServices(null);
  raceResult.value = null;
  raceSendFailed.value = false;
  raceSending.value = false;
});

async function failWith(error: ApiError) {
  const svc = fakeServices();
  const race = svc.race as unknown as Record<string, ReturnType<typeof vi.fn>>;
  race.today = vi.fn(async () => ({ date: todayUTC(), n: 6, regions: PUZ.regions, engine: 1, serverNow: Date.now() }));
  race.start = vi.fn(async (date: string) => ({ date, startToken: 't', startedAt: Date.now() }));
  race.submit = vi.fn(async () => Promise.reject(error));
  race.sleep = vi.fn(async () => undefined);
  setAccountServices(svc);
  let written: SaveV2 = defaultSave();
  const store = createGameStore({ persistence: { loadSave: () => written, writeSave: (s: SaveV2) => ((written = s), true), loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } });
  host = document.createElement('div');
  document.body.append(host);
  await act(async () => {
    render(<GameCtx.Provider value={{ store, nav: createNav({ minimize: () => undefined }) }}><RaceDone /></GameCtx.Provider>, host as HTMLElement);
  });
  store.startPlay({ mode: 'race', puzzle: PUZ, date: todayUTC() });
  store.setRace({ date: todayUTC(), startedAt: Date.now(), serverOffset: 0, token: 't', mistakes: 0, log: [], logOk: false });
  PUZ.solution.forEach((col, row) => store.longPress(row * 6 + col));
  await act(async () => void (await submitRace(store, svc.race)));
  return { store, svc, race, save: () => written };
}
const text = () => document.body.textContent ?? '';
const retry = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Retry');
const resendWhenBackOnline = (ctx: Awaited<ReturnType<typeof failWith>>) => {
  const before = ctx.race.submit?.mock.calls.length ?? 0;
  watchRaceResend(ctx.store, ctx.svc.race, { onOnline: (fn) => (fn(), () => undefined), onResume: () => () => undefined });
  return (ctx.race.submit?.mock.calls.length ?? 0) - before;
};

describe('a race result that could not be sent', () => {
  it('no connection: says it goes when you are back online, offers Retry and resends by itself', async () => {
    const ctx = await failWith(new ApiError('network', 'Dragons need internet for that.', 0));
    expect(text()).toContain('when you are back online');
    expect(retry()).toBeDefined();
    expect(resendWhenBackOnline(ctx)).toBeGreaterThan(0);
  });
  it('a server fault while online: never claims you are offline, offers Retry', async () => {
    await failWith(new ApiError('server_error', 'x', 500));
    expect(text()).not.toContain('back online');
    expect(text()).toContain('server tripped');
    expect(retry()).toBeDefined();
  });
  it('a refusal: says it couldn’t be counted, no Retry, no resend, the race is not marked done and no streak', async () => {
    const ctx = await failWith(new ApiError('wrong_solution', 'x', 400));
    expect(text()).not.toContain('back online');
    expect(text()).toContain('That time couldn’t be counted.');
    expect(retry()).toBeUndefined();
    expect([...document.querySelectorAll('[role=dialog] button')].map((b) => b.textContent)).toEqual(['Practice puzzle', 'Home']);
    expect(resendWhenBackOnline(ctx)).toBe(0);
    expect(ctx.save().race[todayUTC()]?.done).toBeFalsy();
    expect(ctx.save().streak).toBe(0);
  });
  it('a time refused as too fast is not called too fast, and a practice puzzle is one tap away', async () => {
    const ctx = await failWith(new ApiError('too_fast', 'x', 422));
    expect(text()).toContain('That time couldn’t be counted.');
    expect(text()).not.toMatch(/too fast/i);
    const practice = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Practice puzzle') as HTMLButtonElement;
    await act(() => practice.click());
    expect([ctx.store.mode.value, ctx.store.race.value]).toEqual(['daily', null]);
    expect(ctx.save().race[todayUTC()]?.done).toBeFalsy();
  });
  it('an old token: sends the player to Daily to resume, where a fresh one is made', async () => {
    await failWith(new ApiError('bad_token', 'x', 400));
    expect(text()).toContain('Open Daily');
    expect(retry()).toBeUndefined();
  });
});
