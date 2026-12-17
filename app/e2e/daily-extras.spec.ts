import { expect, test } from '@playwright/test';

// The extra lines on the Daily screen (yesterday, what counts) show only where there is empty room: a tall screen at
// the normal text size. A short screen and Large Text show nothing extra, and nothing above them ever moves.
const SAVE = { unlocked: 12, levels: {}, daily: {}, streak: 0, lastDaily: '', race: {}, raceResult: null, stats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, progressUpdatedAt: 0, syncedStats: { games: 0, stars: 0, bestStreak: 0, totalTime: 0, wins: 0 }, campaignVersion: 3 };
async function open(page: import('@playwright/test').Page, w: number, h: number, large = false): Promise<void> {
  await page.setViewportSize({ width: w, height: h });
  await page.addInitScript(([save, big]) => {
    localStorage.setItem('stinky-dragons-v2', JSON.stringify(save));
    localStorage.setItem('stinky-seen-how', '1');
    localStorage.setItem('stinky-dragons-extra-v1', JSON.stringify({ v: 1, lessons: ['single', 'line', 'reach', 'set'], prefs: { textSize: big ? 'large' : 'normal' } }));
  }, [SAVE, large] as const);
  await page.goto('/');
  await page.getByRole('button', { name: /Play today/ }).click();
  await expect(page.locator('.screen-daily')).toBeVisible();
  await page.waitForTimeout(400);
}
const startY = (page: import('@playwright/test').Page) => page.getByRole('button', { name: 'Start Daily Race' }).evaluate((e) => Math.round(e.getBoundingClientRect().y));

for (const [name, w, h] of [['large phone', 430, 932], ['tablet upright', 768, 1024]] as const) {
  test(`${name}: the extras show in the empty room and the page does not scroll`, async ({ page }) => {
    await open(page, w, h);
    await expect(page.locator('.daily-extras')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 1)).toBe(true);
  });
}
for (const [name, w, h] of [['iPhone SE', 375, 667], ['Duo outer', 466, 678], ['tablet on its side', 1024, 768]] as const) {
  test(`${name}: nothing extra on a short screen`, async ({ page }) => {
    await open(page, w, h);
    await expect(page.locator('.daily-extras')).toBeHidden();
    await expect(page.locator('.daily-streak'), 'the streak is on the first screenful').toBeInViewport();
  });
}
test('Large Text keeps the room: nothing extra, even on a tall screen', async ({ page }) => {
  await open(page, 430, 932, true);
  await expect(page.locator('.daily-extras')).toBeHidden();
});
test('the Start button is where it was: the extras add no height above it', async ({ page }) => {
  await open(page, 430, 932);
  const withExtras = await startY(page);
  await page.addStyleTag({ content: '.daily-extras { display: none !important; }' });
  expect(await startY(page)).toBe(withExtras);
});
