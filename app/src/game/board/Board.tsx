import type { JSX } from 'preact';
import { cellLabel, patternClass } from '../../core/a11y';
import { DRAGON, CLAW, swipeMarks, type Mark } from '../../core/board';
import { cellAtPoint, lineCells } from '../../core/swipePath';
import { clawVariant } from '../../core/clawVariant';
import { borderWidths, regionEdges } from '../../core/edges';
import type { Puzzle } from '../../core/puzzle';
import { t } from '../../brand/strings';
import { Dragon } from '../../brand/Dragon';
import { dragonSlot, dragonSrc } from '../../brand/dragons';
import type { Animator } from '../../brand/anim';
import { useEffect, useRef } from 'preact/hooks';
import type { InputController } from './input';
import { PuffFx } from './PuffFx';
import { Ceremony } from '../win/Ceremony';
import { RevealLayer } from '../win/RevealLayer';
import type { RevealController } from '../win/reveal';
import type { LibraryScene } from '../../platform/scenes';

export interface BoardProps {
  puzzle: Puzzle;
  marks: readonly Mark[];
  /** Color-blind patterns setting. */
  patterns?: boolean;
  /** Shade empty squares that a placed dragon already rules out. */
  autoShade?: boolean;
  /** Cells to draw with the hint glow. */
  hintCells?: readonly number[];
  /** Hint squares that are to be scratched out (tap once), drawn with a claw ghost so they are not mistaken for a dragon square. */
  scratchCells?: readonly number[];
  /**
   * Rows, columns and areas a hint softly lights. A chain hint's line is the dead end (tinted, not only outlined), and it
   * brings the dragons it imagines: order 0 on the supposed square ("?"), then 1, 2, 3... on the squares that forces.
   */
  highlight?: { rows: readonly number[]; cols: readonly number[]; regions: readonly number[]; deadEnd?: boolean; ghosts?: readonly { cell: number; order: number }[] } | null;
  /** A dragon placed a moment ago: it hops in. */
  popIndex?: number | null;
  /** The board has been left alone long enough: its dragons sleep, and wake at the next move. */
  asleep?: boolean;
  /** The cell that takes keyboard focus (roving tabindex). */
  focused?: number;
  animator?: Animator;
  /** Pointer and keyboard input. Without it the board only draws. */
  input?: InputController;
  /** Cells covered by a swipe in progress, and what the swipe does to them. */
  previewCells?: readonly number[];
  previewMode?: 'x' | 'erase' | null;
  /** Cells pulsing along a completed row, column and area. */
  pulseCells?: readonly number[];
  /** Dragons that make a wrong dragon wrong: drawn with a double outline (not color alone). */
  clashCells?: readonly number[];
  /** Puff effects playing over squares. */
  fx?: readonly { id: number; index: number; slot: number }[];
  /** A square whose dragon is hidden while the ceremony dragon takes its place. */
  hiddenDragon?: number | null;
  /** The picture reveal, laid over the board inside its frame. */
  reveal?: { controller: RevealController; scene: LibraryScene; url: string; dragon?: number } | null;
  /** The milestone ceremony dragon, flying over the board. */
  ceremony?: { animator: Animator; slot: number; onImpact: (target: number) => void } | null;
}

/** Rows, columns and areas that already hold a dragon. */
function usedLines(puzzle: Puzzle, marks: readonly Mark[]): { rows: Set<number>; cols: Set<number>; regs: Set<number> } {
  const { n, regions } = puzzle;
  const rows = new Set<number>();
  const cols = new Set<number>();
  const regs = new Set<number>();
  marks.forEach((m, k) => {
    if (m === DRAGON) {
      rows.add(Math.floor(k / n));
      cols.add(k % n);
      regs.add(regions[k] as number);
    }
  });
  return { rows, cols, regs };
}

type TileProps = BoardProps & { index: number; blocked: boolean };

/**
 * An imagined dragon of a chain hint: the area's dragon, still and see-through, with its number (or "?" on the supposed
 * square). Only a picture: it is no mark, takes no focus and is hidden from screen readers (the hint's sentence says it).
 */
function Ghost({ slot, order }: { slot: number; order: number }): JSX.Element {
  return (
    <span class={order ? 'ghost' : 'ghost ghost-if'} data-ghost={order} aria-hidden="true">
      <img src={dragonSrc(slot)} alt="" draggable={false} decoding="async" />
      <b>{order || '?'}</b>
    </span>
  );
}

/** One square: its area color and borders, its mark (dragon or claw), and whatever hint, swipe or effect lies on it. */
function Tile({ puzzle, marks, hintCells, scratchCells, highlight, hiddenDragon, previewCells, pulseCells, clashCells, fx, popIndex, asleep, focused, animator, index, blocked }: TileProps): JSX.Element {
  const { n, regions } = puzzle;
  const r = Math.floor(index / n);
  const c = index % n;
  const reg = regions[index] as number;
  const mark = marks[index] ?? 0;
  const edges = regionEdges(index, n, regions);
  const hinted = hintCells?.includes(index) ?? false;
  const soft = Boolean(highlight && (highlight.rows.includes(r) || highlight.cols.includes(c) || highlight.regions.includes(reg)));
  const ghost = mark === DRAGON ? undefined : highlight?.ghosts?.find((g) => g.cell === index);
  const cls = ['tile', patternClass(reg), hinted ? 'hinted' : '', hinted && scratchCells?.includes(index) ? 'hint-scratch' : '', soft ? (highlight?.deadEnd ? 'hint-dead' : 'hint-soft') : '', previewCells?.includes(index) ? 'swipe' : '', pulseCells?.includes(index) ? 'pulse' : '', clashCells?.includes(index) ? 'clash' : '', hiddenDragon === index ? 'win-gone' : '', mark === DRAGON ? 'success' : '', mark === DRAGON && popIndex === index ? 'pop' : '', blocked ? 'blocked' : '']
    .filter(Boolean)
    .join(' ');
  const style = `--cell:var(--region-${dragonSlot(reg)});--bw:${borderWidths(edges)}`;
  return (
    <button
      type="button"
      class={cls}
      role="gridcell"
      aria-colindex={c + 1}
      aria-label={cellLabel(r, c, mark, reg, hinted ? (scratchCells?.includes(index) ? 'scratch' : 'point') : undefined)}
      data-index={index}
      tabIndex={index === (focused ?? 0) ? 0 : -1}
      style={style}
    >
      {mark === DRAGON && <Dragon slot={reg} state={popIndex === index ? 'placed' : asleep ? 'sleep' : 'idle'} index={index} animator={animator} />}
      {mark === CLAW && <span class={`cross cl-${clawVariant(r, c)}`} aria-hidden="true" />}
      {ghost && <Ghost slot={reg} order={ghost.order} />}
      {fx?.filter((f) => f.index === index).map((f) => <PuffFx key={f.id} slot={f.slot} animator={animator} />)}
      {edges.corners.tl && <i class="rc tl" />}
      {edges.corners.tr && <i class="rc tr" />}
      {edges.corners.bl && <i class="rc bl" />}
      {edges.corners.br && <i class="rc br" />}
    </button>
  );
}

/** The square directly under a pointer event (the first touch): by position, else by the event target. */
function cellOf(e: PointerEvent): number | null {
  const byPoint = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(e.clientX, e.clientY) : null;
  const el = (byPoint?.closest('[data-index]') ?? (e.target as Element | null)?.closest?.('[data-index]')) as HTMLElement | null;
  return el ? Number(el.dataset.index) : null;
}

/**
 * The square a moving finger counts for, forgivingly (core/swipePath.ts): off the board it is the nearest edge square,
 * and a small wobble over a line stays on the square before. Falls back to the square under the event when the board
 * has no size (tests).
 */
function cellOfMove(e: PointerEvent, grid: HTMLElement | null, n: number, last: number | null): number | null {
  const rect = grid?.getBoundingClientRect();
  if (!rect || !rect.width || !rect.height) return cellOf(e);
  return cellAtPoint(((e.clientX - rect.left) / rect.width) * n, ((e.clientY - rect.top) / rect.height) * n, n, last);
}

interface Handlers {
  onPointerDown?: (e: PointerEvent) => void;
  onPointerMove?: (e: PointerEvent) => void;
  onPointerUp?: (e: PointerEvent) => void;
  onPointerCancel?: () => void;
  onContextMenu?: (e: Event) => void;
  onKeyDown?: (e: KeyboardEvent) => void;
  onClick?: (e: MouseEvent) => void;
}

/** A screen reader's click has no useful position: the square is the element it was sent to. */
function assistiveClick(e: MouseEvent, input: InputController): void {
  const el = (e.target as Element | null)?.closest?.('[data-index]') as HTMLElement | null;
  if (!el) return;
  e.preventDefault();
  input.activate(Number(el.dataset.index));
}

/** Pointer and key handlers for the grid (none without an input controller). */
function gridHandlers(input: InputController | undefined, grid: { current: HTMLDivElement | null }, keyboard: { current: boolean }, n: number, last: { current: number | null }, finger: { current: number | null }, touched: { current: number }): Handlers {
  if (!input) return {};
  // One finger at a time: a second finger (a resting thumb) is ignored until the first one lifts.
  // `touched` is when a finger, mouse or key last touched the board: a click without one came from a screen reader.
  // It lives in a ref: a tap redraws the board before its click arrives, and a value made fresh on each draw would make
  // every tap look like a screen reader's click (which would then turn the tap's claw into a dragon).
  const send = (type: 'down' | 'move' | 'up') => (e: PointerEvent): void => {
    const t = e.timeStamp || performance.now();
    touched.current = performance.now(); // down, move and up: a long press also ends in a click
    if (type === 'down') {
      if (finger.current !== null) return;
      const cell = cellOf(e);
      if (cell === null) return;
      finger.current = e.pointerId ?? 0;
      keyboard.current = false;
      last.current = cell;
      try {
        grid.current?.setPointerCapture?.(e.pointerId);
      } catch {
        /* a synthetic pointer: no capture */
      }
      input.pointer('down', cell, t);
      return;
    }
    if (finger.current !== null && (e.pointerId ?? 0) !== finger.current) return;
    const cell = last.current === null ? null : cellOfMove(e, grid.current, n, last.current);
    // A fast finger jumps squares between two readings: the squares in between count too.
    if (cell !== null && last.current !== null) lineCells(last.current, cell, n).forEach((c) => input.pointer('move', c, t));
    if (cell !== null) last.current = cell;
    // Lifting the finger always ends the swipe, wherever it is (otherwise its claws stay drawn but are never saved).
    if (type === 'up') {
      input.pointer('up', cell ?? -1, t);
      last.current = null;
      finger.current = null;
    }
  };
  return {
    onPointerDown: send('down'),
    onPointerMove: send('move'),
    onPointerUp: send('up'),
    onPointerCancel: () => {
      finger.current = null;
      last.current = null;
      input.cancel();
    },
    onContextMenu: (e) => e.preventDefault(),
    onClick: (e) => {
      if (performance.now() - touched.current >= 800) assistiveClick(e, input); // else the pointer handlers already took it
    },
    onKeyDown: (e) => {
      touched.current = performance.now();
      keyboard.current = true;
      if (input.key(e)) e.preventDefault();
    },
  };
}

/** The board: grid > row > gridcell. With an input controller it handles pointer and keyboard input. */
export function Board(props: BoardProps): JSX.Element {
  const { puzzle, patterns = false, autoShade = true, input } = props;
  const { n, regions } = puzzle;
  const grid = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);
  const lastCell = useRef<number | null>(null);
  const focused = input ? input.focused.value : props.focused;
  const preview = input ? input.preview.value : props.previewCells;
  // A swipe under the finger already shows its claws going on or coming off, square by square.
  const marks = swipeMarks(props.marks, preview ?? [], (input ? input.previewMode.value : props.previewMode) ?? null);
  const used = usedLines(puzzle, marks);
  useEffect(() => {
    if (keyboard.current && focused !== undefined) grid.current?.querySelector<HTMLElement>(`[data-index="${focused}"]`)?.focus();
  }, [focused]);
  const blockedAt = (i: number): boolean =>
    autoShade && (marks[i] ?? 0) === 0 && (used.rows.has(Math.floor(i / n)) || used.cols.has(i % n) || used.regs.has(regions[i] as number));
  const finger = useRef<number | null>(null);
  const touched = useRef(-Infinity);
  const handlers = gridHandlers(input, grid, keyboard, n, lastCell, finger, touched);
  return (
    <div class="board-frame">
      <div
        class={patterns ? 'board patterns' : 'board'}
        role="grid"
        aria-label={t('board.gridLabel')}
        aria-rowcount={n}
        aria-colcount={n}
        ref={grid}
        style={{ gridTemplateRows: `repeat(${n}, minmax(0, 1fr))` }}
        {...handlers}
      >
        {Array.from({ length: n }, (_, r) => (
          <div key={r} class="board-row" role="row" aria-rowindex={r + 1} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {Array.from({ length: n }, (_, c) => {
              const i = r * n + c;
              return <Tile key={i} {...props} marks={marks} focused={focused} previewCells={preview} index={i} blocked={blockedAt(i)} />;
            })}
          </div>
        ))}
      </div>
      {props.reveal && (
        <RevealLayer
          controller={props.reveal.controller}
          scene={props.reveal.scene}
          url={props.reveal.url}
          dragon={props.reveal.dragon}
          n={n}
          front={(i) => <Tile {...props} marks={marks} focused={focused} previewCells={preview} index={i} blocked={blockedAt(i)} />}
        />
      )}
      {props.ceremony && (
        <Ceremony n={n} dragons={marks.flatMap((m, i) => (m === DRAGON ? [i] : []))} regions={regions} animator={props.ceremony.animator} slot={props.ceremony.slot} onImpact={props.ceremony.onImpact} />
      )}
    </div>
  );
}
