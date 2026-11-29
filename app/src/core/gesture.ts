// Turns raw pointer input into board gestures: tap, double-tap (within DOUBLE_TAP_MS of the previous tap) and
// swipes. Holding a square is not a gesture: however long the finger rests, lifting it is a tap. A hold must never
// place a dragon, because a slow swipe would set it off and cost the player a puff.
// Input carries the time of each event; no timers are used, so the recognizer is testable.
import { DOUBLE_TAP_MS } from './board';

export interface GestureInput {
  type: 'down' | 'move' | 'up';
  cell: number;
  t: number;
}

export interface GestureEvent {
  type: 'tap' | 'doubleTap' | 'paintStart' | 'paintOver' | 'paintEnd';
  cell: number;
}

export interface GestureRecognizer {
  feed(input: GestureInput): GestureEvent[];
}

interface Point {
  cell: number;
  t: number;
}

export function createGestureRecognizer(): GestureRecognizer {
  let down: Point | null = null;
  let painting = false;
  let lastCell = -1;
  let prevTap: Point | null = null;

  function onDown(input: GestureInput): GestureEvent[] {
    down = { cell: input.cell, t: input.t };
    painting = false;
    lastCell = input.cell;
    return [];
  }

  function onMove(input: GestureInput): GestureEvent[] {
    if (down === null) return [];
    const events: GestureEvent[] = [];
    if (!painting && input.cell !== down.cell) {
      painting = true;
      events.push({ type: 'paintStart', cell: down.cell });
    }
    if (painting && input.cell !== lastCell) {
      events.push({ type: 'paintOver', cell: input.cell });
    }
    if (painting) lastCell = input.cell;
    return events;
  }

  function onUp(): GestureEvent[] {
    if (down === null) return [];
    const start = down;
    down = null;
    if (painting) {
      painting = false;
      prevTap = null;
      return [{ type: 'paintEnd', cell: lastCell }];
    }
    const gap = prevTap ? start.t - prevTap.t : -1;
    if (prevTap && prevTap.cell === start.cell && gap >= 0 && gap <= DOUBLE_TAP_MS) {
      prevTap = null;
      return [{ type: 'doubleTap', cell: start.cell }];
    }
    prevTap = { cell: start.cell, t: start.t };
    return [{ type: 'tap', cell: start.cell }];
  }

  return {
    feed(input) {
      if (input.type === 'down') return onDown(input);
      if (input.type === 'move') return onMove(input);
      return onUp();
    },
  };
}
