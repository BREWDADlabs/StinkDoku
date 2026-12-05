import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const native = await import('./native');
const stubBridge = (plugins: Record<string, unknown>): void => void vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: plugins });
afterEach(() => vi.unstubAllGlobals());

describe('the status bar style', () => {
  it('statusBar sets the status bar style through Capacitor SystemBars (the status bar only, never the navigation bar)', async () => {
    const setStyle = vi.fn(() => Promise.resolve());
    stubBridge({ SystemBars: { setStyle } });
    await native.statusBar('dark');
    await native.statusBar('light');
    await native.statusBar('default');
    expect(setStyle.mock.calls).toEqual([[{ style: 'DARK', bar: 'StatusBar' }], [{ style: 'LIGHT', bar: 'StatusBar' }], [{ style: 'DEFAULT', bar: 'StatusBar' }]]);
  });

  it('statusBar no longer uses the StatusBar plugin (its deprecated color calls), and is a no-op without SystemBars', async () => {
    const old = vi.fn(() => Promise.resolve());
    stubBridge({ StatusBar: { setStyle: old } });
    await expect(native.statusBar('dark')).resolves.toBeUndefined();
    expect(old).not.toHaveBeenCalled();
  });

  it('package.json no longer depends on the StatusBar plugin', () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    expect(Object.keys(pkg.dependencies ?? {})).not.toContain('@capacitor/status-bar');
  });
});
