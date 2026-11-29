import { computed, type ReadonlySignal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import { Icon } from '../../brand/Icon';
import { t } from '../../brand/strings';
import { Puffs, StatCard } from '../../brand/ui';
import { formatTime } from '../../core/time';

export interface HudProps {
  /** e.g. "Level 12" or "Daily". */
  title: string;
  puffs: number;
  /** The game clock in ms. Passed as the signal itself, never its value, so the clock's own text is all that follows it (see Clock). */
  elapsedMs: ReadonlySignal<number>;
  paused: boolean;
  /** Dragons placed and the board size, shown as "2 / 5 dragons". */
  dragons?: { placed: number; size: number };
  /** Back to Home (the game keeps its place). */
  onHome?: () => void;
  /** Open Settings (the game keeps its place). */
  onSettings?: () => void;
  /** Shown on tutorial levels: jump to the level shown as "Level 1". */
  onSkipTutorial?: () => void;
}

/**
 * The clock's text. The text is a computed signal given to Preact as a child, so Preact writes the one text node when
 * the shown second changes and nothing is rendered or compared around it. The game clock ticks four times a second, and
 * reading its value in the play screen would render the whole board again at that rate while nothing is touched.
 */
function Clock({ elapsedMs, paused }: { elapsedMs: ReadonlySignal<number>; paused: boolean }) {
  const text = useMemo(() => computed(() => formatTime(elapsedMs.value / 1000)), [elapsedMs]);
  return <span class={paused ? 'time paused' : 'time'}>{text}</span>;
}

/** The numbers above the board: which game, puff power and the clock. The clock blinks red while paused. */
export function Hud({ title, puffs, elapsedMs, paused, dragons, onHome, onSettings, onSkipTutorial }: HudProps) {
  return (
    <section class="hud" aria-label={title}>
      {onHome && (
        <button type="button" class="hud-home" aria-label={t('game.home')} onClick={onHome}>
          <Icon name="home" />
        </button>
      )}
      {onSettings && (
        <button type="button" class="hud-home hud-settings" aria-label={t('game.settings')} onClick={onSettings}>
          <Icon name="settings" />
        </button>
      )}
      {onSkipTutorial && (
        <button type="button" class="hud-skip" onClick={onSkipTutorial}>
          {t('game.skipTutorial')}
        </button>
      )}
      <h1 class="hud-title">{title}</h1>
      {dragons && <p class="hud-count">{t('hud.dragons', { n: dragons.placed, total: dragons.size })}</p>}
      <StatCard label={t('game.puff')}>
        <Puffs left={puffs} />
      </StatCard>
      <StatCard label={t('game.time')}>
        <Clock elapsedMs={elapsedMs} paused={paused} />
      </StatCard>
    </section>
  );
}
