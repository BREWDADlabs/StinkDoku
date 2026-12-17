// Feedback: sounds, haptics, toasts and board effects that react to what the store says happened.
//  placed -> hop + place sound + light haptic       wrong -> puff from under the tail + puff sound + error haptic
//  lineDone -> a 240 ms pulse along the row, column and area + lineDone sound
//  A wrong dragon answers in ONE place, its own speech bubble: its line, then why when the reason is visible (touching, same
//  row, same column, same color). There is no second message at the bottom of the screen.
// All motion is off under reduced motion; sounds and haptics follow their own settings.
import { effect, signal, untracked, type Signal } from '@preact/signals';
import { t } from '../brand/strings';
import { dragonSlot } from '../brand/dragons';
import { lineFor } from '../brand/voiceLines';
import type { GameAudio } from '../brand/audio';
import { START_PUFFS } from '../core/board';
import { clashCells, type FeedbackEvent, type WrongReason } from '../core/feedback';
import { hintsLeft } from '../core/hints';
import { isTutorialLevel } from '../core/levels';
import type { GameStore } from './store/types';

export const PULSE_MS = 240;
export const POP_MS = 600;
export const PUFF_FX_MS = 1200; // the puff clip (1080 ms) and its fade-out (brand/animMath.ts BLEND_MS)

export interface PuffFx {
  id: number;
  index: number;
  slot: number;
}

/** How long a speech bubble stays up. */
const VOICE_MS = 2600;
/** A mistake bubble also carries the reason, so it stays a little longer. */
const MISTAKE_MS = 3600;

/** A line a dragon is saying in a bubble. */
export interface Voiced {
  id: number;
  slot: number;
  text: string;
  /** The move the dragon makes while it speaks (a library clip name), if any. */
  clip?: string;
  /** What the line is about: a mistake line sits under the board, a win line over it. */
  kind?: 'win' | 'mistake' | 'hint' | 'marked' | 'yawn';
}

export interface FeedbackDeps {
  store: GameStore;
  audio: GameAudio;
  haptic: (kind: string) => Promise<void>;
  reducedMotion: () => boolean;
}

export interface Feedback {
  /** Cells pulsing along the row, column and area just completed. */
  pulse: Signal<number[]>;
  /** The placed dragons that make the last mistake wrong: outlined while its bubble is up (also when motion is reduced). */
  clash: Signal<number[]>;
  /** The square whose dragon just landed (it hops in). */
  pop: Signal<number | null>;
  /** Puff effects playing over squares. */
  fx: Signal<PuffFx[]>;
  /** The dragon that gave a hint nods and says a short line, once the hint was marked. */
  marked(slot: number): void;
  /** The dragon speaking now, if any. */
  voice: Signal<Voiced | null>;
  dispose(): void;
}

const REASONS: Record<WrongReason, Parameters<typeof t>[0]> = {
  touch: 'game.wrong.touch',
  row: 'game.wrong.row',
  col: 'game.wrong.col',
  color: 'game.wrong.color',
};

/** Why a dragon was wrong, when there is something to say: the visible reason, on a tutorial level the pointer to the tip, or
 * (with nothing to point at) a nudge toward a hint while one is left. */
export function wrongText(reason: WrongReason | null, tutorial: boolean, hintsLeft = 0): string {
  if (reason) return t(REASONS[reason]);
  if (tutorial) return t('game.wrong.tutorial');
  return hintsLeft > 0 ? t('game.wrong.nudge') : '';
}

interface Ctx extends Feedback {
  deps: FeedbackDeps;
  after(ms: number, fn: () => void): void;
  nextId(): number;
  /** Slot of the dragon placed last (it speaks when the board is won). */
  lastSlot: number;
  /** How often each dragon has spoken at each moment, so their lines take turns. */
  said: Map<string, number>;
  /** Which mistake the outline belongs to, so an older timer never clears a newer outline. */
  clashId: number;
}

const SAYS_WITH: Partial<Record<'win' | 'mistake' | 'hint' | 'marked' | 'yawn', string>> = { mistake: 'surprised', marked: 'nod', yawn: 'yawn' };

function say(c: Ctx, slot: number, kind: 'win' | 'mistake' | 'hint' | 'marked' | 'yawn', why = '', clip = SAYS_WITH[kind]): void {
  const s = dragonSlot(slot);
  const id = c.nextId();
  const nth = c.said.get(`${s} ${kind}`) ?? 0;
  c.said.set(`${s} ${kind}`, nth + 1);
  const line = lineFor(s, kind, nth);
  c.voice.value = { id, slot: s, text: why ? `${line} ${why}` : line, clip, kind };
  c.after(why ? MISTAKE_MS : VOICE_MS, () => {
    if (c.voice.value?.id === id) c.voice.value = null;
  });
}

/** A board won with no wrong dragon and no puff lost (the count is not saved, so a resumed board is judged by its puffs too). */
function flawless(c: Ctx): boolean {
  const play = c.deps.store.play.value;
  return play !== null && (play.wrongs ?? 0) === 0 && play.puffs >= START_PUFFS;
}

/** Outlines the dragons that make a wrong dragon wrong, for as long as the reason is on screen. */
function showClash(c: Ctx, e: Extract<FeedbackEvent, { type: 'wrong' }>): void {
  const play = c.deps.store.play.value;
  const cells = play ? clashCells(play, e.index, e.reason) : [];
  c.clash.value = cells;
  if (cells.length === 0) return;
  const id = c.nextId();
  c.clashId = id;
  c.after(MISTAKE_MS, () => {
    if (c.clashId === id) c.clash.value = [];
  });
}

function onWrong(c: Ctx, e: Extract<FeedbackEvent, { type: 'wrong' }>): void {
  const { store, audio, haptic, reducedMotion } = c.deps;
  audio.play('puff');
  void haptic('error');
  const level = store.level.value;
  say(c, e.slot, 'mistake', wrongText(e.reason, store.mode.value === 'campaign' && level !== null && isTutorialLevel(level), hintsLeft(store.play.value?.hintsUsed ?? 3)));
  showClash(c, e);
  if (reducedMotion()) return;
  const id = c.nextId();
  c.fx.value = [...c.fx.value, { id, index: e.index, slot: e.slot }];
  c.after(PUFF_FX_MS, () => {
    c.fx.value = c.fx.value.filter((f) => f.id !== id);
  });
}

function onPlaced(c: Ctx, index: number): void {
  const regions = c.deps.store.play.value?.puzzle.regions;
  if (regions) c.lastSlot = dragonSlot(regions[index] ?? 0);
  c.deps.audio.play('place');
  void c.deps.haptic('light');
  if (c.deps.reducedMotion()) return;
  c.pop.value = index;
  c.after(POP_MS, () => {
    if (c.pop.value === index) c.pop.value = null;
  });
}

function onLine(c: Ctx, cells: number[]): void {
  c.deps.audio.play('lineDone');
  if (c.deps.reducedMotion()) return;
  c.pulse.value = cells;
  c.after(PULSE_MS, () => {
    c.pulse.value = [];
  });
}

function handle(c: Ctx, e: FeedbackEvent): void {
  const { audio, haptic } = c.deps;
  if (e.type === 'placed') onPlaced(c, e.index);
  else if (e.type === 'lineDone') onLine(c, e.cells);
  else if (e.type === 'wrong') onWrong(c, e);
  else if (e.type === 'yawn') say(c, c.lastSlot, 'yawn');
  else if (e.type === 'claw' || e.type === 'erase') {
    audio.play(e.type);
    if (!e.swipe) void haptic('selection'); // a swipe ticked square by square while the finger moved
  } else if (e.type === 'win') {
    audio.play('win');
    void haptic('success');
    say(c, c.lastSlot, 'win', '', flawless(c) ? 'laugh' : undefined);
  } else if (e.type === 'undo' || e.type === 'redo') audio.play('tap');
  else if (e.type === 'hint') {
    audio.play('hint');
    void haptic('light');
  }
}

export function createFeedback(deps: FeedbackDeps): Feedback {
  const { store, audio } = deps;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let fxId = 0;
  const c: Ctx = {
    deps,
    pulse: signal<number[]>([]),
    clash: signal<number[]>([]),
    clashId: 0,
    pop: signal<number | null>(null),
    fx: signal<PuffFx[]>([]),
    voice: signal<Voiced | null>(null),
    marked: (slot) => say(c, slot, 'marked'),
    lastSlot: 0,
    said: new Map(),
    dispose: () => undefined,
    nextId: () => ++fxId,
    after(ms, fn) {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
    },
  };
  // Whatever happened before this screen opened has had its sound, buzz and bubble already: only new actions are answered.
  let seen = store.events.peek().seq;
  const stop = effect(() => {
    const batch = store.events.value;
    if (batch.seq === seen) return;
    seen = batch.seq;
    // Only a new batch of events should re-run this: the handlers read and write other signals.
    untracked(() => batch.items.forEach((e) => handle(c, e)));
  });
  const follow = effect(() => {
    audio.setEnabled(store.settings.value.sound);
    audio.setVolume(store.extras.value.prefs.volume);
  });
  return {
    pulse: c.pulse,
    clash: c.clash,
    pop: c.pop,
    fx: c.fx,
    voice: c.voice,
    marked: c.marked,
    dispose() {
      stop();
      follow();
      timers.forEach(clearTimeout);
      timers.clear();
    },
  };
}
