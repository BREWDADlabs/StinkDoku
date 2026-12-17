import { t } from '../../brand/strings';
import { Button, Flames, Sheet, StatCard } from '../../brand/ui';
import { flameHeadline } from '../../core/rating';
import { formatTime } from '../../core/time';
import type { WinState } from '../store/win';
import { useEffect } from 'preact/hooks';
import { cueFlames } from '../rewardCues';
import { reducedMotion } from '../services';

export interface ResultsSheetProps {
  open: boolean;
  win: WinState;
  onNext: () => void;
  onLevels: () => void;
  onShare: () => void;
  /** After a tutorial win, while the player is still inside the tutorial: leave it for Level 1. */
  onSkipTutorial?: () => void;
}

/** Why this win earned fewer than three flames, in one line. */
function missedLine({ hints, puffs, relaxed }: NonNullable<WinState['missed']>) {
  if (relaxed) return 'win.missRelaxed' as const;
  if (hints && puffs) return 'win.missBoth' as const;
  return hints ? ('win.missHints' as const) : ('win.missPuffs' as const);
}

/** The results after a win: flames, why one was missed, time, the par line and (on a replay) the best time, with Next. */
export function ResultsSheet({ open, win, onNext, onLevels, onShare, onSkipTutorial }: ResultsSheetProps) {
  const r = win.result;
  const campaign = win.mode === 'campaign';
  useEffect(() => (open ? cueFlames(r.stars, reducedMotion()) : undefined), [open, r.stars]);
  return (
    <Sheet open={open} title={flameHeadline(r.stars)} onClose={onNext}>
      <div class="results">
        <Flames count={r.stars} class="results-flames" />
        <p>{t('win.cozy')}</p>
        {r.stars < 3 && win.missed && <p class="note">{t(missedLine(win.missed))}</p>}
        {r.par !== null && (
          <p class="note">
            {t('win.parLine', { par: formatTime(r.par) })}. {r.underPar ? t('win.underPar') : t('win.overPar')}
          </p>
        )}
        <div class="results-stats">
          <StatCard label={t('win.timeLabel')}>{formatTime(r.seconds)}</StatCard>
          {!r.firstTime && <StatCard label={r.newBestTime ? t('win.newBest') : t('win.bestTime')}>{formatTime(r.bestSeconds)}</StatCard>}
        </div>
        <Button variant="go" full onClick={onNext}>
          {campaign ? t('game.nextLevel') : t('win.done')}
        </Button>
        {campaign && (
          <Button variant="text" full onClick={onLevels}>
            {t('win.levels')}
          </Button>
        )}
        <Button full onClick={onShare}>
          {t('game.share')}
        </Button>
        {onSkipTutorial && (
          <Button variant="text" full onClick={onSkipTutorial}>
            {t('game.skipTutorial')}
          </Button>
        )}
      </div>
    </Sheet>
  );
}
