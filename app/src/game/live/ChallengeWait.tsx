// The waiting screen of a friend challenge (docs/FRIENDS_PROTOCOL.md section 8). The challenger reads how far
// the challenge got; there is no room code to share. Every line comes from something that really happened: the
// challenge route answered, the friend's app reported, the room said so, or the clock ran out. Nothing is ever said
// about delivery.
import { useEffect, useState } from 'preact/hooks';
import { t, type StringKey } from '../../brand/strings';
import { Button } from '../../brand/ui';
import type { H2hState } from '../h2h/session';
import type { Outgoing } from './inbox';
import { inboxOrNull } from './liveBoot';

type WaitLine = 'sent' | 'shown' | 'deferred' | 'declined' | 'expired' | 'joining' | 'guestMissing' | 'lostConnection' | 'guest';

const TEXT: Record<WaitLine, StringKey> = {
  sent: 'wait.sent',
  shown: 'wait.shown',
  deferred: 'wait.deferred',
  declined: 'wait.declined',
  expired: 'wait.expired',
  joining: 'wait.joining',
  guestMissing: 'wait.guestMissing',
  lostConnection: 'wait.lostConnection',
  guest: 'wait.guest',
};

/** Which line the waiting screen shows. `mine` is my own challenge from the inbox, when it is for this room. */
function waitLine(st: H2hState, mine: Outgoing | null, now: number): WaitLine {
  if (st.notice === 'guest_missing') return 'guestMissing';
  if (st.notice === 'not_connected') return 'lostConnection';
  if (st.challenge === 'guest') return 'guest';
  if (st.players.some((p) => p.slot !== st.slot) || mine?.status === 'accepted') return 'joining';
  if (!mine) return 'sent';
  if (now >= mine.expiresAt) return 'expired';
  return mine.status === 'shown' || mine.status === 'deferred' || mine.status === 'declined' ? mine.status : 'sent';
}

/** The time, read again when `at` passes. Its one timer exists only while the app is in the foreground. */
function useClockAt(at: number | null, foreground: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === null || !foreground) return undefined;
    const left = at - Date.now();
    setNow(Date.now());
    if (left <= 0) return undefined;
    // A timer may fire a millisecond early; reading the clock then would leave `now` just short of `at` for good.
    const timer = setTimeout(() => setNow(Math.max(Date.now(), at)), left);
    return () => clearTimeout(timer);
  }, [at, foreground]);
  return now;
}

/** What a player in a challenge room reads until the match starts, with Cancel (the host, before an answer) or Leave. */
export function ChallengeWait({ st, onLeave }: { st: H2hState; onLeave: () => void }) {
  const box = inboxOrNull();
  const out = box?.outgoing.value ?? null;
  const mine = out && out.roomCode === st.roomCode ? out : null;
  const now = useClockAt(mine && mine.status !== 'accepted' ? mine.expiresAt : null, box?.foreground.value ?? true);
  // With the socket down the challenger's statuses arrive by polling, only while this screen is open.
  const host = st.challenge === 'host';
  useEffect(() => (host ? box?.watch('challenge') : undefined), [box, host]);
  const name = st.challenged ?? st.opponent.name;
  const line = waitLine(st, mine, now);
  const canCancel = host && ['sent', 'shown', 'deferred', 'declined', 'expired'].includes(line);
  return (
    <>
      <h2>{t('h2h.waitFor', { name })}</h2>
      <p role="status" data-wait={line}>
        {t(TEXT[line], { name })}
      </p>
      {line === 'sent' && mine?.away && <p class="note">{t('wait.away')}</p>}
      <Button variant="primary" full onClick={onLeave}>
        {t(canCancel ? 'h2h.cancel' : 'h2h.leave')}
      </Button>
    </>
  );
}
