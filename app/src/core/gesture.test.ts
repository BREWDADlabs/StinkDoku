import { describe, expect, it } from 'vitest';
import { createGestureRecognizer, type GestureEvent, type GestureRecognizer } from './gesture';

function press(r: GestureRecognizer, cell: number, t0: number, holdMs = 50): GestureEvent[] {
  return [
    ...r.feed({ type: 'down', cell, t: t0 }),
    ...r.feed({ type: 'up', cell, t: t0 + holdMs }),
  ];
}

describe('taps and double-taps (400 ms window)', () => {
  it('a single tap is a tap', () => {
    expect(press(createGestureRecognizer(), 4, 0)).toEqual([{ type: 'tap', cell: 4 }]);
  });

  it('a second tap on the same cell 399 and 400 ms later is a double-tap; 401 ms is a tap', () => {
    for (const [gap, expected] of [[399, 'doubleTap'], [400, 'doubleTap'], [401, 'tap']] as const) {
      const r = createGestureRecognizer();
      press(r, 4, 0);
      expect(press(r, 4, gap)[0]?.type, `gap ${gap}`).toBe(expected);
    }
  });

  it('a double-tap needs the same cell', () => {
    const r = createGestureRecognizer();
    press(r, 4, 0);
    expect(press(r, 5, 100)[0]?.type).toBe('tap');
  });

  it('after a double-tap the next tap starts over', () => {
    const r = createGestureRecognizer();
    press(r, 4, 0);
    press(r, 4, 100);
    expect(press(r, 4, 200)[0]?.type).toBe('tap');
  });

  it('a clock that went backwards is not a double-tap', () => {
    const r = createGestureRecognizer();
    press(r, 4, 500);
    expect(press(r, 4, 400)[0]?.type).toBe('tap');
  });
});

describe('holding a square', () => {
  it('is only ever a tap, however long the finger rests', () => {
    for (const ms of [449, 450, 2000, 10000]) {
      expect(press(createGestureRecognizer(), 2, 0, ms)).toEqual([{ type: 'tap', cell: 2 }]);
    }
  });

  it('a long hold and then a quick tap is two taps, not a double-tap', () => {
    const r = createGestureRecognizer();
    press(r, 2, 0, 1000);
    expect(press(r, 2, 1100)).toEqual([{ type: 'tap', cell: 2 }]);
  });
});

describe('swipe painting', () => {
  it('a move into other cells gives paintStart, paintOver per new cell, paintEnd', () => {
    const r = createGestureRecognizer();
    const events = [
      ...r.feed({ type: 'down', cell: 0, t: 0 }),
      ...r.feed({ type: 'move', cell: 0, t: 10 }),
      ...r.feed({ type: 'move', cell: 1, t: 20 }),
      ...r.feed({ type: 'move', cell: 1, t: 30 }),
      ...r.feed({ type: 'move', cell: 2, t: 40 }),
      ...r.feed({ type: 'up', cell: 2, t: 50 }),
    ];
    expect(events).toEqual([
      { type: 'paintStart', cell: 0 },
      { type: 'paintOver', cell: 1 },
      { type: 'paintOver', cell: 2 },
      { type: 'paintEnd', cell: 2 },
    ]);
  });

  it('a swipe never counts as a tap or a double-tap afterwards', () => {
    const r = createGestureRecognizer();
    press(r, 0, 0);
    r.feed({ type: 'down', cell: 0, t: 100 });
    r.feed({ type: 'move', cell: 1, t: 110 });
    r.feed({ type: 'up', cell: 1, t: 120 });
    expect(press(r, 0, 130)[0]?.type).toBe('tap');
  });
});
