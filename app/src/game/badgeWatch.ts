// Badges are worked out from the save, so a player who already earned some gets them the first time the app opens.
// This notes each newly earned badge in extras.badges (so it is never lost) and cheers once.
import { effect, signal } from '@preact/signals';
import { t, type StringKey } from '../brand/strings';
import { showToast } from '../brand/ui';
import { newlyEarned, recordBadges } from '../core/badges';
import { todayUTC } from '../core/puzzle';
import { badgeSrc } from './badgeArt';
import type { GameStore } from './store/types';
import { cueBadge } from './rewardCues';

/** True while the results sheet of a win is on screen (set by the win flow). A badge toast waits for it. */
export const resultsShown = signal(false);

/** A win is on screen and its results have not shown yet: the picture reveal (and the ceremony) own the screen. */
const celebrating = (store: GameStore): boolean => Boolean(store.play.peek()?.done) && !resultsShown.peek();

const waiting: { message: string; id: string }[] = [];
/** A toast never waits longer than this, whatever screen the win ended on. */
const MAX_WAIT_MS = 15000;
const hold = (message: string, id: string): void => {
  if (waiting.length === 0) setTimeout(() => waiting.splice(0).forEach((w) => toast(w.message, w.id)), MAX_WAIT_MS);
  waiting.push({ message, id });
};
const toast = (message: string, id: string): void => {
  cueBadge();
  showToast(message, undefined, badgeSrc(id));
};

/** Records any newly earned badges. Returns their ids (empty when nothing is new). The badge is recorded at once; its toast
 * waits while a win is being celebrated, so it never lands on the header over the picture reveal. */
export function checkBadges(store: GameStore, cheer: (message: string, id: string) => void = (message, id) => (celebrating(store) ? hold(message, id) : toast(message, id))): string[] {
  const fresh = newlyEarned(store.save.peek(), store.extras.peek());
  if (fresh.length === 0) return [];
  store.updateExtras((e) => ({ ...e, badges: recordBadges(e, fresh, todayUTC()) }));
  for (const id of fresh) cheer(t('badge.earnedToast', { name: t(`badge.${id}` as StringKey) }), id);
  return fresh;
}

/** Checks now and again whenever the save changes. Returns the stop function. */
export function watchBadges(store: GameStore): () => void {
  return effect(() => {
    void store.save.value;
    void store.play.value;
    void resultsShown.value;
    checkBadges(store);
    if (!celebrating(store)) waiting.splice(0).forEach((w) => toast(w.message, w.id));
  });
}
