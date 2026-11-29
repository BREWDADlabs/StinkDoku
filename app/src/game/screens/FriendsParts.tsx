// The pieces of the Friends screen: the code card, the privacy switches with their one-time note, the incoming
// friend requests, a friend's row with its dot and swords button, and what the live inbox says about each friend.
import { useEffect, useId, useState } from 'preact/hooks';
import { Icon } from '../../brand/Icon';
import { t } from '../../brand/strings';
import { Button, ListRow, Sheet, showToast } from '../../brand/ui';
import type { Challenge, Friend, FriendRequest } from '../../platform/apiTypes';
import { formatFriendCode } from '../../platform/friends';
import { shareText, type FriendsView } from '../friendsActions';
import type { FriendState, Inbox } from '../live/inbox';
import { privacyOf } from '../privacy';
import { PrivacySwitches } from '../settings/PrivacySwitches';
import type { GameStore } from '../store/types';

/** The X on a friend's row. A tap asks first, so a slip of the finger never loses a friend. */
export function RemoveFriendButton({ name, onRemove }: { name: string; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button type="button" class="small-btn" aria-label={t('friends.remove', { name })} onClick={() => setAsking(true)}>
        <Icon name="x" />
      </button>
      <Sheet open={asking} title={t('friends.removeTitle', { name })} onClose={() => setAsking(false)}>
        <p>{t('friends.removeBody')}</p>
        <Button variant="primary" full onClick={() => (setAsking(false), onRemove())}>
          {t('friends.removeYes')}
        </Button>
        <Button variant="text" full onClick={() => setAsking(false)}>
          {t('friends.removeNo')}
        </Button>
      </Sheet>
    </>
  );
}

/** Copies to the clipboard; where there is none (or it refuses) the text is shown in a toast instead. */
function copy(text: string): void {
  const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (clip?.writeText) void clip.writeText(text).then(() => showToast(t('friends.copied')), () => showToast(text));
  else showToast(text);
}

/** The system share sheet where there is one, else a copy of the code. */
function share(code: string): void {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') void navigator.share({ text: shareText(code) }).catch(() => undefined);
  else copy(formatFriendCode(code));
}

/** The player's own friend code, with Share, Copy and New code. */
export function CodeCard({ code, onNew }: { code: string; onNew: () => void }) {
  return (
    <section class="settings-group" aria-label={t('friends.yourCode')}>
      <ListRow label={t('friends.yourCode')} detail={t('friends.yourCodeNote')}>
        <span class="friend-code">{formatFriendCode(code)}</span>
      </ListRow>
      <div class="btn-row">
        <Button variant="secondary" onClick={() => share(code)}>
          {t('friends.share')}
        </Button>
        <Button variant="secondary" onClick={() => copy(formatFriendCode(code))}>
          {t('friends.copy')}
        </Button>
        <Button variant="secondary" onClick={onNew}>
          {t('friends.newCodeButton')}
        </Button>
      </div>
    </section>
  );
}

/**
 * Friend requests to this player, each with Accept and Decline. Only the asker's public name is shown, and there is
 * nothing to type: a request carries no message. Nothing is drawn when there are none (or the server is older).
 */
export function RequestsCard({ requests, onAccept, onDecline }: { requests: FriendRequest[] | undefined; onAccept: (r: FriendRequest) => void; onDecline: (r: FriendRequest) => void }) {
  if (!requests?.length) return null;
  return (
    <section class="settings-group" aria-label={t('friends.requests')}>
      <h2>{t('friends.requests')}</h2>
      {requests.map((r) => (
        <div key={r.id} class="friend-request" data-request={r.id}>
          <ListRow label={r.nickname} detail={t('friends.requestNote')} icon="dragon" />
          <div class="btn-row">
            <Button variant="primary" aria-label={t('friends.acceptName', { name: r.nickname })} onClick={() => onAccept(r)}>
              {t('friends.accept')}
            </Button>
            <Button variant="secondary" aria-label={t('friends.declineName', { name: r.nickname })} onClick={() => onDecline(r)}>
              {t('friends.decline')}
            </Button>
          </div>
        </div>
      ))}
    </section>
  );
}

/**
 * The two switches, and on the very first open of Friends a plain note: online status is off until you turn it
 * on, and friends can still challenge you. That it was shown is remembered in extras, so it is said once.
 */
export function PrivacyCard({ store }: { store: GameStore }) {
  const [note] = useState(() => {
    const extras = store.extras.peek();
    return extras.friendsNoteSeen !== true && !privacyOf(extras).showOnline;
  });
  useEffect(() => {
    if (store.extras.peek().friendsNoteSeen !== true) store.updateExtras((e) => ({ ...e, friendsNoteSeen: true }));
  }, []);
  return (
    <section class="settings-group" aria-label={t('privacy.group')}>
      <PrivacySwitches store={store} />
      {note && (
        <p class="note" data-note="privacy">
          {t('privacy.note')}
        </p>
      )}
    </section>
  );
}

/** What is known live about the friends and the challenges, and where it comes from. */
export interface LiveView {
  invites: Challenge[];
  stateOf(friend: Friend): FriendState;
}

/**
 * With the inbox, it is the truth: the screen's own load went into it (sync) and its events keep it fresh. With
 * live features switched off by the server no friend shows a state, and the challenges are the ones the screen
 * loaded. Without an inbox at all, the load is all there is.
 */
export function liveView(view: FriendsView, box: Inbox | null, now: number): LiveView {
  const open = (list: Challenge[]): Challenge[] => list.filter((c) => (c.expiresAt ?? Infinity) > now);
  if (!box) return { invites: open(view.challenges), stateOf: (f) => f.state ?? null };
  if (box.status.value === 'off') return { invites: open(view.challenges), stateOf: () => null };
  const states = box.friends.value;
  return { invites: open(box.invites.value), stateOf: (f) => states[f.id] ?? null };
}

/** Friends who are online or in a match first, then everyone by name. */
export function sortFriends(friends: Friend[], stateOf: (friend: Friend) => FriendState): Friend[] {
  const around = (f: Friend): number => (stateOf(f) === null ? 1 : 0);
  return [...friends].sort((a, b) => around(a) - around(b) || a.nickname.localeCompare(b.nickname, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

/** Why this friend cannot be challenged right now, or null. */
function blocked(friend: Friend, state: FriendState): string | null {
  if (friend.challengeable === false) return t('friends.notTaking', { name: friend.nickname });
  if (state === 'match') return t('friends.busyMatch', { name: friend.nickname });
  return null;
}

export interface FriendRowProps {
  friend: Friend;
  state: FriendState;
  onChallenge: () => void;
  onRemove: () => void;
}

/**
 * One friend. A dot and "Online" or "In a match" when they chose to be seen and are around, and nothing otherwise:
 * never when they were last here. The swords button stays reachable when it cannot be used, so that the reason can
 * be read by a screen reader (it describes the button) and seen on a tap.
 */
export function FriendRow({ friend, state, onChallenge, onRemove }: FriendRowProps) {
  const vs = friend.vsMe ?? { wins: 0, losses: 0 };
  const reason = blocked(friend, state);
  const reasonId = useId();
  return (
    <div class="list-row friend-row" data-friend={friend.id}>
      <span class="list-row-text">
        <span class="list-row-label">{friend.nickname}</span>
        {state && (
          <span class="presence" data-state={state}>
            <span class="presence-dot" aria-hidden="true" />
            {t(state === 'match' ? 'friends.inMatch' : 'friends.online')}
          </span>
        )}
        <small class="list-row-detail">{`${t('friends.streak', { n: friend.streak ?? 0 })} · ${t('friends.vsMe', { w: vs.wins, l: vs.losses })}${friend.playedToday ? ` · ${t('friends.playedToday')}` : ''}`}</small>
      </span>
      <button
        type="button"
        class="small-btn"
        aria-label={t('friends.challenge', { name: friend.nickname })}
        aria-disabled={reason ? 'true' : undefined}
        aria-describedby={reason ? reasonId : undefined}
        onClick={() => (reason ? showToast(reason) : onChallenge())}
      >
        <Icon name="swords" />
      </button>
      {reason && (
        <span id={reasonId} class="sr-only">
          {reason}
        </span>
      )}
      <RemoveFriendButton name={friend.nickname} onRemove={onRemove} />
    </div>
  );
}
