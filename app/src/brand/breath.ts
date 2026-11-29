/** How long the loops (the dragons' breathing, Home, the paused clock, the egg) keep going after the last touch, key or pointer on the page. */
export const IDLE_BREATH_MS = 8000;

const WAKE_EVENTS = ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel'] as const;

/**
 * Marks the page (`<html data-still>`) once nobody has touched it for IDLE_BREATH_MS, and clears the mark on the next
 * touch, key or pointer. While it is set every loop keeps still (the resting dragons in dragon.css, Home in homeAnim.css and
 * motion.ts, the paused clock and the egg in play.css, the hint ring in board.css, the win flames in marks.css), so a
 * screen left on asks the browser for no frames. Returns a function that stops watching.
 */
export function watchBreath(root: HTMLElement = document.documentElement, target: Window = window): () => void {
  let last = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = (): void => {
    const left = IDLE_BREATH_MS - (Date.now() - last);
    if (left > 0) {
      timer = setTimeout(check, left);
      return;
    }
    timer = undefined;
    root.dataset.still = '1';
  };
  // A pointer move comes many times a second: it only notes the time, and the one timer looks again when it is due.
  const wake = (): void => {
    last = Date.now();
    if (root.dataset.still !== undefined) delete root.dataset.still;
    if (timer === undefined) timer = setTimeout(check, IDLE_BREATH_MS);
  };
  const options = { capture: true, passive: true };
  for (const type of WAKE_EVENTS) target.addEventListener(type, wake, options);
  timer = setTimeout(check, IDLE_BREATH_MS);
  return () => {
    for (const type of WAKE_EVENTS) target.removeEventListener(type, wake, options);
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
}

/**
 * True while a resting dragon must not move at all, its blink included: nobody has touched the page for a while
 * (`data-still`), the app is in the background (`data-away`), a sheet is open or the pause cover is over the board.
 */
export function restingStill(doc: Document = document): boolean {
  const root = doc.documentElement;
  return root.dataset.still !== undefined || root.dataset.away !== undefined || doc.querySelector('.sheet-backdrop, .board-wrap[inert]') !== null;
}
