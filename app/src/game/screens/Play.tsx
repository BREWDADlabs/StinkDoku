import { useEffect, useMemo, useState } from 'preact/hooks';
import { haptic } from '../../brand/haptics';
import { t } from '../../brand/strings';
import { showToast } from '../../brand/ui';
import { hintsLeft } from '../../core/hints';
import { canSkipLevel } from '../../core/levels';
import { inTutorial, levelName, levelNameLower } from '../../core/numbering';
import { LESSONS, lessonDue, withLesson } from '../../core/lessons';
import { solve } from '../../core/solver';
import { LessonView } from '../school/Lesson';
import { skipTutorialAndPlay, startCampaign } from '../levelFlow';
import { autoPausable, isPausedView } from '../../core/pause';
import { KEY_TAPHINT } from '../../core/taphint';
import { storage } from '../../platform/storage';
import { Board } from '../board/Board';
import { createInputController } from '../board/input';
import { useGame } from '../context';
import { createFeedback } from '../feedback';
import { H2hPlay } from '../h2h/H2hPlay';
import { RaceDone } from '../race/RaceDone';
import { Coach, PlayedBefore, activeCoach, coachSkipped } from '../play/Coach';
import { noWinYet } from '../../core/firstrun';
import { HintPanel } from '../play/HintPanel';
import { SpeechBubble } from '../play/SpeechBubble';
import { Hud } from '../play/Hud';
import { LostSheet, RestartSheet } from '../play/Sheets';
import { Toolbar } from '../play/Toolbar';
import { useWinFlow } from '../win/useWinFlow';
import { sharedAnimator } from '../../brand/anim';
import { gameAudio, reducedMotion } from '../services';
import { DRAGON, type Play } from '../../core/board';
import type { CoachStep } from '../../core/coach';
import { inviteFlowOrNull } from '../live/liveBoot';
import type { Nav } from '../nav';
import type { GameStore } from '../store/types';
import { dragonSlot } from '../../brand/dragons';
import type { Hint } from '../../core/hints';

/** The one-time "double-tap places a dragon" tip: whether it was shown is kept in storage. */
const tip = {
  shown: (): boolean => Boolean(storage.get(KEY_TAPHINT)),
  markShown: (): void => void storage.set(KEY_TAPHINT, '1'),
  show: (): void => showToast(t('tip.doubleTap')),
};

/** The input controller and feedback reactions for one play screen; the reactions stop when the screen goes away. */
function useControllers(store: GameStore) {
  const input = useMemo(() => createInputController({ store, tip, onHint: () => void store.showHint(), onSwipeCell: () => void haptic('selection') }), [store]);
  const feedback = useMemo(() => createFeedback({ store, audio: gameAudio(), haptic, reducedMotion }), [store]);
  useEffect(() => () => feedback.dispose(), [feedback]);
  return { input, feedback };
}

/** The HUD title: the mode's name, or the level's name in the campaign. */
export function titleOf(store: GameStore): string {
  const mode = store.mode.value;
  if (mode === 'h2h') return t('game.h2hLabel');
  if (mode === 'daily') return t('game.practiceLabel');
  if (mode === 'race') return t('game.raceLabel');
  return levelName(store.level.value ?? 1);
}

/** The out-of-puff sheet and the restart confirmation. */
function Sheets({ store, confirm, setConfirm }: { store: GameStore; confirm: boolean; setConfirm: (v: boolean) => void }) {
  const play = store.play.value;
  const mode = store.mode.value;
  const level = store.level.value;
  const skip = (): void => {
    const next = store.skipLevel();
    if (next === null || level === null) return;
    void startCampaign(store, next);
    showToast(t('lose.skipped', { name: levelNameLower(level) }));
  };
  return (
    <>
      <RestartSheet
        open={confirm}
        race={mode === 'race'}
        onConfirm={() => {
          setConfirm(false);
          store.restart();
        }}
        onCancel={() => setConfirm(false)}
      />
      <LostSheet
        open={Boolean(play?.lost) && !store.held.value}
        canSecondWind={mode === 'campaign' && !play?.secondWindUsed}
        canSkip={mode === 'campaign' && level !== null && canSkipLevel(level, store.lossCount())}
        onSecondWind={() => void store.secondWind()}
        onTryAgain={() => store.tryAgain()}
        onSkip={skip}
      />
    </>
  );
}

/** The Dragon School lesson a campaign level needs first (it pauses the game underneath), or null. */
function useLessonGate(store: GameStore) {
  const puzzle = store.play.value?.puzzle;
  const level = store.level.value;
  const tier = useMemo(() => (puzzle ? Math.min(4, solve(puzzle.n, puzzle.regions).tier) : 0), [puzzle]);
  const due = store.mode.value === 'campaign' && level !== null ? lessonDue(level, tier, store.extras.value.lessons) : null;
  useEffect(() => {
    if (due) store.pause();
  }, [due?.id]);
  if (!due || !puzzle) return null;
  const finish = (): void => {
    store.updateExtras((e) => ({ ...e, lessons: withLesson(e.lessons, due.id) }));
    store.resume();
  };
  const leave = level !== null && inTutorial(level) && inTutorial(store.save.value.unlocked) ? () => void skipTutorialAndPlay(store) : undefined;
  return <LessonView lesson={due} index={LESSONS.indexOf(due)} total={LESSONS.length} onDone={finish} onSkip={finish} onSkipTutorial={leave} level={level} />;
}

/** A player who has not won a level yet, on the first level: "Played before?" is offered here (and on Home). */
const level1New = (store: GameStore): boolean => store.level.value === 1 && noWinYet(store.save.value);

/** For a player still inside the tutorial, on a tutorial level in play: leave it for the level shown as "Level 1". The tutorial stays on the map. */
function tutorialSkip(store: GameStore): (() => void) | undefined {
  const level = store.level.value;
  const play = store.play.value;
  if (store.mode.value !== 'campaign' || level === null || !inTutorial(level) || !play || play.done) return undefined;
  if (!inTutorial(store.save.value.unlocked)) return undefined; // already past the tutorial: this is a replay
  return () => {
    void skipTutorialAndPlay(store);
    showToast(t('map.skippedTutorial'));
  };
}

/** Back to Home: the game is paused where it is (a race and a match keep going), then back one screen, or Home when this is the only one. */
function goHome(store: GameStore, nav: Nav): void {
  store.pause();
  if ((nav.stack.value?.length ?? 0) > 1) nav.back();
  else nav.reset('home');
}

/** Settings from inside a game: the game is paused where it is (a race and a match keep going), and Back returns to it. */
function openSettings(store: GameStore, nav: Nav): void {
  store.pause();
  nav.push('settings');
}

interface PlayBoardProps {
  store: GameStore;
  play: Play;
  input: ReturnType<typeof useControllers>['input'];
  feedback: ReturnType<typeof useControllers>['feedback'];
  flow: ReturnType<typeof useWinFlow>;
  covered: boolean;
  coach: CoachStep | null;
}

/**
 * The board with a cover over it: the pause cover (it hides only the board: Home and the tools stay usable), or,
 * for a game put back after a friend match, the Welcome back cover. One tap on that one and the game is as it was.
 * While a friend's challenge is being answered (its sheet is open, or the Join is at work) the game is held too, but
 * the player has not been anywhere: that cover only says Paused, has nothing to tap, and goes away by itself.
 */
function PlayBoard({ store, play, input, feedback, flow, covered, coach }: PlayBoardProps) {
  const settings = store.settings.value;
  const held = store.held.value;
  const quiet = held && (inviteFlowOrNull()?.holding.value ?? false);
  return (
    <div class="board-area">
      <div class="board-wrap" inert={covered || held}>
        <Board
          puzzle={play.puzzle}
          marks={play.marks}
          patterns={settings.patterns}
          autoShade={settings.autoShade}
          input={input}
          pulseCells={feedback.pulse.value}
          clashCells={feedback.clash.value}
          fx={feedback.fx.value}
          popIndex={feedback.pop.value}
          asleep={store.asleep.value}
          reveal={flow.reveal}
          ceremony={flow.ceremony}
          hiddenDragon={flow.hiddenDragon}
          hintCells={store.hint.value?.cells ?? (coach && coach.cell >= 0 ? [coach.cell] : undefined)}
          scratchCells={store.hint.value ? ruledOut(store.hint.value) : coach?.kind === 'scratch' ? [coach.cell] : undefined}
          highlight={store.hint.value?.highlight}
        />
      </div>
      <SpeechBubble voice={feedback.voice.value} />
      {quiet && (
        <div class="pause-cover hold-cover" data-cover="quiet">
          {t('park.paused')}
        </div>
      )}
      {held && !quiet && (
        <button type="button" class="pause-cover hold-cover" onClick={() => store.hold(false)}>
          {t('park.welcomeBack')}
        </button>
      )}
      {covered && !held && (
        <button type="button" class="pause-cover" aria-label={t('game.paused')} onClick={() => store.resume()}>
          {t('game.paused')}
        </button>
      )}
    </div>
  );
}

/** The dragon of the area a hint is about (a hint kept from an older version does not say: then the area of its first square). */
function hintSpeaker(play: NonNullable<GameStore['play']['value']>, hint: { cells: number[]; speaker?: number }): number | undefined {
  if (hint.speaker !== undefined) return dragonSlot(hint.speaker);
  const cell = hint.cells[0];
  return cell === undefined ? undefined : dragonSlot(play.puzzle.regions[cell] ?? 0);
}

/** The squares of a hint that are to be scratched out: a step that places no dragon. They never wear the "place here" ring. */
const ruledOut = (hint: Hint): readonly number[] | undefined => (hint.kind === 'step' && !hint.placement ? hint.cells : undefined);

/** The play screen: HUD, board, coach or hint, toolbar, and the sheets for losing, restarting and winning. */
export function PlayScreen() {
  const { store, nav } = useGame();
  const [confirm, setConfirm] = useState(false);
  const { input, feedback } = useControllers(store);
  const flow = useWinFlow({ store, nav, animator: sharedAnimator() });
  // Leaving the board by any road (the phone's Back button too) stops its clock; a race and a match keep going.
  useEffect(() => () => void (autoPausable(store.mode.peek() ?? undefined) && store.pause()), [store]);
  const play = store.play.value;
  const lesson = useLessonGate(store);
  const held = store.held.value; // behind the Welcome back cover nothing else is offered: no lesson, hint, coach or sheet
  if (!play || (lesson && !held)) return lesson ?? <main class="screen-play" data-screen="play" />;
  const mode = store.mode.value;
  const paused = store.paused.value;
  const covered = isPausedView({ hasGame: true, paused, completed: play.done, hearts: play.puffs, mode: mode ?? undefined });
  // A coached board keeps its (smaller) size while a hint is open in place of the coach, so the board never changes size.
  const coachStep = held ? null : activeCoach(store.level.value, play, mode);
  const coach = store.hint.value ? null : coachStep;
  return (
    <main class="screen-play screen-safe" data-screen="play" data-coached={coachStep ? '' : undefined} data-revealing={flow.bar ? '' : undefined} data-hinted={store.hint.value && !held && !covered ? '' : undefined}>
      <Hud title={titleOf(store)} puffs={play.puffs} elapsedMs={store.elapsedMs} paused={paused} dragons={{ placed: play.marks.filter((m) => m === DRAGON).length, size: play.puzzle.n }} onHome={() => goHome(store, nav)} onSettings={() => openSettings(store, nav)} onSkipTutorial={tutorialSkip(store)} />
      <PlayBoard store={store} play={play} input={input} feedback={feedback} flow={flow} covered={covered} coach={coach} />
      {flow.bar}
      <div class="under-board">
        {coach && <Coach step={coach} level={store.level.value} onSkip={() => (coachSkipped.value = true)} playedBefore={level1New(store)} headerSkips={tutorialSkip(store) !== undefined} onLinked={() => void startCampaign(store, store.save.peek().unlocked)} />}
        {!coach && !store.hint.value && !held && level1New(store) && (
          <div class="link-offer">
            <PlayedBefore onLinked={() => void startCampaign(store, store.save.peek().unlocked)} />
          </div>
        )}
        {store.hint.value && !held && !covered && <HintPanel hint={store.hint.value} size={play.puzzle.n} speaker={hintSpeaker(play, store.hint.value)} nth={Math.max(0, play.hintsUsed - 1)} onMark={() => { const speaker = hintSpeaker(play, store.hint.value as NonNullable<typeof store.hint.value>); const before = store.play.peek(); if (store.markHint() && store.play.peek() !== before && speaker !== undefined) feedback.marked(speaker); }} onDismiss={() => store.dismissHint()} />}
      </div>
      <Toolbar
        canUndo={play.undo.length > 0}
        canRedo={play.redo.length > 0}
        hintsLeft={hintsLeft(play.hintsUsed)}
        paused={paused}
        over={play.done || play.lost}
        canPause={mode !== 'race' && mode !== 'h2h'}
        locked={mode === 'h2h'}
        inert={held}
        onUndo={() => store.undo()}
        onRedo={() => store.redo()}
        onHint={() => void store.showHint()}
        onPause={() => (paused ? store.resume() : store.pause())}
        onRestart={() => (play.marks.some((m) => m !== 0) || store.elapsedMs.peek() > 10_000 ? setConfirm(true) : store.restart())}
      />
      <Sheets store={store} confirm={confirm} setConfirm={setConfirm} />
      {flow.sheets}
      <RaceDone />
      <H2hPlay />
    </main>
  );
}
