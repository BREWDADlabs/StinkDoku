import { expect, test, type Page } from '@playwright/test';

// The board never moves or changes size while you play. A brand-new player goes through Tutorial 1: two single taps
// (the double-tap tip shows), the coach's dragon (the coach's line changes), a wrong dragon (a speech bubble shows)
// and a hint. The board's place is read on every frame in between.
//
// The sizes are what the page gets inside the apps: an iPhone 17 (393 x 852 with the status bar and the home bar taken
// off, and the same screen with them as insets, which is how the iOS app really reports it), an iPhone SE (375 x 667,
// 20 px status bar) and the smallest phone (320 x 568).
test.use({ serviceWorkers: 'block' });

interface Size {
  w: number;
  h: number;
  top?: number;
  bottom?: number;
  /** False where the tutorial is taller than the screen anyway (320 x 568): only the board's place on the page is checked. */
  fits: boolean;
}
const SIZES: Size[] = [
  { w: 393, h: 759, fits: true },
  { w: 393, h: 852, top: 62, bottom: 34, fits: true },
  { w: 375, h: 647, fits: true },
  { w: 375, h: 667, top: 20, fits: true },
  { w: 320, h: 568, fits: false },
];

interface Watch {
  /** The furthest the board got from where it started, on any edge or in size, in px. */
  moved: number;
  /** The most the page was taller than the screen, in px. In the apps a page that is too tall scrolls, and the board moves with it. */
  tooTall: number;
  frames: number;
}

/** Starts reading the board's place on the page on every frame. The page's own scroll is taken out, so a test click that scrolls a button into view is not counted. */
async function watchBoard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const read = (): number[] => {
      const r = (document.querySelector('[role=grid]') as HTMLElement).getBoundingClientRect();
      return [r.x + window.scrollX, r.y + window.scrollY, r.width, r.height];
    };
    const first = read();
    const watch = { moved: 0, tooTall: 0, frames: 0 };
    (window as unknown as { boardWatch: typeof watch }).boardWatch = watch;
    const tick = (): void => {
      const now = read();
      watch.moved = Math.max(watch.moved, ...now.map((v, i) => Math.abs(v - (first[i] as number))));
      watch.tooTall = Math.max(watch.tooTall, document.documentElement.scrollHeight - window.innerHeight);
      watch.frames += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
const watched = (page: Page): Promise<Watch> => page.evaluate(() => (window as unknown as { boardWatch: Watch }).boardWatch);

for (const size of SIZES) {
  const insets = size.top || size.bottom ? ` with ${size.top ?? 0} px and ${size.bottom ?? 0} px safe areas` : '';
  test(`${size.w}x${size.h}${insets}: the board stays put through the tip toast, the coach's lines, a wrong dragon and a hint`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.goto('/');
    // The apps hand the safe areas to the page in these two variables (and in env(), which a desktop browser leaves at 0).
    await page.addStyleTag({ content: `:root { --safe-area-inset-top: ${size.top ?? 0}px; --safe-area-inset-bottom: ${size.bottom ?? 0}px; }` });
    const grid = page.getByRole('grid');
    await expect(grid).toBeVisible();
    await expect(page.locator('.coach-text')).toContainText('Every row and every column');
    await page.waitForTimeout(1000); // the pictures and the font are in
    await watchBoard(page);

    // Two single taps on free squares in the bottom row: the one-time tip toast.
    const cells = grid.getByRole('gridcell');
    const count = await cells.count();
    const n = Math.sqrt(count);
    const hinted = Number(await page.locator('.tile.hinted').getAttribute('data-index'));
    for (const index of [count - 1, count - 2]) {
      await cells.nth(index).click();
      await page.waitForTimeout(450); // longer than the double-tap window, so each is its own tap
    }
    await expect(page.getByText('Tip: double-tap a square to place a dragon.')).toBeVisible();

    // The coach's dragon: the coach's line changes (and "Played before?" has gone with the first tap).
    await cells.nth(hinted).dblclick();
    await expect(page.locator('.coach-text')).toContainText('Nice! Next row.');
    await expect(page.locator('.speech')).toHaveCount(0, { timeout: 10_000 }); // the placing bubble has gone

    // A second dragon in the same row: the wrong-dragon bubble.
    const row = Math.floor(hinted / n);
    const wrong = row * n + ((hinted % n) + 1) % n;
    await cells.nth(wrong).dblclick();
    await expect(page.locator('.speech')).toContainText(/already has its dragon|Too close/);
    await page.waitForTimeout(600);

    // A hint under the board, in place of the coach.
    await page.getByRole('button', { name: /^Hint/ }).click();
    await expect(page.locator('.hint-panel')).toBeVisible();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: 'Got it' }).click();
    await expect(page.locator('.coach-text')).toBeVisible();
    await page.waitForTimeout(300);

    const seen = await watched(page);
    expect(seen.frames, 'frames read').toBeGreaterThan(30);
    expect(seen.moved, 'the board moved or changed size (px)').toBeLessThan(1);
    if (size.fits) expect(seen.tooTall, 'the page was taller than the screen (px)').toBeLessThanOrEqual(1);
  });
}

// A hint on a level, on a phone where the room under the board is too small for the dragon's opening line (iPhone 17):
// the line is left out, the hint fits above the tools, and nothing moves.
test('393x852 with safe areas: a hint on a level fits between the board and the tools', async ({ page }) => {
  const zero = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript((save) => {
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  }, { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: zero, progressUpdatedAt: 0, syncedStats: zero, campaignVersion: 3 });
  await page.goto('/');
  await page.addStyleTag({ content: ':root { --safe-area-inset-top: 62px; --safe-area-inset-bottom: 34px; }' });
  await page.getByRole('button', { name: /^Play level/ }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.waitForTimeout(1000);
  await watchBoard(page);
  await page.getByRole('button', { name: /^Hint/ }).click();
  await expect(page.locator('.hint-panel')).toBeVisible();
  await page.waitForTimeout(600);
  const bottom = (selector: string, edge: 'top' | 'bottom'): Promise<number> => page.locator(selector).evaluate((el, e) => el.getBoundingClientRect()[e], edge);
  expect(await bottom('.hint-panel', 'bottom')).toBeLessThanOrEqual(await bottom('.toolbar', 'top'));
  expect(await bottom('.toolbar', 'bottom')).toBeLessThanOrEqual(852 - 34);
  const seen = await watched(page);
  expect(seen.moved, 'the board moved or changed size (px)').toBeLessThan(1);
  expect(seen.tooTall, 'the page was taller than the screen (px)').toBeLessThanOrEqual(1);
});
