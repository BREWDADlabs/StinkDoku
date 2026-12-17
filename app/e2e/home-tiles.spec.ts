import { expect, test } from '@playwright/test';

// On a short phone held upright Home is crowded, so its six small tiles sit three across in two rows (each keeps its place in
// the order) instead of two across in three. Taller screens and Large Text keep their layout.
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };
const ORDER = ['All levels', 'Dragon School', 'Scrapbook', 'Dragons', 'Stats', 'Settings'];
const SHORT = [
  { name: 'iPhone SE', w: 375, h: 667 },
  { name: 'Duo outer', w: 466, h: 678 },
];

async function tiles(page: import('@playwright/test').Page) {
  return page.locator('.home-small .list-row').evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return { label: e.textContent?.trim() ?? '', x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), bottom: Math.round(b.bottom) }; }));
}
async function open(page: import('@playwright/test').Page, w: number, h: number, theme: 'light' | 'dark'): Promise<void> {
  await page.setViewportSize({ width: w, height: h });
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((save) => {
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'] }));
  }, SAVE);
  await page.goto('/');
  await expect(page.locator('.home-small .list-row')).toHaveCount(6);
  await page.waitForTimeout(700);
}

for (const size of SHORT) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${size.name} ${theme}: the six tiles sit three across in two rows, in order, inside the screen`, async ({ page }) => {
      await open(page, size.w, size.h, theme);
      const t = await tiles(page);
      expect(t.map((x) => ORDER.findIndex((o) => x.label.includes(o)))).toEqual([0, 1, 2, 3, 4, 5]);
      expect([...new Set(t.map((x) => x.y))], 'two rows').toHaveLength(2);
      expect([...new Set(t.map((x) => x.x))], 'three columns').toHaveLength(3);
      for (const x of t) expect(x.bottom, `${x.label} inside the screen`).toBeLessThanOrEqual(size.h - 4);
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1), 'no scrolling').toBe(true);
    });
  }
}
test('a tall phone keeps two across', async ({ page }) => {
  await open(page, 393, 852, 'light');
  expect([...new Set((await tiles(page)).map((x) => x.x))]).toHaveLength(2);
});

// Large Text is chosen to read better, not to lose the picture: Home scrolls a little rather than shrink the dragons away.
for (const size of SHORT) {
  test(`${size.name}: the Home dragons stay big at Large Text`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.addInitScript((save) => {
      localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
      localStorage.setItem('stinky-seen-how', '1');
      localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'], prefs: { tool: 'tap', leftHanded: false, textSize: 'large', motion: 'system', volume: 1, music: true, musicVolume: 1, relaxed: false } }));
    }, SAVE);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
    const hero = (await page.locator('.mascot.has-hero').boundingBox()) as { height: number };
    expect(hero.height).toBeGreaterThanOrEqual(160);
  });
}
