import { describe, it, expect } from 'vitest';
import {
  layoutMode, fitSquare, isFillLayout, sideBoardWidth, matchFitWidth,
  cellSize, stackedBoardWidth, MIN_CELL, MATCH_FIT_MAX, MIN_MATCH_BOARD,
  SIDE_MIN_WIDTH, SIDE_MIN_HEIGHT,
  STACKED_FILL_MIN_WIDTH, STACKED_FILL_MIN_HEIGHT, MIN_BOARD,
} from './layout';

describe('layoutMode', () => {
  it('is stacked for phone portrait (narrow/tall)', () => {
    expect(layoutMode(375, 812)).toBe('stacked');
    expect(layoutMode(393, 852)).toBe('stacked');
    expect(layoutMode(430, 932)).toBe('stacked');
  });

  it('is stacked for phone-ish landscape (wide but too short for a column)', () => {
    // A landscape phone is wide but not tall enough for a side panel.
    expect(layoutMode(852, 393)).toBe('stacked');
    expect(layoutMode(812, 375)).toBe('stacked');
  });

  it('is stacked for tablet portrait (tall enough, but aspect is portrait)', () => {
    // iPad Air 11" portrait ~ 820x1180, iPad Pro 13" portrait ~1032x1376.
    expect(layoutMode(820, 1180)).toBe('stacked');
    expect(layoutMode(1032, 1376)).toBe('stacked');
  });

  it('is side for iPad landscape', () => {
    expect(layoutMode(1180, 820)).toBe('side');
    expect(layoutMode(1376, 1032)).toBe('side');
  });

  it('is side for a foldable inner display unfolded in landscape', () => {
    // The inner (~7.6") display unfolded in landscape is wider than tall.
    expect(layoutMode(2853, 2007)).toBe('side');
  });

  it('is stacked for a foldable inner display unfolded in portrait', () => {
    // Unfolded portrait (2007x2853) is tall/narrow → stacked, but the board grows.
    expect(layoutMode(2007, 2853)).toBe('stacked');
  });

  // The foldable cases above use physical pixels (2853x2007). These use the CSS-pixel
  // viewports a Duo web view really reports (measured on the Duo simulator).
  describe('iPhone Duo (CSS px viewports)', () => {
    it('outer display (466x678) is stacked', () => {
      expect(layoutMode(466, 678)).toBe('stacked');
    });
    it('inner display, portrait (669x951) is stacked', () => {
      expect(layoutMode(669, 951)).toBe('stacked');
    });
    it('inner display, landscape (951x669) is side', () => {
      expect(layoutMode(951, 669)).toBe('side');
    });
    it('the board never gets smaller than MIN_BOARD on any Duo posture', () => {
      for (const [w, h] of [[466, 678], [669, 951], [951, 669]] as [number, number][]) {
        expect(fitSquare(w - 96, h - 280)).toBeGreaterThanOrEqual(MIN_BOARD);
      }
    });
  });

});

describe('layoutMode (desktop and edge cases)', () => {
  it('is side for desktop web at wide windows', () => {
    expect(layoutMode(1280, 720)).toBe('side');
    expect(layoutMode(1920, 1080)).toBe('side');
  });

  it('is stacked for a narrow desktop browser window', () => {
    expect(layoutMode(500, 900)).toBe('stacked');
    expect(layoutMode(600, 1000)).toBe('stacked');
  });

  it('falls back to stacked for zero/negative/NaN input', () => {
    expect(layoutMode(0, 800)).toBe('stacked');
    expect(layoutMode(800, 0)).toBe('stacked');
    expect(layoutMode(-1, -1)).toBe('stacked');
    expect(layoutMode(NaN, 800)).toBe('stacked');
    expect(layoutMode(800, NaN)).toBe('stacked');
    expect(layoutMode(undefined, undefined)).toBe('stacked');
  });

  it('respects the exact side thresholds', () => {
    // Just under every threshold → stacked.
    expect(layoutMode(SIDE_MIN_WIDTH - 1, SIDE_MIN_HEIGHT)).toBe('stacked');
    expect(layoutMode(SIDE_MIN_WIDTH, SIDE_MIN_HEIGHT - 1)).toBe('stacked');
    // At the thresholds with a landscape aspect → side.
    expect(layoutMode(SIDE_MIN_WIDTH, SIDE_MIN_HEIGHT)).toBe('side');
  });
});

describe('fitSquare', () => {
  it('returns the smaller box dimension (a square fits the narrow side)', () => {
    expect(fitSquare(968, 956)).toBe(956);
    expect(fitSquare(600, 800)).toBe(600);
    expect(fitSquare(800, 600)).toBe(600);
    expect(fitSquare(500, 500)).toBe(500);
  });

  it('clamps to the minimum and respects a custom minimum', () => {
    expect(fitSquare(200, 200)).toBe(MIN_BOARD);
    expect(fitSquare(100, 300, 0)).toBe(100);
  });

  it('returns 0 for non-positive or non-finite input', () => {
    expect(fitSquare(0, 500)).toBe(0);
    expect(fitSquare(500, 0)).toBe(0);
    expect(fitSquare(-1, 800)).toBe(0);
    expect(fitSquare(NaN, 500)).toBe(0);
    expect(fitSquare(undefined, undefined)).toBe(0);
  });
});

describe('isFillLayout', () => {
  it('fills for side mode regardless of width/height', () => {
    expect(isFillLayout('side', 1200, 800)).toBe(true);
    expect(isFillLayout('side', 640, 480)).toBe(true);
  });

  it('fills for stacked at/above the tablet width and height', () => {
    expect(isFillLayout('stacked', STACKED_FILL_MIN_WIDTH, STACKED_FILL_MIN_HEIGHT)).toBe(true);
    expect(isFillLayout('stacked', 1024, 1376)).toBe(true);
  });

  it('does not fill for stacked phones or short/landscape windows', () => {
    expect(isFillLayout('stacked', 390, 844)).toBe(false);         // phone portrait (narrow)
    expect(isFillLayout('stacked', STACKED_FILL_MIN_WIDTH - 1, 1000)).toBe(false); // narrow
    expect(isFillLayout('stacked', 844, 390)).toBe(false);         // landscape phone (short)
    expect(isFillLayout('stacked', STACKED_FILL_MIN_WIDTH, STACKED_FILL_MIN_HEIGHT - 1)).toBe(false); // short
  });
});

describe('sideBoardWidth', () => {
  it('is the shell content width minus the panel and the gap', () => {
    // iPad 13" landscape: 1376 - 2 x 32 padding = 1312; panel 380, gap 32
    expect(sideBoardWidth(1312, 380, 32)).toBe(900);
  });
  it('never goes negative and rejects bad input', () => {
    expect(sideBoardWidth(300, 380, 32)).toBe(0);
    expect(sideBoardWidth(NaN, 380, 32)).toBe(0);
    expect(sideBoardWidth('x', 1, 1)).toBe(0);
  });
  it('feeds fitSquare: the board is limited by the shorter side', () => {
    expect(fitSquare(sideBoardWidth(1312, 380, 32), 820)).toBe(820);
    expect(fitSquare(sideBoardWidth(700, 300, 32), 820)).toBe(368);
  });
});

describe('9x9 cell size (the largest board)', () => {
  const phones: [string, number, number, number, number][] = [
    ['iPhone 17 Pro Max 440x956', 440, 956, 62, 34],
    ['iPhone 17 Pro 402x874', 402, 874, 62, 34],
    ['iPhone 15 Pro 393x852', 393, 852, 59, 34],
  ];
  for (const [name, w, h, top, bottom] of phones) {
    it(`${name}: every 9x9 cell is at least MIN_CELL px`, () => {
      const cell = cellSize(stackedBoardWidth(w, h, top, bottom), 9);
      expect(cell).toBeGreaterThanOrEqual(MIN_CELL);
    });
  }
  it('smaller boards get bigger cells on the same screen (5x5 > 7x7 > 9x9)', () => {
    const b = stackedBoardWidth(393, 852, 59, 34);
    expect(cellSize(b, 5)).toBeGreaterThan(cellSize(b, 7));
    expect(cellSize(b, 7)).toBeGreaterThan(cellSize(b, 9));
  });
  it('rejects bad input', () => {
    expect(cellSize(0, 9)).toBe(0);
    expect(cellSize(300, 0)).toBe(0);
  });
});

describe('matchFitWidth (room for the opponent bar in a match)', () => {
  it('takes the overflow off the board', () => {
    expect(matchFitWidth(373, 19)).toBe(354); // Pixel 7: the page is 19 px too tall in a match
    expect(matchFitWidth(350, 14.5)).toBe(335);
  });
  it('changes nothing when the page fits', () => {
    expect(matchFitWidth(400, 0)).toBe(0);
    expect(matchFitWidth(400, -30)).toBe(0);
    expect(matchFitWidth(NaN, 20)).toBe(0);
  });
  it('gives up at most MATCH_FIT_MAX px and never goes below the smallest board', () => {
    expect(matchFitWidth(372, 200)).toBe(372 - MATCH_FIT_MAX);
    expect(matchFitWidth(270, 40)).toBe(MIN_MATCH_BOARD);
  });
});

