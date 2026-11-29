/** True when the player's Reduce motion setting (or the device's, under "System") asks for no movement. */
export function motionReduced(): boolean {
  const mode = document.documentElement.dataset.motion ?? 'system';
  return mode === 'reduce' || (mode !== 'full' && typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/**
 * True while nothing on Home may move: the app is in the background, the page is hidden, a sheet covers Home, or nobody
 * has touched the page for a few seconds (`data-still`, brand/breath.ts).
 */
export function homePaused(): boolean {
  const root = document.documentElement.dataset;
  return document.hidden || root.away !== undefined || root.still !== undefined || document.querySelector('.sheet-backdrop') !== null;
}
