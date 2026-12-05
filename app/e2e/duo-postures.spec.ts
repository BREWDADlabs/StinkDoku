import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

test.use({ serviceWorkers: 'block' });

// The iPhone Duo in each of its postures (docs/DEVICE_SUPPORT.md). On every one, Home, the Tutorial 1 board with the
// coach and the picture after a win must fit the screen: nothing past the bottom, nothing under the camera strip, and
// nothing lying over a button. The safe areas are the ones the Duo simulator reported: the outer
// screen keeps 84 px on the right for its camera and clock and 34 px at the bottom, the inner screen held upright 82 px
// at the top and 34 px at the bottom. The inner screen on its side was never measured, so it gets an iPad's 24 and 20.
// The outer screen is also checked with no safe areas, as a desktop browser at that size shows it.
interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
interface Posture {
  name: string;
  w: number;
  h: number;
  inset: Inset;
}
const POSTURES: Posture[] = [
  { name: 'outer screen', w: 466, h: 678, inset: { top: 0, right: 84, bottom: 34, left: 0 } },
  { name: 'outer screen, no safe areas', w: 466, h: 678, inset: { top: 0, right: 0, bottom: 0, left: 0 } },
  { name: 'inner screen upright', w: 669, h: 951, inset: { top: 82, right: 0, bottom: 34, left: 0 } },
  { name: 'inner screen on its side', w: 951, h: 669, inset: { top: 24, right: 0, bottom: 20, left: 0 } },
];

const zero = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: zero, progressUpdatedAt: 0, syncedStats: zero, campaignVersion: 3 };

/** Opens the app the way the phone apps lay it out (the app root scrolls, the safe areas are handed in as variables). */
async function open(page: Page, p: Posture, save: unknown, motion: 'reduce' | 'no-preference' = 'reduce'): Promise<void> {
  // One picture, served from the app's own files (the preview server has no picture library behind it).
  const manifest = JSON.parse(readFileSync('app/static/scenes/manifest.json', 'utf8')) as { scenes: { id: string }[] };
  await page.route('**/scenes/**', (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop() as string;
    if (file === 'manifest.json') return route.fulfill({ json: { ...manifest, scenes: manifest.scenes.filter((s) => s.id === 'jungle-glade') } });
    return /^[a-z0-9-]+\.webp$/.test(file) ? route.fulfill({ path: `app/static/scenes/${file}` }) : route.fulfill({ status: 404 });
  });
  await page.setViewportSize({ width: p.w, height: p.h });
  await page.emulateMedia({ reducedMotion: motion });
  await page.addInitScript(
    ([s, inset]) => {
      if (s) localStorage.setItem('stinky-dragons-v2', JSON.stringify(s));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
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
    [save, p.inset] as const,
  );
  await page.goto('/');
  await expect(page.locator('[data-screen="home"]')).toBeVisible();
  await page.waitForTimeout(400); // the pictures and the font are in
}

interface Fit {
  /** How much taller than the screen the page is, in px (0 or less when it fits). */
  over: number;
  /** How many things were looked at. */
  count: number;
  /** What is cut off, under the camera strip, or covered, by name. */
  bad: string[];
}

/**
 * Whether the page fits the screen, and whether each of `selectors` is wholly inside the safe area. A control (a button
 * or a link) must also be what a tap at its middle finds. Nothing is scrolled first: it must all be there as the screen
 * opens.
 */
function fits(page: Page, selectors: string[], inset: Inset): Promise<Fit> {
  return page.evaluate(
    ([sels, ins]) => {
      const app = document.getElementById('app') as HTMLElement;
      const over = Math.max(app.scrollHeight - app.clientHeight, document.documentElement.scrollHeight - window.innerHeight);
      const els = sels.flatMap((s) => [...document.querySelectorAll<HTMLElement>(s)]);
      const bad: string[] = [];
      for (const el of els) {
        const r = el.getBoundingClientRect();
        const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40) || el.className;
        const inside =
          r.width > 0 &&
          r.top >= ins.top - 0.5 &&
          r.left >= ins.left - 0.5 &&
          r.bottom <= window.innerHeight - ins.bottom + 0.5 &&
          r.right <= window.innerWidth - ins.right + 0.5;
        if (!inside) {
          bad.push(`${name}: not wholly on the screen (${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)})`);
          continue;
        }
        if (!el.matches('button, a[href], input, select')) continue;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || !el.contains(hit)) bad.push(`${name}: under ${hit ? `${hit.tagName.toLowerCase()}.${String(hit.className)}` : 'nothing'}`);
      }
      return { over, count: els.length, bad };
    },
    [selectors, inset] as const,
  );
}

/** Wins Tutorial 1 and waits for the picture with Replay and Continue under it. */
async function winTutorial1(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Play tutorial 1/ }).click();
  const puzzle = levelPuzzle(1);
  const cells = page.getByRole('gridcell');
  await expect(cells).toHaveCount(puzzle.n * puzzle.n);
  for (const [row, col] of puzzle.solution.entries()) await cells.nth(row * puzzle.n + col).dblclick();
  // The dragon's dance comes first, then the tiles turn; Skip goes past both.
  const go = page.getByRole('button', { name: 'Continue', exact: true });
  await expect(async () => {
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    if (await skip.isVisible()) await skip.click();
    await expect(go).toBeVisible({ timeout: 300 });
  }).toPass({ timeout: 30_000 });
}

/** After a win the tools are put away, or are wholly on the screen and clear of Replay and Continue: never half under them. */
async function toolsNotUnder(page: Page, p: Posture): Promise<void> {
  const tools = await page.evaluate(() => {
    const bar = document.querySelector('.toolbar') as HTMLElement;
    const r = bar.getBoundingClientRect();
    const shownAtAll = r.width > 0 && r.height > 0 && getComputedStyle(bar).visibility !== 'hidden';
    const below = (document.querySelector('.reveal-bar') as HTMLElement).getBoundingClientRect();
    const clear = r.top >= below.bottom || r.bottom <= below.top || r.left >= below.right || r.right <= below.left;
    return { shownAtAll, clear };
  });
  if (tools.shownAtAll) {
    expect(tools.clear, 'the tools overlap Replay and Continue').toBe(true);
    expect((await fits(page, ['.toolbar'], p.inset)).bad, 'the tools are cut off').toEqual([]);
  } else {
    for (const name of ['Undo', 'Hint', 'Restart']) await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toBeHidden();
  }
}

/** On to the results: the tools cannot be reached under the sheet, and its buttons keep out from under the camera strip. */
async function resultsCoverTools(page: Page, p: Posture): Promise<void> {
  await page.clock.resume();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Next level' })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  const reachable = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.toolbar .tool')].filter((tool) => {
      const r = tool.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && tool.contains(hit));
    }).length,
  );
  expect(reachable, 'tools that can be tapped under the results').toBe(0);
  const sheet = await fits(page, ['.sheet button'], { ...p.inset, top: 0, bottom: 0 });
  expect(sheet.bad.filter((b) => !b.includes('not wholly on the screen')), 'the results buttons are covered').toEqual([]);
  // The results sheet keeps its text and buttons out from under the outer screen's camera strip.
  const right = await page.locator('.sheet button').evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().right)));
  expect(right, 'the results buttons reach under the camera strip').toBeLessThanOrEqual(p.w - p.inset.right);
}

for (const p of POSTURES) {
  test.describe(`iPhone Duo, ${p.name} (${p.w}x${p.h})`, () => {
    for (const [who, save, count] of [
      ['a player on level 2', SAVE, 9],
      ['a new player', null, 11],
    ] as const) {
      test(`Home fits, for ${who}`, async ({ page }) => {
        await open(page, p, save);
        const home = await fits(page, ['[data-screen="home"] button', '.wordmark', '.mascot'], p.inset);
        expect(home.over, 'Home is taller than the screen (px)').toBeLessThanOrEqual(1);
        expect(home.count, 'Play, (Skip, Played before?,) the Daily button, Play a friend and six small buttons, the wordmark and the picture').toBe(count + 2);
        expect(home.bad, 'Home').toEqual([]);
        expect(await page.locator('.mascot').evaluate((el) => el.getBoundingClientRect().height), 'the picture still shows').toBeGreaterThanOrEqual(60);
      });
    }

    test('Tutorial 1 with the coach fits', async ({ page }) => {
      await open(page, p, null);
      await page.getByRole('button', { name: /Play tutorial 1/ }).click();
      await expect(page.locator('.coach-text')).toContainText('Every row and every column');
      await page.waitForTimeout(400);
      const play = await fits(page, ['[data-screen="play"] button:not(.tile)', '.board-frame', '.coach-bubble', '.toolbar'], p.inset);
      expect(play.over, 'the tutorial is taller than the screen (px)').toBeLessThanOrEqual(1);
      expect(play.count, 'Home, Settings, Skip the tutorial, the coach links, five tools, the board, the coach and the tools').toBeGreaterThanOrEqual(12);
      expect(play.bad, 'Tutorial 1').toEqual([]);
    });

    test('the picture after a win fits, and the tools do not show under it', async ({ page }) => {
      await page.clock.install();
      await open(page, p, null, 'no-preference'); // Replay is offered only when things may move
      await winTutorial1(page);
      // The picture moves on by itself after a few seconds: the clock is stopped while it is looked at.
      // The target must still be ahead when pauseAt runs, and the clock keeps running while the call is on its way, so a
      // slow machine would miss a target 1 ms ahead ("cannot fast-forward to the past"). 800 ms ahead is far inside the
      // picture's 2.8 s hold.
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 800));
      const shown = await fits(page, ['.board-frame', '.board-frame > .win-frame', '.rv-whole.on', '.reveal-bar button'], p.inset);
      expect(shown.over, 'the win screen is taller than the screen (px)').toBeLessThanOrEqual(1);
      expect(shown.count, 'the frame, the wood frame, the picture, Replay and Continue').toBe(5);
      expect(shown.bad, 'the win screen').toEqual([]);
      await expect(page.getByRole('button', { name: 'Replay', exact: true })).toBeVisible();

      await toolsNotUnder(page, p);
      await resultsCoverTools(page, p);
    });
  });
}
