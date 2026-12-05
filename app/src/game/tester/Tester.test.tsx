import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnimator, setSharedAnimator } from '../../brand/anim';
import { toastMessage } from '../../brand/ui';
import { ApiError } from '../../platform/api';
import { VERSION } from '../../platform/config';
import { createPuzzleSource } from '../../platform/gen';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { storage } from '../../platform/storage';
import { GameCtx } from '../context';
import { clearErrors, recordError } from '../errors';
import { setPuzzleSource } from '../levelFlow';
import { createNav, type Nav } from '../nav';
import { createGameStore } from '../store/store';
import { TesterMenu, errorsText, parseLevel } from './TesterMenu';
import { TAPS_TO_OPEN, VersionLine } from './VersionLine';

let host: HTMLElement;
let nav: Nav;
beforeEach(() => {
  setSharedAnimator(createAnimator({ fetchImpl: async () => ({ ok: false, json: async () => ({}) }) }));
  setPuzzleSource(createPuzzleSource({ makeWorker: () => null }));
  clearErrors();
});
afterEach(() => {
  if (host) {
    render(null, host);
    host.remove();
  }
  setSharedAnimator(null);
  setPuzzleSource(null);
  storage.remove('stinky-api-base');
  vi.useRealTimers();
});

async function mount(ui: () => preact.JSX.Element, unlocked = 12) {
  const save = defaultSave();
  save.unlocked = unlocked;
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
const type = (label: string, value: string): Promise<void> =>
  act(() => {
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('pure helpers', () => {
  it('reads a level from 1 to 9999 and nothing else', () => {
    expect([parseLevel('1'), parseLevel(' 250 '), parseLevel('9999'), parseLevel('0'), parseLevel('10000'), parseLevel('x'), parseLevel('')]).toEqual([1, 250, 9999, null, null, null, null]);
  });
  it('formats errors for copying', () => {
    expect(errorsText([{ time: 0, source: 'app', message: 'boom', stack: 'at x' }, { time: 1000, source: 'promise', message: 'late' }])).toBe('1970-01-01T00:00:00.000Z [app] boom\nat x\n\n1970-01-01T00:00:01.000Z [promise] late');
  });
});

const tapsOpen = async (): Promise<void> => {
  for (let i = 0; i < TAPS_TO_OPEN - 1; i++) await press(`StinkDoku ${VERSION}`);
  expect(document.body.textContent).not.toContain('Enter today’s tester code.');
  await press(`StinkDoku ${VERSION}`);
  expect(document.body.textContent).toContain('Enter today’s tester code.');
};

describe('the gate', () => {
  it('seven taps ask for the code; the server is asked and the menu opens only after its yes', async () => {
    const asked: string[] = [];
    let answer: (value: unknown) => void = () => undefined;
    const check = (code: string): Promise<unknown> => {
      asked.push(code);
      return new Promise((r) => (answer = r));
    };
    await mount(() => <VersionLine check={check} />);
    await tapsOpen();
    await type('Tester code', '  Ember-Cloud-Claw-47 ');
    await press('Unlock');
    expect(asked).toEqual(['ember-cloud-claw-47']);
    expect(document.body.textContent).not.toContain('Jump to level'); // still waiting for the server
    await act(async () => answer({ ok: true }));
    await settle();
    expect(toastMessage.value).toBe('Tester options unlocked');
    expect(document.body.textContent).toContain('Jump to level');
  });
});

describe('the gate without a yes', () => {
  it('a no from the server keeps the menu closed', async () => {
    for (const reply of [{ ok: false }, {}, null, { ok: 'true' }, 'yes']) {
      toastMessage.value = '';
      await mount(() => <VersionLine check={async () => reply} />);
      await tapsOpen();
      await type('Tester code', 'ember-cloud-claw-47');
      await press('Unlock');
      await settle();
      expect(toastMessage.value).toBe('Not the password');
      expect(document.body.textContent).not.toContain('Jump to level');
      render(null, host);
      host.remove();
    }
  });

  it('offline, or when the server is switched off or busy, the menu stays closed', async () => {
    const failures = [new ApiError('network', 'offline', 0), new ApiError('tester_disabled', 'off', 503), new ApiError('rate_limited', 'busy', 429)];
    for (const failure of failures) {
      toastMessage.value = '';
      await mount(() => <VersionLine check={async () => { throw failure; }} />);
      await tapsOpen();
      await type('Tester code', 'ember-cloud-claw-47');
      await press('Unlock');
      await settle();
      expect(toastMessage.value).toBe(failure.code === 'network' ? 'Checking the code needs internet' : 'Not the password');
      expect(document.body.textContent).not.toContain('Jump to level');
      render(null, host);
      host.remove();
    }
  });

  it('an empty code is refused without asking the server', async () => {
    const asked: string[] = [];
    await mount(() => <VersionLine check={async (code) => { asked.push(code); return { ok: true }; }} />);
    await tapsOpen();
    await type('Tester code', '   ');
    await press('Unlock');
    await settle();
    expect(asked).toEqual([]);
    expect(toastMessage.value).toBe('Not the password');
    expect(document.body.textContent).not.toContain('Jump to level');
  });
});

describe('the gate asks the server', () => {
  it('by default it asks POST /tester/check without the device credential, and no answer means closed', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (String(url).includes('/api/')) calls.push({ url, init });
      return new Response('{"ok":false}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    try {
      await mount(() => <VersionLine />);
      await tapsOpen();
      await type('Tester code', 'ember-cloud-claw-47');
      await press('Unlock');
      await settle();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toMatch(/\/api\/v1\/tester\/check$/);
      expect(calls[0]?.init.method).toBe('POST');
      expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ code: 'ember-cloud-claw-47' });
      expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBeUndefined();
      expect(document.body.textContent).not.toContain('Jump to level');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the menu', () => {
  it('jumps to a level above the unlocked one as a test play that is never saved', async () => {
    const store = await mount(() => <TesterMenu open onClose={() => undefined} />);
    await type('Level (1 to 9999)', '500');
    await press('Go');
    await settle();
    await settle();
    expect(store.level.value).toBe(500);
    expect(toastMessage.value).toBe('Test play: level 490 is not saved'); // the field takes the stored number; the name shown is ten lower
    store.tap(0);
    store.flush();
    expect(store.save.value.levels['500']).toBeUndefined();
    store.dispose();
  });
  it('a level at or below the unlocked one is saved as usual', async () => {
    const store = await mount(() => <TesterMenu open onClose={() => undefined} />, 40);
    await type('Level (1 to 9999)', '5');
    await press('Go');
    await settle();
    await settle();
    store.tap(0);
    store.flush();
    expect(store.save.value.levels['5']).toBeDefined();
    store.dispose();
  });
  it('refuses a level outside 1 to 9999', async () => {
    await mount(() => <TesterMenu open onClose={() => undefined} />);
    await type('Level (1 to 9999)', '0');
    await press('Go');
    expect(toastMessage.value).toBe('Enter a level from 1 to 9999');
  });
  it('has no API address field', async () => {
    await mount(() => <TesterMenu open onClose={() => undefined} />);
    expect(document.body.textContent).not.toContain('API address');
    expect(document.querySelector('input[placeholder*="api"]')).toBeNull();
  });
  it('shows the last errors and copies them', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (s: string) => void written.push(s) }, configurable: true });
    recordError(new Error('first problem'), 'app');
    await mount(() => <TesterMenu open onClose={() => undefined} />);
    expect(document.body.textContent).toContain('first problem');
    await press('Copy errors');
    await settle();
    expect(written[0]).toContain('first problem');
    expect(toastMessage.value).toBe('Copied!');
  });
  it('says so when there are no errors', async () => {
    await mount(() => <TesterMenu open onClose={() => undefined} />);
    expect(document.body.textContent).toContain('No errors recorded.');
  });
});
