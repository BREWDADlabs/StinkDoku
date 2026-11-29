import { expect, test, type Page } from '@playwright/test';

// Defects found by trying to break the client, each kept from coming back: the pause cover hides the whole
// board, a screen opens at its top, Stats and the Dragons page stay inside a narrow screen, there is one Back per
// screen, a coached tutorial board fits a short phone, and an unavailable tool can still be read in both themes.
test.use({ serviceWorkers: 'block' });

const zero = { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 };
const levels = Object.fromEntries(Array.from({ length: 71 }, (_, i) => [String(i + 1), { done: true, stars: 3, seconds: 50 }]));
const SAVE = { unlocked: 72, levels, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { ...zero, games: 71, stars: 213, wins: 400, totalTime: 3550 }, progressUpdatedAt: 0, syncedStats: zero, campaignVersion: 3 };

async function start(page: Page, o: { w: number; h: number; theme?: 'light' | 'dark'; large?: boolean; fresh?: boolean }): Promise<void> {
  await page.setViewportSize({ width: o.w, height: o.h });
  await page.emulateMedia({ colorScheme: o.theme ?? 'light' });
  if (!o.fresh) {
    await page.addInitScript(([save, large]) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      const prefs = { tool: 'tap', leftHanded: false, textSize: large ? 'large' : 'normal', motion: 'system', volume: 1, relaxed: false };
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'], prefs }));
    }, [SAVE, Boolean(o.large)] as const);
  }
  await page.goto('/');
}
const fitsWidth = (page: Page): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const box = (page: Page, selector: string): Promise<{ left: number; top: number; right: number; bottom: number }> =>
  page.locator(selector).evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });

for (const size of [{ w: 320, h: 568 }, { w: 375, h: 812 }, { w: 430, h: 932 }, { w: 768, h: 1024 }]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${size.w}x${size.h} ${theme}: the board is centered and the pause cover hides all of it`, async ({ page }) => {
      await start(page, { ...size, theme });
      await page.getByRole('button', { name: /^Play level/ }).click();
      await expect(page.getByRole('grid')).toBeVisible();
      const [frame, area] = [await box(page, '.board-frame'), await box(page, '.board-area')];
      expect(frame.left).toBeGreaterThanOrEqual(area.left - 0.5);
      expect(frame.right).toBeLessThanOrEqual(area.right + 0.5);
      expect(Math.abs(frame.left - area.left - (area.right - frame.right)), 'same margin left and right').toBeLessThan(1);
      await page.getByRole('button', { name: 'Pause' }).click();
      const cover = await box(page, '.pause-cover');
      expect(cover.left).toBeLessThanOrEqual(frame.left + 0.5);
      expect(cover.top).toBeLessThanOrEqual(frame.top + 0.5);
      expect(cover.right).toBeGreaterThanOrEqual(frame.right - 0.5);
      expect(cover.bottom).toBeGreaterThanOrEqual(frame.bottom - 0.5);
    });
  }
}

test('a screen opened from the bottom of a scrolled Home starts at its top, with one Back', async ({ page }) => {
  await start(page, { w: 375, h: 667 });
  for (const name of ['Settings', 'Dragons', 'Stats', 'All levels', 'Dragon School', 'Scrapbook']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('main h1')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.scrollY), { message: name }).toBe(0);
    expect((await box(page, 'main h1')).top, name).toBeGreaterThanOrEqual(0);
    await expect(page.getByRole('button', { name: /Back$/ }), name).toHaveCount(1);
    await page.getByRole('button', { name: /Back$/ }).click();
    await expect(page.locator('[data-screen=home]')).toBeVisible();
  }
});

for (const v of [{ w: 320, h: 568, large: false }, { w: 320, h: 568, large: true }, { w: 375, h: 667, large: true }]) {
  test(`Stats and Dragons stay inside a ${v.w} px screen${v.large ? ' at large text' : ''}`, async ({ page }) => {
    await start(page, v);
    await page.getByRole('button', { name: 'Stats', exact: true }).click();
    await expect(page.locator('.size-table')).toBeVisible();
    expect(await fitsWidth(page), 'Stats').toBe(true);
    expect((await box(page, '.size-table')).right).toBeLessThanOrEqual(v.w);
    await page.getByRole('button', { name: /Back$/ }).click();
    await page.getByRole('button', { name: 'Dragons', exact: true }).click();
    await expect(page.locator('.family-row')).toHaveCount(9);
    expect(await fitsWidth(page), 'Dragons').toBe(true);
  });
}

test('the Dragons page is two cards to a row on a phone, with the picture above the words', async ({ page }) => {
  await start(page, { w: 375, h: 812 });
  await page.getByRole('button', { name: 'Dragons', exact: true }).click();
  const rows = page.locator('.family-row');
  await expect(rows).toHaveCount(9);
  const [a, b, c] = [await rows.nth(0).boundingBox(), await rows.nth(1).boundingBox(), await rows.nth(2).boundingBox()];
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(1);
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
  expect(c!.y).toBeGreaterThan(a!.y + a!.height - 1);
  const [pic, words] = [await rows.nth(0).locator('.dragon').boundingBox(), await rows.nth(0).locator('strong').boundingBox()];
  expect(pic!.width).toBeGreaterThanOrEqual(112);
  expect(words!.y).toBeGreaterThanOrEqual(pic!.y + pic!.height - 1);
});

test('a brand-new player on a 375 x 667 phone sees the board, the coach and the tools without scrolling', async ({ page }) => {
  await start(page, { w: 375, h: 667, fresh: true });
  await expect(page.locator('.coach-text')).toBeVisible();
  const [frame, tools] = [await box(page, '.board-frame'), await box(page, '.toolbar')];
  expect(Math.abs(frame.right - frame.left - (frame.bottom - frame.top))).toBeLessThan(1);
  expect(frame.right - frame.left).toBeGreaterThanOrEqual(240);
  expect(tools.bottom).toBeLessThanOrEqual(667);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
});

test('on a tall phone the tools sit at the bottom, and the board keeps its place when a hint opens under it', async ({ page }) => {
  await start(page, { w: 375, h: 812 });
  await page.getByRole('button', { name: /^Play level/ }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  const [hud, frame, tools] = [await box(page, '.hud'), await box(page, '.board-frame'), await box(page, '.toolbar .tool:first-child')];
  expect(812 - tools.bottom).toBeLessThanOrEqual(16);
  // The room under the board (for the coach or a hint) is kept, so the board sits above the middle and never moves.
  expect(frame.top).toBeGreaterThanOrEqual(hud.bottom);
  expect(tools.top - frame.bottom).toBeGreaterThanOrEqual(frame.top - hud.bottom);
  await page.getByRole('button', { name: /^Hint/ }).click();
  await expect(page.locator('.hint-panel')).toBeVisible();
  expect(Math.abs((await box(page, '.board-frame')).top - frame.top)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
});

/** WCAG contrast of two rgb() colors. */
function contrast(a: string, b: string): number {
  const lum = (c: string): number => {
    const [r, g, bl] = (c.match(/[\d.]+/g) ?? []).slice(0, 3).map((n) => { const v = Number(n) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: an unavailable tool is dimmer than the others but still readable (3:1)`, async ({ page }) => {
    await start(page, { w: 375, h: 812, theme });
    await page.getByRole('button', { name: /^Play level/ }).click();
    const undo = page.getByRole('button', { name: 'Undo' });
    await expect(undo).toBeDisabled();
    // Colors are read through a canvas, so a color-mix() value comes back as plain rgb.
    const read = (name: string): Promise<{ ink: string; face: string; opacity: string }> =>
      page.getByRole('button', { name }).evaluate((el) => {
        const cs = getComputedStyle(el);
        const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
        const rgb = (c: string): string => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return `rgb(${d[0]}, ${d[1]}, ${d[2]})`; };
        return { ink: rgb(cs.color), face: rgb(cs.backgroundColor), opacity: cs.opacity };
      });
    const [off, on] = [await read('Undo'), await read('Pause')];
    expect(off.opacity).toBe('1');
    expect(contrast(off.ink, off.face)).toBeGreaterThanOrEqual(3);
    expect(contrast(off.ink, off.face)).toBeLessThan(contrast(on.ink, on.face) * 0.6);
  });
}
