// Applies the look settings to the page: theme (the `dark` class), text size, motion. Left-handed layout flips the
// toolbar. The page reads them from <html>, so the CSS needs no knowledge of the store.
import { effect } from '@preact/signals';
import type { Extras, Settings } from '../platform/saveTypes';
import type { GameStore } from './store/types';

export function isDark(theme: Settings['theme'], systemDark: boolean): boolean {
  return theme === 'dark' || (theme !== 'light' && systemDark);
}

/** Writes the settings onto the root element. */
export function applyAppearance(root: HTMLElement, settings: Settings, prefs: Extras['prefs'], systemDark: boolean): void {
  root.classList.toggle('dark', isDark(settings.theme, systemDark));
  root.dataset.text = prefs.textSize;
  root.dataset.motion = prefs.motion;
  root.dataset.hand = prefs.leftHanded ? 'left' : 'right';
}

/** Keeps the page in step with the settings and with the system theme. Returns the stop function. */
export function watchAppearance(store: GameStore, root: HTMLElement = document.documentElement): () => void {
  const query = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  const stopEffect = effect(() => applyAppearance(root, store.settings.value, store.extras.value.prefs, query?.matches ?? false));
  const onChange = (): void => applyAppearance(root, store.settings.peek(), store.extras.peek().prefs, query?.matches ?? false);
  query?.addEventListener?.('change', onChange);
  return () => {
    stopEffect();
    query?.removeEventListener?.('change', onChange);
  };
}
