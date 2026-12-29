// The countdown before a match: on Play a friend for the first one, over the finished board for a rematch.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { cueGo, cueTick } from '../rewardCues';
import { h2hState } from './state';

/** The numbers before a match, one a second from when the room starts counting. The server opens the board, so it stays on 1. */
const COUNT_FROM = 3;
function CountdownNumber() {
  const [left, setLeft] = useState(COUNT_FROM);
  useEffect(() => {
    if (left <= 1) return undefined;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return (
    <p class="countdown-number" role="timer" aria-live="assertive">
      {left}
    </p>
  );
}

/** A tick as the match countdown comes up, and the go when it ends in a board (not when it is called off). */
function CountdownCue(): null {
  useEffect(() => {
    cueTick();
    return () => void (h2hState.peek().phase === 'playing' && cueGo());
  }, []);
  return null;
}

export function Countdown() {
  return (
    <>
      <CountdownCue />
      <CountdownNumber />
      <p>{t('h2h.countdownBody')}</p>
    </>
  );
}
