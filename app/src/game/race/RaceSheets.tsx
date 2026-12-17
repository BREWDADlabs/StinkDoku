// The sheets of the daily race: Ready (before the clock starts) and the result.
import { t } from '../../brand/strings';
import { Button, Sheet } from '../../brand/ui';
import { formatTime } from '../../core/time';
import { HINT_PENALTY_MS, MISTAKE_PENALTY_MS } from '../../core/scoring';
import type { RaceResultView } from './controller';
import type { SendFailure } from './controller';

/** What the race is, and what a hint or a wrong dragon costs, before the clock starts. */
export function ReadySheet({ open, size = 6, onGo, onClose }: { open: boolean; size?: number; onGo: () => void; onClose: () => void }) {
  return (
    <Sheet open={open} title={t('race.readyTitle')} onClose={onClose}>
      <p>{t('race.readyBody', { n: size })}</p>
      <p class="note">{t('race.readyPenalty', { hint: HINT_PENALTY_MS / 1000, miss: MISTAKE_PENALTY_MS / 1000 })}</p>
      <div class="btn-row">
        <Button variant="primary" onClick={onGo}>
          {t('race.ready')}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          {t('race.notYet')}
        </Button>
      </div>
    </Sheet>
  );
}

/** The ranked result: time with penalties, rank, streak. */
export function ResultStats({ result }: { result: RaceResultView }) {
  return (
    <>
      <p>{result.flagged ? t('race.review') : t('race.rank', { rank: result.rank, total: result.total })}</p>
      {result.penaltyMs > 0 && <p class="note">{t('race.clockPlus', { time: formatTime(result.elapsedMs / 1000), s: Math.round(result.penaltyMs / 1000) })}</p>}
      <div class="stat-grid compact">
        <div class="stat"><span class="stat-label">{t('race.ranked')}</span><span class="stat-value">{formatTime(result.adjustedMs / 1000)}</span></div>
        <div class="stat"><span class="stat-label">#{result.rank}</span><span class="stat-value">{t('race.ofTotal', { total: result.total })}</span></div>
        <div class="stat"><span class="stat-label">{t('race.streak')}</span><span class="stat-value">{result.streak}</span></div>
      </div>
    </>
  );
}

export interface RaceDoneProps {
  result: RaceResultView;
  onBoard: () => void;
  onBack: () => void;
  /** Straight to the Home screen. */
  onHome: () => void;
}

/** Shown on the play screen when the race result arrives. */
export function RaceDoneSheet({ result, onBoard, onBack, onHome }: RaceDoneProps) {
  return (
    <Sheet open title={t('race.doneTitle')} onClose={onBack}>
      <ResultStats result={result} />
      <div class="btn-row">
        <Button variant="primary" onClick={onBoard}>
          {t('race.board')}
        </Button>
        <Button variant="secondary" onClick={onBack}>
          {t('race.doneBack')}
        </Button>
        <Button variant="secondary" onClick={onHome}>
          {t('race.doneHome')}
        </Button>
      </div>
    </Sheet>
  );
}

/** Shown on the play screen when the finished race could not be sent. Retry waits while a send is under way. */
export function RaceSendFailedSheet({ failure, sending, onRetry, onPractice, onHome }: { failure: SendFailure; sending: boolean; onRetry: () => void; onPractice: () => void; onHome: () => void }) {
  return (
    <Sheet open title={t('race.sendFailed')} onClose={onHome}>
      <p>{failure.body}</p>
      <div class="btn-row">
        {failure.canRetry ? (
          <Button variant="primary" onClick={onRetry} disabled={sending}>
            {t('race.retry')}
          </Button>
        ) : (
          <Button variant="primary" onClick={onPractice}>
            {t('daily.practiceToday')}
          </Button>
        )}
        <Button variant="secondary" onClick={onHome}>
          {t('race.doneHome')}
        </Button>
      </div>
    </Sheet>
  );
}
