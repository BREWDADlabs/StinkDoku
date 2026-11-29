import { SpeechBubble } from '../play/SpeechBubble';
import { Companion } from '../play/Coach';
import { useEffect, useMemo } from 'preact/hooks';
import { haptic } from '../../brand/haptics';
import { t, type StringKey } from '../../brand/strings';
import { Button } from '../../brand/ui';
import { CLAW, DRAGON, isWon } from '../../core/board';
import type { Lesson } from '../../core/lessons';
import { nextStep } from '../../core/solver';
import { defaultExtras, defaultSave, defaultSettings } from '../../platform/saveTypes';
import { Board } from '../board/Board';
import { createInputController } from '../board/input';
import { createFeedback } from '../feedback';
import { reducedMotion, gameAudio } from '../services';
import { createGameStore } from '../store/store';
import type { GameStore, Persistence } from '../store/types';

/** A lesson never touches the player's save: it loads defaults and drops every write. */
const scratch: Persistence = {
  loadSave: defaultSave,
  writeSave: () => true,
  loadSettings: defaultSettings,
  writeSettings: () => true,
  loadExtras: defaultExtras,
  writeExtras: () => true,
};

/**
 * The square the lesson points at: where the next dragon goes, or the first square to scratch out. A scratch on a real
 * dragon square comes first (`clear`): the solver must not be told that square is out, and a double-tap there would
 * only take the scratch off and put it back.
 */
export function lessonPointer(store: GameStore, lesson: Lesson): { cell: number; place: boolean; clear?: true } | null {
  const play = store.play.value;
  if (!play) return null;
  const hidden = play.marks.findIndex((m, i) => m === CLAW && lesson.solution[Math.floor(i / lesson.n)] === i % lesson.n);
  if (hidden >= 0) return { cell: hidden, place: false, clear: true };
  const dragons = play.marks.flatMap((m, i) => (m === DRAGON ? [i] : []));
  const known = play.marks.map((m) => m !== 0);
  const step = nextStep(lesson.n, lesson.regions, dragons, known);
  if (!step) return null;
  if (step.place !== null) return { cell: step.place, place: true };
  const cell = step.eliminate.find((c) => !known[c]);
  return cell === undefined ? null : { cell, place: false };
}

export interface LessonViewProps {
  lesson: Lesson;
  index: number;
  total: number;
  onDone: () => void;
  onSkip: () => void;
  /** In the tutorial: leave the whole tutorial from here. */
  onSkipTutorial?: () => void;
  /** The level this lesson comes before: the green dragon beside the instruction is as old as that level. Left out in Dragon School. */
  level?: number | null;
}

/** One lesson: the idea in a sentence, then the little board played with a glowing square showing the way. */
export function LessonView({ lesson, index, total, onDone, onSkip, onSkipTutorial, level }: LessonViewProps) {
  const store = useMemo(() => {
    const s = createGameStore({ persistence: scratch });
    s.startPlay({ mode: 'campaign', puzzle: { n: lesson.n, regions: lesson.regions, solution: lesson.solution } });
    return s;
  }, [lesson]);
  const input = useMemo(() => createInputController({ store, onSwipeCell: () => void haptic('selection') }), [store]);
  const feedback = useMemo(() => createFeedback({ store, audio: gameAudio(), haptic, reducedMotion }), [store]);
  useEffect(() => () => (feedback.dispose(), store.dispose()), [feedback, store]);
  const play = store.play.value;
  if (!play) return null;
  const won = isWon(play);
  const pointer = won || play.lost ? null : lessonPointer(store, lesson);
  return (
    <main class="screen-lesson screen-safe" data-screen="lesson" data-lesson={lesson.id}>
      <p class="note">{t('school.lessonLabel', { n: index + 1, total })}</p>
      <h1>{t(`school.${lesson.id}.name` as StringKey)}</h1>
      <p class="lesson-body">{t(`school.${lesson.id}.body` as StringKey)}</p>
      <div class="board-wrap">
        <Board puzzle={play.puzzle} marks={play.marks} input={input} pulseCells={feedback.pulse.value} fx={feedback.fx.value} popIndex={feedback.pop.value} hintCells={pointer ? [pointer.cell] : undefined} />
        <SpeechBubble voice={feedback.voice.value} />
      </div>
      <div class="coach lesson-coach">
        {level !== undefined && <Companion level={level} />}
        <p class="coach-text" role="status" aria-live="polite">
          {won ? t('school.complete') : pointer ? t(pointer.place ? 'school.next.place' : pointer.clear ? 'school.next.clear' : 'school.next.scratch') : ''}
        </p>
      </div>
      <div class="lesson-actions">
        {won ? (
          <Button variant="primary" onClick={onDone}>
            {t('school.done')}
          </Button>
        ) : (
          <>
            {play.lost && (
              <Button variant="primary" onClick={() => store.restart()}>
                {t('school.again')}
              </Button>
            )}
            <Button variant="text" onClick={onSkip}>
              {t('school.skip')}
            </Button>
            {onSkipTutorial && (
              <Button variant="text" onClick={onSkipTutorial}>
                {t('game.skipTutorial')}
              </Button>
            )}
          </>
        )}
      </div>
    </main>
  );
}
