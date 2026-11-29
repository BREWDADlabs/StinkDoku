import { describe, expect, it } from 'vitest';
import { defaultExtras, defaultSettings } from '../platform/saveTypes';
import { applyAppearance, isDark } from './appearance';

describe('appearance', () => {
  it('dark follows the choice, and the system for "system"', () => {
    expect(isDark('dark', false)).toBe(true);
    expect(isDark('light', true)).toBe(false);
    expect(isDark('system', true)).toBe(true);
    expect(isDark('system', false)).toBe(false);
  });
  it('writes theme, text size, motion and hand onto the root', () => {
    const root = document.createElement('html');
    const prefs = { ...defaultExtras().prefs, textSize: 'large' as const, motion: 'reduce' as const, leftHanded: true };
    applyAppearance(root, { ...defaultSettings(), theme: 'dark' }, prefs, false);
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.dataset).toMatchObject({ text: 'large', motion: 'reduce', hand: 'left' });
    applyAppearance(root, { ...defaultSettings(), theme: 'light' }, defaultExtras().prefs, true);
    expect(root.classList.contains('dark')).toBe(false);
    expect(root.dataset).toMatchObject({ text: 'normal', motion: 'system', hand: 'right' });
  });
});
