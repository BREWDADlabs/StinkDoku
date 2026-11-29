// The daily race leaderboard sheet.
import { useEffect, useState } from 'preact/hooks';
import { t } from '../../brand/strings';
import { Button, Sheet, showToast } from '../../brand/ui';
import { dailyLabel } from '../../core/daily';
import { todayUTC } from '../../core/puzzle';
import { formatTime } from '../../core/time';
import type { Leaderboard } from '../../platform/apiTypes';
import { friendErrorMessage } from '../../platform/friends';
import type { RaceDeps } from './controller';

/** The UTC day before today, as YYYY-MM-DD. Noon is used so the step back cannot cross a day boundary. */
const yesterday = (): string => {
  const d = new Date(todayUTC() + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

function Rows({ board }: { board: Leaderboard }) {
  if (board.entries.length === 0) return <p class="note">{t('race.empty')}</p>;
  return (
    <ol class="lb-rows">
      {board.entries.map((e) => (
        <li key={e.rank} class={board.me && e.rank === board.me.rank ? 'lb-row me' : 'lb-row'}>
          <span>
            {e.rank}. {e.nickname}
            {e.hints > 0 && <small class="note"> {t('race.hinted')}</small>}
          </span>
          <span>
            {formatTime((e.adjustedMs || e.elapsedMs) / 1000)}
            {e.penaltyMs > 0 && <small class="note"> {t('race.penalty', { s: Math.round(e.penaltyMs / 1000) })}</small>}
          </span>
        </li>
      ))}
    </ol>
  );
}

export interface LeaderboardSheetProps {
  open: boolean;
  deps: RaceDeps;
  onClose: () => void;
}

/** The daily race board: yesterday or today, everyone or friends. */
export function LeaderboardSheet({ open, deps, onClose }: LeaderboardSheetProps) {
  const [date, setDate] = useState(todayUTC());
  const [scope, setScope] = useState<'global' | 'friends'>('global');
  const [board, setBoard] = useState<Leaderboard | null>(null);
  useEffect(() => {
    if (!open) return;
    // Latest request wins: a slower answer to an earlier day or scope must not replace the board asked for since.
    let current = true;
    setBoard(null);
    deps.leaderboard(date, scope).then(
      (next) => {
        if (current) setBoard(next);
      },
      (error: unknown) => {
        if (!current) return;
        if (scope === 'friends') {
          showToast(friendErrorMessage(error as { code?: string }));
          setScope('global');
        } else showToast(t('race.boardDown'));
      },
    );
    return () => {
      current = false;
    };
  }, [open, date, scope]);
  const today = todayUTC();
  const dayBefore = yesterday();
  return (
    <Sheet open={open} title={t('race.leaderTitle')} onClose={onClose}>
      <div class="btn-row" role="group" aria-label={dailyLabel(date)}>
        <Button variant="secondary" aria-pressed={date === dayBefore} onClick={() => setDate(dayBefore)}>
          {t('race.yesterday')}
        </Button>
        <strong>{dailyLabel(date)}</strong>
        <Button variant="secondary" aria-pressed={date === today} onClick={() => setDate(today)}>
          {t('race.today')}
        </Button>
      </div>
      <div class="btn-row" role="group" aria-label={t('race.scope')}>
        <Button variant="secondary" aria-pressed={scope === 'global'} onClick={() => setScope('global')}>
          {t('race.everyone')}
        </Button>
        <Button variant="secondary" aria-pressed={scope === 'friends'} onClick={() => setScope('friends')}>
          {t('race.friends')}
        </Button>
      </div>
      {board ? <Rows board={board} /> : <p class="note">{t('race.loading')}</p>}
    </Sheet>
  );
}
