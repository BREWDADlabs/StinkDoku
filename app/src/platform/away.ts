import { onAppPause, onAppResume, onPageVisibility } from './native';

/**
 * Marks the page while the app is in the background (`<html data-away>`), so CSS loops (game/motion.css) pause there
 * and pick up again when the player comes back. Returns a function that stops watching.
 */
export function watchAway(root: HTMLElement = document.documentElement): () => void {
  const offPause = onAppPause(() => {
    root.dataset.away = '1';
  });
  const offResume = onAppResume(() => {
    delete root.dataset.away;
  });
  // The page's own hidden / shown signal too: in the phone apps the App plugin's pause or resume can be late or missing.
  const offPage = onPageVisibility((visible) => {
    if (visible) delete root.dataset.away;
    else root.dataset.away = '1';
  });
  return () => {
    offPause();
    offResume();
    offPage();
  };
}
