import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultExtras, defaultSave, defaultSettings } from '../platform/saveTypes';
import { App } from './App';
import { ErrorBoundary } from './ErrorBoundary';
import { clearErrors, lastErrors } from './errors';
import { createNav } from './nav';
import { createGameStore } from './store/store';

let host: HTMLElement;
afterEach(() => {
  render(null, host);
  host.remove();
  vi.unstubAllGlobals();
  clearErrors();
});

function make() {
  const minimize = vi.fn();
  const store = createGameStore({
    persistence: {
      loadSave: defaultSave,
      writeSave: () => true,
      loadSettings: defaultSettings,
      writeSettings: () => true,
      loadExtras: defaultExtras,
      writeExtras: () => true,
    },
  });
  const nav = createNav({ minimize });
  return { store, nav, minimize };
}

async function mount(node: preact.VNode): Promise<void> {
  host = document.createElement('div');
  document.body.append(host);
  await act(() => render(node, host));
}

describe('the app shell', () => {
  it('draws the current screen and the toast area', async () => {
    const { store, nav } = make();
    await mount(<App store={store} nav={nav} />);
    expect(host.querySelector('[data-screen=home]')).not.toBeNull();
    expect(host.querySelector('[role=status]')).not.toBeNull();
  });

  it('changes screen when navigation changes', async () => {
    const { store, nav } = make();
    await mount(<App store={store} nav={nav} />);
    await act(() => nav.push('levels'));
    expect(host.querySelector('[data-screen=levels]')).not.toBeNull();
    await act(() => {
      nav.back();
    });
    expect(host.querySelector('[data-screen=home]')).not.toBeNull();
  });

  it('opens every screen at its top (a screen opened from the bottom of a scrolled Home must not start part-way down)', async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    const { store, nav } = make();
    await mount(<App store={store} nav={nav} />);
    scrollTo.mockClear();
    await act(() => nav.push('settings'));
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    scrollTo.mockClear();
    await act(() => {
      nav.back();
    });
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('wires the Android back button, pause and resume to the shell', async () => {
    const handlers: Record<string, () => void> = {};
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      Plugins: { App: { addListener: (name: string, fn: () => void) => { handlers[name] = fn; return Promise.resolve({ remove: () => undefined }); } } },
    });
    const { store, nav } = make();
    await mount(<App store={store} nav={nav} />);
    await act(() => nav.push('stats'));
    await act(() => handlers.backButton?.());
    expect(nav.current.value).toBe('home');
    expect(Object.keys(handlers).sort()).toEqual(['backButton', 'pause', 'resume']);
  });
});

describe('the error boundary', () => {
  function Broken(): never {
    throw new Error('screen exploded');
  }

  it('shows a Reload screen and keeps the error in memory', async () => {
    const reload = vi.fn();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mount(
      <ErrorBoundary onReload={reload}>
        <Broken />
      </ErrorBoundary>,
    );
    spy.mockRestore();
    const alert = host.querySelector('[role=alert]');
    expect(alert?.textContent).toContain('That did not go to plan');
    const button = host.querySelector('button') as HTMLElement;
    expect(button.textContent).toBe('Reload');
    await act(() => button.click());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(lastErrors().map((e) => e.message)).toContain('screen exploded');
  });

  it('draws its children when nothing fails', async () => {
    await mount(
      <ErrorBoundary>
        <p id="fine">fine</p>
      </ErrorBoundary>,
    );
    expect(host.querySelector('#fine')).not.toBeNull();
  });
});
