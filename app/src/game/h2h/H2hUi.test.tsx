import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { toastMessage } from '../../brand/ui';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { setAccountServices, type AccountServices } from '../accountServices';
import { GameCtx } from '../context';
import { createNav, type Nav } from '../nav';
import { H2hScreen } from '../screens/H2h';
import { fakeServices } from '../settings/fakeServices';
import { createGameStore } from '../store/store';
import { H2hPlay } from './H2hPlay';
import { h2hState, idleState } from './session';

let host: HTMLElement;
let svc: AccountServices;
let nav: Nav;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  svc = fakeServices();
  setAccountServices(svc);
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setAccountServices(null);
  h2hState.value = idleState();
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
const press = (label: string): Promise<void> => act(() => ([...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement).click());
const phase = (patch: Partial<ReturnType<typeof idleState>>): Promise<void> => act(() => void (h2hState.value = { ...idleState(), ...patch }));

/** A player who has been playing a while: an existing save keeps the 9x9 rooms it always opened on. */
const PLAYED: SaveV2 = { ...defaultSave(), unlocked: 12 };

describe('the room size picker', () => {
  it('offers 6x6 to 9x9 with 9x9 chosen (an existing save), and creates the room with the chosen size', async () => {
    await mount(() => <H2hScreen />, PLAYED);
    const radios = [...document.querySelectorAll('[role=radio]')] as HTMLElement[];
    expect(radios.map((r) => r.textContent)).toEqual(['6×6', '7×7', '8×8', '9×9']);
    expect(radios.find((r) => r.getAttribute('aria-checked') === 'true')?.textContent).toBe('9×9');
    await act(() => radios[1]?.click());
    await press('Create a room');
    expect(svc.h2h.create).toHaveBeenCalledWith(7);
  });
  it('creates a 9x9 room when the size was left alone (an existing save)', async () => {
    await mount(() => <H2hScreen />, PLAYED);
    await press('Create a room');
    expect(svc.h2h.create).toHaveBeenCalledWith(9);
  });
});

describe('the countdown before a match', () => {
  it('counts 3, 2, 1 and stays on 1 until the server opens the board', async () => {
    vi.useFakeTimers();
    try {
      await mount(() => <H2hScreen />);
      await phase({ phase: 'countdown' });
      const shown = (): string | null | undefined => document.querySelector('[role=timer]')?.textContent;
      const seen = [shown()];
      for (let i = 0; i < 4; i++) {
        await act(() => void vi.advanceTimersByTime(1000));
        seen.push(shown());
      }
      expect(seen).toEqual(['3', '2', '1', '1', '1']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the countdown before a rematch', () => {
  it('is shown over the finished board', async () => {
    const store = await mount(() => <H2hPlay />);
    await act(() => store.startPlay({ mode: 'h2h', puzzle: { n: 4, regions: [1, 1, 0, 2, 1, 0, 0, 2, 1, 3, 0, 2, 3, 3, 2, 2], solution: [2, 0, 3, 1] } }));
    await phase({ phase: 'countdown' });
    expect(document.querySelector('[role=dialog]')?.textContent).toContain('Get ready!');
    expect(document.querySelector('[role=timer]')?.textContent).toBe('3');
    await phase({ phase: 'playing' });
    expect(document.querySelector('[role=dialog]')).toBeNull();
  });
});

describe('the lobby while the host is alone', () => {
  it('keeps the room code, a note and the Share code button (the code flashed up and then vanished)', async () => {
    await mount(() => <H2hScreen />);
    await phase({ phase: 'lobby', roomCode: 'ABC234', slot: 1, players: [{ slot: 1, nickname: 'Me', ready: false }] });
    expect(document.body.textContent).toContain('ABC234');
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Share code')).toBe(true);
    const art = document.querySelector('img.ui-art-waiting');
    expect(art?.getAttribute('src')).toBe('art/ui/waiting.webp');
    expect(art?.getAttribute('alt')).toBe('');
    await phase({ phase: 'lobby', roomCode: 'ABC234', slot: 1, players: [{ slot: 1, nickname: 'Me', ready: false }, { slot: 2, nickname: 'Pal', ready: false }] });
    expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'Share code')).toBe(false);
    expect(document.querySelector('img.ui-art-waiting')).toBeNull(); // the friend is here: nobody is waiting
  });
});

describe('Play a friend screen', () => {
  it('the menu creates a room, joins by code and starts a quick match', async () => {
    await mount(() => <H2hScreen />);
    await press('Create a room');
    expect(svc.h2h.create).toHaveBeenCalled();
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Room code"]') as HTMLInputElement;
    await act(() => {
      input.value = 'abc-234';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('Join with code');
    expect(svc.h2h.join).toHaveBeenCalledWith('ABC234');
    await press('Quick match');
    expect(svc.h2h.quick).toHaveBeenCalled();
  });
  it('shows the room code while waiting, the lobby with a Ready button, and the countdown', async () => {
    await mount(() => <H2hScreen />);
    await phase({ phase: 'waiting', roomCode: 'ABC234', challenged: 'Zippy' });
    expect(host.textContent).toContain('ABC234');
    expect(host.textContent).toContain('Waiting for Zippy…');
    await phase({ phase: 'lobby', roomCode: 'ABC234', slot: 1, players: [{ slot: 1, nickname: 'Me', ready: false }] });
    expect(host.textContent).toContain('ABC234');
    await press('I’m ready');
    expect(svc.h2h.ready).toHaveBeenCalled();
    await phase({ phase: 'countdown' });
    expect(host.textContent).toContain('Get ready!');
  });
  it('Cancel leaves quietly; offline it says so instead of showing the menu', async () => {
    await mount(() => <H2hScreen />);
    await phase({ phase: 'searching' });
    expect(host.textContent).toContain('Finding a dragon…');
    await press('Cancel');
    expect(svc.h2h.leave).toHaveBeenCalledWith(true);
    await phase({});
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    await act(() => render(<GameCtx.Provider value={{ store: createGameStore({ persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true } }), nav }}><H2hScreen /></GameCtx.Provider>, host));
    expect(host.textContent).toContain('Dragons need internet to play a friend.');
  });
  it('goes to the play screen when the match starts', async () => {
    await mount(() => <H2hScreen />);
    nav.push('h2h');
    await phase({ phase: 'playing' });
    expect(nav.current.value).toBe('play');
  });
});

describe('the lobby Ready button', () => {
  it('after the tap the Ready button reads "Ready! Waiting…" and is disabled until the lobby changes', async () => {
    const me = (ready: boolean) => ({ phase: 'lobby' as const, roomCode: 'ABC234', slot: 1, players: [{ slot: 1, nickname: 'Me', ready }, { slot: 2, nickname: 'Zippy', ready: false }] });
    const button = () => [...host.querySelectorAll('button')].find((b) => /ready/i.test(b.textContent ?? '')) as HTMLButtonElement;
    await mount(() => <H2hScreen />);
    await phase(me(false));
    expect(button().textContent?.trim()).toBe('I’m ready');
    expect(button().disabled).toBe(false);
    await press('I’m ready');
    expect(svc.h2h.ready).toHaveBeenCalledTimes(1);
    expect(button().textContent?.trim()).toBe('Ready! Waiting…');
    expect(button().disabled).toBe(true);
    await act(() => button().click()); // a second tap does nothing
    expect(svc.h2h.ready).toHaveBeenCalledTimes(1);
    await phase(me(true)); // the room confirms: still waiting
    expect(button().textContent?.trim()).toBe('Ready! Waiting…');
    expect(button().disabled).toBe(true);
    await phase(me(false)); // the room cleared it (a new round): the button is live again
    expect(button().textContent?.trim()).toBe('I’m ready');
    expect(button().disabled).toBe(false);
  });
  it('a player the room already has as ready sees the waiting button; a tap that could not be sent leaves it live', async () => {
    const button = () => [...host.querySelectorAll('button')].find((b) => /ready/i.test(b.textContent ?? '')) as HTMLButtonElement;
    await mount(() => <H2hScreen />);
    await phase({ phase: 'lobby', roomCode: 'ABC234', slot: 1, players: [{ slot: 1, nickname: 'Me', ready: true }] });
    expect(button().textContent?.trim()).toBe('Ready! Waiting…');
    expect(button().disabled).toBe(true);
    await phase({ phase: 'lobby', roomCode: 'ABC234', slot: 1, players: [{ slot: 1, nickname: 'Me', ready: false }] });
    vi.mocked(svc.h2h.ready).mockReturnValueOnce(false);
    await press('I’m ready');
    expect(svc.h2h.ready).toHaveBeenCalledTimes(1);
    expect(button().textContent?.trim()).toBe('I’m ready');
    expect(button().disabled).toBe(false);
  });
});

describe('the match bar and result', () => {
  const live = async () => {
    const store = await mount(() => <H2hPlay />);
    store.startPlay({ mode: 'h2h', puzzle: { n: 6, regions: Array(36).fill(0), solution: [0, 2, 4, 1, 3, 5] }, date: '2026-11-17' });
    await phase({ phase: 'playing', slot: 1, opponent: { name: 'Zippy', dragons: 2, hearts: 2, connected: true } });
    return store;
  };
  it('shows the opponent with their dragons and puffs, and Forfeit asks first', async () => {
    await live();
    expect(host.textContent).toContain('Zippy');
    expect(host.textContent).toContain('2 of 6 dragons');
    expect(host.querySelector('[aria-label="2 puffs of puff power remain"]')).not.toBeNull();
    await press('Forfeit');
    expect(document.body.textContent).toContain('You’ll lose this match');
    await press('Keep playing');
    expect(svc.h2h.forfeit).not.toHaveBeenCalled();
    await press('Forfeit');
    await act(() => ([...document.querySelectorAll('.sheet button, [role=dialog] button')].find((b) => b.textContent === 'Forfeit') as HTMLButtonElement).click());
    expect(svc.h2h.forfeit).toHaveBeenCalled();
  });
  it('the result says who won and why, with Rematch and Leave', async () => {
    await live();
    await phase({ phase: 'over', slot: 1, opponent: { name: 'Zippy', dragons: 2, hearts: 0, connected: true }, result: { won: true, lost: false, draw: false, reason: 'Your opponent ran out of puff' } });
    expect(document.body.textContent).toContain('You win!');
    expect(document.body.textContent).toContain('Your opponent ran out of puff');
    await press('Rematch');
    expect(svc.h2h.rematch).toHaveBeenCalled();
    await press('Leave');
    expect(svc.h2h.leave).toHaveBeenCalledWith(true);
    expect(nav.current.value).toBe('home');
  });
  it('shows nothing outside a match', async () => {
    await mount(() => <H2hPlay />);
    expect(host.textContent).toBe('');
    expect(toastMessage.value).toBe('');
  });
});
