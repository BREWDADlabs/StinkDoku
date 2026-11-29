// Badges are worked out from the save, so a player who already earned some gets them the first time the app opens.
// This notes each newly earned badge in extras.badges (so it is never lost) and cheers once.
import { effect } from '@preact/signals';
import { t, type StringKey } from '../brand/strings';
import { showToast } from '../brand/ui';
import { newlyEarned, recordBadges } from '../core/badges';
import { todayUTC } from '../core/puzzle';
import { badgeSrc } from './badgeArt';
import type { GameStore } from './store/types';

/** Records any newly earned badges. Returns their ids (empty when nothing is new). */
export function checkBadges(store: GameStore, cheer: (message: string, id: string) => void = (message, id) => showToast(message, undefined, badgeSrc(id))): string[] {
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
    checkBadges(store);
  });
}
