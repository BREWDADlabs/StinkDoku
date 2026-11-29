import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../../brand/Icon';
import { t } from '../../brand/strings';
import { Button } from '../../brand/ui';
import { calendarMonth, untilNextDaily, type MonthCell } from '../../core/calendar';
import { dailyLabel, playedDays } from '../../core/daily';
import { practicePuzzle } from '../../core/practice';
import { todayUTC } from '../../core/puzzle';
import { useGame } from '../context';
import { RaceCard } from '../race/RaceCard';
import { TopBack } from '../TopBack';

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** What a screen reader says for a day: its date, and whether it was played or missed. */
function cellLabel(c: MonthCell): string {
  const base = dailyLabel(c.date);
  return c.state === 'played' ? `${base}, ${t('daily.played')}` : c.state === 'missed' ? `${base}, ${t('daily.missed')}` : base;
}

/** One calendar month, Monday first: a dragon on each finished day, today ringed. */
function Calendar({ cells, title }: { cells: MonthCell[]; title: string }) {
  const padded = [...cells, ...Array.from({ length: Math.max(0, 42 - cells.length) }, () => null)];
  return (
    <div class="cal" role="group" aria-label={t('daily.calendar', { month: title })}>
      {WEEK.map((d, i) => (
        <b key={`w${i}`} aria-hidden="true">
          {d}
        </b>
      ))}
      {padded.map((c, i) =>
        !c || c.state === 'pad' ? (
          <i key={i} class="pad" aria-hidden="true" />
        ) : (
          <i key={i} class={c.state} role="img" aria-label={cellLabel(c)}>
            {c.state === 'played' ? <Icon name="dragon" /> : c.day}
          </i>
        ),
      )}
    </div>
  );
}

/** Daily: the countdown to the next puzzle, a month calendar, the race card and the practice puzzle (always the same board). */
export function DailyScreen({ now = () => Date.now() }: { now?: () => number }) {
  const { store, nav } = useGame();
  const [offset, setOffset] = useState(0);
  const save = store.save.value;
  const today = todayUTC();
  const month = calendarMonth(today, playedDays(save), offset);
  // The countdown and the date keep up while the screen stays open (across midnight UTC too).
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((k) => k + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const next = untilNextDaily(now());
  const at = next.resetAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  // Practice records nothing; its unfinished game is kept under today's date, like before.
  const practice = (): void => {
    store.startPlay({ mode: 'daily', puzzle: practicePuzzle(), date: todayUTC() });
    nav.push('play');
  };
  return (
    <main class="screen screen-daily screen-safe" data-screen="daily">
      <TopBack />
      <h1>
        <Icon name="calendar" inline /> {t('daily.screenTitle')}
      </h1>
      <p>{t('daily.sub')}</p>
      <p class="note">
        <Icon name="hourglass" inline /> {t('daily.next', { time: next.label, at })}
      </p>
      <div class="cal-head">
        <button type="button" class="cal-nav" aria-label={t('daily.prevMonth')} disabled={!month.canPrev} onClick={() => setOffset(month.offset - 1)}>
          <Icon name="prev" />
        </button>
        <strong>{month.title}</strong>
        <button type="button" class="cal-nav" aria-label={t('daily.nextMonth')} disabled={!month.canNext} onClick={() => setOffset(month.offset + 1)}>
          <Icon name="next" />
        </button>
      </div>
      <Calendar cells={month.cells} title={month.title} />
      <RaceCard />
      <Button variant="secondary" full onClick={practice}>
        {t('daily.practiceToday')}
      </Button>
      <p class="note">{t('daily.practiceNote')}</p>
    </main>
  );
}
