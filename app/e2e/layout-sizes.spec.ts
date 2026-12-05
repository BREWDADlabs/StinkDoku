import { expect, test, type Page } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

test.use({ serviceWorkers: 'block' });

// Small phones and tablets. On a small phone (an iPhone SE's web view is about 375 x 647, the smallest phones are
// 320 x 568) every control on Home, on Levels and on the win sheet can be brought into view and nothing lies over it.
// On a tablet Home, Daily, Play a friend and Levels use a wide column, not a phone's width in the middle of the screen.
const stats = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats, progressUpdatedAt: 0, syncedStats: stats, campaignVersion: 3 };

/** Opens the app as the phone apps lay it out (the app root is the scroller there), with a save or as a new player. */
async function open(page: Page, w: number, h: number, save: unknown): Promise<void> {
  await page.setViewportSize({ width: w, height: h });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript((s) => {
    if (s) localStorage.setItem('stinky-dragons-v2', JSON.stringify(s));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    // The root element is not there yet when this runs in every browser, so the mark is set as soon as it is.
    const mark = (): void => {
      if (document.documentElement) document.documentElement.dataset.native = '1';
    };
    mark();
    document.addEventListener('DOMContentLoaded', mark);
  }, save);
  await page.goto('/');
  await expect(page.locator('[data-screen="home"]')).toBeVisible();
}

/**
 * The controls inside `root` that a tap cannot reach: after being scrolled into view, a control must be wholly inside
 * the screen and be what is found at its own middle. Returns their names (empty when all are fine), and how many
 * controls were looked at.
 */
async function unreachable(page: Page, root: string): Promise<{ count: number; bad: string[] }> {
  return page.evaluate(async (sel) => {
    const host = document.querySelector(sel) as HTMLElement;
    const controls = [...host.querySelectorAll<HTMLElement>('button, a[href], input, select')];
    const bad: string[] = [];
    for (const el of controls) {
      el.scrollIntoView({ block: 'center' });
      await new Promise((done) => requestAnimationFrame(() => done(null)));
      const r = el.getBoundingClientRect();
      const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
      const inside = r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight + 0.5 && r.right <= window.innerWidth + 0.5;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!inside) bad.push(`${name}: outside the screen`);
      else if (!hit || !el.contains(hit)) bad.push(`${name}: under ${hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'nothing'}`);
    }
    return { count: controls.length, bad };
  }, root);
}

const noSideScroll = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const app = document.getElementById('app') as HTMLElement;
    return app.scrollWidth <= app.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1;
  });

for (const [w, h] of [[375, 647], [320, 568]] as const) {
  test(`${w}x${h}: every control on Home and on Levels can be reached`, async ({ page }) => {
    await open(page, w, h, null); // a new player: Home is at its tallest, with "Skip the tutorial"
    const home = await unreachable(page, '[data-screen="home"]');
    expect(home.count, 'Home: Play, Skip, Played before?, Daily, Play a friend and the six small buttons').toBe(11);
    expect(home.bad, 'Home').toEqual([]);
    expect(await noSideScroll(page), 'Home does not scroll sideways').toBe(true);
    await page.getByRole('button', { name: 'All levels', exact: true }).click();
    await expect(page.locator('[data-screen="levels"]')).toBeVisible();
    const levels = await unreachable(page, '[data-screen="levels"]');
    expect(levels.count, 'Levels: Back, the level buttons and Skip').toBeGreaterThanOrEqual(3);
    expect(levels.bad, 'Levels').toEqual([]);
    expect(await noSideScroll(page), 'Levels does not scroll sideways').toBe(true);
  });

  test(`${w}x${h}: every button on the win sheet can be reached`, async ({ page }) => {
    await open(page, w, h, null);
    await page.getByRole('button', { name: /Play tutorial 1/ }).click();
    const puzzle = levelPuzzle(1);
    const cells = page.getByRole('gridcell');
    await expect(cells).toHaveCount(puzzle.n * puzzle.n);
    for (const [row, col] of puzzle.solution.entries()) await cells.nth(row * puzzle.n + col).dblclick();
    // The picture reveal comes first; Skip and Continue lead to the results.
    const next = page.getByRole('button', { name: 'Next level' });
    await expect(async () => {
      for (const label of ['Skip', 'Continue']) {
        const b = page.getByRole('button', { name: label, exact: true });
        if (await b.isVisible()) await b.click();
      }
      await expect(next).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 30_000 });
    const sheet = await unreachable(page, '.sheet');
    expect(sheet.count, 'Next level, See all levels, Share, Skip the tutorial').toBe(4);
    expect(sheet.bad, 'win sheet').toEqual([]);
    // The card that follows the first win: its one button too.
    await page.evaluate(() => (document.querySelector('.sheet') as HTMLElement).scrollTo(0, 0));
    await next.click();
    await expect(page.getByRole('button', { name: /Play tutorial 2/ })).toBeVisible();
    expect((await unreachable(page, '.sheet')).bad, 'first-level card').toEqual([]);
  });
}

test('820x1180 (a tablet): Home, Daily, Play a friend and Levels use a wide column', async ({ page }) => {
  await open(page, 820, 1180, SAVE);
  const width = async (screen: string): Promise<number> => {
    const main = page.locator(`main[data-screen="${screen}"]`);
    await expect(main).toBeVisible();
    return (await main.boundingBox())?.width ?? 0;
  };
  expect(await width('home'), 'Home').toBeGreaterThan(600);
  // Home's six small buttons are three to a row.
  const tops = await page.locator('.home-small > *').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(tops).size, 'rows of small buttons on Home').toBe(2);
  for (const [button, screen] of [['Play today’s daily', 'daily'], ['Play a friend', 'h2h'], ['All levels', 'levels']] as const) {
    await page.getByRole('button', { name: button, exact: true }).click();
    const w = await width(screen);
    expect(w, screen).toBeGreaterThan(600);
    expect(w, `${screen}: still a column, not the whole screen`).toBeLessThanOrEqual(768);
    expect(await noSideScroll(page), `${screen} does not scroll sideways`).toBe(true);
    if (screen === 'levels') {
      // The size sections sit two to a row.
      const lefts = await page.locator('main[data-screen="levels"] > section.tier').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
      expect(new Set(lefts.slice(0, 2)).size, 'the first two sections are side by side').toBe(2);
    }
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(page.locator('[data-screen="home"]')).toBeVisible();
  }
});

test('599 px wide is still a phone: the columns keep their phone width', async ({ page }) => {
  await open(page, 599, 900, SAVE);
  expect((await page.locator('main[data-screen="home"]').boundingBox())?.width, 'Home').toBe(496); // 31rem
  await page.getByRole('button', { name: 'All levels', exact: true }).click();
  const tiers = page.locator('main[data-screen="levels"] > section.tier');
  await expect(tiers.first()).toBeVisible();
  const lefts = await tiers.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  expect(new Set(lefts).size, 'sections are one under another').toBe(1);
});
