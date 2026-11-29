// The two privacy switches. The server owns them; extras.prefs only keeps a copy for display.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toastMessage } from '../brand/ui';
import { defaultExtras, defaultSave, defaultSettings, type Extras } from '../platform/saveTypes';
import { privacyOf, refreshPrivacy, setPrivacy, type PrivacyDeps } from './privacy';
import { createGameStore } from './store/store';
import type { GameStore } from './store/types';

interface Bench {
  store: GameStore;
  deps: PrivacyDeps;
  /** What the pretend server has stored. */
  server: { showOnline: boolean; allowChallenges: boolean };
  /** The extras as last written to the device. */
  written: () => Extras | null;
  calls: string[];
  fail: { set?: unknown; get?: unknown; identity?: unknown };
}

function bench(extras: Extras = defaultExtras(), creds = true): Bench {
  let disk: Extras | null = null;
  const store = createGameStore({
    persistence: { loadSave: defaultSave, writeSave: () => true, loadSettings: defaultSettings, writeSettings: () => true, loadExtras: () => extras, writeExtras: (e) => ((disk = e), true) },
  });
  const b: Bench = { store, server: { showOnline: false, allowChallenges: true }, written: () => disk, calls: [], fail: {}, deps: null as unknown as PrivacyDeps };
  b.deps = {
    hasCreds: () => creds,
    async ensureIdentity() {
      b.calls.push('identity');
      if (b.fail.identity) throw b.fail.identity;
    },
    async get() {
      b.calls.push('get');
      if (b.fail.get) throw b.fail.get;
      return { ...b.server };
    },
    async set(change) {
      b.calls.push(`set ${JSON.stringify(change)}`);
      if (b.fail.set) throw b.fail.set;
      Object.assign(b.server, change);
      return { ...b.server };
    },
  };
  return b;
}

afterEach(() => {
  toastMessage.value = '';
  vi.useRealTimers();
});

describe('the privacy switches: defaults and the cached copy', () => {
  it('online status is off and challenges are on until the player says otherwise', () => {
    expect(privacyOf(defaultExtras())).toEqual({ showOnline: false, allowChallenges: true });
    expect(defaultExtras().prefs).not.toHaveProperty('showOnline'); // nothing new is written for a player who never touched them
  });

  it('a change is saved through the privacy route and cached in extras.prefs', async () => {
    const b = bench();
    expect(await setPrivacy(b.store, b.deps, 'showOnline', true)).toBe(true);
    expect(b.calls).toEqual(['identity', 'set {"showOnline":true}']);
    expect(b.server).toEqual({ showOnline: true, allowChallenges: true });
    expect(privacyOf(b.store.extras.value)).toEqual({ showOnline: true, allowChallenges: true });
    expect(b.written()?.prefs).toMatchObject({ showOnline: true, allowChallenges: true, tool: 'tap' });
    expect(await setPrivacy(b.store, b.deps, 'allowChallenges', false)).toBe(true);
    expect(b.server).toEqual({ showOnline: true, allowChallenges: false });
    expect(privacyOf(b.store.extras.value)).toEqual({ showOnline: true, allowChallenges: false });
    expect(toastMessage.value).toBe('');
  });

  it('is optimistic: the switch shows the new value before the server has answered', async () => {
    const b = bench();
    const done = setPrivacy(b.store, b.deps, 'allowChallenges', false);
    expect(privacyOf(b.store.extras.value).allowChallenges).toBe(false);
    await done;
  });
});

describe('the privacy switches: failures', () => {
  it('a failed save rolls the switch back and says so', async () => {
    const b = bench();
    b.fail.set = { code: 'network', status: 0 };
    const done = setPrivacy(b.store, b.deps, 'showOnline', true);
    expect(privacyOf(b.store.extras.value).showOnline).toBe(true);
    expect(await done).toBe(false);
    expect(privacyOf(b.store.extras.value)).toEqual({ showOnline: false, allowChallenges: true });
    expect(toastMessage.value).toBe('Could not save that. Try again in a moment.');
    expect(b.server.showOnline).toBe(false);
  });

  it('a device that cannot be registered (no network on a fresh install) rolls back too, and nothing is sent', async () => {
    const b = bench(defaultExtras(), false);
    b.fail.identity = { code: 'network' };
    expect(await setPrivacy(b.store, b.deps, 'allowChallenges', false)).toBe(false);
    expect(b.calls).toEqual(['identity']);
    expect(privacyOf(b.store.extras.value).allowChallenges).toBe(true);
  });

  it('two quick taps are sent in order and the last one wins', async () => {
    const b = bench();
    const first = setPrivacy(b.store, b.deps, 'showOnline', true);
    const second = setPrivacy(b.store, b.deps, 'showOnline', false);
    await Promise.all([first, second]);
    expect(b.calls.filter((c) => c.startsWith('set'))).toEqual(['set {"showOnline":true}', 'set {"showOnline":false}']);
    expect(b.server.showOnline).toBe(false);
    expect(privacyOf(b.store.extras.value).showOnline).toBe(false);
  });
});

describe('the privacy switches: what the server has', () => {
  it('opening the switches reads the stored values, so a change made on another device shows', async () => {
    const b = bench();
    b.server.showOnline = true;
    b.server.allowChallenges = false;
    await refreshPrivacy(b.store, b.deps);
    expect(b.calls).toEqual(['get']);
    expect(privacyOf(b.store.extras.value)).toEqual({ showOnline: true, allowChallenges: false });
  });

  it('a device with no credential asks nothing, and a failed read changes nothing', async () => {
    const none = bench(defaultExtras(), false);
    await refreshPrivacy(none.store, none.deps);
    expect(none.calls).toEqual([]);
    const b = bench({ ...defaultExtras(), prefs: { ...defaultExtras().prefs, showOnline: true } });
    b.fail.get = { code: 'network' };
    await refreshPrivacy(b.store, b.deps);
    expect(privacyOf(b.store.extras.value).showOnline).toBe(true);
    expect(toastMessage.value).toBe('');
  });

  it('a server older than the switches (no fields) leaves the cached copy alone', async () => {
    const b = bench();
    b.deps.get = async () => ({});
    await refreshPrivacy(b.store, b.deps);
    expect(b.store.extras.value.prefs).not.toHaveProperty('showOnline');
  });

  it('an answer that arrives after the player flipped a switch does not undo the flip', async () => {
    const b = bench();
    const read = refreshPrivacy(b.store, b.deps);
    const flip = setPrivacy(b.store, b.deps, 'showOnline', true);
    await Promise.all([read, flip]);
    expect(privacyOf(b.store.extras.value).showOnline).toBe(true);
  });
});
