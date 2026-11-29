import { expect, type Page } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

// A hint, the coach and a dragon's bubble on the iPhone Duo in each posture (docs/DEVICE_SUPPORT.md). None of them may
// make the page taller than the screen, cut off the "Level N" row, move the board, or lie over a control. The safe areas
// are the ones in duo-postures.spec.ts (the inner screen on its side was never measured).
export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export interface Posture {
  name: string;
  w: number;
  h: number;
  inset: Inset;
  /** Large Text (the textSize preference), which makes every line of type bigger. */
  large?: boolean;
  /** An ordinary phone or tablet (the worst-case sentences are tried there too), not a posture of the Duo. */
  plain?: boolean;
}
export const NORMAL: Posture[] = [
  { name: 'outer screen', w: 466, h: 678, inset: { top: 0, right: 84, bottom: 34, left: 0 } },
  { name: 'outer screen, no safe areas', w: 466, h: 678, inset: { top: 0, right: 0, bottom: 0, left: 0 } },
  { name: 'inner screen upright', w: 669, h: 951, inset: { top: 82, right: 0, bottom: 34, left: 0 } },
  { name: 'inner screen on its side', w: 951, h: 669, inset: { top: 24, right: 0, bottom: 20, left: 0 } },
];

// At Large Text the outer screen is tried with its safe areas only. Without them (a desktop browser at that size, which no
// Duo reports) the board is 404 px tall, not 320, and leaves no room under it for an open hint and the tools at once.
export const POSTURES: Posture[] = [...NORMAL, ...NORMAL.filter((p) => p.name !== 'outer screen, no safe areas').map((p) => ({ ...p, name: `${p.name}, Large Text`, large: true }))];

// Small phones and a tablet, with the safe areas the apps report on them (an iPhone SE has a status bar and no home bar; an
// Android phone has a status bar and gesture bar the page does not have to clear; an iPhone 17 and an iPad have both).
export const PLAIN: Posture[] = [
  { name: '375x667 (iPhone SE)', w: 375, h: 667, inset: { top: 20, right: 0, bottom: 0, left: 0 } },
  { name: '360x740 (Android)', w: 360, h: 740, inset: { top: 24, right: 0, bottom: 0, left: 0 } },
  { name: '393x852 (iPhone 17)', w: 393, h: 852, inset: { top: 62, right: 0, bottom: 34, left: 0 } },
  { name: '820x1180 (tablet)', w: 820, h: 1180, inset: { top: 24, right: 0, bottom: 20, left: 0 } },
].map((p) => ({ ...p, plain: true }));
export const PLAIN_POSTURES: Posture[] = [...PLAIN, ...PLAIN.map((p) => ({ ...p, name: `${p.name}, Large Text`, large: true }))];

// Every shape the apps run on, with the safe areas they report there (the Duo's are the ones above): phones from the
// smallest up, an iPad both ways, and the iPhone Duo in its three postures. Large Text must fit on all of them.
export const SHAPES: Posture[] = [
  { name: '320x568', w: 320, h: 568, inset: { top: 0, right: 0, bottom: 0, left: 0 } },
  { name: '360x640', w: 360, h: 640, inset: { top: 24, right: 0, bottom: 0, left: 0 } },
  { name: '360x640 with Android bars', w: 360, h: 640, inset: { top: 24, right: 0, bottom: 48, left: 0 } }, // a status bar and a 3-button bar
  { name: '360x740', w: 360, h: 740, inset: { top: 24, right: 0, bottom: 0, left: 0 } },
  { name: '375x667', w: 375, h: 667, inset: { top: 20, right: 0, bottom: 0, left: 0 } },
  { name: '393x852', w: 393, h: 852, inset: { top: 62, right: 0, bottom: 34, left: 0 } },
  { name: '430x932', w: 430, h: 932, inset: { top: 62, right: 0, bottom: 34, left: 0 } },
  { name: 'iPad upright 768x1024', w: 768, h: 1024, inset: { top: 24, right: 0, bottom: 20, left: 0 } },
  { name: 'iPad on its side 1024x768', w: 1024, h: 768, inset: { top: 24, right: 0, bottom: 20, left: 0 } },
  { name: 'Duo outer 466x678', w: 466, h: 678, inset: { top: 0, right: 84, bottom: 34, left: 0 } },
  { name: 'Duo outer 466x678, no safe areas', w: 466, h: 678, inset: { top: 0, right: 0, bottom: 0, left: 0 } }, // a web player at that size
  { name: 'Duo inner upright 669x951', w: 669, h: 951, inset: { top: 82, right: 0, bottom: 34, left: 0 } },
  { name: 'Duo inner on its side 951x669', w: 951, h: 669, inset: { top: 24, right: 0, bottom: 20, left: 0 } },
];

export const zero = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
export const save = (unlocked: number) => ({ unlocked, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: zero, progressUpdatedAt: 0, syncedStats: zero, campaignVersion: 3 });

// Chain hints only come on the hardest boards. Level 399 (stored as 409) is the first, with these dragons placed and every
// square the player can know is out crossed off; the next Hint then draws a chain (the game the store shots show).
export const LEVEL_399 = 409;
export const CHAIN_DRAGONS = [68, 61, 49, 80];
export const CHAIN_CLAWS = [2, 4, 5, 7, 8, 10, 12, 13, 14, 16, 17, 18, 19, 21, 22, 23, 25, 26, 29, 31, 32, 33, 34, 35, 38, 39, 40, 41, 43, 44, 45, 46, 47, 48, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 62, 63, 64, 65, 66, 67, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79];
/** Opens the app the way the phone apps lay it out (the app root scrolls, the safe areas are handed in as variables), on a fake clock that jumps. */
export async function open(page: Page, p: Posture, saved: unknown): Promise<void> {
  await page.clock.install();
  await page.clock.resume();
  await page.setViewportSize({ width: p.w, height: p.h });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(
    ([s, inset, large]) => {
      if (s) localStorage.setItem('stinky-dragons-v2', JSON.stringify(s));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-taphint', '1');
      const extra = { v: 1, lessons: ['single', 'line', 'reach', 'set', 'chain'] };
      // Large Text is a saved preference; the rest of the preferences are left at their defaults.
      if (large) Object.assign(extra, { prefs: { tool: 'tap', leftHanded: false, textSize: 'large', motion: 'system', volume: 1, relaxed: false } });
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify(extra));
      // The root element is not there yet when this runs in every browser, so this is done as soon as it is.
      const mark = (): void => {
        const root = document.documentElement;
        if (!root) return;
        root.dataset.native = '1';
        for (const [side, px] of Object.entries(inset)) root.style.setProperty(`--safe-area-inset-${side}`, `${px}px`);
      };
      mark();
      document.addEventListener('DOMContentLoaded', mark);
    },
    [saved, p.inset, Boolean(p.large)] as const,
  );
  await page.goto('/');
  await expect(page.locator('[data-screen="home"]')).toBeVisible();
  await page.waitForTimeout(400); // the pictures and the font are in
}

export async function startLevel(page: Page, p: Posture, stored: number): Promise<void> {
  await open(page, p, save(stored));
  await page.getByRole('button', { name: /^(Play|Resume) level \d+$/ }).click();
  const n = levelPuzzle(stored).n;
  await expect(page.getByRole('gridcell')).toHaveCount(n * n);
  await page.waitForTimeout(400);
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** The board's place on the page, scroll included, so a page that scrolled counts as a board that moved. */
export const boardBox = (page: Page): Promise<Box> =>
  page.evaluate(() => {
    const r = (document.querySelector('[role=grid]') as HTMLElement).getBoundingClientRect();
    return { x: r.x, y: r.y + (document.getElementById('app')?.scrollTop ?? 0) + window.scrollY, w: r.width, h: r.height };
  });

export async function tapCell(page: Page, cell: number, twice = false): Promise<void> {
  const target = page.getByRole('gridcell').nth(cell);
  await (twice ? target.dblclick() : target.click());
  await page.clock.runFor(380); // past the double-tap window, so the next tap is its own
}
export async function chainBoard(page: Page): Promise<void> {
  for (const d of CHAIN_DRAGONS) await tapCell(page, d, true);
  for (const c of CHAIN_CLAWS) await tapCell(page, c);
}

export interface Look {
  over: number;
  scrolled: number;
  titleCut: boolean;
  boardMoved: number;
  /** What is cut off, under another thing, or inside the camera strip, by name. */
  bad: string[];
  toolsShown: boolean;
  /** Where a hint panel starts (null with none shown), to see that it does not lie over the board. */
  panelTop: number | null;
  panelLeft: number | null;
  boardBottom: number;
  boardRight: number;
  /** Sentences and buttons whose words are cut off (clipped, ellipsis, line clamp), by name. */
  clipped: string[];
  /** How far the hint's sentence is taller than its box (it scrolls inside the panel, which is allowed): 0 when it all shows. */
  panelScroll: number;
}
/** Puts clippedBy(el) on the page: the box around an element that hides part of it (one that scrolls, or hides what does not fit), or '' when none does. */
async function installClippedBy(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { clippedBy: (el: HTMLElement) => string }).clippedBy = (el) => {
      const r = el.getBoundingClientRect();
      for (let box = el.parentElement; box; box = box.parentElement) {
        const cs = getComputedStyle(box);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const [top, left] = [box.getBoundingClientRect().top + box.clientTop, box.getBoundingClientRect().left + box.clientLeft];
        if (r.top < top - 0.5 || r.left < left - 0.5 || r.bottom > top + box.clientHeight + 0.5 || r.right > left + box.clientWidth + 0.5) return `${String(box.className || box.tagName.toLowerCase())} (${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)} in ${Math.round(left)},${Math.round(top)} to ${Math.round(left + box.clientWidth)},${Math.round(top + box.clientHeight)})`;
      }
      return '';
    };
  });
}

/**
 * How the play screen looks now, against where the board stood before: how much taller than the screen the page is,
 * whether the "Level N" row is wholly in view, how far the board moved, and which buttons (and the `things` named) that
 * show are not wholly on the screen or are not what a tap at their middle finds.
 */
export async function lookAt(page: Page, p: Posture, before: Box, things: string[]): Promise<Look> {
  await installClippedBy(page);
  const now = await boardBox(page);
  const seen = await page.evaluate(
    ([sels, ins]) => {
      const app = document.getElementById('app') as HTMLElement;
      const title = (document.querySelector('.hud-title') as HTMLElement).getBoundingClientRect();
      const bad: string[] = [];
      // Nothing is scrolled first. Words are cut off when their box is smaller than them and does not scroll (hidden
      // overflow), or an ellipsis or a line clamp is set: a sentence may scroll in its own box (the hint's, the coach's).
      const clipped: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>('.hint-panel *, .coach-bubble *, .speech *, .lesson-coach *')) {
        if (!el.textContent?.trim() || el.closest('.sr-only')) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const cut = cs.textOverflow === 'ellipsis' || (cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '') || el.scrollWidth > el.clientWidth + 1 || ((cs.overflowY === 'hidden' || cs.overflowY === 'clip') && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1);
        if (cut) clipped.push(`${el.className || el.tagName.toLowerCase()}: "${(el.textContent ?? '').trim().slice(0, 24)}" (${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight})`);
      }
      const hp = document.querySelector<HTMLElement>('.hint-text');
      const check = (el: HTMLElement): void => {
        const r = el.getBoundingClientRect();
        if (getComputedStyle(el).visibility === 'hidden' || r.width === 0 || r.height === 0) return;
        const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30) || el.className;
        const inside = r.top >= ins.top - 0.5 && r.left >= ins.left - 0.5 && r.bottom <= window.innerHeight - ins.bottom + 0.5 && r.right <= window.innerWidth - ins.right + 0.5;
        if (!inside) return void bad.push(`${name}: not wholly on the screen (${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)})`);
        const clip = (window as unknown as { clippedBy: (el: HTMLElement) => string }).clippedBy(el);
        if (clip) return void bad.push(`${name}: cut off by ${clip}`);
        if (!el.matches('button')) return;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || !el.contains(hit)) bad.push(`${name}: under ${hit ? `${hit.tagName.toLowerCase()}.${String(hit.className)}` : 'nothing'}`);
      };
      for (const el of ['[data-screen="play"] button:not(.tile)', ...sels].flatMap((s) => [...document.querySelectorAll<HTMLElement>(s)])) check(el);
      return {
        clipped,
        panelScroll: hp ? Math.max(0, hp.scrollHeight - hp.clientHeight) : 0,
        over: Math.max(app.scrollHeight - app.clientHeight, document.documentElement.scrollHeight - window.innerHeight),
        scrolled: app.scrollTop + window.scrollY,
        titleCut: title.top < ins.top - 0.5 || title.bottom > window.innerHeight,
        bad,
        toolsShown: !!document.querySelector('.toolbar') && getComputedStyle(document.querySelector('.toolbar') as HTMLElement).visibility !== 'hidden', // a match has no tools
        panelTop: document.querySelector('.hint-panel')?.getBoundingClientRect().top ?? null,
        panelLeft: document.querySelector('.hint-panel')?.getBoundingClientRect().left ?? null,
      };
    },
    [things, p.inset] as const,
  );
  const boardMoved = Math.max(Math.abs(now.x - before.x), Math.abs(now.y - before.y), Math.abs(now.w - before.w), Math.abs(now.h - before.h));
  return { ...seen, boardMoved, boardBottom: now.y + now.h, boardRight: now.x + now.w };
}

/**
 * The outer screen with no safe areas (a desktop browser at that size, which no Duo reports) already lets a hint lie over
 * the board's last row at the default text size. It is left as it was; a real Duo always has the bottom inset.
 */
export const overlaps = (p: Posture): boolean => !p.large && p.inset.bottom === 0 && p.h < 700;

/** What is wrong with how the screen looks, in words (an empty list when it all fits). */
export function fitProblems(look: Look, overBoardOk = false): string[] {
  const out: string[] = [];
  if (look.over > 1) out.push(`the page is taller than the screen by ${look.over}px`);
  if (look.scrolled !== 0) out.push(`the page has scrolled (${look.scrolled}px)`);
  if (look.titleCut) out.push('the Level row is cut off');
  if (look.boardMoved >= 0.5) out.push(`the board moved or changed size by ${look.boardMoved}px`);
  out.push(...look.bad.map((b) => `cut off or covered: ${b}`));
  out.push(...look.clipped.map((c) => `words cut off: ${c}`));
  // A hint stands under the board, or beside it: never over the squares.
  if (!overBoardOk && look.panelTop !== null && look.panelLeft !== null && !(look.panelTop >= look.boardBottom - 1 || look.panelLeft >= look.boardRight - 1)) out.push(`the hint lies over the board (panel top ${Math.round(look.panelTop)}, board bottom ${Math.round(look.boardBottom)})`);
  return out;
}

export function expectFits(look: Look, what: string, overBoardOk = false): void {
  expect(look.over, `${what}: the page is taller than the screen (px)`).toBeLessThanOrEqual(1);
  expect(look.scrolled, `${what}: the page has scrolled`).toBe(0);
  expect(look.titleCut, `${what}: the Level row is cut off`).toBe(false);
  expect(look.boardMoved, `${what}: the board moved or changed size (px)`).toBeLessThan(0.5);
  expect(look.bad, `${what}: cut off or covered`).toEqual([]);
  expect(look.clipped, `${what}: words cut off`).toEqual([]);
  // A hint stands under the board, or beside it: never over the squares.
  if (!overBoardOk && look.panelTop !== null && look.panelLeft !== null) expect(look.panelTop >= look.boardBottom - 1 || look.panelLeft >= look.boardRight - 1, `${what}: the hint lies over the board`).toBe(true);
}

export const HINT = ['.hint-panel', '.hint-panel button'];
