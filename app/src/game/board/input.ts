// Board input: pointer events and keys become store actions. The pointer path runs through the gesture
// recognizer (core/gesture.ts). Default: tap = claw, double-tap = dragon (a hold does nothing), drag = scratch or erase a whole
// swipe as one step (the claws show on or off under the finger as it moves; the step is saved when it lifts).
// Keyboard: arrows move, Enter/Space act on the square (as a tap), D = dragon, X = claw, Ctrl/Cmd+Z undo,
// Shift+Ctrl/Cmd+Z redo, H hint, P pause.
import { signal, type Signal } from '@preact/signals';
import { markOf, swipeMode } from '../../core/board';
import { createGestureRecognizer, type GestureEvent, type GestureRecognizer } from '../../core/gesture';
import { tapHintDue } from '../../core/taphint';
import type { GameStore } from '../store/types';

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export interface InputDeps {
  store: GameStore;
  /** One-time double-tap tip: reads and sets the stored flag and shows the text. */
  tip?: { shown(): boolean; markShown(): void; show(): void };
  /** Called when the player asks for a hint (H). The play screen shows it in the hint panel. */
  onHint?: () => void;
  /**
   * A swipe reached a square (the first one included). The swipe is saved as one step when the finger lifts, so the
   * per-square tick (a selection haptic) has to come from here, not from the saved step.
   */
  onSwipeCell?: (cell: number) => void;
}

export interface InputController {
  /** The cell that takes keyboard focus. */
  focused: Signal<number>;
  /** Cells covered by a swipe in progress: the board draws their claws on (or off) as the finger passes. */
  preview: Signal<number[]>;
  /** What the swipe in progress does to those cells; null when no swipe is under way. */
  previewMode: Signal<'x' | 'erase' | null>;
  pointer(type: 'down' | 'move' | 'up', cell: number, t: number): void;
  /** Ends a swipe in progress when the pointer is lost, keeping what it has drawn. */
  cancel(): void;
  /** Handles a key. Returns true when the key was used (the caller then prevents the default). */
  key(e: KeyLike): boolean;
  /**
   * One activation from a screen reader (VoiceOver, TalkBack), which cannot make a timed double-tap: an empty square
   * gets a claw, a clawed square gets a dragon. A dragon is left alone.
   */
  activate(cell: number): void;
}

interface Ctx {
  deps: InputDeps;
  focused: InputController['focused'];
  preview: InputController['preview'];
  previewMode: InputController['previewMode'];
  recognizer: GestureRecognizer;
  /** When the finger of the press in hand went down, on the pointer events' own clock. */
  downAt: number;
  swipe: { mode: 'x' | 'erase' | null; cells: number[] };
}

const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
const clawCount = (c: Ctx): number => (c.deps.store.play.value?.marks ?? []).filter((m) => m === 1).length;

function tapAt(c: Ctx, cell: number, at?: number): void {
  const { store, tip } = c.deps;
  const before = clawCount(c);
  store.tap(cell, at);
  if (tip && !tip.shown() && clawCount(c) > before && tapHintDue(clawCount(c), store.save.value.stats.wins, false)) {
    tip.markShown();
    tip.show();
  }
}

function swipeEvent(c: Ctx, e: GestureEvent): void {
  const { store } = c.deps;
  const { swipe } = c;
  if (e.type === 'paintStart') {
    const play = store.play.value;
    swipe.mode = play ? swipeMode(markOf(play, e.cell)) : null;
    swipe.cells = [e.cell];
    if (swipe.mode) c.deps.onSwipeCell?.(e.cell);
  } else if (e.type === 'paintOver' && swipe.mode) {
    swipe.cells.push(e.cell);
    c.deps.onSwipeCell?.(e.cell);
  } else if (e.type === 'paintEnd') {
    if (swipe.mode) store.paintCells(swipe.cells, swipe.mode);
    swipe.mode = null;
    swipe.cells = [];
  }
  c.previewMode.value = swipe.mode;
  c.preview.value = swipe.mode ? [...swipe.cells] : [];
}

function gesture(c: Ctx, e: GestureEvent): void {
  const { store } = c.deps;
  c.focused.value = e.cell;
  // Both taps of a double-tap carry the time their finger went down. The store checks its window on those times, not on
  // the time it gets to hear of them: on a slow device the page can stall between the two lifts, and a double-tap the
  // player made in time must not turn into two single taps (claw on, claw off).
  if (e.type === 'tap') tapAt(c, e.cell, c.downAt);
  else if (e.type === 'doubleTap') store.doubleTap(e.cell, c.downAt);
  else swipeEvent(c, e);
}

function pointer(c: Ctx, type: 'down' | 'move' | 'up', cell: number, t: number): void {
  if (type === 'down') c.downAt = t;
  c.recognizer.feed({ type, cell, t }).forEach((e) => gesture(c, e));
}

function moveFocus(c: Ctx, dr: number, dc: number): void {
  const n = c.deps.store.play.value?.puzzle.n ?? 0;
  if (!n) return;
  const r = Math.min(n - 1, Math.max(0, Math.floor(c.focused.value / n) + dr));
  const col = Math.min(n - 1, Math.max(0, (c.focused.value % n) + dc));
  c.focused.value = r * n + col;
}

/** Activate (Enter, Space, a screen reader's click): once scratches a square out, again places a dragon. */
function activateCell(c: Ctx, cell: number): void {
  const play = c.deps.store.play.value;
  if (!play) return;
  const mark = markOf(play, cell);
  if (mark === 0) tapAt(c, cell);
  else if (mark === 1) c.deps.store.longPress(cell);
}

function onKey(c: Ctx, e: KeyLike): boolean {
  const { store, onHint } = c.deps;
  const mod = Boolean(e.ctrlKey || e.metaKey);
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod && k === 'z') {
    (e.shiftKey ? store.redo : store.undo)();
    return true;
  }
  if (mod) return false;
  const arrow = ARROWS[e.key];
  if (arrow) moveFocus(c, arrow[0], arrow[1]);
  else if (k === 'Enter' || k === ' ') activateCell(c, c.focused.value);
  else if (k === 'd') store.longPress(c.focused.value);
  else if (k === 'x') store.tap(c.focused.value);
  else if (k === 'h') onHint?.();
  else if (k === 'p') (store.paused.value ? store.resume : store.pause)();
  else return false;
  return true;
}

export function createInputController(deps: InputDeps): InputController {
  const c: Ctx = {
    deps,
    focused: signal<number>(0),
    preview: signal<number[]>([]),
    previewMode: signal<'x' | 'erase' | null>(null),
    recognizer: createGestureRecognizer(),
    downAt: 0,
    swipe: { mode: null, cells: [] },
  };
  return {
    focused: c.focused,
    preview: c.preview,
    previewMode: c.previewMode,
    pointer: (type, cell, t) => pointer(c, type, cell, t),
    activate(cell) {
      c.focused.value = cell;
      activateCell(c, cell);
    },
    cancel() {
      // The claws drawn so far are kept: the player saw them go on, so they must not vanish.
      if (c.swipe.mode) deps.store.paintCells(c.swipe.cells, c.swipe.mode);
      c.swipe = { mode: null, cells: [] };
      c.preview.value = [];
      c.previewMode.value = null;
    },
    key: (e) => onKey(c, e),
  };
}
