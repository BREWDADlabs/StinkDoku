// Swipe from the left edge to go back, as iOS players expect. The app is one page with its own screen stack, so the
// system gesture has nothing to go back to: this does what the Back button does. It is off on the board screens
// (a swipe there paints claws, and a match must not be left by accident) and on Home alone (nothing to go back to).
import { useEffect } from 'preact/hooks';
import type { Nav } from './nav';
import type { Screen } from './store/types';

/** The touch must start within this many pixels of the left edge. */
export const EDGE_PX = 24;
const MIN_RIGHT_PX = 70;
const MAX_DRIFT_PX = 80;
const OFF_ON: readonly Screen[] = ['play', 'h2h'];

export interface SwipeStart {
  x: number;
  y: number;
}

/** True when a touch that started at `from` and ended at (x, y) is a back swipe. There is no time limit: a slow drag counts, as it does in iOS. */
export function isBackSwipe(from: SwipeStart, x: number, y: number): boolean {
  return from.x <= EDGE_PX && x - from.x >= MIN_RIGHT_PX && Math.abs(y - from.y) <= MAX_DRIFT_PX;
}

/** True when a back swipe has somewhere to go: not on Home alone, and not on the board screens. */
export function swipeBackAllowed(stack: readonly Screen[]): boolean {
  const top = stack[stack.length - 1];
  return top !== undefined && !OFF_ON.includes(top) && (stack.length > 1 || top !== 'home');
}

export function useEdgeSwipeBack(nav: Nav): void {
  useEffect(() => {
    let from: SwipeStart | null = null;
    const start = (e: TouchEvent): void => {
      const t = e.touches.length === 1 ? e.touches[0] : undefined;
      from = t && t.clientX <= EDGE_PX ? { x: t.clientX, y: t.clientY } : null;
    };
    const end = (e: TouchEvent): void => {
      const t = e.changedTouches[0];
      const began = from;
      from = null;
      if (!began || !t || !isBackSwipe(began, t.clientX, t.clientY)) return;
      if (swipeBackAllowed(nav.stack.value)) nav.back();
    };
    const cancel = (): void => {
      from = null;
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchend', end);
      document.removeEventListener('touchcancel', cancel);
    };
  }, [nav]);
}
