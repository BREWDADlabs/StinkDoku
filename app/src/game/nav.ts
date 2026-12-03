// The screen stack and the back button. Android back does the first of: close the open sheet,
// ask a screen's leave guard (a head-to-head match asks "Leave the match?"), go back one screen, and only
// at Home minimize the app. A lone screen that is not Home (a resumed board, a stale saved stack) goes Home first,
// so Back never strands the player on any platform.
import { computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { handleBack } from '../brand/ui/back';
import type { Screen } from './store/types';

export interface Nav {
  /** The open screens, root first. Never empty. */
  stack: Signal<Screen[]>;
  /** The screen on top of the stack. */
  current: ReadonlySignal<Screen>;
  push(screen: Screen): void;
  /** Replaces the top screen (no way back to it). */
  replace(screen: Screen): void;
  /** Goes back to the root screen, dropping the rest. */
  reset(screen?: Screen): void;
  pop(): boolean;
  /** A screen sets this to stop back from leaving (return false after showing its own confirmation). Pass null to clear. */
  setGuard(guard: (() => boolean) | null): void;
  /** The back button. Returns true when the app stayed open. */
  back(): boolean;
}

export function createNav(o: { minimize: () => void; root?: Screen }): Nav {
  const home: Screen = o.root ?? 'home';
  const stack = signal<Screen[]>([home]);
  const current = computed(() => stack.value[stack.value.length - 1] as Screen);
  let guard: (() => boolean) | null = null;
  const pop = (): boolean => {
    if (stack.value.length <= 1) return false;
    stack.value = stack.value.slice(0, -1);
    return true;
  };
  return {
    stack,
    current,
    push(screen) {
      if (current.value !== screen) stack.value = [...stack.value, screen];
    },
    replace(screen) {
      stack.value = [...stack.value.slice(0, -1), screen];
    },
    reset(screen) {
      stack.value = [screen ?? stack.value[0] ?? 'home'];
    },
    pop,
    setGuard(g) {
      guard = g;
    },
    back() {
      if (handleBack()) return true;
      if (guard && guard() === false) return true;
      if (pop()) return true;
      if (current.value !== home) {
        stack.value = [home];
        return true;
      }
      o.minimize();
      return false;
    },
  };
}
