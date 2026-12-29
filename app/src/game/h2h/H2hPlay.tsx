// What a head-to-head match adds to the play screen: the opponent bar, Forfeit, the leave guard and the result.
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../../brand/Icon';
import { Performer } from '../../brand/Performer';
import { t } from '../../brand/strings';
import { Button, Puffs, Sheet } from '../../brand/ui';
import { accountServices } from '../accountServices';
import { useGame } from '../context';
import { Countdown } from './Countdown';
import { h2hState, type H2hResult } from './session';

/** Offers the result to the system share sheet, where there is one. Only the game's own words are shared. */
function shareResult(r: H2hResult): void {
  const key = r.won ? 'h2h.shareWon' : r.lost ? 'h2h.shareLost' : 'h2h.shareDraw';
  const text = t(key, { reason: r.reason });
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') void navigator.share({ text }).catch(() => undefined);
}

function ResultSheet({ result, onRematch, onLeave }: { result: H2hResult; onRematch: () => void; onLeave: () => void }) {
  return (
    <Sheet open title={t(result.won ? 'h2h.won' : result.draw ? 'h2h.draw' : 'h2h.lost')} onClose={onLeave}>
      <Performer clip={result.won ? 'dance' : result.draw ? 'bow' : 'sad'} line={result.won ? 'win' : result.draw ? undefined : 'mistake'} />
      <p>{result.reason}</p>
      <div class="btn-row">
        <Button variant="primary" onClick={onRematch}>
          {t('h2h.rematchButton')}
        </Button>
        <Button variant="secondary" onClick={onLeave}>
          {t('h2h.leave')}
        </Button>
      </div>
      <Button variant="text" onClick={() => shareResult(result)}>
        {t('h2h.share')}
      </Button>
    </Sheet>
  );
}

function ConfirmSheet({ kind, onYes, onNo }: { kind: 'forfeit' | 'leave'; onYes: () => void; onNo: () => void }) {
  return (
    <Sheet open title={t(kind === 'forfeit' ? 'h2h.forfeitTitle' : 'h2h.leaveTitle')} onClose={onNo}>
      <p>{t(kind === 'forfeit' ? 'h2h.forfeitBody' : 'h2h.leaveBody')}</p>
      <div class="btn-row">
        <Button variant="primary" onClick={onYes}>
          {t(kind === 'forfeit' ? 'h2h.forfeitYes' : 'h2h.leaveYes')}
        </Button>
        <Button variant="secondary" onClick={onNo}>
          {t(kind === 'forfeit' ? 'h2h.keep' : 'h2h.stay')}
        </Button>
      </div>
    </Sheet>
  );
}

/** Only a match draws anything here (and needs the match session). */
export function H2hPlay() {
  const { store } = useGame();
  return store.mode.value === 'h2h' ? <LiveMatch /> : null;
}

/** The match bar (opponent, their dragons and puffs), Forfeit, the leave guard, and the result with Rematch. */
function LiveMatch() {
  const { store, nav } = useGame();
  const session = accountServices().h2h;
  const [ask, setAsk] = useState<'forfeit' | 'leave' | null>(null);
  const st = h2hState.value;
  const live = store.mode.value === 'h2h' && (st.phase === 'playing' || st.phase === 'over');
  // Back (Android, or the system gesture) while a match is on asks first.
  useEffect(() => {
    if (!live) return undefined;
    nav.setGuard(() => (st.phase === 'playing' ? (setAsk('leave'), false) : (session.leave(true), true)));
    return () => nav.setGuard(null);
  }, [live, st.phase]);
  if (st.phase === 'countdown') {
    return (
      <Sheet open title={t('h2h.countdownTitle')} onClose={() => undefined}>
        <Countdown />
      </Sheet>
    );
  }
  if (!live) return null;
  const leave = (): void => {
    session.leave(true);
    nav.reset('home');
  };
  const n = store.play.value?.puzzle.n ?? 6;
  const o = st.opponent;
  return (
    <>
      <section class="h2h-bar" aria-label={t('h2h.match')}>
        <span class={o.connected ? 'dot on' : 'dot off'} role="img" aria-label={t(o.connected ? 'h2h.opponentConnected' : 'h2h.opponentAway')} />
        <strong>{o.name}</strong>
        <span><Icon name="dragon" inline /> {t('h2h.opponentDragons', { n: o.dragons, total: n })}</span>
        <Puffs left={o.hearts} />
        {st.phase === 'playing' && (
          <Button variant="text" onClick={() => setAsk('forfeit')}>
            {t('h2h.forfeit')}
          </Button>
        )}
      </section>
      {ask && <ConfirmSheet kind={ask} onNo={() => setAsk(null)} onYes={() => (ask === 'forfeit' ? (session.forfeit(), setAsk(null)) : leave())} />}
      {st.result && <ResultSheet result={st.result} onRematch={() => session.rematch()} onLeave={leave} />}
    </>
  );
}
