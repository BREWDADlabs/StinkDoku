// The pop-up for a friend's challenge, in each mode. It is mounted once in the app shell.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { generate } from '../../core/puzzle';
import { App } from '../App';
import { h2hState, idleState } from '../h2h/session';
import { MATCH, seat } from '../h2h/sessionKit';
import { flowBench, type FlowBench } from './flowKit';
import { invite } from './inboxKit';
import { InviteSheet } from './InviteSheet';
import { setInviteFlow } from './liveBoot';
import { runningGame, see } from './parkedKit';

const SOLO = generate(6, 77);
let host: HTMLElement;

afterEach(() => {
  render(null, host);
  host.remove();
  setInviteFlow(null);
  h2hState.value = idleState();
});

async function mount(b: FlowBench): Promise<void> {
  setInviteFlow(b.flow);
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(<InviteSheet />, host));
}
const arrive = (b: FlowBench, ...invites: ReturnType<typeof invite>[]): Promise<void> => act(() => void (b.inbox.invites.value = invites));
const dialog = (): HTMLElement | null => document.querySelector('[role=dialog]');
const flush = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
async function press(label: string): Promise<void> {
  await act(() => ([...document.querySelectorAll('[role=dialog] button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement).click());
  await flush();
}
const solo = (): FlowBench => flowBench(runningGame(SOLO, () => undefined));

describe('the invitation sheet in a pausable solo game', () => {
  it('campaign: "{name} wants to race you!" with Join and Not now, and shown is sent once', async () => {
    const b = solo();
    await mount(b);
    expect(dialog()).toBeNull();
    await arrive(b, invite('ABC234', 'Zippy'));
    expect(dialog()?.textContent).toContain('Zippy wants to race you!');
    expect([...(dialog() as HTMLElement).querySelectorAll('button')].map((x) => x.textContent?.trim())).toEqual(['Join', 'Not now']);
    expect(b.tab.store.held.value).toBe(true);
    await act(() => render(<InviteSheet />, host)); // drawn again: still one shown
    expect(b.log).toEqual(['shown ABC234']);
  });

  it('Not now declines and the game is exactly as it was', async () => {
    const b = solo();
    const before = see(b.tab);
    await mount(b);
    await arrive(b, invite('ABC234'));
    await press('Not now');
    expect(b.log).toEqual(['shown ABC234', 'decline ABC234']);
    expect(dialog()).toBeNull();
    expect(see(b.tab)).toEqual(before);
    expect(b.tab.store.held.value).toBe(false);
  });

  it('closing the sheet with Escape is Not now', async () => {
    const b = solo();
    await mount(b);
    await arrive(b, invite('ABC234'));
    await act(() => void (dialog() as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await flush();
    expect(b.log).toEqual(['shown ABC234', 'decline ABC234']);
  });

  it('Join parks, accepts and goes to the match screens', async () => {
    const b = solo();
    await mount(b);
    await arrive(b, invite('ABC234'));
    await press('Join');
    expect(b.log).toEqual(['shown ABC234', 'park', 'accept ABC234']);
    expect(dialog()).toBeNull();
    expect(b.tab.nav.current.value).toBe('h2h');
  });

  it('daily practice: the same sheet', async () => {
    const b = flowBench();
    b.tab.store.startPlay({ mode: 'daily', puzzle: SOLO, date: '2026-11-18' });
    b.tab.nav.push('play');
    await mount(b);
    await arrive(b, invite('ABC234', 'Momo'));
    expect(dialog()?.textContent).toContain('Momo wants to race you!');
    expect(b.tab.store.held.value).toBe(true);
    expect(b.log).toEqual(['shown ABC234']);
  });
});

describe('the invitation sheet elsewhere', () => {
  it('on a screen that is not a board it opens too', async () => {
    const b = flowBench();
    b.tab.nav.push('settings');
    await mount(b);
    await arrive(b, invite('ABC234'));
    expect(dialog()?.textContent).toContain('Zippy wants to race you!');
    expect(b.log).toEqual(['shown ABC234']);
  });

  it('in a Daily Race there is no sheet and shown is never sent', async () => {
    const b = flowBench();
    b.tab.store.startPlay({ mode: 'race', puzzle: SOLO, date: '2026-11-18' });
    b.tab.store.setRace({ date: '2026-11-18', startedAt: Date.now(), serverOffset: 0, token: 'tok', mistakes: 0, log: [], logOk: true });
    await mount(b);
    await arrive(b, invite('ABC234'));
    expect(dialog()).toBeNull();
    expect(b.log).toEqual(['defer ABC234']);
    b.tab.store.dispose();
  });

  it('in a match countdown and in play there is no sheet', async () => {
    const b = flowBench();
    await b.session.join('ABC234');
    b.room().serve({ type: 'welcome', you: { slot: 1 }, players: [seat(1, 'Me'), seat(2, 'Zippy')] });
    b.room().serve({ type: 'countdown', n: 6, regions: MATCH.regions });
    await mount(b);
    await arrive(b, invite('DEF567', 'Momo'));
    expect(dialog()).toBeNull();
    await act(() => b.room().serve({ type: 'start', startedAt: 1 }));
    expect(dialog()).toBeNull();
    expect(b.log).toEqual(['defer DEF567']);
    b.tab.store.dispose();
  });

  it('is mounted once in the app shell', async () => {
    const b = flowBench();
    setInviteFlow(b.flow);
    host = document.createElement('div');
    document.body.append(host);
    await act(() => render(<App store={b.tab.store} nav={b.tab.nav} />, host));
    await arrive(b, invite('ABC234'));
    expect(document.querySelectorAll('[role=dialog]')).toHaveLength(1);
    expect(dialog()?.textContent).toContain('Zippy wants to race you!');
  });
});
