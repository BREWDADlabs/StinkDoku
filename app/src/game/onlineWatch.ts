// Whether the device is online, for the screens that explain themselves when it is not. Solo play never
// depends on this: levels, the daily practice, stats, the scrapbook and settings all work with the network off.
import type { GameStore } from './store/types';

/** Keeps store.online.reachable in step with the browser's online and offline events. Returns the stop function. */
export function watchOnline(store: GameStore, win: Pick<Window, 'addEventListener' | 'removeEventListener'> | null = typeof window === 'undefined' ? null : window): () => void {
  const read = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;
  const update = (): void => {
    const reachable = read();
    if (store.online.peek().reachable !== reachable) store.online.value = { reachable };
  };
  update();
  win?.addEventListener('online', update);
  win?.addEventListener('offline', update);
  return () => {
    win?.removeEventListener('online', update);
    win?.removeEventListener('offline', update);
  };
}
