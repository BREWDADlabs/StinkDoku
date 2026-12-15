import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Animator } from '../../brand/anim';
import { WIN_SLOT, pickWinSlot } from '../../brand/animMath';
import { dragonSlot } from '../../brand/dragons';
import { t } from '../../brand/strings';
import { Confetti } from '../../brand/ui';
import { DRAGON } from '../../core/board';
import { flameEmoji } from '../../core/rating';
import { formatTime } from '../../core/time';
import { skipTutorialAndPlay, startCampaign } from '../levelFlow';
import { inTutorial, levelNameLower } from '../../core/numbering';
import { share } from '../../platform/native';
import type { LibraryScene } from '../../platform/scenes';
import { useSceneMusic } from './sceneMusic';
import { winFrameDragon } from '../art';
import { resultsShown } from '../badgeWatch';
import type { Nav } from '../nav';
import { nextScene, reducedMotion as defaultReduced, sceneLibrary } from '../services';
import type { GameStore } from '../store/types';
import type { WinState } from '../store/win';
import { tierEndCard, type TierEndCard } from '../../core/tiers';
import { ceremonyHome } from './Ceremony';
import { TierCardSheet } from './TierCard';
import { createRevealController, type RevealController } from './reveal';
import { RevealBar } from './RevealLayer';
import { ResultsSheet } from './ResultsSheet';

type Phase = 'idle' | 'ceremony' | 'reveal' | 'results';
/** How long a win waits for its picture to load before going on to the results without one. */
const PICTURE_WAIT_MS = 1500;
/** How long a milestone win waits for the performing dragon's win clips before green (or no dragon) takes over. */
const CLIPS_WAIT_MS = 1200;
interface Picture {
  scene: LibraryScene;
  url: string;
}

export interface WinFlowDeps {
  store: GameStore;
  nav: Nav;
  animator: Animator;
  loadScene?: () => Promise<Picture | null>;
  reducedMotion?: () => boolean;
}

export interface WinFlow {
  reveal: { controller: RevealController; scene: LibraryScene; url: string; dragon: number } | null;
  ceremony: { animator: Animator; slot: number; onImpact: (target: number) => void } | null;
  hiddenDragon: number | null;
  /** Skip, Replay and Continue: drawn under the board. */
  bar: ComponentChildren;
  /** The results sheet and the celebration. */
  sheets: ComponentChildren;
}

interface Refs {
  ctrl: { current: RevealController | null };
  pic: { current: Picture | null };
  /** The dragon (0-based palette slot) that does this win's ceremony. */
  slot: { current: number };
}

/** The palette slots of the dragons standing on the board. */
function slotsOnBoard(play: { marks: readonly number[]; puzzle: { regions: readonly number[] } } | null): number[] {
  if (!play) return [];
  const found = new Set<number>();
  play.marks.forEach((m, i) => {
    if (m === DRAGON) found.add(dragonSlot(play.puzzle.regions[i] ?? 0));
  });
  return [...found];
}

/** What the flow does: note the revealed scene, go to the next level, build a reveal controller. */
function actions(deps: Required<WinFlowDeps>, win: WinState | null, refs: Refs, showCard: (c: TierEndCard) => void) {
  const { store, nav, reducedMotion } = deps;
  const record = (p: Picture): void => {
    const first = new Date().toISOString().slice(0, 10);
    store.updateExtras((e) => (e.scenes[p.scene.id] ? e : { ...e, scenes: { ...e.scenes, [p.scene.id]: { first, level: store.level.value } } }));
  };
  const goNext = (): void => {
    const level = store.level.value;
    if (win?.mode === 'campaign' && level !== null) void startCampaign(store, level + 1);
    else nav.reset('home');
  };
  /** After the results: a milestone shows its card (end of tier or milestone), then the next level. */
  const afterResults = (): void => {
    const level = store.level.value;
    const card = win?.mode === 'campaign' && level !== null ? tierEndCard(level, store.save.value.levels) : null;
    if (card) showCard(card);
    else goNext();
  };
  const makeReveal = (deferFlip: boolean, after: () => void): void => {
    const p = refs.pic.current;
    if (!p || !win) return after();
    refs.ctrl.current?.destroy();
    refs.ctrl.current = createRevealController({ n: win.n, reducedMotion: reducedMotion(), deferFlip, onShown: () => (sceneLibrary().markShown(p.scene.id), record(p)), onContinue: after });
  };
  return { goNext, afterResults, makeReveal };
}

/**
 * Starts the win sequence when a win appears. The board turns into the picture straight away, as a reward for every
 * win (on milestone levels the ceremony dragon flies in and opens it); the results follow when the picture closes.
 * With no picture, or one that is slow to load, the results come on their own.
 */
function useSequence(deps: Required<WinFlowDeps>, win: WinState | null, refs: Refs, set: { phase: (p: Phase) => void; party: (p: boolean) => void; card: (c: TierEndCard | null) => void }, makeReveal: (d: boolean, a: () => void) => void): void {
  const { animator, loadScene, reducedMotion } = deps;
  useEffect(() => {
    refs.ctrl.current?.destroy();
    refs.ctrl.current = null;
    refs.pic.current = null;
    set.party(false);
    set.card(null);
    if (!win) {
      set.phase('idle');
      return undefined;
    }
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    // Which dragon performs: one that has its own win clips, preferring a dragon that is on the board. Its clips start
    // loading now (the picture is loading too), and green performs if the chosen dragon's are not ready in time.
    const chosen = pickWinSlot(animator.winSlots(), win.mode === 'campaign' ? win.level : null, slotsOnBoard(deps.store.play.value));
    refs.slot.current = chosen;
    // The ceremony starts once the picture and the performer's clips are both ready (the clips get a short wait, then green or no dragon).
    const clips = win.milestone ? Promise.race([animator.wantWin(chosen), new Promise<void>((r) => timers.push(setTimeout(r, CLIPS_WAIT_MS)))]) : Promise.resolve();
    const loaded = loadScene().then((p) => {
      if (!cancelled) refs.pic.current = p;
    });
    const results = (): void => {
      set.phase('results');
      set.party(!reducedMotion());
    };
    let started = false;
    const begin = (): void => {
      if (cancelled || started) return;
      started = true;
      if (!refs.pic.current) {
        timers.push(setTimeout(results, 350));
        return;
      }
      const performer = [chosen, WIN_SLOT].find((s) => animator.canWin(s));
      if (performer !== undefined) refs.slot.current = performer;
      const dragon = win.milestone && performer !== undefined && !reducedMotion();
      makeReveal(dragon, results);
      set.phase(dragon ? 'ceremony' : 'reveal');
    };
    void Promise.all([loaded, clips]).then(begin);
    timers.push(setTimeout(begin, PICTURE_WAIT_MS));
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      refs.ctrl.current?.destroy(); // a reveal still running when the screen goes must not carry on by itself
    };
  }, [win]);
}

/** The win flow: the picture reveal right after every win (the ceremony first on milestone levels), then the results, then Next. */
export function useWinFlow(input: WinFlowDeps): WinFlow {
  const deps: Required<WinFlowDeps> = { loadScene: nextScene, reducedMotion: defaultReduced, ...input };
  const { store, nav, animator, reducedMotion } = deps;
  const win = store.win.value;
  const [phase, setPhase] = useState<Phase>('idle');
  const [party, setParty] = useState(false);
  const refs: Refs = { ctrl: useRef<RevealController | null>(null), pic: useRef<Picture | null>(null), slot: useRef<number>(WIN_SLOT) };
  const [card, setCard] = useState<TierEndCard | null>(null);
  const { goNext, afterResults, makeReveal } = actions(deps, win, refs, setCard);
  useEffect(() => {
    resultsShown.value = phase === 'results';
    return () => {
      resultsShown.value = false;
    };
  }, [phase]);
  useSequence(deps, win, refs, { phase: setPhase, party: setParty, card: setCard }, makeReveal);
  const play = store.play.value;
  const ctrl = refs.ctrl.current;
  const pic = refs.pic.current;
  const active = Boolean(ctrl && pic && (phase === 'ceremony' || phase === 'reveal'));
  useSceneMusic(active ? (pic?.scene ?? null) : null, store.extras.value.prefs.music, store.extras.value.prefs.musicVolume);
  const dragons = play ? play.marks.flatMap((m, i) => (m === DRAGON ? [i] : [])) : [];
  return {
    reveal: active && ctrl && pic ? { controller: ctrl, scene: pic.scene, url: pic.url, dragon: winFrameDragon(win?.mode === 'campaign' ? win.level : null) } : null,
    ceremony: phase === 'ceremony' ? { animator, slot: refs.slot.current, onImpact: (target) => refs.ctrl.current?.begin(target) } : null,
    hiddenDragon: phase === 'ceremony' && play ? ceremonyHome(dragons, play.puzzle.regions, refs.slot.current) : null,
    bar: active && ctrl ? <RevealBar controller={ctrl} reducedMotion={reducedMotion()} /> : null,
    sheets: (
      <>
        {party && <Confetti />}
        {card && (
          <TierCardSheet
            card={card}
            onContinue={() => {
              setCard(null);
              goNext();
            }}
          />
        )}
        {win && (
          <ResultsSheet
            open={phase === 'results' && !card}
            win={win}
            onNext={afterResults}
            onLevels={() => nav.push('levels')}
            onSkipTutorial={win.mode === 'campaign' && inTutorial(store.save.value.unlocked) ? () => void skipTutorialAndPlay(store) : undefined}
            onShare={() => void share({ text: t('win.shareText', { name: win.level === null ? '' : levelNameLower(win.level), flames: flameEmoji(win.result.stars), time: formatTime(win.result.seconds) }) })}
          />
        )}
      </>
    ),
  };
}
