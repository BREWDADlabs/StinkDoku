import { expect, test } from '@playwright/test';
import { levelPuzzle } from '../src/core/levels';

// A dragon's mistake line sits under the board, not over its cells: the player is looking at the board.
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };
const SIZES = [
  { name: 'small phone', w: 375, h: 667 },
  { name: 'large phone', w: 430, h: 932 },
  { name: 'Duo outer', w: 466, h: 678 },
  { name: 'Duo inner upright', w: 669, h: 951 },
];
// A screen on its side: the board is on the left and the panel on the right; the line goes in the panel, so no cell is covered.
const SIDE = [
  { name: 'Duo inner on its side', w: 951, h: 669 },
  { name: 'tablet on its side', w: 1024, h: 768 },
];
for (const size of SIDE) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${size.name} ${theme}: a mistake line is beside the board, in the panel, covering no cell`, async ({ page }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((save) => {
        localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
        localStorage.setItem('stinky-seen-how', '1');
        localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
      }, SAVE);
      await page.goto('/');
      await page.getByRole('button', { name: /Play level 2/ }).click();
      const puzzle = levelPuzzle(12);
      await page.getByRole('gridcell').nth(puzzle.solution[0] === 0 ? 1 : 0).dblclick();
      const bubble = page.locator('.speech');
      await expect(bubble).toBeVisible();
      await page.waitForTimeout(400);
      const board = (await page.getByRole('grid').boundingBox()) as { x: number; y: number; width: number; height: number };
      const line = (await bubble.boundingBox()) as { x: number; y: number; width: number; height: number };
      expect(line.x, 'the line starts beside the board, not over it').toBeGreaterThanOrEqual(board.x + board.width - 4);
      expect(line.x + line.width, 'and stays on the screen').toBeLessThanOrEqual(size.w + 1);
      expect(line.y + line.height).toBeLessThanOrEqual(size.h + 1);
    });
  }
}
for (const size of SIZES) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${size.name} ${theme}: a mistake line does not cover the board`, async ({ page }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((save) => {
        localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
        localStorage.setItem('stinky-seen-how', '1');
        localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
      }, SAVE);
      await page.goto('/');
      await page.getByRole('button', { name: /Play level 2/ }).click();
      const cells = page.getByRole('gridcell');
      const puzzle = levelPuzzle(12);
      const wrongCol = puzzle.solution[0] === 0 ? 1 : 0;
      await cells.nth(wrongCol).dblclick();
      const bubble = page.locator('.speech');
      await expect(bubble).toBeVisible();
      await page.waitForTimeout(400);
      const board = await page.getByRole('grid').boundingBox();
      const line = await bubble.boundingBox();
      expect(board && line).toBeTruthy();
      // At most the board's own frame (a few pixels) may lie under the line.
      expect((line as { y: number }).y, 'the line starts under the board').toBeGreaterThanOrEqual((board as { y: number; height: number }).y + (board as { height: number }).height - 12);
    });
  }
}

// The win cheer: it sits under the board in the Skip row's neighbourhood (beside the board on a screen on its side), never on a
// square, and never over the Skip button while the picture shows.
const WIN_SIZES = [...SIZES, ...SIDE];
for (const size of WIN_SIZES) {
  test(`${size.name}: the win cheer covers no square and not the Skip button`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.addInitScript((save) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    }, SAVE);
    await page.goto('/');
    await page.getByRole('button', { name: /Play level 2/ }).click();
    const cells = page.getByRole('gridcell');
    const puzzle = levelPuzzle(12);
    for (const [row, col] of puzzle.solution.entries()) await cells.nth(row * puzzle.n + col).dblclick();
    const bubble = page.locator('.speech');
    await expect(bubble).toBeVisible();
    await page.waitForTimeout(900);
    const frame = (await page.locator('.board-wrap').boundingBox()) as { x: number; y: number; width: number; height: number };
    const line = (await bubble.boundingBox()) as { x: number; y: number; width: number; height: number };
    const skipButton = page.getByRole('button', { name: 'Skip' });
    const skip = (await skipButton.count()) > 0 ? await skipButton.boundingBox() : null; // there when the picture reveal is on screen
    const hit = (a: typeof line, b: typeof line, slack: number): boolean => !(a.y >= b.y + b.height - slack || a.y + a.height <= b.y + slack || a.x >= b.x + b.width - slack || a.x + a.width <= b.x + slack);
    expect(hit(line, frame, 12), 'the cheer is not over the board').toBe(false);
    const title = (await page.locator('.hud-title').boundingBox()) as typeof line;
    expect(hit(line, title, 2), 'the cheer is not over the title').toBe(false);
    // A card the cheer lands on is put away for those seconds, so nothing is left half showing round its edges.
    for (const card of await page.locator('.hud .stat').all()) {
      const box = (await card.boundingBox()) as typeof line;
      if (hit(line, box, 2)) await expect(card).toBeHidden();
    }
    if (skip) expect(hit(line, skip, 2), 'the cheer is not over Skip').toBe(false);
    expect(line.y + line.height, 'on the screen').toBeLessThanOrEqual(size.h + 1);
    expect(line.x + line.width).toBeLessThanOrEqual(size.w + 1);
  });
}

// The badge toast comes with the results (never over the picture reveal); it must not lie on the results' buttons either.
for (const size of WIN_SIZES) {
  test(`${size.name}: the badge toast covers no results button`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.addInitScript((save) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    }, SAVE);
    await page.goto('/');
    await page.getByRole('button', { name: /Play level 2/ }).click();
    const cells = page.getByRole('gridcell');
    const puzzle = levelPuzzle(12);
    for (const [row, col] of puzzle.solution.entries()) await cells.nth(row * puzzle.n + col).dblclick();
    const toast = page.locator('.toast-host').getByText('Badge earned', { exact: false });
    await expect(toast).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    const box = (await toast.boundingBox()) as { x: number; y: number; width: number; height: number };
    for (const head of await page.locator('.hud-title, .hud-home').all()) {
      const h = (await head.boundingBox()) as { x: number; y: number; width: number; height: number };
      expect(box.y >= h.y + h.height - 2 || box.x >= h.x + h.width - 2 || box.x + box.width <= h.x + 2, 'the toast is under the header, not on it').toBe(true);
    }
    for (const button of await page.locator('.results button').all()) {
      const b = (await button.boundingBox()) as { x: number; y: number; width: number; height: number };
      const overlap = !(box.y >= b.y + b.height - 2 || box.y + box.height <= b.y + 2 || box.x >= b.x + b.width - 2 || box.x + box.width <= b.x + 2);
      expect(overlap, `the toast is not over "${(await button.textContent()) ?? ''}"`).toBe(false);
    }
  });
}

// The line a dragon says when its hint is marked sits where a mistake line does: under the board (beside it on a screen on its side).
for (const size of [...SIZES.filter((x) => x.name !== 'Duo outer'), ...SIDE]) {
  test(`${size.name}: the marked-hint line covers no square`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.addInitScript((save) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    }, SAVE);
    await page.goto('/');
    await page.getByRole('button', { name: /Play level 2/ }).click();
    await page.getByRole('button', { name: /^Hint/ }).click();
    const mark = page.getByRole('button', { name: 'Mark it for me' });
    if ((await mark.count()) === 0) return; // not a hint that can be marked
    await mark.click();
    const bubble = page.locator('.speech[data-kind="marked"]');
    await expect(bubble).toBeVisible();
    await page.waitForTimeout(400);
    const board = (await page.getByRole('grid').boundingBox()) as { x: number; y: number; width: number; height: number };
    const line = (await bubble.boundingBox()) as { x: number; y: number; width: number; height: number };
    const sideways = size.w > size.h;
    if (sideways) expect(line.x, 'beside the board').toBeGreaterThanOrEqual(board.x + board.width - 4);
    else expect(line.y, 'under the board').toBeGreaterThanOrEqual(board.y + board.height - 12);
  });
}

// After 45 seconds with no play a dragon yawns in a line under the board (beside it on a screen on its side), over no square.
for (const size of [...SIZES.filter((x) => x.name !== 'Duo outer'), ...SIDE]) {
  test(`${size.name}: the yawn line covers no square`, async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.addInitScript((save) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    }, { ...SAVE, unlocked: 40 }); // a coached tutorial board (the first levels) never yawns
    await page.goto('/');
    await page.getByRole('button', { name: /Play level \d\d/ }).click();
    await page.getByRole('gridcell').first().waitFor();
    await page.clock.runFor(46_500); // the yawn is at 45 s and its line stays 2.6 s
    const bubble = page.locator('.speech[data-kind="yawn"]');
    await expect(bubble).toBeVisible();
    const board = (await page.getByRole('grid').boundingBox()) as { x: number; y: number; width: number; height: number };
    const line = (await bubble.boundingBox()) as { x: number; y: number; width: number; height: number };
    if (size.w > size.h) expect(line.x, 'beside the board').toBeGreaterThanOrEqual(board.x + board.width - 4);
    else expect(line.y, 'under the board').toBeGreaterThanOrEqual(board.y + board.height - 12);
  });
}

// Beside the board the five tools stand in one row where the panel is wide enough: never one button left alone under four.
// The Duo's inner screen on its side keeps a column for the camera, which leaves the panel 229 px (read in the iOS Simulator).
const PANELS = [...SIDE.map((x) => ({ ...x, right: 0 })), { name: 'Duo on its side beside the camera', w: 951, h: 669, right: 84 }];
for (const size of PANELS) {
  for (const text of ['normal', 'large'] as const) {
    test(`${size.name}, ${text} text: no tool sits alone on a row, and each is wide enough to tap with its name inside`, async ({ page }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.addInitScript(([save, big]) => {
        localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
        localStorage.setItem('stinky-seen-how', '1');
        localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'], prefs: { tool: 'tap', leftHanded: false, textSize: big, motion: 'system', volume: 1, music: true, musicVolume: 1, relaxed: false } }));
      }, [SAVE, text] as const);
      await page.goto('/');
      if (size.right > 0) await page.addStyleTag({ content: `:root { --safe-area-inset-right: ${size.right}px; }` });
      await page.getByRole('button', { name: /Play level 2/ }).click();
      const tools = await page.locator('.toolbar > *').evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); const label = e.querySelector('.label') as HTMLElement; return { y: Math.round(b.y), w: b.width, lines: Math.round(label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight || '16')) }; }));
      const rows = tools.map((t) => tools.filter((v) => Math.abs(v.y - t.y) < 4).length);
      expect(Math.min(...rows), `tools per row ${rows.join(',')}`).toBeGreaterThan(1);
      for (const t of tools) expect([Math.round(t.w) >= 44, t.lines], `a tool ${t.w} px wide with its name on ${t.lines} lines`).toEqual([true, 1]);
    });
  }
}

// A hint opened while a mistake line is still up (the line itself suggests a hint) must not be read through that line.
for (const size of [...SIZES, ...SIDE]) {
  test(`${size.name}: the mistake line gives way to an open hint`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.addInitScript((save) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
    }, SAVE);
    await page.goto('/');
    await page.getByRole('button', { name: /Play level 2/ }).click();
    const puzzle = levelPuzzle(12);
    await page.getByRole('gridcell').nth(puzzle.solution[0] === 0 ? 1 : 0).dblclick();
    await expect(page.locator('.speech[data-kind="mistake"]')).toBeVisible();
    await page.getByRole('button', { name: /^Hint/ }).click();
    await expect(page.locator('.hint-panel')).toBeVisible();
    expect(await page.locator('.speech').isVisible(), 'at once, not when the line times out').toBe(false);
  });
}

// The idle pause stops the flames' flicker, never their arrival: results can come up after the last touch is long past.
test('the result flames arrive even when the page has gone still', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript((save) => {
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  }, SAVE);
  await page.goto('/');
  await page.getByRole('button', { name: /Play level 2/ }).click();
  const cells = page.getByRole('gridcell');
  const puzzle = levelPuzzle(12);
  for (const [row, col] of puzzle.solution.entries()) await cells.nth(row * puzzle.n + col).dblclick();
  await page.evaluate(() => document.documentElement.setAttribute('data-still', '1'));
  const flames = page.locator('.results-flames .flame.on');
  await expect(flames.first()).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => document.documentElement.setAttribute('data-still', '1'));
  await page.waitForTimeout(1500);
  expect(await flames.evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity))).toEqual(['1', '1', '1']);
});
