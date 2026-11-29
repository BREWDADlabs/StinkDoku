import { levelPuzzle } from '../../core/levels';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { practicePuzzle } from '../../core/practice';
import { todayUTC } from '../../core/puzzle';
import { createPuzzleSource } from '../../platform/gen';
import { defaultExtras, defaultSave, defaultSettings, type SaveV2 } from '../../platform/saveTypes';
import { GameCtx } from '../context';
import { setPuzzleSource } from '../levelFlow';
import { fakeInbox } from '../live/flowKit';
import { invite } from '../live/inboxKit';
import { setInbox } from '../live/liveBoot';
import { createNav, type Nav } from '../nav';
import { createGameStore } from '../store/store';
import type { GameStore } from '../store/types';
import { HomeScreen } from './Home';

let host: HTMLElement;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setPuzzleSource(createPuzzleSource({ makeWorker: () => null }));
});
afterEach(() => {
  render(null, host);
  host.remove();
  setSharedAnimator(null);
  setPuzzleSource(null);
  setInbox(null);
});

async function mount(save: SaveV2 = defaultSave(), now = () => Date.parse('2026-11-17T20:48:00Z')): Promise<{ store: GameStore; nav: Nav }> {
  const store = createGameStore({
    persistence: { loadSave: () => save, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: defaultExtras, writeExtras: () => true },
  });
  const nav = createNav({ minimize: () => undefined });
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<GameCtx.Provider value={{ store, nav }}><HomeScreen now={now} /></GameCtx.Provider>, host));
  return { store, nav };
}

const button = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;

describe('the big Play button', () => {
  it('says Play level N for the level the player is up to (stored 12 is Level 2), and starts it on the play screen', async () => {
    const save = defaultSave();
    save.unlocked = 12;
    const { store, nav } = await mount(save);
    expect(button('Play level 2')).toBeDefined();
    await act(async () => {
      (button('Play level 2') as HTMLElement).click();
      await Promise.resolve();
    });
    expect(store.level.value).toBe(12);
    expect(store.mode.value).toBe('campaign');
    expect(nav.current.value).toBe('play');
  });

  it('an unfinished level takes the button as Resume, and opens that level with its saved time', async () => {
    const save = defaultSave();
    save.unlocked = 14;
    const puzzle = levelPuzzle(13); // the real board (a saved game on another board is not put back)
    const marks = Array.from({ length: puzzle.n * puzzle.n }, (_, i) => (i === 3 ? 1 : 0));
    save.levels['13'] = { puzzle, marks, hearts: 2, hintsUsed: 0, elapsed: 20, done: false };
    const { store, nav } = await mount(save);
    expect(button('Play level 4')).toBeUndefined();
    await act(async () => {
      (button('Resume level 3') as HTMLElement).click();
      await Promise.resolve();
    });
    expect(store.level.value).toBe(13);
    expect(store.elapsedMs.value).toBe(20_000);
    expect(store.paused.value).toBe(false);
    expect(nav.current.value).toBe('play');
  });

  it('a new player is offered the first tutorial level', async () => {
    await mount();
    expect(button('Play tutorial 1')).toBeDefined();
  });

  it('inside the tutorial Home offers to skip it; skipping opens Level 1 and the offer is gone after', async () => {
    const save = defaultSave();
    save.unlocked = 4;
    const { store, nav } = await mount(save);
    expect(button('Play tutorial 4')).toBeDefined();
    await act(async () => {
      (button('Skip the tutorial') as HTMLElement).click();
      await Promise.resolve();
    });
    expect(store.save.value.unlocked).toBe(11);
    expect(store.level.value).toBe(11);
    expect(nav.current.value).toBe('play');
  });

  it('a player past the tutorial is not offered a skip', async () => {
    const save = defaultSave();
    save.unlocked = 11;
    await mount(save);
    expect(button('Play level 1')).toBeDefined();
    expect(button('Skip the tutorial')).toBeUndefined();
  });
});

describe('offline', () => {
  it('says solo play still works when the device is offline, and nothing when online', async () => {
    const { store } = await mount();
    expect(host.textContent).not.toContain('Solo play works without a connection');
    await act(() => void (store.online.value = { reachable: false }));
    expect(host.textContent).toContain('Solo play works without a connection');
    expect(button('Play tutorial 1')).toBeDefined();
  });
});

describe('the Daily card', () => {
  it('shows the streak, the countdown to the next daily, and a Play button', async () => {
    const save = defaultSave();
    save.streak = 4;
    save.lastDaily = todayUTC();
    const { nav } = await mount(save);
    const card = host.querySelector('.daily-card') as HTMLElement;
    expect(card.textContent).toContain('4-day streak');
    expect(card.textContent).toContain('Next daily in 3h 12m');
    await act(() => (button('Play today’s daily') as HTMLElement).click());
    expect(nav.current.value).toBe('daily');
  });

  it('a streak that lapsed (last win before yesterday) shows as no streak', async () => {
    const save = defaultSave();
    save.streak = 5;
    save.lastDaily = '2000-01-01';
    await mount(save);
    expect(host.querySelector('.daily-streak')?.textContent).toBe('Start a streak today');
  });
  it('a streak of one and no streak read naturally', async () => {
    const save = defaultSave();
    save.streak = 1;
    save.lastDaily = todayUTC();
    await mount(save);
    expect(host.querySelector('.daily-streak')?.textContent).toBe('1-day streak');
    render(null, host);
    host.remove();
    await mount();
    expect(host.querySelector('.daily-streak')?.textContent).toBe('Start a streak today');
  });

  it('says so when today’s daily is done', async () => {
    const save = defaultSave();
    save.daily[todayUTC()] = { done: true, stars: 3, seconds: 80 };
    await mount(save);
    expect(host.querySelector('.daily-next')?.textContent).toContain('Done today. Nice!');
  });

  it('the countdown updates as time passes', async () => {
    vi.useFakeTimers();
    let t = Date.parse('2026-11-17T23:00:00Z');
    await mount(defaultSave(), () => t);
    expect(host.querySelector('.daily-next')?.textContent).toContain('1h 0m');
    t = Date.parse('2026-11-17T23:30:00Z');
    await act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(host.querySelector('.daily-next')?.textContent).toContain('30m');
    vi.useRealTimers();
  });
});

describe('the Daily card: practice and the race', () => {
  it('an unfinished practice game relabels the Daily button as Resume practice', async () => {
    const save = defaultSave();
    const puzzle = practicePuzzle();
    save.daily[todayUTC()] = { puzzle, marks: [1, ...Array(puzzle.n * puzzle.n - 1).fill(0)], hearts: 3, hintsUsed: 0, elapsed: 5, done: false };
    await mount(save);
    expect(button('Resume practice')).toBeDefined();
  });

  it('a Daily Race finished today counts as today’s daily done', async () => {
    const save = defaultSave();
    save.race[todayUTC()] = { done: true };
    save.raceResult = { date: todayUTC() } as never;
    await mount(save);
    expect(host.querySelector('.daily-next')?.textContent).toContain('Done today. Nice!');
  });
});

describe('the other buttons and the mascot', () => {
  it('Play a friend, Scrapbook, Dragons, Stats and Settings go to their screens', async () => {
    const { nav } = await mount();
    for (const [label, screen] of [['Play a friend', 'h2h'], ['Scrapbook', 'scrapbook'], ['Dragons', 'family'], ['Stats', 'stats'], ['Settings', 'settings']] as const) {
      nav.reset('home');
      await act(() => (button(label) as HTMLElement).click());
      expect(nav.current.value, label).toBe(screen);
    }
  });

  it('shows the wordmark as the heading and the hero picture, hidden from assistive tech; the sleeping mascot takes over when the store says so', async () => {
    const { store } = await mount();
    expect(host.querySelector('h1 .wordmark')?.getAttribute('aria-label')).toBe('StinkDoku');
    expect([...host.querySelectorAll('.mascot .hero-layer')].map((i) => i.getAttribute('src'))).toEqual(['art/ui/home/hero-green.webp', 'art/ui/home/hero-purple.webp']);
    expect([...host.querySelectorAll('.mascot .hero-layer')].every((i) => i.getAttribute('alt') === '')).toBe(true);
    await act(() => {
      store.asleep.value = true;
    });
    expect(host.querySelector('.mascot .home-hero')).toBeNull();
    expect(host.querySelector('.mascot .dragon')?.getAttribute('data-state')).toBe('sleep');
    expect(host.querySelector('.mascot .dragon img')?.getAttribute('src')).toBe('art/dragons/dragon-03-lavender-green.webp');
  });

  it('has one main heading structure: landmarks and labelled buttons', async () => {
    await mount();
    expect(host.querySelector('main[data-screen=home]')).not.toBeNull();
    expect(host.querySelector('nav[aria-label=More]')).not.toBeNull();
    for (const b of host.querySelectorAll('button')) expect((b.textContent ?? '').trim().length).toBeGreaterThan(0);
  });
});

describe('the count badge on "Play a friend"', () => {
  const NOW = Date.parse('2026-11-17T20:48:00Z');
  const open = (code: string, from: string) => invite(code, from, { expiresAt: NOW + 60_000 });
  const tile = (): HTMLButtonElement => button('Play a friend') as HTMLButtonElement;

  it('no badge without the inbox, and none when it holds no invitation', async () => {
    await mount();
    expect(tile().querySelector('.count-badge')).toBeNull();
    render(null, host);
    host.remove();
    setInbox(fakeInbox());
    await mount();
    expect(tile().querySelector('.count-badge')).toBeNull();
    expect(tile().textContent).toBe('Play a friend');
    expect(tile().hasAttribute('aria-label')).toBe(false);
  });

  it('counts the open invitations, with a label a screen reader reads', async () => {
    const box = fakeInbox();
    setInbox(box);
    box.invites.value = [open('AAA222', 'Zippy'), open('BBB333', 'Momo')];
    await mount();
    const badge = tile().querySelector('.count-badge') as HTMLElement;
    expect(badge.textContent).toBe('2');
    expect(badge.getAttribute('aria-hidden')).toBe('true'); // the number is said once, by the label
    expect(tile().getAttribute('aria-label')).toBe('Play a friend, 2 challenges waiting');
    expect(tile().textContent).toContain('Play a friend');
  });

  it('follows the inbox live: one left reads "1 challenge waiting", none takes the badge away', async () => {
    const box = fakeInbox();
    setInbox(box);
    box.invites.value = [open('AAA222', 'Zippy'), open('BBB333', 'Momo')];
    await mount();
    await act(() => box.remove('AAA222'));
    expect(tile().querySelector('.count-badge')?.textContent).toBe('1');
    expect(tile().getAttribute('aria-label')).toBe('Play a friend, 1 challenge waiting');
    await act(() => box.remove('BBB333'));
    expect(tile().querySelector('.count-badge')).toBeNull();
    expect(tile().hasAttribute('aria-label')).toBe(false);
  });

  it('an invitation that has run out is not counted', async () => {
    const box = fakeInbox();
    setInbox(box);
    box.invites.value = [open('AAA222', 'Zippy'), invite('OLD999', 'Gone', { expiresAt: NOW - 1 })];
    await mount();
    expect(tile().querySelector('.count-badge')?.textContent).toBe('1');
  });
});
