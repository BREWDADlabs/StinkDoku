import { expect, test } from '@playwright/test';
import { POSTURES, SHAPES, startLevel } from './duoKit';

test.use({ serviceWorkers: 'block' });

// At Large Text an ordinary hint sentence is whole: it is never cut through a line or left to scroll when lying over the tools
// would give it the room (the hint lies over the tools on a short screen, as it does at the normal text size).
// The smallest phone (320x568) is too short for two lines under the board with the tools kept; there the sentence scrolls.
for (const p of [...SHAPES.map((s) => ({ ...s, large: true })), ...POSTURES.filter((s) => s.large)].filter((s) => s.name !== '320x568')) {
  test(`${p.name}: an ordinary hint at Large Text is shown whole`, async ({ page }) => {
    await startLevel(page, p, 12);
    await page.getByRole('button', { name: /^Hint/ }).click();
    await expect(page.locator('.hint-panel')).toBeVisible();
    await page.waitForTimeout(500);
    const text = page.locator('.hint-text');
    const sizes = await text.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }));
    expect(sizes.scroll, 'the sentence needs no scrolling').toBeLessThanOrEqual(sizes.client + 1);
  });
}
