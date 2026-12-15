import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { Dragon } from '../../brand/Dragon';
import { Egg } from '../../brand/Egg';
import { Typewriter } from '../../brand/Typewriter';
import { t, type StringKey } from '../../brand/strings';
import { Button, showToast } from '../../brand/ui';
import { accountServices } from '../accountServices';
import { UiArt } from '../art';
import { reducedMotion } from '../services';
import { LinkJoinSheet } from '../settings/LinkSheets';
import { coachStep, companionStage, type CoachStep } from '../../core/coach';
import type { Play } from '../../core/board';

/** Set when the player skips the tips; the coach stays away until the app is opened again. */
export const coachSkipped = signal(false);

/** The coach line for this board, or null when there is nothing to say (skipped, not a coached level, or over). */
export function activeCoach(level: number | null, play: Play, mode: string | null): CoachStep | null {
  if (coachSkipped.value || mode !== 'campaign') return null;
  return coachStep(level, play);
}

/** "Played before?": enter a link code from another device. Only a brand-new player is offered it. */
export function PlayedBefore({ onLinked }: { onLinked: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="text" onClick={() => setOpen(true)}>
        {t('coach.playedBefore')}
      </Button>
      {open && <LinkJoinSheet open deps={accountServices().identity} say={showToast} onClose={() => setOpen(false)} onLinked={onLinked} />}
    </>
  );
}

/** The green dragon, as old as the tutorial level: an egg first, then a hatchling, young, teen and the adult. */
export function Companion({ level }: { level: number | null }) {
  const stage = companionStage(level);
  if (stage === 5) return <UiArt name="coach" />; // grown up: the coach illustration
  return stage === 1 ? <Egg mood="wobble" size="4.5rem" /> : <Dragon slot={2} stage={stage} size="4.5rem" />;
}

/** The green dragon with a speech bubble: one line, and a way out. The square to tap is lit by the board's hint ring. */
/** `firstTip`: the very first line of the very first board. Its only ways out are the header's Skip the tutorial and, for a returning player, Played before?; Skip the tips comes from the second tip on. */
export function Coach({ step, onSkip, level = null, playedBefore = false, firstTip = false, onLinked = () => undefined }: { step: CoachStep; onSkip: () => void; level?: number | null; playedBefore?: boolean; firstTip?: boolean; onLinked?: () => void }) {
  return (
    <section class="coach" aria-label={t('coach.mascot')}>
      <Companion level={level} />
      <div class="coach-bubble">
        <p class="coach-text" role="status" aria-live="polite">
          <Typewriter text={t(step.textKey as StringKey)} instant={reducedMotion()} />
        </p>
        <div class="coach-links">
          {!firstTip && (
            <Button variant="text" onClick={onSkip}>
              {t('coach.skip')}
            </Button>
          )}
          {playedBefore && <PlayedBefore onLinked={onLinked} />}
        </div>
      </div>
    </section>
  );
}
