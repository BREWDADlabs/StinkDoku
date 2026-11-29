// The hidden animation review page (game/review/AnimReview.tsx) opens when the page address ends in this hash.
// Only this small file is in the start-up bundle; the page itself is loaded when asked for (see main.tsx).
export const REVIEW_HASH = '#anim-review';

export const isReviewHash = (hash: string): boolean => hash === REVIEW_HASH;

/** Opens the review page from inside the app (the tester menu): set the hash, then reload so main.tsx shows the page. */
export function openAnimReview(reload: () => void = () => location.reload()): void {
  location.hash = REVIEW_HASH;
  reload();
}

/** Leaves the review page: drop the hash and reload into the game. */
export function closeAnimReview(reload: () => void = () => location.reload()): void {
  history.replaceState(null, '', location.pathname + location.search);
  reload();
}
